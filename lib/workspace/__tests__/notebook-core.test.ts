import { describe, expect, it } from "vitest";
import {
  buildNotebookContext,
  chunkNotebookSources,
  estimateNotebookOperation,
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
});
