import { describe, expect, it } from "vitest";
import { rankUnits, unitExcerpt, retrievalContextLine, MAX_UNIT_EXCERPT_CHARS } from "../retrieval";

/* وحدات محاكاة لمادة «نظرية التحكم» — 6 شرائح حقيقية الشكل. */
const UNITS = [
  {
    number: 1,
    label: "صفحة 1",
    text: "مقدمة في أنظمة التحكم: النظام المفتوح vs المغلق. **التحكم المغلق** يعتمد على **التغذية الراجعة** لمقارنة الخرج بالمرجع وتصحيح الخطأ تلقائيًا.",
  },
  {
    number: 2,
    label: "صفحة 2",
    text: "مفهوم **الاستقرار** في أنظمة التحكم: النظام مستقر إذا عاد للاتزان بعد أي اضطراب خارجي. أقطار الدالة الانتقالية في النصف الأيسر من المستوي تعني استقرارًا.",
  },
  {
    number: 3,
    label: "صفحة 3",
    text: "المرشحات الرقمية: مرشح التمرير المنخفض يسمح بالترددات المنخفضة ويكبح العالية. معادلة الفرق: y[n] = a·x[n] + (1-a)·y[n-1].",
  },
  {
    number: 4,
    label: "صفحة 4",
    text: "متحكم PID: الجزء التناسبي يقلل خطأ الحالة المستقرة، والتكاملي يلغي الخطأ الثابت، والتفاضلي يحسّن الاستجابة العابرة.",
  },
  {
    number: 5,
    label: "صفحة 5",
    text: "تاريخ التطبيقات: في عام 1788 صاغ جيمس واط منظم الطرد المركزي — أول نظام تحكم تلقائي بـ **تغذية راجعة** في الثورة الصناعية.",
  },
  {
    number: 6,
    label: "صفحة 6",
    text: "التحليل في المجال الترددي: هامش الطور وهامش الاشباع مؤشرات متانة النظام، ومنحنى بود يوضح كسب النظام وطوره مقابل التردد.",
  },
];

describe("rankUnits", () => {
  it("سؤال عن مفهوم في وحدة معينة ⇒ الوحدة دي تتصدر top-K", () => {
    const ranked = rankUnits("إيه هو مفهوم الاستقرار في أنظمة التحكم؟", UNITS);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].unit.number).toBe(2);
  });

  it("سؤال عن مصطلح bold داخل وحدة ⇒ مكافأة العنوان/المصطلح", () => {
    const ranked = rankUnits("اشرحلي التغذية الراجعة وازاي بتشتغل", UNITS);
    expect(ranked[0].unit.number).toBe(1);
  });

  it("سؤال عن متحكم PID ⇒ وحدة PID أولًا", () => {
    const ranked = rankUnits("إزاي المتحكم PID بيقتل الخطأ الثابت؟", UNITS);
    expect(ranked[0].unit.number).toBe(4);
  });

  it("topK بيحدد عدد النتايج", () => {
    const ranked = rankUnits("التحكم والاستقرار والمرشحات والمتحكمات", UNITS, { topK: 2 });
    expect(ranked.length).toBe(2);
  });

  it("سؤال ملوش أي صلة ⇒ [] بصدق (minScore)", () => {
    expect(rankUnits("وصفة الكيك بالشوكولاتة والقشطة", UNITS)).toEqual([]);
  });

  it("سؤال فاضي أو وحدات فاضية ⇒ []", () => {
    expect(rankUnits("", UNITS)).toEqual([]);
    expect(rankUnits("الاستقرار", [])).toEqual([]);
    expect(rankUnits("   ", UNITS)).toEqual([]);
  });

  it("النتايج مرتبة تنازليًا بالصلة", () => {
    const ranked = rankUnits("الاستقرار والتغذية الراجعة", UNITS, { topK: 5 });
    for (let i = 1; i < ranked.length; i += 1) {
      expect(ranked[i - 1].score).toBeGreaterThanOrEqual(ranked[i].score);
    }
  });
});

describe("unitExcerpt", () => {
  it("بيقص حوالين أصدق جملة للسؤال — مش أول الوحدة بالضرورة", () => {
    const unit = UNITS[1];
    const excerpt = unitExcerpt(unit, "الاضطراب الخارجي والاتزان", 120);
    expect(excerpt.length).toBeLessThanOrEqual(120);
    // الجملة الحاوية على «اضطراب/اتزان» ضمن المقتطف.
    expect(excerpt).toMatch(/اضطراب|اتزان|استقرار/);
  });

  it("نص أقصر من الحد بيرجع زي ما هو", () => {
    expect(unitExcerpt(UNITS[1], "أي سؤال", 10_000)).toBe(
      UNITS[1].text.replace(/\s+/g, " ").trim()
    );
  });
});

describe("retrievalContextLine", () => {
  it("بيبني سطر سياق فيه أرقام الوحدات + المقتطفات (للاستشهاد)", () => {
    const line = retrievalContextLine("مفهوم الاستقرار", UNITS, { topK: 2 });
    expect(line).toBeTruthy();
    expect(line).toContain("[U2 — صفحة 2]");
    expect(line).toContain("استشهد بصيغة ثابتة «【شريحة N】»");
  });

  it("مفيش صلة ⇒ null بصدق (مفيش حشو في سياق المساعد)", () => {
    expect(retrievalContextLine("سعر الدولار اليوم", UNITS)).toBeNull();
  });

  it("المقتطف الاقتصادي: كل وحدة ≤ الحد الأقصى", () => {
    const line = retrievalContextLine("التحكم والتغذية الراجعة والاستقرار", UNITS, { topK: 3 });
    for (const chunk of line!.split("---")) {
      expect(chunk.length).toBeLessThan(MAX_UNIT_EXCERPT_CHARS + 200);
    }
  });
});
