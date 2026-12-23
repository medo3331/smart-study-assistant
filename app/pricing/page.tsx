import type { Metadata } from "next";
import Link from "next/link";
import { Check, Crown, Sparkles, Zap } from "lucide-react";

import { getPlanSettings } from "@/lib/plans/settings";
import { createClient } from "@/lib/supabase/server";
import {
  loadPlanOffers,
  planFeatureLines,
  planTagline,
  formatOfferPrice,
  creditsOf,
  PLAN_PERIOD_LABEL,
  type PlanOffer,
} from "@/lib/plans/offers";
import {
  AGENT_LIMITS,
  FREE_TEXT_LIMIT,
  FREE_TEXT_WINDOW_HOURS,
  FREE_VISION_LIMIT,
  FREE_VISION_WINDOW_HOURS,
  GUEST_LIMIT,
  GUEST_WINDOW_HOURS,
} from "@/lib/ai/rate-limit";
import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";
import { ALL_AGENTS } from "@/lib/ai/agents/registry";
import PlansUnavailable from "@/components/plans/PlansUnavailable";
import { MagicEditionsList } from "@/components/plans/MagicEditionsList";

/* ==========================================================================
   /pricing — صفحة الأسعار الوحيدة في الموقع.

   ═══ القاعدة ═══
   ١) **مفيش رقم سعر مكتوب هنا.** الباقات من `loadPlanOffers`
      (subscription_plans + plan_prices)، وحزم الكريدت من `credit_packs`.
      كان في نسخة من الأسعار مكتوبة في الكود هنا وفي lib/plans/pricing.ts —
      الاتنين اتشالوا، وأي تعديل سعر بقى من القاعدة بس.
   ٢) **الحدود المعروضة = الحدود المطبَّقة.** نافذة الرسايل من
      chatRollingLimitForTier (نفس دالة السيرفر)، وحدود المجاني من
      lib/ai/rate-limit.ts، وباقي حدود الباقات من أعمدة subscription_plans.
   ٣) **خطوة تالية واحدة واضحة:** الزائر → إنشاء حساب، والمسجّل → /plans
      (خطوة الطلب). مفيش تحويل لصفحة تانية عشان تفهم السعر.
   ٤) فشل قراءة الباقات ⇒ خطأ صريح (PlansUnavailable) مش أسعار قديمة.

   🎨 الألوان من توكنز data-theme — مفيش text-white على خلفية ثابتة،
   عشان الثيمات الفاتحة (الافتراضي indigo-light) تفضل مقروءة.
   ========================================================================== */

export const metadata: Metadata = {
  title: "الباقات والأسعار",
  description:
    "باقات Magiclly: المجانية بحدودها الفعلية، وخطط الأساسية وPro وUltra بأسعارها وحزم الكريدت — أرقام مطبَّقة على المنصة فعلاً.",
};

const AGENT_LABELS: Record<string, string> = {
  quiz_generator: "توليد الاختبارات",
  research: "البحث والتقارير",
  document_analyzer: "تحليل الملفات (PDF/DOCX/صور)",
  image: "توليد الصور التوضيحية",
};

function agentLabel(id: string): string {
  return AGENT_LABELS[id] || (ALL_AGENTS as Record<string, { label?: string }>)[id]?.label || id;
}

const FREE_AGENTS = Object.entries(AGENT_LIMITS);

const PLAN_ICONS: Record<string, typeof Zap> = {
  free: Sparkles,
  basic: Sparkles,
  pro: Zap,
  ultra: Crown,
};

type CreditPack = { id: string; title_ar: string; credits: number; price: number; currency: string };

function packPrice(pack: CreditPack): string {
  const price = Number(pack.price);
  return Number.isFinite(price) ? `${price.toFixed(2)} ${pack.currency || "EGP"}` : "—";
}

function creditsCell(offer: PlanOffer): string {
  const weekly = creditsOf(offer, "weekly");
  const monthly = creditsOf(offer, "monthly");
  if (weekly != null && monthly != null) return `${weekly} / أسبوع · ${monthly} / شهر`;
  if (monthly != null) return `${monthly} / شهر`;
  if (weekly != null) return `${weekly} / أسبوع`;
  return "—";
}

export default async function PricingPage() {
  const settings = await getPlanSettings();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isAuthenticated = !!user && !user.is_anonymous;

  let userPlan: "free" | "premium" | "unknown" = "free";
  if (isAuthenticated) {
    try {
      const { data: ent } = await supabase.rpc("has_entitlement", {
        p_user_id: user.id,
        p_kind: "plan",
        p_value: "premium",
      });
      userPlan = ent ? "premium" : "free";
    } catch {
      userPlan = "unknown";
    }
  }

  const offersResult = await loadPlanOffers(supabase);
  if (!offersResult.ok) return <PlansUnavailable />;
  const offers = offersResult.offers;

  const { data: packsData } = await supabase
    .from("credit_packs")
    .select("id, title_ar, credits, price, currency")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  const packs = ((packsData ?? []) as CreditPack[]).filter((p) => p && p.id);

  const nextStep = isAuthenticated
    ? { href: "/plans", label: "اختار باقتك وأنشئ الطلب" }
    : { href: "/register", label: "ابدأ مجانًا — من غير بطاقة" };

  return (
    <div dir="rtl" className="min-h-screen bg-paper text-ink px-4 py-14 sm:px-6 md:py-20">
      <div className="max-w-6xl mx-auto">
        <header className="text-center mb-10">
          <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-4">الباقات والأسعار</h1>
          <p className="text-ink-soft max-w-2xl mx-auto leading-relaxed">
            كل رقم هنا مطبَّق فعلاً على المنصة — الأسعار والحدود بتتقرأ من نفس البيانات اللي
            السيرفر بيحاسب بيها، مش من نسخة مكتوبة في الصفحة.
          </p>
        </header>

        {/* خطوة واحدة واضحة */}
        <div className="max-w-3xl mx-auto mb-10 rounded-2xl border border-rule bg-paper-2 p-5 md:p-6 text-center">
          <p className="text-sm text-ink-soft mb-4 leading-relaxed">
            {isAuthenticated
              ? "محتاج حدود أعلى؟ اختار الباقة وأنشئ طلب اشتراك، وحوّل المبلغ بإنستا باي أو فودافون كاش."
              : "ابدأ بحساب مجاني بحدوده الحقيقية، وترقّى وقت ما تحتاج."}
          </p>
          <Link
            href={nextStep.href}
            className="inline-block rounded-xl bg-marker px-6 py-3 text-sm font-bold text-[var(--on-marker)] transition hover:opacity-90"
          >
            {nextStep.label}
          </Link>
          {!settings.paymentsEnabled && (
            <p className="mt-3 text-xs text-ink-soft">
              الدفع الآلي موقوف حاليًا — الاشتراك بيتعمل بطلب ومراجعة إدارة.
            </p>
          )}
        </div>

        {userPlan === "premium" && (
          <div className="rounded-2xl border border-marker/40 bg-paper-2 p-4 mb-10 text-sm text-center max-w-3xl mx-auto">
            حسابك مشترك في <span className="font-bold text-marker">Premium</span> حاليًا — الحدود
            الموسّعة مفعّلة عندك.
          </div>
        )}

        {/* ── الباقات ── */}
        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6 max-w-6xl mx-auto mb-14">
          {offers.map((offer) => {
            const Icon = PLAN_ICONS[offer.key] ?? Sparkles;
            const weekly = offer.prices.find((p) => p.period === "weekly") ?? offer.prices[0] ?? null;
            const monthly = offer.prices.find((p) => p.period === "monthly") ?? null;
            const isCurrent = offer.isFree ? userPlan === "free" : false;
            const features = planFeatureLines(offer);
            return (
              <section
                key={offer.key}
                className={
                  "relative rounded-3xl border-2 bg-paper-2 p-7 flex flex-col transition-transform hover:-translate-y-1 " +
                  (offer.isPopular ? "border-marker/60 shadow-xl" : "border-rule")
                }
              >
                {offer.isPopular && (
                  <div className="absolute -top-3 inset-x-0 mx-auto w-fit rounded-full bg-marker px-3 py-1 text-[11px] font-bold text-[var(--on-marker)]">
                    الأكثر طلبًا
                  </div>
                )}

                <span
                  aria-hidden
                  className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-rule bg-paper-3"
                >
                  <Icon className="h-6 w-6 text-marker" />
                </span>

                <div className="flex items-center gap-2 mb-1">
                  <h2 className="text-xl font-extrabold">{offer.name}</h2>
                  {isCurrent && (
                    <span className="rounded-full bg-paper-3 border border-rule px-2 py-0.5 text-[10px] font-bold text-ink-soft">
                      باقتك الحالية
                    </span>
                  )}
                </div>
                {planTagline(offer.key) && (
                  <p className="text-sm text-ink-soft mb-5 leading-relaxed">{planTagline(offer.key)}</p>
                )}

                <div className="mb-6">
                  {weekly && weekly.originalPrice != null && weekly.originalPrice > weekly.price && (
                    <div className="mb-1 text-sm text-ink-soft">
                      <span className="line-through">{weekly.originalPrice.toFixed(2)}</span>
                      {weekly.discountPercentage ? (
                        <span className="ml-2 rounded bg-rose-600 px-2 py-0.5 text-xs font-bold text-[var(--on-accent)]">
                          -{weekly.discountPercentage.toFixed(0)}%
                        </span>
                      ) : null}
                    </div>
                  )}
                  <span className="text-4xl font-extrabold">
                    {formatOfferPrice(weekly?.price ?? null, offer.currency)}
                  </span>
                  {weekly && weekly.price > 0 && (
                    <span className="text-ink-soft text-sm"> / {PLAN_PERIOD_LABEL[weekly.period]}</span>
                  )}
                  {monthly && (
                    <p className="text-xs text-ink-soft mt-1">
                      أو <b className="ltr-num">{formatOfferPrice(monthly.price, offer.currency)}</b>{" "}
                      {PLAN_PERIOD_LABEL.monthly}
                    </p>
                  )}
                </div>

                <MagicEditionsList planKey={offer.key} />

                <ul className="space-y-3 mb-7 flex-1">
                  {features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 text-sm">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-marker" aria-hidden />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                {offer.isFree ? (
                  <Link
                    href={isAuthenticated ? "/dashboard" : "/register"}
                    className="block w-full rounded-xl border border-rule bg-paper-3 py-3 text-center text-sm font-bold text-ink"
                  >
                    {isAuthenticated ? "انت في الباقة دي" : "ابدأ مجانًا"}
                  </Link>
                ) : (
                  <>
                    <Link
                      href={`/plans?plan=${encodeURIComponent(offer.key)}&period=weekly`}
                      className="block w-full rounded-xl bg-marker py-3 text-center text-sm font-bold text-[var(--on-marker)] transition hover:opacity-90"
                    >
                      اطلب الباقة
                    </Link>
                    {monthly && (
                      <Link
                        href={`/plans?plan=${encodeURIComponent(offer.key)}&period=monthly`}
                        className="block w-full text-center text-xs text-ink-soft underline underline-offset-4 mt-2"
                      >
                        أو شهريًا — {formatOfferPrice(monthly.price, offer.currency)}
                      </Link>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>

        {/* ── المقارنة ── */}
        <section className="rounded-3xl border border-rule bg-paper-2 p-6 md:p-8 mb-12 overflow-x-auto">
          <h2 className="text-xl font-extrabold mb-6">المقارنة</h2>
          <table className="w-full text-sm" aria-label="مقارنة الباقات">
            <thead>
              <tr className="border-b border-rule">
                <th className="py-3 text-right font-semibold text-ink-soft">الاستخدام</th>
                {offers.map((offer) => (
                  <th key={offer.key} className={"py-3 text-center font-bold " + (offer.isPopular ? "text-marker" : "")}>
                    {offer.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-rule/60">
                <td className="py-3">الرسائل الذكية (نافذة 5 ساعات)</td>
                {offers.map((offer) => (
                  <td key={offer.key} className="py-3 text-center">
                    {offer.messagesPer5h}
                  </td>
                ))}
              </tr>
              <tr className="border-b border-rule/60">
                <td className="py-3">كريدت AI</td>
                {offers.map((offer) => (
                  <td key={offer.key} className="py-3 text-center">
                    {creditsCell(offer)}
                  </td>
                ))}
              </tr>
              <tr className="border-b border-rule/60">
                <td className="py-3">رفع ملفات / يوم</td>
                {offers.map((offer) => (
                  <td key={offer.key} className="py-3 text-center">
                    {offer.uploadsDaily ?? "—"}
                  </td>
                ))}
              </tr>
              <tr className="border-b border-rule/60">
                <td className="py-3">أقصى حجم ملف</td>
                {offers.map((offer) => (
                  <td key={offer.key} className="py-3 text-center">
                    {offer.maxFileSizeMb != null ? `${offer.maxFileSizeMb} MB` : "—"}
                  </td>
                ))}
              </tr>
              <tr className="border-b border-rule/60">
                <td className="py-3">رفع فيديو وصوت</td>
                {offers.map((offer) => (
                  <td key={offer.key} className="py-3 text-center">
                    {offer.videoAudio ? "✓" : "—"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3">أنواع الملفات</td>
                {offers.map((offer) => (
                  <td key={offer.key} className="py-3 text-center">
                    {offer.fileTypes.length > 0 ? offer.fileTypes.join(", ") : "—"}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </section>

        {/* ── حزم الكريدت ── */}
        <section className="mb-12" aria-labelledby="credit-packs">
          <h2 id="credit-packs" className="text-xl font-extrabold mb-2">
            حزم الكريدت
          </h2>
          <p className="text-sm text-ink-soft mb-5 leading-relaxed">
            كريدت إضافي من غير اشتراك — بيستخدم في عمليات الذكاء الاصطناعي الثقيلة.
          </p>
          {packs.length === 0 ? (
            <p className="text-sm text-ink-soft">مفيش حزم كريدت متاحة حاليًا.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {packs.map((pack) => (
                <div key={pack.id} className="rounded-2xl border border-rule bg-paper-2 p-5 flex flex-col">
                  <b className="text-ink mb-1">{pack.title_ar}</b>
                  <p className="text-sm text-ink-soft mb-3">{pack.credits} كريدت</p>
                  <p className="text-2xl font-extrabold mb-4 ltr-num">{packPrice(pack)}</p>
                  <Link
                    href="/shop#credits"
                    className="mt-auto block w-full rounded-xl border border-rule bg-paper-3 py-2.5 text-center text-sm font-bold text-ink"
                  >
                    اشتري من المتجر
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ── تفاصيل الحدود المجانية (أرقام مطبَّقة) ── */}
        <section className="rounded-3xl border border-rule bg-paper-2 p-6 md:p-8 mb-12">
          <h2 className="text-xl font-extrabold mb-4">تفاصيل حدود الباقة المجانية</h2>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-ink">
            <li className="flex justify-between border-b border-rule/60 py-1.5">
              <span>رسائل الدردشة (حد الاندفاع)</span>
              <b className="ltr-num">{FREE_TEXT_LIMIT} / {FREE_TEXT_WINDOW_HOURS}س</b>
            </li>
            <li className="flex justify-between border-b border-rule/60 py-1.5">
              <span>تحليل الصور والملفات</span>
              <b className="ltr-num">{FREE_VISION_LIMIT} / {FREE_VISION_WINDOW_HOURS}س</b>
            </li>
            {FREE_AGENTS.map(([id, cfg]) => (
              <li key={id} className="flex justify-between border-b border-rule/60 py-1.5">
                <span>{agentLabel(id)}</span>
                <b className="ltr-num">{cfg.limit} / {cfg.windowHours}س</b>
              </li>
            ))}
            <li className="flex justify-between border-b border-rule/60 py-1.5">
              <span>الزائر من غير حساب</span>
              <b className="ltr-num">{GUEST_LIMIT} / {GUEST_WINDOW_HOURS}س</b>
            </li>
          </ul>
        </section>

        {/* ── تكلفة عمليات AI بالكريدت ── */}
        <section className="rounded-3xl border border-rule bg-paper-2 p-6 md:p-8 mb-10">
          <h2 className="text-xl font-extrabold mb-4">تكلفة عمليات الذكاء الاصطناعي (بالكريدت)</h2>
          <ul className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-sm">
            {Object.entries(CREDIT_COSTS).map(([operation, cost]) => (
              <li key={operation} className="flex justify-between border-b border-rule/60 py-1.5">
                <span className="text-ink-soft">{operation}</span>
                <b className="ltr-num">{cost}</b>
              </li>
            ))}
          </ul>
        </section>

        <p className="text-xs text-ink-soft leading-relaxed max-w-3xl mx-auto text-center">
          النماذج المتقدمة المقفولة بتتفتح عبر «Study Booster» من متجر الكوينز، ودي ميزة مستقلة
          عن الباقات.
        </p>
      </div>
    </div>
  );
}
