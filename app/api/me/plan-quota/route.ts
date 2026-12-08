import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { resolveServiceTier, SERVICE_REGISTRY, peekServiceQuota, type AiServiceId } from "@/lib/ai/service-registry";

// الرصيد بيتغير مع كل طلب AI — الاستجابة لا تُكاش أبدًا (نفس عقد /api/me/credit-status).
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const tier = await resolveServiceTier(supabase, user.id);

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
  const messagesLimit = 0; // 0 = لا سقف يومي — الشات يحكمه حد النافذة المنزلقة 100/5h (chat.chat.rolling).
  let rollingUsed = 0;
  let rollingLimit = 100;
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
    rollingLimit = 100;
    rollingRemaining = Math.max(0, rollingLimit - rollingUsed);
    if (events_.length > 0) {
      const oldest = events_.map((e) => new Date(e.created_at).getTime()).reduce((a, b) => Math.min(a, b));
      rollingResetAt = new Date(oldest + 5 * 3600_000).toISOString();
    }
  } catch {
    // fail-open — الأرقام تبقى صفر والواجهة تعرض الحالة بدل إنذار كاذب
  }

  return NextResponse.json(
    {
      tier,
      credits,
      messages: { used: messagesUsed, limit: messagesLimit },
      chat: {
        messagesToday: messagesUsed,
        creditsToday: chatCreditsToday,
        rolling: { used: rollingUsed, limit: rollingLimit, remaining: rollingRemaining, resetAt: rollingResetAt, windowHours: 5 },
      },
      services: usage,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}