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

  it("يحافظ على عدم فقدان أي نص عند التقطيع المتداخل للمحاضرات الطويلة", () => {
    const markerA = "علامة_التحقق_رقم_١";
    const markerB = "علامة_التحقق_رقم_٢";
    const block = "فقرة دراسية تحتوي على شرح تفصيلي للدرس.\n".repeat(45);
    const full = `${block}\n${markerA}\n${block}\n${markerB}\n${block}`;
    const chunks = splitSourcesIntoRagChunks([{ id: "lec-1", title: "محاضرة طويلة", content: full }], 800, 150);
    const combined = chunks.map((c) => c.text).join(" ");
    expect(combined).toContain(markerA);
    expect(combined).toContain(markerB);
  });

  it("يحافظ على العلامات عند أطراف التقاطع (الحد الأدنى/الأقصى)", () => {
    const marker = "حافة_التحقق";
    // اختبار عند exactly overlap boundary
    const text = `نص قبل ${marker} نص بعد`;
    const chunks = splitSourcesIntoRagChunks([{ id: "t1", title: "مقتطف", content: text }], 50, 10);
    const combined = chunks.map((c) => c.text).join(" ");
    // الكلمة يجب أن تظهر مرة على الأقل في النص المجمّع
    expect(combined).toContain(marker);
  });

  it("يتعامل مع محتوى-empty gracefully", () => {
    const chunks = splitSourcesIntoRagChunks([{ id: "e1", title: "فارغ", content: "" }], 100, 20);
    expect(chunks).toHaveLength(0);
  });
});
