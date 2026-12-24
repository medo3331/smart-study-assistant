import { describe, expect, it } from "vitest";
import {
  cosineSimilarity,
  rankRagChunksLocally,
  splitSourcesIntoRagChunks,
} from "../notebook-rag";

describe("notebook hybrid RAG", () => {
  it("يجد معلومة مدفونة بعد الحرف 35,000 في ملف ضخم بدل قصّه", () => {
    const filler = "هذا نص تمهيدي عام عن تاريخ العلوم وتطور المعرفة البشرية عبر العصور.\n".repeat(600);
    const buriedFact =
      "\n\n## ثابت بلانك\nقيمة ثابت بلانك تساوي 6.626 × 10^-34 جول·ثانية ويستخدم لحساب طاقة الفوتون.\n\n";
    const bigContent = `${filler}${buriedFact}${filler}`;
    expect(bigContent.indexOf("ثابت بلانك")).toBeGreaterThan(35_000);

    const chunks = splitSourcesIntoRagChunks([
      { id: "phys-1", title: "مذكرة الفيزياء الحديثة", content: bigContent },
    ]);
    expect(chunks.length).toBeGreaterThan(15);

    const { ranked, isOverview } = rankRagChunksLocally(chunks, "ما هي قيمة ثابت بلانك؟", 5);
    expect(isOverview).toBe(false);
    expect(ranked[0].chunk.text).toContain("6.626");
    expect(ranked[0].chunk.sourceId).toBe("phys-1");
  });

  it("يطابق الكلمات العربية بعد التطبيع (همزات وتاء مربوطة)", () => {
    const chunks = splitSourcesIntoRagChunks([
      { id: "s1", title: "كيمياء", content: "الطاقة اللازمة لإزالة إلكترون من الذرة تسمى طاقة التأين." },
      { id: "s2", title: "جغرافيا", content: "مناخ البحر المتوسط معتدل شتاءً وحار جاف صيفًا." },
    ]);
    const { ranked } = rankRagChunksLocally(chunks, "ازاي بنحسب طاقه ازاله الكترون؟", 3);
    expect(ranked[0].chunk.sourceId).toBe("s1");
    expect(ranked[0].chunk.text).toContain("التأين");
  });

  it("يعيد شرائح موزعة بالتساوي في حالة الأسئلة العامة جدًا", () => {
    const longText = Array.from({ length: 12 }, (_, i) => `الفصل ${i + 1}: ` + "محتوى دراسي متنوع. ".repeat(80)).join("\n\n");
    const chunks = splitSourcesIntoRagChunks([{ id: "book", title: "الكتاب", content: longText }]);
    const { ranked, isOverview } = rankRagChunksLocally(chunks, "لخصلي", 4);
    expect(isOverview).toBe(true);
    expect(ranked).toHaveLength(4);
    expect(ranked[0].chunk.chunkIndex).toBe(1);
    expect(ranked[ranked.length - 1].chunk.chunkIndex).toBe(chunks.length);
  });

  it("يحسب cosineSimilarity بدقة للمتجهات", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([], [])).toBe(0);
  });
});
