// tests/agent-fence-filter.test.ts
//
// ⚡ فلتر إخفاء الأسوار أثناء البث — كتل magic-action وmermaid لازم
//    ما تظهرش للطالب أثناء وصول الدلتا. النص النهائي يجي في حدث done.
//
// ملاحظة: الفلتر بيمسك آخر ≤3 حروف في البافر احتياطًا (السور ممكن ينقسم
// بين chunkين) — فالنص المرئي بيأخر 3 حروف عن المدخل. ده مقصود:
// حدث done بيجيب النص الكامل النهائي.

import { describe, it, expect } from "vitest";
import { createStreamFenceFilter } from "@/lib/agent/fence-filter";

describe("createStreamFenceFilter", () => {
  it("يمرر النص العادي زي ما هو (بأقصى تأخير 3 حروف)", () => {
    const f = createStreamFenceFilter();
    const full = "سلام عليكم، إزيك؟";
    const out = f(full);
    expect(full.startsWith(out)).toBe(true);
    expect(full.length - out.length).toBeLessThanOrEqual(3);
  });

  it("يخفي كتلة magic-action كاملة داخل دلتا واحدة", () => {
    const f = createStreamFenceFilter();
    const out = f("جهزتلك مخطط 👇\n```magic-action\n{\"tool\":\"diagram\"}\n```\nوبرضو جاهز");
    expect(out).not.toContain("magic-action");
    expect(out).toContain("جهزتلك مخطط 👇");
    expect(out).toContain("وبرضو");
  });

  it("يخفي السور المقسوم بين chunkين (بداية ونهاية في دلتا مختلفة)", () => {
    const f = createStreamFenceFilter();
    const chunks = ["سأعمل لك اختبار.\n", "``", "`magic-action\n{", '"tool":"quiz"}', "\n``", "`\nتم الانتهاء من كل حاجة!"];
    const out = chunks.map((c) => f(c)).join("");
    expect(out).not.toContain("magic-action");
    expect(out).not.toContain('"tool"');
    expect(out).toContain("سأعمل لك اختبار.");
    expect(out).toContain("تم الانتهاء");
  });

  it("يخفي أكثر من سور في نفس البث (mermaid ثم magic-action)", () => {
    const f = createStreamFenceFilter();
    const chunks = [
      "خريطة ذهنية:\n```mermaid\nmindmap\n  رياضيات\n```\n",
      "ودلوقتي اختبار\n```magic-action\n{\"tool\":\"quiz\"}\n```\nخلصنا خلاص كده حلو 🎉",
    ];
    const out = chunks.map((c) => f(c)).join("");
    expect(out).toContain("خريطة ذهنية:");
    expect(out).toContain("خلصنا خلاص");
    expect(out).not.toContain("mindmap");
    expect(out).not.toContain("magic-action");
  });

  it("السور المفتوح بدون إغلاق يخفي ما بعده", () => {
    const f = createStreamFenceFilter();
    const out = f("بداية\n```magic-action\n{\"tool\":\"image\"}") + f(" تكملة جوه السور");
    expect(out).toBe("بداية\n");
    expect(out).not.toContain('"tool"');
  });

  it("دلتا واحدة فيها نص + سور + نص بعد الإغلاق", () => {
    const f = createStreamFenceFilter();
    const out = f("قبل ```magic-action\nx\n``` وبعد الإغلاق كمّل");
    expect(out).not.toContain("magic-action");
    expect(out).toContain("قبل");
    expect(out).toContain("وبعد الإغلاق");
  });

  it("على أجزاء صغيرة جدًا (حرف حرف) مفيش سور يتسرب", () => {
    const f = createStreamFenceFilter();
    const full = "أول السطر ```magic-action{\"a\":1}``` آخر السطر كمان طويل";
    let visible = "";
    for (const ch of full) visible += f(ch);
    // المطلوب: المرئي = النص الكامل بدون السور (بأقصى تأخير 3 حروف)
    const expected = full.replace(/```[^`]*```/g, "");
    expect(expected.startsWith(visible)).toBe(true);
    expect(expected.length - visible.length).toBeLessThanOrEqual(3);
    expect(visible).not.toContain("magic-action");
  });
});
