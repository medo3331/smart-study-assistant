import { describe, expect, it } from "vitest";
import {
  buildChunkCitations,
  buildNotebookContext,
  buildNotebookSourcesWithCitations,
  chunkNotebookSources,
  estimateNotebookOperation,
  extractUsedCitationIndices,
  normalizeNotebookHistory,
  parseCitationSegments,
  parsePodcastScript,
  podcastScriptInstructions,
  podcastTtsChars,
} from "../notebook-core";

const source = (id: string, content: string) => ({ id, title: `ملف ${id}`, content });

describe("notebook core", () => {
  it("يحسب تكلفة البودكاست قبل التشغيل مع سقف الصوت", () => {
    const estimate = estimateNotebookOperation("podcast", [source("a", "x".repeat(20_000))]);
    expect(estimate.aiCredits).toBe(1);
    expect(estimate.ttsCredits).toBe(4);
    expect(estimate.totalCredits).toBe(5);
    expect(estimate.maxScriptChars).toBe(1500);
    expect(estimate.truncated).toBe(true);
  });

  it("يوزع شرائح السؤال على المصادر بدل إخفاء الملفات اللاحقة", () => {
    const result = chunkNotebookSources([
      source("a", "a".repeat(50_000)),
      source("b", "b".repeat(50_000)),
    ]);
    expect(result.chunks[0].sourceId).toBe("a");
    expect(result.chunks[1].sourceId).toBe("b");
    expect(result.chunks.some((chunk) => chunk.sourceId === "b")).toBe(true);
    expect(result.truncatedSources).toBe(2);
  });

  it("يبني سياقًا فيه كل المصادر ويبلغ عن الاقتطاع", () => {
    const result = buildNotebookContext([source("a", "a".repeat(9_000)), source("b", "b".repeat(9_000))], 1_000);
    expect(result.text).toContain("ملف a");
    expect(result.text).toContain("ملف b");
    expect(result.truncated).toBe(true);
    expect(result.truncatedTitles).toHaveLength(2);
  });

  it("يحلّل حوارًا مصريًا ويحد طول كل سطر", () => {
    const lines = parsePodcastScript(JSON.stringify([
      { speaker: "مذيع", text: "إيه اللي نتعلمه النهاردة؟" },
      { speaker: "د. سارة", text: "هنشرح الفكرة بأمثلة بسيطة." },
      { speaker: "مذيع", text: "تمام، نبدأ من الأول." },
      { speaker: "د. سارة", text: "اتفضل يا بطل." },
    ]));
    expect(lines).toHaveLength(4);
    expect(lines[1].speaker).toBe("د. سارة");
    expect(lines.every((line) => line.text.length <= 150)).toBe(true);
  });

  it("يحسب حروف TTS مع أسماء المتحدثين", () => {
    const lines = [
      { speaker: "مذيع" as const, text: "أهلاً" },
      { speaker: "د. سارة" as const, text: "مرحبا" },
    ];
    expect(podcastTtsChars(lines)).toBe(lines.reduce((sum, line) => sum + `${line.speaker}: ${line.text}`.length, 0));
  });

  it("يطلب لهجة مصرية صريحة ويمنع الخروج عن JSON", () => {
    const prompt = podcastScriptInstructions("eg");
    expect(prompt).toContain("العامية المصرية");
    expect(prompt).toContain("JSON");
    expect(prompt).toContain("1500");
  });

  it("يرقّم المصادر [1]..[N] ويبني استشهادات مع snippet لكل مصدر", () => {
    const result = buildNotebookSourcesWithCitations([
      source("a", "قانون نيوتن الأول ينص على بقاء الجسم على حالته."),
      source("b", "التسارع يتناسب طرديًا مع القوة المؤثرة."),
    ], 1_000);
    expect(result.text).toContain("[1] ### ملف a");
    expect(result.text).toContain("[2] ### ملف b");
    expect(result.citations).toHaveLength(2);
    expect(result.citations[0]).toMatchObject({ index: 1, sourceId: "a", title: "ملف a" });
    expect(result.citations[1].snippet).toContain("التسارع");
  });

  it("يبني استشهادات الشرائح للملفات الكبيرة برقم الشريحة", () => {
    const chunked = chunkNotebookSources([source("a", "أ".repeat(12_000))]);
    const citations = buildChunkCitations(chunked.chunks);
    expect(citations.length).toBeGreaterThanOrEqual(2);
    expect(citations[0]).toMatchObject({ index: 1, sourceId: "a", chunkIndex: 1 });
    expect(citations[1]).toMatchObject({ index: 2, sourceId: "a", chunkIndex: 2 });
  });

  it("ينظّف تاريخ المحادثة ويحد العدد والطول ويرفض القيم غير الصالحة", () => {
    const history = normalizeNotebookHistory([
      { role: "system", content: "مرفوض" },
      { role: "user", content: "  سؤال أول  " },
      { role: "assistant", content: "إجابة طويلة ".repeat(200) },
      { role: "user", content: "سؤال تاني" },
    ], 2, 30);
    expect(history).toHaveLength(2);
    expect(history[0].role).toBe("assistant");
    expect(history[0].content.length).toBeLessThanOrEqual(30);
    expect(history[1]).toEqual({ role: "user", content: "سؤال تاني" });
  });

  it("يستخرج ويقطّع الاستشهادات [1]..[N] بدقة مع تجاهل الأرقام خارج النطاق", () => {
    const answer = "النقطة الأولى مهمة [1] والتانية [2] ومعلومة تالتة [9] وكررنا [1].";
    expect(extractUsedCitationIndices(answer, 2)).toEqual([1, 2]);
    const segments = parseCitationSegments(answer, 2);
    expect(segments.filter((s) => s.type === "citation")).toEqual([
      { type: "citation", index: 1 },
      { type: "citation", index: 2 },
      { type: "citation", index: 1 },
    ]);
    expect(segments.some((s) => s.type === "text" && s.value.includes("[9]"))).toBe(true);
  });

  it("يحسب سقف البودكاست المفصّل ويقبل حتى 20 سطرًا", () => {
    const estimate = estimateNotebookOperation("podcast", [source("a", "x".repeat(5_000))], "medium");
    expect(estimate.maxScriptChars).toBe(3_000);
    expect(estimate.ttsCredits).toBeGreaterThan(4);
    const prompt = podcastScriptInstructions("eg", "", "medium");
    expect(prompt).toContain("3000");
    expect(prompt).toContain("14 إلى 20");
    const longScript = Array.from({ length: 14 }, (_, i) => ({
      speaker: i % 2 === 0 ? "مذيع" : "د. سارة",
      text: `سطر رقم ${i + 1} من الشرح التعليمي المبسط.`,
    }));
    expect(parsePodcastScript(JSON.stringify(longScript), "medium")).toHaveLength(14);
  });
});
