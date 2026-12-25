/**
 * 🛡️ اختبار حماية من تآكل الترميز — يمنع تكرار الكارثة اللي حصلت مرتين
 * (نصوص MODE_GUIDE / STYLE_GUIDE / toolFacts اتبدّلت لمسافات فاضية بصمت،
 * فعطّلت طبقتي وضع الرد وأسلوب التعلّم في كل الشات).
 *
 * العقد: كل نص توجيه مُصدَّر لازم يحتوي حروفًا عربية فعلًا — مش whitespace
 * ولا ASCII بس. لو اختبار فشل، معناه ملف اتبوظ في commit/merge.
 */

import { describe, it, expect } from "vitest";
import { MAGICLY_MODES, MODE_GUIDE, STYLE_GUIDE } from "../magicly-ai";

const ARABIC_RE = /[\u0600-\u06FF]/;

describe("درع الترميز — نصوص التوجيه العربية سليمة", () => {
  it("✅ STYLE_GUIDE: كل أسلوب تعلّم له نص عربي حقيقي", () => {
    for (const style of Object.keys(STYLE_GUIDE) as Array<keyof typeof STYLE_GUIDE>) {
      expect(STYLE_GUIDE[style], `STYLE_GUIDE.${style} فضّي — تآكل ترميز`).toMatch(ARABIC_RE);
      expect(STYLE_GUIDE[style].length).toBeGreaterThan(10);
    }
  });

  it("✅ MODE_GUIDE: كل وضع رد له نص عربي حقيقي", () => {
    for (const mode of MAGICLY_MODES) {
      expect(MODE_GUIDE[mode], `MODE_GUIDE.${mode} فضّي — تآكل ترميز`).toMatch(ARABIC_RE);
      expect(MODE_GUIDE[mode].length).toBeGreaterThan(20);
    }
  });

  it("✅ MODE_GUIDE بيغطي كل الأوضاع بالظبط", () => {
    expect(Object.keys(MODE_GUIDE).sort()).toEqual([...MAGICLY_MODES].sort());
  });
});
