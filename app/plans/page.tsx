import Link from "next/link";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { getPlanSettings } from "@/lib/plans/settings";
import {
  loadPlanOffers,
  planFeatureLines,
  planTagline,
  formatOfferPrice,
  PLAN_PERIOD_LABEL,
  type PlanOffer,
  type PlanPeriod,
} from "@/lib/plans/offers";
import { loadPaymentInstructions } from "@/lib/plans/payment-instructions-server";
import CheckoutRequestClient from "@/components/store/CheckoutRequestClient";
import { BundlesPanel } from "@/components/plans/BundlesPanel";
import PremiumTrialCard from "@/components/plans/PremiumTrialCard";
import PlansUnavailable from "@/components/plans/PlansUnavailable";

/**
 * /plans — خطوة الطلب للمستخدم المسجّل (مش صفحة أسعار تانية).
 *
 * قبل كده كانت الصفحة دي بتعرض شبكة باقات كاملة بأسعارها، وكانت /pricing
 * بتعرض نفس الحاجة بأرقام مكتوبة في الكود — صفحتين بيقولوا حاجتين
 * مختلفتين لنفس المشتري. دلوقتي:
 *   /pricing = العرض الوحيد (الباقات + الحدود + حزم الكريدت)، لأي زائر.
 *   /plans   = الطلب: اختار باقة → أنشئ الطلب → بيانات التحويل → تأكيد الدفع.
 *
 * ⚠️ الأسعار والحدود بتيجي من loadPlanOffers (القاعدة فقط). الصفحة دي
 * مابتكتبش رقم سعر ولا حد بنفسها.
 * ⚠️ بيانات التحويل من loadPaymentInstructions — مفيش أرقام في المستودع.
 * ⚠️ مرجع الطلب (MG-XXXX) بيتولد عند الإنشاء وبيتعرض مع بيانات التحويل.
 */

export const dynamic = "force-dynamic";

export default async function PlansOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; period?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // خطوة الطلب محتاجة حساب — الزائر بيرجع للعرض العام.
  // (الفحص المباشر على user عشان TypeScript يضيّق النوع بعد redirect.)
  if (!user || user.is_anonymous) {
    redirect("/login?next=%2Fplans");
  }
  const isAuthenticated = true;

  let userPlan: "free" | "premium" | "unknown" = "free";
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

  const [offersResult, settings, instructions] = await Promise.all([
    loadPlanOffers(supabase),
    getPlanSettings(),
    loadPaymentInstructions(),
  ]);

  if (!offersResult.ok) return <PlansUnavailable />;
  const offers = offersResult.offers;
  const paidOffers = offers.filter((o) => !o.isFree && o.prices.length > 0);

  if (paidOffers.length === 0) {
    return (
      <main dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-extrabold">مفيش باقات مدفوعة متاحة حاليًا</h1>
          <p className="text-[var(--text-muted)] leading-relaxed">
            كل الميزات مفتوحة مجانًا دلوقتي. أول ما تتاح باقة مدفوعة هتلاقيها هنا.
          </p>
          <Link
            href="/pricing"
            className="inline-block px-5 py-2.5 rounded-xl bg-[var(--interactive)]/20 text-[var(--interactive-ink)] font-bold"
          >
            شوف الباقات والحدود
          </Link>
        </div>
      </main>
    );
  }

  const requestedKey = (sp.plan ?? "").toLowerCase();
  const selected: PlanOffer =
    paidOffers.find((o) => o.key === requestedKey) ?? paidOffers[0];

  const requestedPeriod: PlanPeriod | null =
    sp.period === "monthly" ? "monthly" : sp.period === "weekly" ? "weekly" : null;
  const hasPeriod = (candidate: PlanPeriod) => selected.prices.some((p) => p.period === candidate);
  const period: PlanPeriod =
    requestedPeriod && hasPeriod(requestedPeriod)
      ? requestedPeriod
      : hasPeriod("weekly")
        ? "weekly"
        : selected.prices[0].period;

  const priceRow = selected.prices.find((p) => p.period === period) ?? selected.prices[0];
  const features = planFeatureLines(selected);
  const hrefFor = (key: string, nextPeriod: PlanPeriod) => `/plans?plan=${encodeURIComponent(key)}&period=${nextPeriod}`;

  return (
    <main dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 md:py-14">
        <header className="mb-8">
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight mb-2">إنشاء طلب اشتراك</h1>
          <p className="text-[var(--text-muted)] leading-relaxed">
            اختار الباقة، أنشئ الطلب، حوّل المبلغ على بيانات التحويل، واكتب{" "}
            <b className="text-[var(--text)]">مرجع الطلب</b> في ملاحظة التحويل. المراجعة والتفعيل
            بيد الإدارة.
          </p>
        </header>

        {userPlan === "premium" && (
          <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-4 mb-6 text-sm">
            حسابك مشترك في <b className="text-[var(--interactive-ink)]">Premium</b> حاليًا — الحدود
            الموسّعة مفعّلة. تقدر تطلب تمديد أو ترقية من نفس الصفحة.
          </div>
        )}

        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-4 mb-6 text-sm text-[var(--text-muted)] leading-relaxed">
          {settings.paymentsEnabled
            ? "الدفع بالتحويل اليدوي مفعّل: أنشئ الطلب، حوّل المبلغ، وأكّد الدفع برقم العملية."
            : "الدفع الآلي موقوف حاليًا — تقدر تنشئ الطلب وتبعت التحويل، أو تكمّل مع الدعم داخل المنصة."}{" "}
          <Link href="/pricing" className="text-[var(--interactive-ink)] underline underline-offset-4">
            مقارنة كل الباقات والحدود
          </Link>
        </div>

        {/* ── ١) اختيار الباقة ── */}
        <section aria-labelledby="pick-plan" className="mb-6">
          <h2 id="pick-plan" className="text-lg font-extrabold mb-3">
            ١) اختار الباقة
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {paidOffers.map((offer) => {
              const isSelected = offer.key === selected.key;
              const weekly = offer.prices.find((p) => p.period === "weekly") ?? offer.prices[0];
              return (
                <Link
                  key={offer.key}
                  href={hrefFor(offer.key, period)}
                  aria-current={isSelected ? "true" : undefined}
                  className={
                    "rounded-2xl border-2 p-4 transition " +
                    (isSelected
                      ? "border-[var(--interactive)] bg-[var(--interactive)]/10"
                      : "border-[var(--border-strong)] bg-[var(--surface-1)] hover:border-[var(--interactive)]/50")
                  }
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <b className="text-[var(--text)]">{offer.name}</b>
                    {offer.isPopular && (
                      <span className="rounded-full bg-[var(--interactive)]/20 px-2 py-0.5 text-[10px] font-bold text-[var(--interactive-ink)]">
                        الأكثر طلبًا
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-extrabold text-[var(--interactive-ink)]">
                    {formatOfferPrice(weekly.price, offer.currency)}
                    <span className="text-[11px] font-normal text-[var(--text-muted)]">
                      {" /"}
                      {PLAN_PERIOD_LABEL[weekly.period]}
                    </span>
                  </p>
                  {planTagline(offer.key) && (
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {planTagline(offer.key)}
                    </p>
                  )}
                </Link>
              );
            })}
          </div>
        </section>

        {/* ── ٢) الطلب ── */}
        <section aria-labelledby="order-plan" className="mb-8">
          <h2 id="order-plan" className="text-lg font-extrabold mb-3">
            ٢) أنشئ الطلب
          </h2>
          <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-xl font-extrabold">{selected.name}</h3>
                <p className="text-sm text-[var(--text-muted)]">
                  {formatOfferPrice(priceRow.price, selected.currency)} / {PLAN_PERIOD_LABEL[priceRow.period]}
                  {priceRow.credits != null ? ` · ${priceRow.credits} كريدت` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                {selected.prices.map((p) => (
                  <Link
                    key={p.period}
                    href={hrefFor(selected.key, p.period)}
                    aria-current={p.period === period ? "true" : undefined}
                    className={
                      "rounded-xl border px-3 py-1.5 text-xs font-bold transition " +
                      (p.period === period
                        ? "border-[var(--interactive)] bg-[var(--interactive)]/15 text-[var(--interactive-ink)]"
                        : "border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text)]")
                    }
                  >
                    {PLAN_PERIOD_LABEL[p.period]} · {formatOfferPrice(p.price, selected.currency)}
                  </Link>
                ))}
              </div>
            </div>

            <ul className="space-y-2 mb-5">
              {features.map((f) => (
                <li key={f} className="flex items-center gap-2 text-sm">
                  <span className="text-[var(--success-ink)]">✓</span>
                  <span className="text-[var(--text)]">{f}</span>
                </li>
              ))}
            </ul>

            <CheckoutRequestClient
              planKey={selected.key}
              period={period}
              isAuthenticated={isAuthenticated}
              paymentsEnabled={settings.paymentsEnabled}
              instructions={instructions}
            />
          </div>
        </section>

        <BundlesPanel isAuthenticated={isAuthenticated} />
        <div className="mt-10">
          <PremiumTrialCard />
        </div>

        <footer className="mt-10 text-center text-xs text-[var(--text-muted)] pt-6 border-t border-[var(--border-strong)]">
          Magiclly — طلب اشتراك بتحويل يدوي · المراجعة بيد الإدارة
        </footer>
      </div>
    </main>
  );
}
