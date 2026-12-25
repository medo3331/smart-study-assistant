import Link from "next/link";

import { createClient } from "@/lib/supabase/server";
import { getPlanSettings } from "@/lib/plans/settings";
import { loadPlanOffer, planFeatureLines, formatOfferPrice, type PlanPeriod } from "@/lib/plans/offers";
import { loadPaymentInstructions } from "@/lib/plans/payment-instructions-server";
import { SITE_LINKS } from "@/lib/site-links";
import CheckoutRequestClient from "@/components/store/CheckoutRequestClient";
import PlansUnavailable from "@/components/plans/PlansUnavailable";

/**
 * /checkout/[plan] — صفحة طلب باقة واحدة (رابط مباشر).
 *
 * ⚠️ كل الأرقام بتيجي من `loadPlanOffer` (subscription_plans + plan_prices).
 * كان هنا قبل كده كائن باقات كامل بالقيم القديمة، وشيلناه: القاعدة هي
 * المصدر الوحيد، وفشل القراءة بيطلع خطأ صريح مش أسعار قديمة.
 *
 * ⚠️ بيانات التحويل بتيجي من loadPaymentInstructions (app_settings/البيئة).
 * مفيش رقم مكتوب في الكود — الريبو عام.
 *
 * الصفحة دي هي «الطلب لباقة محددة». الاختيار بين الباقات في /plans،
 * والأسعار العامة في /pricing.
 */
export default async function CheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ plan: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { plan: planKey } = await params;
  const sp = await searchParams;
  const period: PlanPeriod = sp.period === "monthly" ? "monthly" : "weekly";
  const key = (planKey || "").toLowerCase();

  const settings = await getPlanSettings();
  const instructions = await loadPaymentInstructions();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isAuthenticated = !!user && !user.is_anonymous;

  const result = await loadPlanOffer(supabase, key);
  if (!result.ok) {
    if (result.reason === "read_failed") return <PlansUnavailable />;
    return (
      <main dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-extrabold">الباقة غير موجودة</h1>
          <p className="text-[var(--text-muted)]">لم نجد الباقة المطلوبة.</p>
          <Link
            href="/pricing"
            className="inline-block px-5 py-2.5 rounded-xl bg-[var(--interactive)]/20 text-[var(--interactive-ink)] font-bold"
          >
            شوف الباقات
          </Link>
        </div>
      </main>
    );
  }

  const offer = result.offer;
  const selected = offer.prices.find((p) => p.period === period) ?? offer.prices[0] ?? null;
  const otherPeriod = selected ? offer.prices.find((p) => p.period !== selected.period) ?? null : null;
  const periodLabel = selected?.period === "monthly" ? "شهريًا" : "أسبوعيًا";
  const features = planFeatureLines(offer);

  const waBase = SITE_LINKS.whatsapp;
  const waMsg = `أهلاً، أريد الاشتراك في باقة ${offer.name} (${formatOfferPrice(selected?.price ?? null, offer.currency)}/${periodLabel}).`;
  const waHref = `${waBase}${waBase.includes("?") ? "&" : "?"}text=${encodeURIComponent(waMsg)}`;

  return (
    <main dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <div className="max-w-3xl mx-auto px-4 py-10">
        <Link href="/plans" className="text-sm text-[var(--text-muted)] hover:text-[var(--text)] mb-6 inline-block">
          ← اختيار الباقة
        </Link>
        <h1 className="text-3xl font-extrabold mb-2">طلب الاشتراك</h1>
        <p className="text-[var(--text-muted)] mb-8 leading-relaxed">
          الدفع تحويل يدوي (إنستا باي / فودافون كاش). بعد التحويل سجّل رقم العملية،
          والإدارة تراجع وتفعّل الاشتراك على حسابك.
        </p>

        <section className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-6 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-2xl font-extrabold">{offer.name}</h2>
            <span className="text-2xl font-extrabold text-[var(--interactive-ink)]">
              {formatOfferPrice(selected?.price ?? null, offer.currency)}
              <span className="text-sm text-[var(--text-muted)]">/{periodLabel}</span>
            </span>
          </div>

          {selected?.originalPrice != null && selected.originalPrice > selected.price && (
            <p className="text-sm text-[var(--text-muted)] mb-3">
              بدلًا من <s className="ltr-num">{selected.originalPrice.toFixed(2)} {offer.currency}</s>
              {selected.discountPercentage ? (
                <span className="mr-2 inline-block rounded-full bg-[var(--success-ink)]/15 px-2 py-0.5 text-[11px] font-bold text-[var(--success-ink)]">
                  وفّر {selected.discountPercentage.toFixed(0)}%
                </span>
              ) : null}
            </p>
          )}

          {otherPeriod && (
            <p className="text-sm text-[var(--text-muted)] mb-3">
              الفترة: <b>{periodLabel}</b> —{" "}
              <Link
                href={`/checkout/${key}?period=${otherPeriod.period}`}
                className="text-[var(--interactive-ink)] underline underline-offset-4"
              >
                حوّل إلى {otherPeriod.period === "monthly" ? "الشهري" : "الأسبوعي"} ({formatOfferPrice(otherPeriod.price, offer.currency)})
              </Link>
            </p>
          )}

          <ul className="space-y-2">
            {features.map((f) => (
              <li key={f} className="flex items-center gap-2 text-sm">
                <span className="text-[var(--success-ink)]">✓</span>
                <span className="text-[var(--text)]">{f}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-6 mb-6">
          <h2 className="text-xl font-extrabold mb-3">
            {settings.paymentsEnabled ? "طلب الاشتراك" : "تفعيل الاشتراك"}
          </h2>
          <p className="text-sm text-[var(--text-muted)] mb-4 leading-relaxed">
            {settings.paymentsEnabled
              ? "اطلب الاشتراك، حوّل المبلغ على بيانات التحويل اللي هتظهرلك، واكتب مرجع الطلب في ملاحظة التحويل، وبعدها أكّد الدفع برقم العملية."
              : "الدفع الآلي موقوف حاليًا. تقدر تنشئ الطلب وتبعت التحويل، أو تكمّل مع الدعم داخل المنصة."}
          </p>
          <CheckoutRequestClient
            planKey={offer.key}
            period={selected?.period ?? "weekly"}
            isAuthenticated={isAuthenticated}
            paymentsEnabled={settings.paymentsEnabled}
            waHref={waHref}
            instructions={instructions}
          />
        </section>

        <footer className="text-center text-xs text-[var(--text-muted)] pt-6 border-t border-[var(--border-strong)]">
          Magiclly — دفع تحويل يدوي · المراجعة والتفعيل بيد الإدارة
        </footer>
      </div>
    </main>
  );
}
