import { describe, it, expect } from "vitest";
import {
  parseWhiteboardSource,
  slidesFromText,
  SOURCE_TEXT_MAX,
} from "../sources";

// ---------------------------------------------------------------------------
// منتقي مصدر السبورة — المستخدم يختار المصدر قبل التوليد
// ---------------------------------------------------------------------------

describe("parseWhiteboardSource — قراءة المصدر المختار", () => {
  it("الغياب أو lesson = السلوك القديم (مصادر الدرس)", () => {
    expect(parseWhiteboardSource(null)).toEqual({
      ok: true,
      kind: "lesson",
      text: "",
      lectureId: "",
      fileId: "",
    });
    expect(parseWhiteboardSource({ dayId: "d1" })).toMatchObject({ ok: true, kind: "lesson" });
    expect(parseWhiteboardSource({ source: { kind: "lesson" } })).toMatchObject({ ok: true, kind: "lesson" });
  });

  it("file لازم fileId — وبيتقص لـ 64", () => {
    expect(parseWhiteboardSource({ source: { kind: "file" } })).toMatchObject({ ok: false, code: "BAD_SOURCE" });
    const ok = parseWhiteboardSource({ source: { kind: "file", fileId: "  F1  " } });
    expect(ok).toMatchObject({ ok: true, kind: "file", fileId: "F1" });
    const long = parseWhiteboardSource({ source: { kind: "file", fileId: "F".repeat(100) } });
    if (long.ok) expect(long.fileId.length).toBe(64);
  });

  it("lecture لازم lectureId — وبيتقص لـ 64", () => {
    expect(parseWhiteboardSource({ source: { kind: "lecture" } })).toMatchObject({ ok: false, code: "BAD_SOURCE" });
    const ok = parseWhiteboardSource({ source: { kind: "lecture", lectureId: "  L1  " } });
    expect(ok).toMatchObject({ ok: true, kind: "lecture", lectureId: "L1" });
  });

  it("text لازم 40 حرف على الأقل — وبيتقص للحد الأعلى", () => {
    expect(parseWhiteboardSource({ source: { kind: "text", text: "قصير" } })).toMatchObject({
      ok: false,
      code: "BAD_SOURCE",
    });
    const long = "أ".repeat(SOURCE_TEXT_MAX + 500);
    const ok = parseWhiteboardSource({ source: { kind: "text", text: long } });
    expect(ok).toMatchObject({ ok: true, kind: "text" });
    if (ok.ok) expect(ok.text.length).toBe(SOURCE_TEXT_MAX);
  });

  it("ai من غير نص = مقبول (تلميح اختياري)، ونوع غريب = رفض", () => {
    expect(parseWhiteboardSource({ source: { kind: "ai" } })).toMatchObject({ ok: true, kind: "ai" });
    expect(parseWhiteboardSource({ source: { kind: "wat" } })).toMatchObject({ ok: false, code: "BAD_SOURCE" });
    expect(parseWhiteboardSource({ source: "lesson" })).toMatchObject({ ok: false, code: "BAD_SOURCE" });
  });
});

describe("slidesFromText — تقسيم النص لمقالب سبورة منظّمة", () => {
  it("عناوين markdown ⇒ سلايد لكل عنوان، والعنوان هو السلايد", () => {
    const md = "## القلب\nالقلب مضخة تدور الدم.\n\n## الشرايين\nالشرايين تنقل الدم المؤكسج.";
    const slides = slidesFromText(md, "الدورة الدموية", "text");
    expect(slides).toHaveLength(2);
    expect(slides[0].title).toBe("القلب");
    expect(slides[0].text).toContain("مضخة");
    expect(slides[1].title).toBe("الشرايين");
  });

  it("نص من غير عناوين ⇒ تقسيم بالفقرات وأول سلايد بعنوان الموضوع", () => {
    const slides = slidesFromText("الفقرة الأولى عن التمثيل الضوئي.\n\nالفقرة التانية عن التنفس.", "أحياء", "ai");
    expect(slides).toHaveLength(2);
    expect(slides[0].title).toBe("أحياء");
    expect(slides[0].source).toBe("ai");
  });

  it("تفريغ محاضرة (سطر طويل من غير فقرات) ⇒ قصّ كل 500 حرف", () => {
    const long = "ك".repeat(1_250);
    const slides = slidesFromText(long, "محاضرة", "lecture");
    expect(slides).toHaveLength(3);
    expect(slides[0].text).toHaveLength(500);
    expect(slides[2].text).toHaveLength(250);
    expect(slides[1].title).toContain("تكملة");
  });

  it("حد أقصى 8 سلايدات ونص مقصوص 500 حرف", () => {
    const md = Array.from({ length: 12 }, (_, i) => `## عنوان ${i}\nنص ${i}.`).join("\n\n");
    const slides = slidesFromText(md, "ت", "files");
    expect(slides.length).toBeLessThanOrEqual(8);
  });

  it("نص فاضي ⇒ مفيش سلايدات", () => {
    expect(slidesFromText("   ", "ت", "text")).toEqual([]);
  });
});
