// tests/phase10-mastery-band-counters.test.ts
//
// Phase 10 (S5) — عدادات نطاق الإتقان في recordAdaptiveOutcome:
//   1. رسالة بمجال محسوم + weakness مطابقة ⇒ masteryBand يُمرَّر ويُحصى.
//   2. بلا مطابقة ⇒ الحقل الاختياري غائب (null).
//   3. القيم محصورة regex العدادات المثبت سلفًا (/^[a-z_-]{1,20}$/).
//   4. عقد المصدر: الراوث يمرر masteryBand في مسار المسجّل حصرًا — الزائر
//      بلا مصدر ضعف ⇒ بلا حقل، ولا evidenceType في أي نداء (تجميعان منفصلان).

import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { masteryBandForMessage } from "@/lib/magicly-ai";
import { recordAdaptiveOutcome, getAdaptiveStats, resetUnderstandingStats } from "@/lib/ai/understanding";
import { SKILL_MASTERY_BANDS, type SkillBand } from "@/lib/ai/skill-mastery";
import type { WeaknessSignal } from "@/lib/ai/teaching-domains";

const root = join(__dirname, "..");
const route = readFileSync(join(root, "app", "api", "unified-ai", "route.ts"), "utf8");

function weakness(topic: string, mastery: number | null): WeaknessSignal {
  return { topic, mastery, updatedAt: new Date().toISOString() };
}

/* -------------------------------------------------------------------------- */
/* masteryBandForMessage — الربط المحافظ نفسه (topicLinkedToMessage)           */
/* -------------------------------------------------------------------------- */

describe("masteryBandForMessage (Phase 10 S5)", () => {
  it("رسالة عن موضوع الضعف ⇒ النطاق من إتقانه (0-1 نسبة القاعدة)", () => {
    const ws = [weakness("المشتقات", 0.3)];
    expect(masteryBandForMessage("اشرح لي المشتقات خطوة بخطوة", ws)).toBe("basics");
  });

  it("حدود النطاقات المثبتة: <50 basics، <60 weak، <75 reinforce، ≥75 challenge", () => {
    const b = SKILL_MASTERY_BANDS;
    const cases: Array<[number, SkillBand]> = [
      [b.basicsBelow - 1, "basics"],
      [b.weakBelow - 1, "weak"],
      [b.reinforceBelow - 1, "reinforce"],
      [95, "challenge"],
    ];
    for (const [percent, band] of cases) {
      expect(masteryBandForMessage("سؤال عن المشتقات", [weakness("المشتقات", percent / 100)])).toBe(band);
    }
  });

  it("نسبة 0-100 تقبل احتياطًا (نفس masteryPercent)", () => {
    expect(masteryBandForMessage("سؤال عن المشتقات", [weakness("المشتقات", 55)])).toBe("weak");
  });

  it("بلا مطابقة بين الضعف والرسالة ⇒ null (الشك ⇒ لا عدّ)", () => {
    const ws = [weakness("Subnetting", 0.3)];
    expect(masteryBandForMessage("اشرح لي المشتقات", ws)).toBeNull();
    expect(masteryBandForMessage("اشرح لي المشتقات", [])).toBeNull();
  });

  it("ضعف بلا إتقان رقمي لا يُعتمد أبدًا ⇒ null (نفس قاعدة buildLevelDirective)", () => {
    expect(masteryBandForMessage("سؤال عن المشتقات", [weakness("المشتقات", null)])).toBeNull();
  });

  it("أول ضعف مرتبط يفوز (الترتيب الزمني: الأحدث أولًا كما تُجلب من user_weaknesses)", () => {
    const ws = [weakness("المشتقات", 0.3), weakness("التكامل", 0.9)];
    expect(masteryBandForMessage("اشرح التكامل والمشتقات", ws)).toBe("basics");
  });

  it("القيم دائمًا معرفات محصورة بـ regex العدادات", () => {
    const inputs = [
      [weakness("المشتقات", 0.3)],
      [weakness("المشتقات", 0.55)],
      [weakness("المشتقات", 0.7)],
      [weakness("المشتقات", 0.9)],
      [weakness("Subnetting", 0.9)],
      [weakness("المشتقات", null)],
      [],
    ];
    for (const ws of inputs) {
      const band = masteryBandForMessage("اشرح المشتقات", ws);
      if (band === null) continue;
      expect(band).toMatch(/^[a-z_-]{1,20}$/);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* العدّاد الفعلي recordAdaptiveOutcome — regex موجود سلفًا يبقى حارسًا         */
/* -------------------------------------------------------------------------- */

describe("recordAdaptiveOutcome masteryBand counts (regex guard)", () => {
  it("نطاق صالح يُحصى — قيمة غير محصورة تُتجاهل صمتًا", () => {
    resetUnderstandingStats();
    recordAdaptiveOutcome({ domain: null, domainSource: "none", levelDirective: false, feedbackDirective: false, masteryBand: "basics" });
    recordAdaptiveOutcome({ domain: null, domainSource: "none", levelDirective: false, feedbackDirective: false, masteryBand: "ضعيف جدًا في المشتقات!!!" });
    const stats = getAdaptiveStats();
    expect(stats.masteryBandCounts).toEqual({ basics: 1 });
  });
});

/* -------------------------------------------------------------------------- */
/* عقد المصدر — التموير في unified-ai route                                    */
/* -------------------------------------------------------------------------- */

describe("masteryBand في unified-ai route (عقد مصدر)", () => {
  it("مسار المسجّل يمرر masteryBand من masteryBandForMessage", () => {
    expect(route).toContain("masteryBandForMessage(prompt, weaknesses)");
    expect(route).toContain("buildAdaptiveDirectives,");
    expect(route).toContain("masteryBandForMessage,");
  });

  it("الزائر بلا masteryBand — بلا مصدر ضعف (الحقل الاختياري غائب)", () => {
    // نداء الزائر لا يحوي masteryBand إطلاقًا.
    const guestStart = route.indexOf("const guestDomainRes");
    const callStart = route.indexOf("recordAdaptiveOutcome", guestStart);
    const guestCall = route.slice(callStart, route.indexOf("});", callStart) + 3);
    expect(guestCall).toContain("recordAdaptiveOutcome");
    expect(guestCall).toContain("guestDomainRes.source");
    expect(guestCall).not.toContain("masteryBand");
  });

  it("لا evidenceType في الراوث — عدادات رسائل لا أحداث أدلة", () => {
    expect(route).not.toMatch(/evidenceType\s*:/);
  });
});
