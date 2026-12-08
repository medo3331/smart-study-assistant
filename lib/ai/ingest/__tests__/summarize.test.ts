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
  verifyClaims,
  type SummaryUnit,
} from "../summarize";

/** مزوّد وهمي أمين: يُلخّص من نص الصفحات فعليًا (تقييد تبقى قابلة للتحقق). */
function mockComplete() {
  const calls: string[] = [];
  return {
    calls,
    complete: async (prompt: string) => {
      calls.push(prompt);
      const pages = [...prompt.matchAll(/【صفحة (\d+)】\n([\s\S]*?)(?=\n\n【|$)/g)].map(
        (m) => ({ page: Number(m[1]), text: m[2].trim() }),
      );
      if (pages.length > 0) {
        // ملخص أمين: يعيد جوهر نص كل صفحة + يذكر رقمها (برومبت P1).
        return pages
          .map((p) => `نقطة من نص «${p.text.slice(0, 40)}» (صفحة ${p.page})`)
          .join(". ");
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

describe("summarizeDocument — تحقق التغطية من المخرجات الفعلية (regression: void covered)", () => {
  it("النموذج ما ذكرش بعض الصفحات ⇒ complete=false والصفحات غير المذكورة تُبلَّغ (لا ادعاء اكتمال)", async () => {
    // مزوّد يذكر صفحة واحدة من كل دفعة فقط — تغطية جزئية مصطنعة.
    const partialMock = {
      calls: [] as string[],
      complete: async (prompt: string) => {
        const pages = [...prompt.matchAll(/【صفحة (\d+)】/g)].map((m) => Number(m[1]));
        if (pages.length > 0) {
          return `ملخص يشير إلى صفحة ${pages[0]} فقط`;
        }
        return "ملخص نهائي";
      },
    };
    const result = await summarizeDocument(makeUnits(6), {
      complete: partialMock.complete,
      pagesPerBatch: 3,
    });

    // كل الدفعات رجعت ملخصات، بس التحقق الفعلي بيغطي المذكور فقط.
    expect(result.sectionSummaries).toHaveLength(2);
    expect(result.complete).toBe(false);
    expect(result.coverage.pagesCovered).toEqual([1, 4]);
    // الصفحات غير المُتحقَّق منها مش بتختفي — تفاضلها واضح.
    expect(result.coverage.unreadPages).toEqual([]);
    expect(result.coverage.totalPages).toBe(6);
  });

  it("فشل دفعة (مزوّد) ⇒ الملخص يكمّل بالباقي، صفحات الدفعة الفاشلة غير مُغطّاة، complete=false", async () => {
    let batchNo = 0;
    const flakyMock = {
      calls: [] as string[],
      complete: async (prompt: string) => {
        flakyMock.calls.push(prompt);
        const pages = [...prompt.matchAll(/【صفحة (\d+)】/g)].map((m) => Number(m[1]));
        if (pages.length > 0) {
          batchNo += 1;
          if (batchNo === 1) throw new Error("provider down");
          return `ملخص يشير إلى ${pages.map((p) => `صفحة ${p}`).join(" وصفحة ")}`;
        }
        return "ملخص نهائي";
      },
    };
    const result = await summarizeDocument(makeUnits(6), {
      complete: flakyMock.complete,
      pagesPerBatch: 3,
    });

    // الدفعة الأولى فشلت والتانية اتمت — مافيش تسريب للاستثناء.
    expect(flakyMock.calls.filter((c) => c.includes("【صفحة"))).toHaveLength(2);
    expect(result.sectionSummaries).toHaveLength(1);
    expect(result.coverage.pagesCovered).toEqual([4, 5, 6]);
    expect(result.complete).toBe(false);
  });

  it("فشل كل الدفعات ⇒ استثناء صريح (الراوت يسترجع الحجز) لا ملخص فارغ كاذب", async () => {
    const deadMock = {
      complete: async () => {
        throw new Error("provider down");
      },
    };
    await expect(
      summarizeDocument(makeUnits(4), { complete: deadMock.complete, pagesPerBatch: 2 }),
    ).rejects.toThrow();
  });

  it("فشل الدمج النهائي ⇒ استثناء (سلوك الراووت: refund) حتى لو الدفعات نجحت", async () => {
    const mergeFails = {
      complete: async (prompt: string) => {
        if (prompt.includes("【صفحة")) {
          const pages = [...prompt.matchAll(/【صفحة (\d+)】/g)].map((m) => Number(m[1]));
          return `ملخص يشير إلى ${pages.map((p) => `صفحة ${p}`).join(" وصفحة ")}`;
        }
        throw new Error("merge failed");
      },
    };
    await expect(
      summarizeDocument(makeUnits(2), { complete: mergeFails.complete }),
    ).rejects.toThrow("merge failed");
  });
});

/* ═══════════ 🔖 P2: التحقق من الادعاءات بأدلة نصية ═══════════ */

describe("verifyClaims — كل ادعاء يرتبط بمحتوى فعلي من الصفحة", () => {
  const source = [
    { page: 1, text: "التجارة الإلكترونية هي تبادل السلع عبر شبكات الحاسوب." },
    { page: 2, text: "من أنواع التجارة الإلكترونية B2B وهي التعامل بين الشركات." },
  ];

  it("ادعاء منسوخ من المصدر ⇒ verified مع evidencePages صحيحة", () => {
    const claims = verifyClaims(
      "التجارة الإلكترونية تبادل سلع عبر الشبكات. B2B تعامل بين الشركات.",
      source,
    );
    expect(claims.length).toBeGreaterThanOrEqual(2);
    expect(claims[0].verified).toBe(true);
    expect(claims[0].evidencePages).toContain(1);
    expect(claims[1].verified).toBe(true);
    expect(claims[1].evidencePages).toContain(2);
  });

  it("ادعاء مُختلَق (كلماته غير موجودة في المصدر) ⇒ غير متحقق بلا أدلة", () => {
    const claims = verifyClaims("بروتوكول الفضاء ينتقل عبر الأقمار الصناعية عموديًا.", source);
    expect(claims).toHaveLength(1);
    expect(claims[0].verified).toBe(false);
    expect(claims[0].evidencePages).toEqual([]);
  });

  it("التشكيل وأشكال الألف والهمزات لا تمنع المطابقة (normalizeArabic)", () => {
    const claims = verifyClaims("التِجارة الإلكترونيّة تبادُل السِّلع.", [
      { page: 1, text: source[0].text },
    ]);
    expect(claims[0].verified).toBe(true);
  });

  it("جملة بلا كلمات جوهرية كافية لا تُعدّ ادعاءً (لا تُحتسب ضد التغطية)", () => {
    expect(verifyClaims("هذا هو.", source)).toEqual([]);
  });
});

describe("summarizeDocument — اكتمال بأدلة (P2)", () => {
  it("نموذج يضيف ادعاء مُختلَق ⇒ unverifiedClaims>0 وcomplete=false رغم تغطية كل الصفحات", async () => {
    const hallucinating = {
      complete: async (prompt: string) => {
        const pages = [...prompt.matchAll(/【صفحة (\d+)】\n([\s\S]*?)(?=\n\n【|$)/g)].map(
          (m) => ({ page: Number(m[1]), text: m[2].trim() }),
        );
        if (pages.length > 0) {
          const faithful = pages
            .map((p) => `نقطة من نص «${p.text.slice(0, 40)}» (صفحة ${p.page})`)
            .join(". ");
          return `${faithful}. الكوانتم المكمم يجري في العمق الكوني الفائق.`;
        }
        return "ملخص نهائي";
      },
    };
    const result = await summarizeDocument(makeUnits(2), { complete: hallucinating.complete });

    expect(result.coverage.pagesCovered).toEqual([1, 2]); // التغطية تمت
    expect(result.unverifiedClaims).toBeGreaterThan(0);
    expect(result.complete).toBe(false); // لكن الادعاء المُختلَق يمنع الادعاء بالاكتمال
  });

  it("ملخص أمين بالكامل ⇒ كل الادعاءات متحققة وcomplete=true", async () => {
    const mock = mockComplete();
    const result = await summarizeDocument(makeUnits(3), { complete: mock.complete });

    expect(result.unverifiedClaims).toBe(0);
    expect(result.complete).toBe(true);
    for (const section of result.sectionSummaries) {
      for (const claim of section.claims) {
        expect(claim.verified).toBe(true);
        expect(claim.evidencePages.length).toBeGreaterThan(0);
      }
    }
  });
});
