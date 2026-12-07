/**
 * 📚 اختبارات التلخيص الهرمي — lib/ai/ingest/summarize.ts
 * سلوك فعلي بمزوّد وهمي: تغطية 70 صفحة كاملة، الإبلاغ عن غير المقروء،
 * الدفعات، ومنع «تلخيص أول جزء بصمت».
 */

import { describe, it, expect } from "vitest";

import {
  batchUnits,
  summarizeDocument,
  extractCoveredPages,
  type SummaryUnit,
} from "../summarize";

/** مزوّد وهمي: يذكر كل الصفحات المعطاة في رده (سلوك مثالي). */
function mockComplete() {
  const calls: string[] = [];
  return {
    calls,
    complete: async (prompt: string) => {
      calls.push(prompt);
      const pages = [...prompt.matchAll(/【صفحة (\d+)】/g)].map((m) => Number(m[1]));
      if (pages.length > 0) {
        return `ملخص يشير إلى ${pages.map((p) => `صفحة ${p}`).join(" وصفحة ")}`;
      }
      return "ملخص نهائي شامل للمستند بكل أجزائه";
    },
  };
}

function makeUnits(count: number): SummaryUnit[] {
  return Array.from({ length: count }, (_, i) => ({
    page: i + 1,
    text: `محتوى الصفحة ${i + 1} — شرح تفصيلي`,
    empty: false,
  }));
}

describe("batchUnits", () => {
  it("70 صفحة بـ 8/دفعة ⇒ 9 دفعات متتالية بلا فقدان", () => {
    const batches = batchUnits(makeUnits(70), 8);
    expect(batches).toHaveLength(9);
    expect(batches.flat().map((u) => u.page)).toEqual(
      Array.from({ length: 70 }, (_, i) => i + 1),
    );
  });

  it("الصفحات الفارغة مستبعدة من الدفعات", () => {
    const units = makeUnits(4).map((u, i) => ({ ...u, empty: i === 1 }));
    const batches = batchUnits(units, 2);
    expect(batches.flat().map((u) => u.page)).toEqual([1, 3, 4]);
  });
});

describe("extractCoveredPages", () => {
  it("يرصد الصفحات المذكورة فعليًا فقط", () => {
    const covered = extractCoveredPages("فِي صفحة 1 وصفحة 3 تفاصيل", [1, 2, 3]);
    expect(covered).toEqual([1, 3]);
  });
});

describe("summarizeDocument — تغطية كاملة", () => {
  it("مستند 70 صفحة ⇒ كل الصفحات دخلت ملخصًا جزئيًا (لا قصّ أول جزء)", async () => {
    const mock = mockComplete();
    const result = await summarizeDocument(makeUnits(70), { complete: mock.complete });

    expect(result.complete).toBe(true);
    expect(result.coverage.totalPages).toBe(70);
    expect(result.coverage.pagesCovered).toHaveLength(70);
    expect(result.coverage.pagesCovered[0]).toBe(1);
    expect(result.coverage.pagesCovered[69]).toBe(70);
    // 9 دفعات جزئية + نداء الدمج النهائي
    expect(mock.calls).toHaveLength(10);
    // الدمج استلم كل الملخصات الجزئية
    expect(mock.calls[9]).toContain("الصفحات (1، 2، 3، 4، 5، 6، 7، 8)");
  });

  it("صفحات غير مقروءة ⇒ تُبلَّغ صراحة وتُذكر في برومبت الدمج", async () => {
    const mock = mockComplete();
    const units = makeUnits(10).map((u) => ({ ...u, empty: u.page >= 9 }));
    const result = await summarizeDocument(units, { complete: mock.complete, pagesPerBatch: 5 });

    expect(result.coverage.unreadPages).toEqual([9, 10]);
    expect(result.coverage.pagesCovered).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(mock.calls[mock.calls.length - 1]).toContain("9، 10");
  });

  it("مستند بلا محتوى قابل ⇒ فشل صريح (complete=false) لا ملخص فارغ مُختلَق", async () => {
    const mock = mockComplete();
    const result = await summarizeDocument(
      [{ page: 1, text: "", empty: true }],
      { complete: mock.complete },
    );
    expect(result.complete).toBe(false);
    expect(result.summary).toBe("");
    expect(mock.calls).toHaveLength(0);
  });

  it("لكل صفحة حد حروف (charsPerPage) — لا مستند كامل في سياق واحد", async () => {
    const mock = mockComplete();
    const big = Array.from({ length: 3 }, (_, i) => ({
      page: i + 1,
      text: "x".repeat(10_000),
      empty: false,
    }));
    await summarizeDocument(big, { complete: mock.complete, pagesPerBatch: 3, charsPerPage: 500 });
    // كل صفحة دخلت بـ 500 حرف كحد أقصى ⇒ حجم البرومبت محدود
    expect(mock.calls[0].length).toBeLessThan(6_000);
  });
});
