import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { resolveServiceTier, SERVICE_REGISTRY, peekServiceQuota, type AiServiceId } from "@/lib/ai/service-registry";
import { chatRollingLimitForTier } from "@/lib/ai/chat-usage";

// الرصيد بيتغير مع كل طلب AI — الاستجابة لا تُكاش أبدًا (نفس عقد /api/me/credit-status).
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const tier = await resolveServiceTier(supabase, user.id);

  // 🗓️ بيانات باقة الطالب — تاريخ الانتهاء/التجديد وكريدت الباقة للفترة.
  //    الاشتراك = entitlements(kind='plan') بـ expires_at، والكريدت الشهري
  //    للباقة من subscription_plans (RLS بلا سياسة ⇒ عميل service للقراءة العامة).
  let planPeriod: { expiresAt: string | null; creditsMonthly: number | null; price: number | null; currency: string | null } | null = null;
  try {
    const now = new Date().toISOString();
    const { data: ent } = await supabase
      .from("entitlements")
      .select("value, expires_at")
      .eq("user_id", user.id)
      .eq("kind", "plan")
      .or(`expires_at.is.null,expires_at.gt.${now}`)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    let creditsMonthly: number | null = null;
    let price: number | null = null;
    let currency: string | null = null;
    if (ent?.value) {
      const service = createServiceClient();
      const { data: planRow } = await service
        .from("subscription_plans")
        .select("credits_monthly, price_monthly, currency")
        .eq("plan_key", ent.value)
        .maybeSingle();
      creditsMonthly = typeof planRow?.credits_monthly === "number" ? planRow.credits_monthly : null;
      price = typeof planRow?.price_monthly === "number" ? planRow.price_monthly : null;
      currency = typeof planRow?.currency === "string" ? planRow.currency : null;
    }
    planPeriod = {
      expiresAt: typeof ent?.expires_at === "string" ? ent.expires_at : null,
      creditsMonthly,
      price,
      currency,
    };
  } catch {
    // fail-open — معلومات الباقة تفضل null والواجهة تعرض الباقي
  }

  const { data: ledger } = await supabase
    .from("ai_credit_ledger")
    .select("delta")
    .eq("user_id", user.id);
  const credits = (ledger ?? []).reduce((s: number, r: { delta: number }) => s + (r.delta ?? 0), 0);

  const services = Object.keys(SERVICE_REGISTRY) as (keyof typeof SERVICE_REGISTRY)[];
  const usage = await Promise.all(
    services.map(async (id) => {
      const limit = SERVICE_REGISTRY[id].dailyLimits[tier];
      const q = await peekServiceQuota(supabase, user.id, id as AiServiceId);
      return { id, label: SERVICE_REGISTRY[id].labelAr, limit, used: q.used, remaining: Math.max(0, limit - q.used) };
    })
  );

  let messagesUsed = 0;
  const messagesLimit = 0; // 0 = لا سقف يومي — الشات يحكمه حد النافذة المنزلقة حسب الباقة (chat.chat.rolling).
  let rollingUsed = 0;
  // 💬 الحد حسب الباقة — ultra 500 · pro 200 · basic 150 · free 100
  //    (مصدر الحقيقة: db/181-chat-rolling-tier-limits.sql داخل consume_chat_message_slot).
  const rollingLimit = chatRollingLimitForTier(tier);
  let rollingRemaining = 100;
  let rollingResetAt: string | null = null;
  let chatCreditsToday = 0;
  try {
    // 💬 الاستخدام الحقيقي للشات — من التتبع اليومي الجديد (chat_usage_daily)
    //    والنافذة المنزلقة 100/5h. عدّاد الكوتة القديم ما بيتغذى
    //    من الشات بعد ترحيل الفوترة للمحفظة الموحدة — عرضه كان مضللًا.
    const day = new Date().toISOString().slice(0, 10);
    const service = createServiceClient();
    const { data: chatDaily } = await service
      .from("chat_usage_daily")
      .select("messages, credits_consumed")
      .eq("user_id", user.id)
      .eq("day", day)
      .maybeSingle();
    messagesUsed = (chatDaily as { messages?: number } | null)?.messages ?? 0;
    chatCreditsToday = Number((chatDaily as { credits_consumed?: number | string } | null)?.credits_consumed ?? 0);

    const { data: events } = await service
      .from("chat_message_events")
      .select("created_at")
      .eq("user_id", user.id)
      .gt("created_at", new Date(Date.now() - 5 * 3600_000).toISOString());
    const events_ = (events as Array<{ created_at: string }> | null) ?? [];
    rollingUsed = events_.length;
    rollingRemaining = Math.max(0, rollingLimit - rollingUsed);
    if (events_.length > 0) {
      const oldest = events_.map((e) => new Date(e.created_at).getTime()).reduce((a, b) => Math.min(a, b));
      rollingResetAt = new Date(oldest + 5 * 3600_000).toISOString();
    }
  } catch {
    // fail-open — الأرقام تبقى صفر والواجهة تعرض الحالة بدل إنذار كاذب
  }

  const AGENT_LABELS: Record<string, string> = {
    chat: "دردشة ماجيك",
    quiz: "اختبارات",
    quiz_generator: "اختبارات",
    image_generator: "توليد صور",
    diagram: "مخططات",
    file: "ملفات",
    planner: "خطط",
    research: "بحث إنترنت",
    other: "أدوات تانية",
  };

  // 📊 توزيع استهلاك النهارده لكل ميزة — من دفتر الكريديت نفسه:
  //    كل حجز (reason='ai_reserve', delta<0) عليه metadata.agent بيهوي الميزة
  //    (chat / quiz / image ...). تجميع صفري التكلفة على فهرس موجود.
  let todayBreakdown: Array<{ agent: string; label: string; credits: number; requests: number }> = [];
  let creditsTodayTotal = 0;
  try {
    const service = createServiceClient();
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const { data: reserves } = await service
      .from("ai_credit_ledger")
      .select("delta, metadata")
      .eq("user_id", user.id)
      .eq("reason", "ai_reserve")
      .lt("delta", 0)
      .gte("created_at", dayStart.toISOString());
    const byAgent = new Map<string, { credits: number; requests: number }>();
    for (const row of (reserves ?? []) as Array<{ delta: number; metadata?: Record<string, unknown> | null }>) {
      const agent = typeof row.metadata?.agent === "string" && row.metadata.agent ? row.metadata.agent : "other";
      const cost = Math.abs(Number(row.delta ?? 0));
      creditsTodayTotal += cost;
      const cur = byAgent.get(agent) ?? { credits: 0, requests: 0 };
      cur.credits += cost;
      cur.requests += 1;
      byAgent.set(agent, cur);
    }
    todayBreakdown = [...byAgent.entries()]
      .map(([agent, v]) => ({ agent, label: AGENT_LABELS[agent] ?? agent, credits: v.credits, requests: v.requests }))
      .sort((a, b) => b.credits - a.credits)
      .slice(0, 5);
  } catch {
    // fail-open — التوزيع يفضل فاضي والواجهة تعرض الباقي عادي
  }

  /* 🧾 «المزوّد اللي جاوب فعلًا» نهاردة — من ai_operations + ai_usage_events
   * (الحالات الناجحة بس). بيجمع الاتنين عشان يغطي الشات والأدوات والصوت. */
  let providersToday: { provider: string; requests: number }[] = [];
  try {
    const service = createServiceClient();
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const since = dayStart.toISOString();
    const [opsRes, eventsRes] = await Promise.all([
      service
        .from("ai_operations")
        .select("provider, status")
        .eq("user_id", user.id)
        .eq("status", "completed")
        .gte("created_at", since),
      service
        .from("ai_usage_events")
        .select("provider, status")
        .eq("user_id", user.id)
        .eq("status", "completed")
        .gte("created_at", since),
    ]);
    const byProvider = new Map<string, number>();
    const bump = (provider: unknown) => {
      const p = typeof provider === "string" && provider ? provider : "unknown";
      byProvider.set(p, (byProvider.get(p) ?? 0) + 1);
    };
    for (const row of opsRes.data ?? []) bump((row as { provider?: string }).provider);
    for (const row of eventsRes.data ?? []) bump((row as { provider?: string }).provider);
    providersToday = [...byProvider.entries()]
      .map(([provider, requests]) => ({ provider, requests }))
      .sort((a, b) => b.requests - a.requests);
  } catch {
    /* fail-open — القسم بيختفي من الواجهة من غير ما تسقط الصفحة */
  }

  // 🗓️ آخر ٧ أيام — إجمالي يومي (UTC) + توزيع المميزات + آخر العمليات من الدفتر.
  //    الاستهلاك = حجوزات ai_reserve (delta<0) بنفس تعريف todayBreakdown فوق،
  //    والعمليات الأخيرة = أحدث ٢٠ حركة بأي سبب (حجز/استرداد/منحة/شراء).
  let history7d: Array<{ day: string; credits: number; requests: number }> = [];
  let last7Breakdown: Array<{ agent: string; label: string; credits: number; requests: number }> = [];
  let recentTransactions: Array<{ delta: number; reason: string; label: string; createdAt: string }> = [];
  try {
    const service = createServiceClient();
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - 6);
    const since7 = start.toISOString();

    const { data: reserves7 } = await service
      .from("ai_credit_ledger")
      .select("delta, metadata, created_at")
      .eq("user_id", user.id)
      .eq("reason", "ai_reserve")
      .lt("delta", 0)
      .gte("created_at", since7)
      .limit(5000);
    const byDay = new Map<string, { credits: number; requests: number }>();
    const byAgent7 = new Map<string, { credits: number; requests: number }>();
    for (const row of (reserves7 ?? []) as Array<{ delta: number; metadata?: Record<string, unknown> | null; created_at?: string }>) {
      const cost = Math.abs(Number(row.delta ?? 0));
      const day = String(row.created_at ?? "").slice(0, 10);
      if (day) {
        const cur = byDay.get(day) ?? { credits: 0, requests: 0 };
        cur.credits += cost;
        cur.requests += 1;
        byDay.set(day, cur);
      }
      const agent = typeof row.metadata?.agent === "string" && row.metadata.agent ? row.metadata.agent : "other";
      const curA = byAgent7.get(agent) ?? { credits: 0, requests: 0 };
      curA.credits += cost;
      curA.requests += 1;
      byAgent7.set(agent, curA);
    }
    history7d = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setUTCDate(start.getUTCDate() + i);
      const day = d.toISOString().slice(0, 10);
      const v = byDay.get(day) ?? { credits: 0, requests: 0 };
      return { day, credits: v.credits, requests: v.requests };
    });
    last7Breakdown = [...byAgent7.entries()]
      .map(([agent, v]) => ({ agent, label: AGENT_LABELS[agent] ?? agent, credits: v.credits, requests: v.requests }))
      .sort((a, b) => b.credits - a.credits)
      .slice(0, 5);

    const REASON_LABELS: Record<string, string> = {
      ai_reserve: "استهلاك ذكاء اصطناعي",
      ai_refund: "استرداد كريدت",
      settle_ai_credit: "تسوية استهلاك",
      refund_ai_credit: "استرداد كريدت",
      signup_grant: "كريدت ترحيبي",
      admin_grant: "كريدت هدية من الإدارة",
      purchase: "شراء كريدت",
      credit_purchase: "شراء كريدت",
      subscription_grant: "كريدت الباقة الشهري",
      clawback: "خصم تصحيحي",
    };
    const { data: recent } = await service
      .from("ai_credit_ledger")
      .select("delta, reason, metadata, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);
    recentTransactions = ((recent ?? []) as Array<{ delta: number; reason: string; metadata?: Record<string, unknown> | null; created_at?: string }>)
      .map((row) => {
        const agent = typeof row.metadata?.agent === "string" ? row.metadata.agent : null;
        const agentLabel = agent ? (AGENT_LABELS[agent] ?? null) : null;
        return {
          delta: Number(row.delta ?? 0),
          reason: String(row.reason ?? ""),
          label: agentLabel ?? REASON_LABELS[String(row.reason ?? "")] ?? String(row.reason ?? "حركة كريدت"),
          createdAt: String(row.created_at ?? ""),
        };
      })
      .filter((t) => t.createdAt);
  } catch {
    // fail-open — أقسام التاريخ تختفي والصفحة تفضل شغالة بباقي البيانات
  }

  return NextResponse.json(
    {
      tier,
      planPeriod,
      credits,
      history7d,
      last7Breakdown,
      recentTransactions,
      providersToday,
      messages: { used: messagesUsed, limit: messagesLimit },
      chat: {
        messagesToday: messagesUsed,
        creditsToday: chatCreditsToday,
        rolling: { used: rollingUsed, limit: rollingLimit, remaining: rollingRemaining, resetAt: rollingResetAt, windowHours: 5 },
      },
      todayBreakdown,
      creditsTodayTotal,
      services: usage,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}