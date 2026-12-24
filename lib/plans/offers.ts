/**
 * عروض الباقات — مصدر واحد للأسعار والحدود اللي بتتعرض في /pricing و/plans
 * و/checkout.
 *
 * ═══ القاعدة ═══
 * ١) **السعر والكريدت من القاعدة فقط** (`plan_prices` هي المصدر للفترات،
 *    و`subscription_plans.price_monthly` fallback لخطة مالهاش صف فترة).
 *    ممنوع رقم سعر مكتوب في كود عرض: كان في `PLAN_PRICES` مكتوب 25/50/100
 *    و`/pricing` مكتوب فيها نفس الأرقام — أي تغيير في القاعدة كان بيخلي
 *    صفحة تقول رقم والكاشير يقول رقم تاني.
 * ٢) **الحدود اللي الكود بيطبّقها فعلاً**: نافذة الرسايل من
 *    `chatRollingLimitForTier` (نفس الدالة اللي السيرفر بيحاسب بيها)،
 *    والباقي من أعمدة `subscription_plans` (رفع/حجم/فيديو/تجربة).
 * ٣) **ممنوع نص تسويقي بدون رقم** — عمود `features` في القاعدة لسه فيه
 *    جمل زي «رسائل غير محدودة عمليًا» من backfill قديم، فمش بيتعرض.
 *    المزايا بتتولّد من الأرقام اللي فوق بس.
 * ٤) فشل القراءة أو صفر باقات نشطة ⇒ خطأ صريح (PlansUnavailable)،
 *    مش أسعار قديمة مقنّعة.
 *
 * الدوال النقية (buildPlanOffers / planFeatureLines / formatOfferPrice)
 * منفصلة عن قراءة Supabase عشان تتختبر من غير قاعدة.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { chatRollingLimitForTier } from "@/lib/ai/chat-usage";

export type PlanPeriod = "weekly" | "monthly";
export const PLAN_PERIODS: readonly PlanPeriod[] = ["weekly", "monthly"] as const;

export const PLAN_PERIOD_LABEL: Record<PlanPeriod, string> = {
  weekly: "أسبوعيًا",
  monthly: "شهريًا",
};

/** صف `plan_prices` كما بيوصل من Supabase (الأرقام ممكن ترجع نص). */
export type PlanPriceRow = {
  plan_key: string;
  period: string;
  price: number | string;
  credits?: number | string | null;
  original_price?: number | string | null;
  discount_percentage?: number | string | null;
  duration_days?: number | string | null;
};

/** صف `subscription_plans` (الأعمدة اللي بتتعرض بس). */
export type SubscriptionPlanRow = {
  plan_key: string;
  name?: string | null;
  display_name_ar?: string | null;
  currency?: string | null;
  price_monthly?: number | string | null;
  credits_monthly?: number | string | null;
  uploads_daily?: number | string | null;
  max_file_size_mb?: number | string | null;
  file_types?: string[] | null;
  video_audio_exclusive?: boolean | null;
  trial_days?: number | string | null;
  is_popular?: boolean | null;
  is_active?: boolean | null;
};

export type PlanPriceOffer = {
  period: PlanPeriod;
  price: number;
  credits: number | null;
  originalPrice: number | null;
  discountPercentage: number | null;
  durationDays: number;
};

export type PlanOffer = {
  key: string;
  name: string;
  currency: string;
  isFree: boolean;
  isPopular: boolean;
  /** الفترات الموجودة فعلاً في القاعدة — مش كل خطة عندها الاتنين. */
  prices: PlanPriceOffer[];
  messagesPer5h: number;
  uploadsDaily: number | null;
  maxFileSizeMb: number | null;
  fileTypes: string[];
  videoAudio: boolean;
  trialDays: number | null;
};

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function isPeriod(value: unknown): value is PlanPeriod {
  return value === "weekly" || value === "monthly";
}

/**
 * نص مقروء للسعر — بيستخدم في كل الصفحات، ومابيخترعش رقم:
 * مفيش سعر ⇒ "—" (والـ CTA بيتصرّف لوحده).
 */
export function formatOfferPrice(price: number | null, currency: string): string {
  if (price === null) return "—";
  if (price === 0) return "مجاني";
  return `${price.toFixed(2)} ${currency}`;
}

/**
 * سطور المزايا — كل سطر وراه رقم مطبَّق فعلاً.
 * مفيش سطر بيتولد من غير قيمة: عمود فاضي بيتشال بدل ما يتكتب "—".
 */
export function planFeatureLines(offer: PlanOffer): string[] {
  const lines: string[] = [];
  lines.push(`${offer.messagesPer5h} رسالة ذكية كل 5 ساعات`);

  const weekly = offer.prices.find((p) => p.period === "weekly") ?? null;
  const monthly = offer.prices.find((p) => p.period === "monthly") ?? null;
  if (weekly?.credits != null && monthly?.credits != null) {
    lines.push(`${weekly.credits} كريدت AI أسبوعيًا أو ${monthly.credits} شهريًا`);
  } else if (weekly?.credits != null) {
    lines.push(`${weekly.credits} كريدت AI أسبوعيًا`);
  } else if (monthly?.credits != null) {
    lines.push(`${monthly.credits} كريدت AI شهريًا`);
  }

  if (offer.uploadsDaily !== null) {
    lines.push(
      offer.maxFileSizeMb !== null
        ? `${offer.uploadsDaily} رفع ملفات/يوم · حتى ${offer.maxFileSizeMb} MB`
        : `${offer.uploadsDaily} رفع ملفات/يوم`,
    );
  } else if (offer.maxFileSizeMb !== null) {
    lines.push(`حد أقصى للملف ${offer.maxFileSizeMb} MB`);
  }

  lines.push(offer.videoAudio ? "رفع فيديو وصوت مسموح" : "بدون رفع فيديو/صوت");

  if (offer.fileTypes.length > 0) {
    lines.push(`أنواع الملفات: ${offer.fileTypes.join(", ")}`);
  }
  if (offer.trialDays !== null && offer.trialDays > 0) {
    lines.push(`تجربة مجانية ${offer.trialDays} يوم`);
  }
  return lines;
}

/** كريدت فترة معيّنة — null لو مفيش صف للفترة دي. */
export function creditsOf(offer: PlanOffer, period: PlanPeriod): number | null {
  return offer.prices.find((p) => p.period === period)?.credits ?? null;
}

/** الفترة الافتراضية للعرض: الأسبوعية لو موجودة، وإلا الشهرية. */
export function defaultPeriod(offer: PlanOffer): PlanPeriod | null {
  return offer.prices.find((p) => p.period === "weekly")?.period ?? offer.prices[0]?.period ?? null;
}

/**
 * دمج الصفوف في عروض — نقي.
 * الترتيب: المجاني الأول، وبعده بالترتيب اللي جاي من القاعدة (plan_key)،
 * عشان يفضل ثابت في كل الصفحات.
 */
export function buildPlanOffers(
  plans: readonly SubscriptionPlanRow[],
  prices: readonly PlanPriceRow[],
): PlanOffer[] {
  const byPlan = new Map<string, PlanPriceOffer[]>();

  for (const row of prices) {
    if (!row || typeof row.plan_key !== "string" || !isPeriod(row.period)) continue;
    const price = toNumber(row.price);
    if (price === null || price < 0) continue;
    const offer: PlanPriceOffer = {
      period: row.period,
      price,
      credits: toNumber(row.credits),
      originalPrice: toNumber(row.original_price),
      discountPercentage: toNumber(row.discount_percentage),
      durationDays: toNumber(row.duration_days) ?? (row.period === "monthly" ? 30 : 7),
    };
    const list = byPlan.get(row.plan_key) ?? [];
    list.push(offer);
    byPlan.set(row.plan_key, list);
  }

  const offers: PlanOffer[] = [];
  for (const plan of plans) {
    if (!plan || typeof plan.plan_key !== "string" || !plan.plan_key) continue;
    if (plan.is_active === false) continue;

    const planPrices = (byPlan.get(plan.plan_key) ?? []).sort(
      (a, b) => PLAN_PERIODS.indexOf(a.period) - PLAN_PERIODS.indexOf(b.period),
    );

    // خطة مالهاش صف فترة لكن ليها سعر شهري في subscription_plans: نستخدمه
    // كفترة شهرية واحدة — القيمة من القاعدة برضه، مش من الكود.
    if (planPrices.length === 0) {
      const monthlyFallback = toNumber(plan.price_monthly);
      if (monthlyFallback !== null && monthlyFallback >= 0) {
        planPrices.push({
          period: "monthly",
          price: monthlyFallback,
          credits: toNumber(plan.credits_monthly),
          originalPrice: toNumber((plan as { original_price?: unknown }).original_price),
          discountPercentage: toNumber((plan as { discount_percentage?: unknown }).discount_percentage),
          durationDays: 30,
        });
      }
    }

    const isFree = planPrices.every((p) => p.price === 0) || planPrices.length === 0;

    offers.push({
      key: plan.plan_key,
      name: (plan.display_name_ar || plan.name || plan.plan_key).trim(),
      currency: (plan.currency || "EGP").trim() || "EGP",
      isFree,
      isPopular: plan.is_popular === true,
      prices: planPrices,
      messagesPer5h: chatRollingLimitForTier(plan.plan_key),
      uploadsDaily: toNumber(plan.uploads_daily),
      maxFileSizeMb: toNumber(plan.max_file_size_mb),
      fileTypes: Array.isArray(plan.file_types) ? plan.file_types.filter((t) => typeof t === "string") : [],
      videoAudio: plan.video_audio_exclusive === true,
      trialDays: toNumber(plan.trial_days),
    });
  }

  return offers.sort((a, b) => {
    if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
    return a.key.localeCompare(b.key);
  });
}

/** سطر تعريفي قصير لكل خطة — نص واحد في مكان واحد (مش بيانات سعر). */
const PLAN_TAGLINES: Record<string, string> = {
  free: "كل حاجة تشتغل بيها من غير ما تدفع — بحدود زمنية واضحة.",
  basic: "خطوة خفيفة فوق المجانية — للمستخدم اللي محتاج حدود أكبر شوية.",
  pro: "للمذاكرة اليومية والتحضير للاختبارات — حدود أعلى.",
  ultra: "أعلى حدود المنصة — للطالب اللي بيستخدمها طول اليوم.",
};

export function planTagline(key: string): string {
  return PLAN_TAGLINES[key] ?? "";
}

export type PlanOffersResult =
  | { ok: true; offers: PlanOffer[] }
  | { ok: false; reason: "read_failed" | "empty" };

/** القراءة من القاعدة — المصدر الوحيد للأسعار. */
export async function loadPlanOffers(supabase: SupabaseClient): Promise<PlanOffersResult> {
  const [plansRes, pricesRes] = await Promise.all([
    supabase
      .from("subscription_plans")
      .select(
        "plan_key, name, display_name_ar, currency, price_monthly, credits_monthly, uploads_daily, max_file_size_mb, file_types, video_audio_exclusive, trial_days, is_popular, is_active",
      )
      .eq("is_active", true)
      .order("plan_key", { ascending: true }),
    supabase
      .from("plan_prices")
      .select("plan_key, period, price, credits, original_price, discount_percentage, duration_days")
      .eq("is_active", true),
  ]);

  if (plansRes.error || pricesRes.error) return { ok: false, reason: "read_failed" };

  const plans = (Array.isArray(plansRes.data) ? plansRes.data : []) as SubscriptionPlanRow[];
  if (plans.length === 0) return { ok: false, reason: "empty" };

  const prices = (Array.isArray(pricesRes.data) ? pricesRes.data : []) as PlanPriceRow[];
  return { ok: true, offers: buildPlanOffers(plans, prices) };
}

/** خطة واحدة بالـ key — بتستخدمها صفحة /checkout/[plan]. */
export async function loadPlanOffer(
  supabase: SupabaseClient,
  planKey: string,
): Promise<{ ok: true; offer: PlanOffer } | { ok: false; reason: "read_failed" | "not_found" }> {
  const result = await loadPlanOffers(supabase);
  if (!result.ok) return { ok: false, reason: result.reason === "empty" ? "not_found" : "read_failed" };
  const offer = result.offers.find((o) => o.key === planKey);
  return offer ? { ok: true, offer } : { ok: false, reason: "not_found" };
}
