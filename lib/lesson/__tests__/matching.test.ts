import { describe, expect, it } from "vitest";
import {
  MAX_MATCHING_PAIRS,
  MIN_MATCHING_PAIRS,
  buildMatchingBoard,
  isMatchCorrect,
  parseMatchingPairs,
  readMatchingPairs,
  type MatchingPair,
} from "../matching";

const PAIRS: MatchingPair[] = [
  { term: "التغذية الراجعة", definition: "مقارنة الخرج بالمرجع لتصحيح الخطأ تلقائيًا" },
  { term: "الاستقرار", definition: "عودة النظام للاتزان بعد اضطراب خارجي" },
  { term: "متحكم PID", definition: "متكامل من تناسبي وتكاملي وتفاضلي للتحكم" },
  { term: "هامش الطور", definition: "مؤشر متانة النظام في المجال الترددي" },
];

describe("readMatchingPairs", () => {
  it("بيقرأ الشكل المخزَّن في questions jsonb", () => {
    const raw = { matching: { pairs: PAIRS, generatedAt: "2025-01-01T00:00:00Z" } };
    expect(readMatchingPairs(raw)).toEqual(PAIRS);
  });

  it("أي شكل تالف ⇒ [] بصدق", () => {
    expect(readMatchingPairs(null)).toEqual([]);
    expect(readMatchingPairs({})).toEqual([]);
    expect(readMatchingPairs({ matching: { pairs: "x" } })).toEqual([]);
    expect(readMatchingPairs({ matching: { pairs: [null, 42, { term: "a" }] } })).toEqual([]);
  });

  it("بيقص للحد الأقصى ويشيل التكرار بالمصطلح", () => {
    const many = Array.from({ length: MAX_MATCHING_PAIRS + 3 }, (_, i) => ({
      term: `مصطلح ${i}`,
      definition: `تعريف ${i}`,
    }));
    const withDup = [{ term: "مصطلح 0", definition: "نسخة مكررة" }, ...many];
    const pairs = readMatchingPairs({ matching: { pairs: withDup } });
    expect(pairs.length).toBe(MAX_MATCHING_PAIRS);
    expect(new Set(pairs.map((p) => p.term)).size).toBe(MAX_MATCHING_PAIRS);
  });
});

describe("parseMatchingPairs — تنقية رد الموديل", () => {
  it("بيشيل الـ wrapper ويرجّع الأزواج الصالحة", () => {
    const raw = "```json\n" + JSON.stringify(PAIRS) + "\n```";
    expect(parseMatchingPairs(raw)).toEqual(PAIRS);
  });

  it("الرد القليل من MIN بيرفض (اللعبة مش مفيدة)", () => {
    expect(parseMatchingPairs(JSON.stringify(PAIRS.slice(0, MIN_MATCHING_PAIRS - 1)))).toBeNull();
  });

  it("مش JSON أو مصفوفة ⇒ null", () => {
    expect(parseMatchingPairs("لا يوجد")).toBeNull();
    expect(parseMatchingPairs('{"term":"a"}')).toBeNull();
    expect(parseMatchingPairs("")).toBeNull();
  });

  it("بيشيل الأزواج التالفة ومصطلح = تعريف (والصالح يفضل ≥ MIN)", () => {
    const raw = JSON.stringify([
      { term: "أ", definition: "تعريف أ" },
      { term: "ب", definition: "ب" }, // مصطلح = تعريف ⇒ مرفوض
      "نص",
      { term: "ج", definition: "تعريف ج" },
      { term: "د", definition: "تعريف د" },
    ]);
    const pairs = parseMatchingPairs(raw);
    expect(pairs).toEqual([
      { term: "أ", definition: "تعريف أ" },
      { term: "ج", definition: "تعريف ج" },
      { term: "د", definition: "تعريف د" },
    ]);
  });
});

describe("buildMatchingBoard + isMatchCorrect", () => {
  it("اللوحة: عمود أيسر بترتيب الأزواج + أيمن مخلوط + مفتاح حل صحيح", () => {
    const board = buildMatchingBoard(PAIRS);
    expect(board.left.map((l) => l.text)).toEqual(PAIRS.map((p) => p.term));
    // كل التعريفات موجودة مرة واحدة.
    expect([...board.right.map((r) => r.text)].sort()).toEqual([...PAIRS.map((p) => p.definition)].sort());
    // المفتاح بيعيد الأزواج الصحيحة فعلًا (matching بأزواج متطابقة فعلاً).
    board.left.forEach((leftItem, i) => {
      const rightIndex = board.solution[i];
      const pairIndex = PAIRS.findIndex((p) => p.term === leftItem.text);
      expect(board.right[rightIndex].text).toBe(PAIRS[pairIndex].definition);
      expect(isMatchCorrect(board, i, rightIndex)).toBe(true);
    });
  });

  it("الترتيب المباشر (زوج i يقابله تعريف i) مش هو الحل دايمًا", () => {
    const board = buildMatchingBoard(PAIRS);
    expect(board.right.map((r) => r.id)).not.toEqual([0, 1, 2, 3]);
  });

  it("اختيار غلط ⇒ false", () => {
    const board = buildMatchingBoard(PAIRS);
    const wrong = board.solution.findIndex((_, i) => board.solution[0] !== i);
    expect(isMatchCorrect(board, 0, wrong)).toBe(false);
  });

  it("أزواج قليلة (2) برضه بتشتغل بترتيب معكوس", () => {
    const board = buildMatchingBoard(PAIRS.slice(0, 2));
    expect(isMatchCorrect(board, 0, board.solution[0])).toBe(true);
    expect(isMatchCorrect(board, 1, board.solution[1])).toBe(true);
  });
});
