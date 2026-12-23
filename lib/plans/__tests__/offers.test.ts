import { describe, expect, it } from "vitest";

import {
  buildPlanOffers,
  creditsOf,
  formatOfferPrice,
  planFeatureLines,
  planTagline,
  type PlanPriceRow,
  type SubscriptionPlanRow,
} from "@/lib/plans/offers";

/**
 * دمج الباقات — القاعدة هي مصدر السعر الوحيد.
 * السبب: كان في أسعار مكتوبة في الكود (25/50/100) وأسعار في القاعدة،
 * وصفحتين بيعرضوا رقمين مختلفين. الاختبارات دي بتمنع رجوع الرقم المكتوب:
 * لو مفيش صف سعر في القاعدة، الصفحة لازم تقول «—» مش تخترع رقم.
 */

const PLAN_FREE: SubscriptionPlanRow = {
  plan_key: "free",
  name: "Free",
  display_name_ar: "المجانية",
  currency: "EGP",
  uploads_daily: 5,
  max_file_size_mb: 20,
  file_types: ["pdf", "image"],
  video_audio_exclusive: false,
  trial_days: 0,
  is_popular: false,
};

const PLAN_PRO: SubscriptionPlanRow = {
  plan_key: "pro",
  name: "Pro",
  display_name_ar: "الطالب المتميز",
  currency: "EGP",
  uploads_daily: 30,
  max_file_size_mb: 150,
  file_types: ["pdf", "text", "image"],
  video_audio_exclusive: false,
  trial_days: 0,
  is_popular: true,
};

const PRICES: PlanPriceRow[] = [
  { plan_key: "pro", period: "weekly", price: "50.00", credits: 250, duration_days: 7 },
  { plan_key: "pro", period: "monthly", price: 199, credits: "1000", duration_days: 30 },
];

describe("buildPlanOffers — السعر من القاعدة", () => {
  it("بيستخدم أسعار plan_prices (ويحوّل النصوص لأرقام)", () => {
    const [offer] = buildPlanOffers([PLAN_PRO], PRICES);
    expect(offer.key).toBe("pro");
    expect(offer.prices).toHaveLength(2);
    expect(offer.prices[0]).toMatchObject({ period: "weekly", price: 50, credits: 250, durationDays: 7 });
    expect(offer.prices[1]).toMatchObject({ period: "monthly", price: 199, credits: 1000, durationDays: 30 });
    expect(offer.isFree).toBe(false);
  });

  it("خطة من غير صف سعر ولا سعر شهري ⇒ مفيش سعر مخترع (prices فاضية)", () => {
    const [offer] = buildPlanOffers([PLAN_PRO], []);
    expect(offer.prices).toHaveLength(0);
    expect(offer.isFree).toBe(true); // مفيش سعر = مش باقة مدفوعة معلنة
  });

  it("fallback لسعر subscription_plans.price_monthly لما مفيش صف فترة", () => {
    const [offer] = buildPlanOffers([{ ...PLAN_PRO, price_monthly: 149, credits_monthly: 800 }], []);
    expect(offer.prices).toHaveLength(1);
    expect(offer.prices[0]).toMatchObject({ period: "monthly", price: 149, credits: 800, durationDays: 30 });
    expect(offer.isFree).toBe(false);
  });

  it("الباقة المجانية بتيجي الأول في الترتيب", () => {
    const offers = buildPlanOffers([PLAN_PRO, PLAN_FREE], PRICES);
    expect(offers.map((o) => o.key)).toEqual(["free", "pro"]);
    expect(offers[0].isFree).toBe(true);
  });

  it("بيتجاهل الصفوف غير الصالحة (سعر مش رقم / فترة غريبة / خطة مش نشطة)", () => {
    const offers = buildPlanOffers(
      [PLAN_PRO, { ...PLAN_FREE, is_active: false }],
      [
        { plan_key: "pro", period: "yearly", price: 500 },
        { plan_key: "pro", period: "weekly", price: "not-a-number" },
      ],
    );
    expect(offers).toHaveLength(1);
    expect(offers[0].prices).toHaveLength(0);
  });

  it("الحدود بتتقرأ من أعمدة subscription_plans", () => {
    const [offer] = buildPlanOffers([PLAN_PRO], PRICES);
    expect(offer.uploadsDaily).toBe(30);
    expect(offer.maxFileSizeMb).toBe(150);
    expect(offer.fileTypes).toEqual(["pdf", "text", "image"]);
    expect(offer.videoAudio).toBe(false);
    expect(offer.isPopular).toBe(true);
  });

  it("نافذة الرسايل بتيجي من نفس دالة السيرفر (مش رقم مكتوب في الصفحة)", () => {
    const offers = buildPlanOffers(
      [PLAN_FREE, PLAN_PRO, { ...PLAN_PRO, plan_key: "ultra" }, { ...PLAN_PRO, plan_key: "basic" }],
      [],
    );
    const byKey = new Map(offers.map((o) => [o.key, o.messagesPer5h]));
    expect(byKey.get("free")).toBe(100);
    expect(byKey.get("basic")).toBe(150);
    expect(byKey.get("pro")).toBe(200);
    expect(byKey.get("ultra")).toBe(500);
  });
});

describe("سطور المزايا — أرقام بس", () => {
  it("بتبني سطور من الأرقام الحقيقية", () => {
    const [offer] = buildPlanOffers([PLAN_PRO], PRICES);
    const lines = planFeatureLines(offer);
    expect(lines).toContain("200 رسالة ذكية كل 5 ساعات");
    expect(lines).toContain("250 كريدت AI أسبوعيًا أو 1000 شهريًا");
    expect(lines).toContain("30 رفع ملفات/يوم · حتى 150 MB");
    expect(lines).toContain("بدون رفع فيديو/صوت");
  });

  it("مفيش سطر بيتولد من قيمة ناقصة", () => {
    const [offer] = buildPlanOffers([{ plan_key: "pro" }], []);
    const lines = planFeatureLines(offer);
    expect(lines).toEqual(["200 رسالة ذكية كل 5 ساعات", "بدون رفع فيديو/صوت"]);
  });

  it("رفع الفيديو بيظهر لما العمود مفعّل", () => {
    const [offer] = buildPlanOffers([{ ...PLAN_PRO, video_audio_exclusive: true }], PRICES);
    expect(planFeatureLines(offer)).toContain("رفع فيديو وصوت مسموح");
  });
});

describe("formatOfferPrice", () => {
  it("null ⇒ — (مفيش سعر مخترع)", () => {
    expect(formatOfferPrice(null, "EGP")).toBe("—");
  });
  it("0 ⇒ مجاني", () => {
    expect(formatOfferPrice(0, "EGP")).toBe("مجاني");
  });
  it("بيحط رقمين عشريين والعملة", () => {
    expect(formatOfferPrice(50, "EGP")).toBe("50.00 EGP");
  });
});

describe("نصوص مساعدة", () => {
  it("planTagline بيرجّع نص معروف أو سلسلة فاضية", () => {
    expect(planTagline("pro")).not.toBe("");
    expect(planTagline("unknown-plan")).toBe("");
  });
  it("creditsOf بيجمع الأسبوعي والشهري", () => {
    const [offer] = buildPlanOffers([PLAN_PRO], PRICES);
    expect(creditsOf(offer, "weekly")).toBe(250);
    expect(creditsOf(offer, "monthly")).toBe(1000);
  });
});
