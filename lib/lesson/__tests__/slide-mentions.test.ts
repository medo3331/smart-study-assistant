import { describe, expect, it } from "vitest";
import { collectSlideNumbers, splitSlideMentions } from "../slide-mentions";

describe("splitSlideMentions", () => {
  it("الصيغة الثابتة 【شريحة N】 — مقطع شريحة واحد محاط بنص", () => {
    const segs = splitSlideMentions("التحكم بالتغذية الراجعة 【شريحة 3】 مهم للاستقرار.");
    expect(segs).toHaveLength(3);
    expect(segs[0]).toEqual({ kind: "text", text: "التحكم بالتغذية الراجعة " });
    expect(segs[1]).toMatchObject({ kind: "slide", number: 3 });
    expect(segs[2]).toEqual({ kind: "text", text: " مهم للاستقرار." });
  });

  it("«شريحة N» و«صفحة N» و«slide N» — كل الصيغ الشائعة", () => {
    expect(splitSlideMentions("شريحة 5")).toEqual([
      { kind: "slide", number: 5, match: "شريحة 5" },
    ]);
    expect(splitSlideMentions("انظر صفحة 12")).toEqual([
      { kind: "text", text: "انظر" },
      { kind: "slide", number: 12, match: " صفحة 12" },
    ]);
    expect(splitSlideMentions("see slide 7 for details")).toEqual([
      { kind: "text", text: "see" },
      { kind: "slide", number: 7, match: " slide 7 " },
      { kind: "text", text: "for details" },
    ]);
  });

  it("«الشريحة N» بأل التعريف", () => {
    const segs = splitSlideMentions("الشريحة 2 بتشرح الأساس");
    expect(segs[0]).toMatchObject({ kind: "slide", number: 2 });
  });

  it("نص بدون ذكر شرائح — مقطع نصي واحد", () => {
    expect(splitSlideMentions("لا يوجد مراجع هنا")).toEqual([
      { kind: "text", text: "لا يوجد مراجع هنا" },
    ]);
    expect(splitSlideMentions("")).toEqual([]);
  });

  it("عدة شرائح في نفس النص — كلها تتقص بالترتيب", () => {
    const segs = splitSlideMentions("قارن 【شريحة 2】 بـ【شريحة 4】 للفروق");
    const slides = segs.filter((s) => s.kind === "slide");
    expect(slides.map((s) => (s as { number: number }).number)).toEqual([2, 4]);
  });

  it("الأرقام داخل كلمات أخرى ما تتقصش (لا شريحة/صفحة قبلها)", () => {
    expect(collectSlideNumbers("العنوان 2023 والسنة 1999")).toEqual([]);
  });
});

describe("collectSlideNumbers", () => {
  it("فريدة بترتيب الظهور", () => {
    expect(collectSlideNumbers("【شريحة 4】 ثم شريحة 4 تاني ثم صفحة 2")).toEqual([4, 2]);
  });

  it("فاضية لما مفيش ذكر", () => {
    expect(collectSlideNumbers("رد عادي بدون مراجع")).toEqual([]);
  });
});
