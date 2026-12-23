import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";
import { chatRollingLimitForTier } from "@/lib/ai/chat-usage";
import Link from "next/link";
import { getPlanSettings } from "@/lib/plans/settings";
import { createClient } from "@/lib/supabase/server";
import PremiumTrialCard from "@/components/plans/PremiumTrialCard";
import { MagicEditionsList } from "@/components/plans/MagicEditionsList";
import { BundlesPanel } from "@/components/plans/BundlesPanel";
import PlansPaymentInfo from "@/components/plans/PaymentInfo";
import PlansUnavailable from "@/components/plans/PlansUnavailable";
import { SITE_LINKS } from "@/lib/site-links";

type PlanRow = {
  plan_key: string;
  name: string | null;
  display_name_ar: string | null;
  profile_limit: number | null;
  messages_per_2h: number | null;
  uploads_daily: number | null;
  max_file_size_mb: number | null;
  file_types: string[] | null;
  video_audio_exclusive: boolean | null;
  trial_days: number | null;
  price_monthly: number | null;
  credits_monthly: number | null;
  currency: string | null;
  is_active: boolean | null;
};

const PLAN_META: Record<string, { accent: string; border: string; badge?: string; icon: string }> = {
  free: { accent: "from-slate-400 to-slate-600", border: "border-slate-700", icon: "🌱" },
  basic: { accent: "from-[var(--info)] to-[var(--info-ink)]", border: "border-[var(--info)]/50", icon: "✨" },
  pro: { accent: "from-[var(--interactive)] to-[var(--accent-highlight)]", border: "border-[var(--interactive)]/50", badge: "الأكثر شعبية", icon: "⚡" },
  ultra: { accent: "from-amber-400 to-orange-500", border: "border-amber-500/50", badge: "أقصى أداء", icon: "🚀" },
};

/**
 * المزايا — أرقام حقيقية فقط: الحدود اللي الكود بيطبّقها فعلًا.
 *   - نافذة الرسايل: db/181 (100/150/200/500 لكل 5 ساعات) عبر chatRollingLimitForTier.
 *   - الكريدت: plan_prices.credits (منحة الأسبوع/الشهر الفعلية).
 * ممنوع نص تسويقي بدون رقم («غير محدود عمليًا») — بيكذب على الطالب.
 */
function planFeatures(
  p: PlanRow,
  creditsWeekly: number | null,
  creditsMonthly: number | null,
): string[] {
  const out: string[] = [];
  out.push(`${chatRollingLimitForTier(p.plan_key)} رسالة AI كل 5 ساعات`);
  if (creditsWeekly != null && creditsMonthly != null) {
    out.push(`كريدت AI: ${creditsWeekly} أسبوعيًا أو ${creditsMonthly} شهريًا`);
  } else if (p.credits_monthly != null) {
    out.push(`${p.credits_monthly} كريدت AI شهريًا`);
  }
  out.push(`${p.uploads_daily ?? "—"} رفع ملفات/يوم · حتى ${p.max_file_size_mb ?? "—"} MB`);
  out.push(p.video_audio_exclusive ? "رفع فيديو وصوت مسموح" : "بدون رفع فيديو/صوت");
  if (Array.isArray(p.file_types) && p.file_types.length) out.push(`أنواع الملفات: ${p.file_types.join(", ")}`);
  if (p.trial_days && p.trial_days > 0) out.push(`تجربة مجانية ${p.trial_days} يوم`);
  return out;
}

export default async function PlansPageServer() {
  const settings = await getPlanSettings();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isAuthenticated = !!user && !user.is_anonymous;

  let userPlan: "free" | "premium" | "unknown" = "free";
  if (user && !user.is_anonymous) {
    try {
      const { data: ent } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: "plan", p_value: "premium" });
      userPlan = ent ? "premium" : "free";
    } catch { userPlan = "unknown"; }
  }

  const s = settings || { freePeriodEnabled: true, paymentsEnabled: false, source: "default" };

  const { data: plansData, error: plansError } = await supabase
    .from("subscription_plans")
    .select("plan_key, name, display_name_ar, profile_limit, messages_per_2h, uploads_daily, max_file_size_mb, file_types, video_audio_exclusive, trial_days, price_monthly, credits_monthly, currency, is_active")
    .eq("is_active", true)
    .order("plan_key", { ascending: true });

  // ⚠️ مصدر الحقيقة الوحيد = القاعدة. لا fallback: أي قيم مكتوبة هنا تصبح
  // بيانات كاذبة بمجرد تغيّر الباقة (drift حقيقي حدث فعلًا في الأسعار والحدود).
  // فشل القراءة أو عدم وجود باقات نشطة = خطأ صريح قابل لإعادة المحاولة.
  if (plansError || !plansData || plansData.length === 0) {
    return <PlansUnavailable />;
  }

  const displayPlans = plansData as PlanRow[];

  // أسعار الفترتين + كريدت المنحة من plan_prices — الأسبوعي أساسي والشهري خيار.
  const { data: priceRows } = await supabase
    .from("plan_prices")
    .select("plan_key, period, price, credits, is_active")
    .eq("is_active", true);
  type PriceRow = { plan_key: string; period: string; price: number; credits: number | null };
  const priceMap = new Map(
    ((priceRows ?? []) as PriceRow[]).map((r) => [`${r.plan_key}:${r.period}`, { price: Number(r.price), credits: r.credits == null ? null : Number(r.credits) }]),
  );
  const weeklyPrice = (key: string, fallback: number | null): number | null => priceMap.get(`${key}:weekly`)?.price ?? fallback;
  const monthlyPrice = (key: string): number | null => priceMap.get(`${key}:monthly`)?.price ?? null;
  const planCredits = (key: string, period: string): number | null => priceMap.get(`${key}:${period}`)?.credits ?? null;

  return (
    <div dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)] px-4 sm:px-6 md:px-10 py-10 md:py-16">
      <div className="max-w-6xl mx-auto">
        <header className="mb-10 md:mb-14 text-center">
          <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight leading-tight mb-3 text-[var(--text)]">خطط Magiclly</h1>
          <p className="text-base md:text-lg text-[var(--text-muted)] leading-relaxed max-w-2xl mx-auto">اختر الباقة التي تناسبك. كل ميزة مبنية على ما موجود فعلاً في المنصة.</p>
        </header>

        {s.freePeriodEnabled && (
          <div className="rounded-2xl border bg-[var(--interactive)]/10 border-[var(--interactive)]/30 p-4 md:p-5 mb-10 flex items-start gap-3">
            <span aria-hidden className="text-xl shrink-0">🎁</span>
            <div>
              <h2 className="font-bold text-[var(--interactive-ink)] text-base mb-1">فترة تجريبية مجانية</h2>
              <p className="text-sm text-[var(--text-muted)]">حالياً جميع الميزات متاحة مجانًا. لا حاجة للدفع الآن — يمكنك الاستمتاع بكل ما في المنصة.</p>
            </div>
          </div>
        )}
        {/* عرض نهاية السنة — Pro مُفعّل للجميع حتى 31/12 */}
        <div className="rounded-2xl border bg-gradient-to-l from-[var(--interactive)]/15 to-transparent border-[var(--interactive)]/40 p-5 md:p-6 mb-10 flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <span aria-hidden className="text-3xl shrink-0">🎁</span>
          <div className="flex-1">
            <h2 className="font-extrabold text-[var(--interactive-ink)] text-lg mb-1">عرض نهاية السنة: باقة Pro مجانًا للجميع</h2>
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">
              مُفعّلة لكل الطلاب مجانًا حتى <b className="text-[var(--text)]">31 ديسمبر</b> — استمتع بكل ميزات Pro بدون أي رسوم.
              ولو مش لاقي الباقة متفعّلة عندك، تواصل مع الدعم وهنظبطها لك فورًا.
            </p>
          </div>
          <a
            href={`${SITE_LINKS.whatsapp}?text=${encodeURIComponent("أهلاً، باقة Pro مش متفعّلة عندي رغم عرض نهاية السنة — محتاج مساعدة")}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 rounded-xl bg-[var(--success)]/15 border border-[var(--success)]/40 text-[var(--success-ink)] font-bold px-5 py-3 hover:bg-[var(--success)]/25 transition text-sm"
          >
            💬 كلّم الدعم واتساب
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8 mb-12">
          {displayPlans.map((p) => {
            const meta = PLAN_META[p.plan_key] || PLAN_META.free;
            const isCurrent = (p.plan_key === "free" && userPlan === "free") || (p.plan_key !== "free" && userPlan === "premium");
            return (
              <section key={p.plan_key} className={`relative rounded-3xl border ${meta.border} bg-[var(--surface-1)] p-6 md:p-8 shadow-xl overflow-hidden flex flex-col`}>
                <div className={`absolute top-0 left-0 w-full h-1 bg-gradient-to-r ${meta.accent} opacity-80`} />
                {meta.badge && (
                  <span className="absolute top-4 left-4 text-[10px] font-bold bg-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--text)] px-2.5 py-1 rounded-full">{meta.badge}</span>
                )}
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-2xl font-extrabold text-[var(--text)] flex items-center gap-2">
                    <span aria-hidden>{meta.icon}</span>
                    {p.display_name_ar || p.name || p.plan_key}
                  </h2>
                  {isCurrent && <span className="text-xs font-bold bg-[var(--success)]/20 text-[var(--success-ink)] px-2.5 py-1 rounded-full">الحالي</span>}
                </div>
                <p className="text-2xl font-extrabold text-[var(--text)] mb-2">{weeklyPrice(p.plan_key, p.price_monthly) && (weeklyPrice(p.plan_key, p.price_monthly) as number) > 0 ? `${(weeklyPrice(p.plan_key, p.price_monthly) as number).toFixed(2)} ${p.currency || "EGP"}/أسبوع` : "مجاني"}</p>
                {monthlyPrice(p.plan_key) ? (
                  <p className="text-[13px] text-[var(--text-muted)] mb-2">
                    أو <b className="text-[var(--text)] ltr-num">{(monthlyPrice(p.plan_key) as number).toFixed(2)} {p.currency || "EGP"}</b> شهريًا —{" "}
                    <a href={`/checkout/${p.plan_key}?period=monthly`} className="text-[var(--interactive-ink)] underline underline-offset-4">اشترك شهريًا</a>
                  </p>
                ) : null}
                <p className="text-[var(--text-muted)] text-sm mb-6">
                  {p.plan_key === "free" ? "ابدأ الآن — كل ما تحتاجه للتجربة بدون أي دفع." : p.plan_key === "pro" ? "حدود أعلى وكريدت أكبر — للمذاكرة اليومية والتحضير للاختبارات." : "أقصى أداء وحدود أعلى للاستخدام المكثف."}
                </p>
                <MagicEditionsList planKey={p.plan_key} />
                <ul className="space-y-3 mb-8 flex-1">
                  {planFeatures(p, planCredits(p.plan_key, "weekly"), planCredits(p.plan_key, "monthly")).map((f) => (
                    <li key={f} className="flex items-center gap-3 text-sm">
                      <span aria-hidden className="text-[var(--success-ink)] text-base">✓</span>
                      <span className="text-[var(--text)] font-medium">{f}</span>
                    </li>
                  ))}
                </ul>
                <div className="pt-4 border-t border-[var(--border-strong)]">
                  {p.plan_key === "free" ? (
                    <Link href="/dashboard" className="inline-block w-full text-center rounded-xl bg-slate-500/10 hover:bg-slate-500/20 text-slate-300 font-bold py-3.5 transition">متاح مجانًا</Link>
                  ) : (
                    <a href={`/checkout/${p.plan_key}`} className={`inline-block w-full text-center rounded-xl font-bold py-3.5 transition ${s.paymentsEnabled ? "bg-gradient-to-r from-[var(--interactive)] to-[var(--accent-highlight)] text-[var(--on-accent)]" : "bg-[var(--interactive)]/15 text-[var(--interactive-ink)] hover:bg-[var(--interactive)]/25"}`}>
                      {s.paymentsEnabled ? "اشترك الآن" : "تواصل للاشتراك"}
                    </a>
                  )}
                  <p className="text-[11px] text-[var(--text-muted)] mt-2 text-center">
                    {s.paymentsEnabled ? "الدفع مفعل — تواصل عبر WhatsApp للاشتراك." : "الدفع غير مفعل حالياً."}
                  </p>
                </div>
              </section>
            );
          })}
        </div>

        {/* الحزم المجمعة — اشتراك + كريدت هدية (bundles) */}
        <BundlesPanel isAuthenticated={isAuthenticated} />
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-5 mb-8">
          <h2 className="font-bold mb-3">تكلفة عمليات AI (credits)</h2>
          <ul className="grid grid-cols-2 md:grid-cols-3 gap-2 text-sm">
            {Object.entries(CREDIT_COSTS).map(([k, v]) => (
              <li key={k} className="flex justify-between border-b border-[var(--border-strong)] py-1">
                <span>{k}</span>
                <span className="font-bold">{v}</span>
              </li>
            ))}
          </ul>
        </div>
        <PremiumTrialCard />
        <PlansPaymentInfo />

        <footer className="text-center text-xs text-[var(--text-muted)] pt-6 border-t border-[var(--border-strong)]">
          <p>Magiclly — Plans • {s.paymentsEnabled ? "الدفع مفعل" : "الدفع غير مفعل حالياً"} • لا يوجد Stripe • لا يوجد checkout</p>
        </footer>
      </div>
    </div>
  );
}

