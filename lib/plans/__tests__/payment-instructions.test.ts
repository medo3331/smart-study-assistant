import { describe, expect, it } from "vitest";

import {
  buildPaymentInstructions,
  PAYMENT_ENV_KEYS,
  PAYMENT_SETTING_KEYS,
} from "@/lib/plans/payment-instructions";

/**
 * بيانات التحويل — مستحيل رقم شخصي يتكتب في المستودع.
 * الاختبارات دي بتثبّت: القاعدة بتغلب البيئة، والبيئة fallback، ولو الاتنين
 * فاضيين بنقول «مفيش وجهة» بدل ما نخترع رقم.
 */
describe("buildPaymentInstructions", () => {
  it("فاضي خالص ⇒ مفيش وجهة ومفيش ملاحظة (مفيش رقم افتراضي)", () => {
    const result = buildPaymentInstructions({ settings: {}, env: {} });
    expect(result.hasDestination).toBe(false);
    expect(result.note).toBeNull();
    expect(result.methods.map((m) => m.value)).toEqual([null, null]);
    expect(result.methods.map((m) => m.id)).toEqual(["instapay", "vodafone_cash"]);
  });

  it("إعدادات القاعدة بتغلب متغيّر البيئة", () => {
    const result = buildPaymentInstructions({
      settings: { [PAYMENT_SETTING_KEYS.instapay]: "name@instapay" },
      env: { [PAYMENT_ENV_KEYS.instapay]: "env@instapay" },
    });
    expect(result.methods[0].value).toBe("name@instapay");
    expect(result.hasDestination).toBe(true);
  });

  it("البيئة بتستخدم كـfallback لما القاعدة فاضية", () => {
    const result = buildPaymentInstructions({
      settings: { [PAYMENT_SETTING_KEYS.instapay]: "   " },
      env: { [PAYMENT_ENV_KEYS.instapay]: "01000000000" },
    });
    expect(result.methods[0].value).toBe("01000000000");
    expect(result.hasDestination).toBe(true);
  });

  it("بيشيل محارف التحكم والمسافات الزايدة", () => {
    const result = buildPaymentInstructions({
      settings: { [PAYMENT_SETTING_KEYS.vodafoneCash]: "  0100\n000\t0000  " },
    });
    expect(result.methods[1].value).toBe("0100 000 0000");
  });

  it("الملاحظة: المفتاح الجديد الأول، والمفتاح القديم (نص حر) آخر بديل", () => {
    const withNew = buildPaymentInstructions({
      settings: {
        [PAYMENT_SETTING_KEYS.note]: "باسم محمد",
        [PAYMENT_SETTING_KEYS.legacy]: "قديم",
      },
    });
    expect(withNew.note).toBe("باسم محمد");

    const withLegacy = buildPaymentInstructions({
      settings: { [PAYMENT_SETTING_KEYS.legacy]: "فودافون كاش: 01xxxxxxxxx — باسم xxx" },
    });
    expect(withLegacy.note).toBe("فودافون كاش: 01xxxxxxxxx — باسم xxx");
    // المفتاح القديم ملاحظة بس — مش وجهة تحويل.
    expect(withLegacy.hasDestination).toBe(false);
  });

  it("بيحدّ الطول (ما ينفعش نص ضخم يوصل للصفحة)", () => {
    const longValue = "9".repeat(500);
    const result = buildPaymentInstructions({
      settings: { [PAYMENT_SETTING_KEYS.instapay]: longValue },
    });
    expect(result.methods[0].value).toHaveLength(120);
  });

  it("قيم مش نص بتتجاهل", () => {
    const result = buildPaymentInstructions({
      settings: { [PAYMENT_SETTING_KEYS.instapay]: 12345 as unknown as string },
    });
    expect(result.methods[0].value).toBeNull();
  });

  it("null settings/env ما بيكسرش", () => {
    const result = buildPaymentInstructions({ settings: null, env: null });
    expect(result.hasDestination).toBe(false);
  });
});
