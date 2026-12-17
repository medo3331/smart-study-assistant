/**
 * 🧩 عقد التوليد المجزأ للسبورة — فصل فصل (2026-12-18)
 *
 * الفصل الواحد بيمر عبر parseWhiteboardLesson (درس بفصل واحد) — الاختبارات دي
 * بتقفل: الشكلين المقبولين، cue/quiz التالف بينساه، ومفيش فصل من غير مقاطع.
 */

import { describe, it, expect } from "vitest";
import {
  parseWhiteboardChapter,
  transcriptExcerptForChapter,
  planChaptersFromSlides,
} from "../chapters";

const validChapter = JSON.stringify({
  title: "دورة الدم الصغرى",
  source: "files",
  quiz: { question: "الدم غير المؤكسج رايح فين؟", options: ["الرئة", "القلب الأيسر"], answer: 0 },
  segments: [
    {
      narration: "لاحظ إن الدم غير المؤكسج بيمشي في الوريد الرئوي.",
      draws: [{ kind: "arrow", x1: 100, y1: 100, x2: 300, y2: 120, color: "blue", cue: "الوريد الرئوي" }],
    },
    {
      narration: "وبعدين بيوصله للرئة وياخد أوكسجين.",
      draws: [{ kind: "icon", icon: "lungs", x: 400, y: 150, w: 150, h: 150, label: "الرئة", cue: "الرئة" }],
    },
  ],
});

describe("parseWhiteboardChapter — فصل واحد عبر نفس محقق الدرس", () => {
  it("✅ فصل سليم كـ object مباشر ⇒ chapter صالح", () => {
    const res = parseWhiteboardChapter(validChapter, "دورة الدم");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.chapter.title).toBe("دورة الدم الصغرى");
      expect(res.chapter.segments).toHaveLength(2);
      expect(res.chapter.quiz?.answer).toBe(0);
    }
  });

  it("✅ الفصل جوه chapters (الموديل لاف الدرس كله) ⇒ بناخد الأول", () => {
    const res = parseWhiteboardChapter(JSON.stringify({ chapters: [JSON.parse(validChapter)] }), "دورة الدم");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.chapter.title).toBe("دورة الدم الصغرى");
  });

  it("🛡️ quiz تالف بينساه والفصل يعيش", () => {
    const bad = JSON.stringify({
      ...JSON.parse(validChapter),
      quiz: { question: "سؤال", options: ["واحد بس"], answer: 5 },
    });
    const res = parseWhiteboardChapter(bad, "دورة الدم");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.chapter.quiz).toBeUndefined();
  });

  it("⛔ فصل من غير مقاطع ⇒ رفض واضح (مش lesson فاضي)", () => {
    const empty = JSON.stringify({ title: "فاضي", segments: [] });
    const res = parseWhiteboardChapter(empty, "دورة الدم");
    expect(res.ok).toBe(false);
  });

  it("⛔ نص من غير JSON ⇒ رفض", () => {
    const res = parseWhiteboardChapter("أنا آسف، مش قادر", "دورة الدم");
    expect(res.ok).toBe(false);
  });
});

describe("transcriptExcerptForChapter — مقتطف يخص الفصل", () => {
  const transcript = Array.from({ length: 40 }, (_, i) => `جملة حشو رقم ${i} عن الفيزياء. `).join("") +
    "وهنا بنتكلم عن دورة الدم الصغرى بالتفصيل. " +
    Array.from({ length: 40 }, (_, i) => `تكملة حشو ${i}. `).join("");

  it("✅ بيلاقي كلمة العنوان في التفريغ ويرجّع السياق حواليها", () => {
    const excerpt = transcriptExcerptForChapter(transcript, "دورة الدم الصغرى");
    expect(excerpt).toContain("دورة الدم الصغرى");
    expect(excerpt.length).toBeLessThanOrEqual(650);
  });

  it("✅ عنوان مش موجود ⇒ فاضي (بدل ما نكرر التفريغ كله)", () => {
    expect(transcriptExcerptForChapter(transcript, "فصل غير موجود في التفريغ")).toBe("");
    expect(transcriptExcerptForChapter("", "أي عنوان")).toBe("");
  });
});

describe("planChaptersFromSlides — سلايد = فصل 1:1", () => {
  it("✅ بيقص عند MAX_CHAPTERS (8)", () => {
    const slides = Array.from({ length: 12 }, (_, i) => ({ title: `س${i}`, text: "نص", source: "files" as const }));
    const plan = planChaptersFromSlides(slides);
    expect(plan).toHaveLength(8);
    expect(plan[0].title).toBe("س0");
    expect(plan[7].title).toBe("س7");
  });
});
