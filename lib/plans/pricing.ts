// أسعار الباقات بالجنيه المصري (EGP) — الباقات المدفوعة **أسبوعية** (موافقة صاحب المنتج).
// مطابقة لصفوف subscription_plans في الإنتاج (الأعمدة price_monthly/credits_monthly
// تُفسَّر كقيمة الفترة: أسبوع للمدفوعة، شهر لـ free).
// مصدر الحقيقة للسعر الفعلي هو قاعدة البيانات — هذا الملف للعرض فقط.
export const PLAN_PRICES: Record<string, { monthly: number | null; currency: string; label?: string; per: "week" | "month" }> = {
  free: { monthly: 0, currency: "EGP", label: "مجاني", per: "month" },
  basic: { monthly: 25, currency: "EGP", per: "week" },
  pro: { monthly: 50, currency: "EGP", per: "week" },
  ultra: { monthly: 100, currency: "EGP", per: "week" },
};

export function formatPlanPrice(planKey: string): string {
  const p = PLAN_PRICES[planKey];
  if (!p) return "—";
  if (p.label) return p.label;
  if (p.monthly === null) return "—";
  const unit = p.per === "week" ? "أسبوع" : "شهر";
  return `${p.monthly.toFixed(2)} ${p.currency}/${unit}`;
}
