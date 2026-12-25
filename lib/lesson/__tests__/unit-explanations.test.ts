import { describe, expect, it } from "vitest";

import {
  UNIT_BILINGUAL_SUFFIX,
  UNIT_BILINGUAL_INSTRUCTION,
  buildUnitMessages,
  buildUnitTextMessages,
  firstLinesSummary,
  isUnitExplanationStyle,
  parseUnitExplanationStoreKey,
  readUnitExplanations,
  unitCitedCorrectionMessage,
  unitEntry,
  unitExplanationStoreKey,
  unitStatusesForClient,
  withUnitExplanation,
  type StoredUnitExplanation,
  type UnitExplanationStore,
} from "@/lib/lesson/unit-explanations";
import type { LessonCitedExplanation } from "@/lib/lesson/citations";
import type { LessonSourceMaterial } from "@/lib/lesson/source-material";

/* ═══════════════════ أدوات مساعدة ═══════════════════ */

const material: LessonSourceMaterial = {
  fileName: "محاضرة التحكم.pdf",
  kind: "pdf",
  units: [
    { number: 1, label: "صفحة 1", text: "تعريف النظام الخطي والإشارة." },
    { number: 2, label: "صفحة 2", text: "معادلة الحالة والتحويل اللابلاسي." },
  ],
  text: "تعريف النظام الخطي والإشارة.\n\nمعادلة الحالة والتحويل اللابلاسي.",
  pageCount: 2,
  unread: [],
  uploadedAt: "2026-11-16T10:00:00.000Z",
};

const cited: LessonCitedExplanation = {
  sections: [
    {
      heading: "التعريف",
      claims: [{ text: "النظام تحويل للإشارة", seg: 1, start: null, unitLabel: "صفحة 1", quote: "تعريف النظام الخطي" }],
    },
  ],
};

function makeEntry(overrides: Partial<StoredUnitExplanation> = {}): StoredUnitExplanation {
  return {
    kind: "cited",
    cited,
    text: null,
    summaryLine: "ملخص الوحدة في سطرين",
    generatedAt: "2026-11-16T11:00:00.000Z",
    model: "test-model",
    ...overrides,
  };
}

/* ═══════════════════ المفتاح المركّب (موثَّق) ═══════════════════ */

describe("unitExplanationStoreKey / parseUnitExplanationStoreKey", () => {
  it("plain بدون bilingual ⇒ المفتاح القديم `${mode}` — توافق خلفي كامل", () => {
    expect(unitExplanationStoreKey("general")).toBe("general");
    expect(unitExplanationStoreKey("general", "plain")).toBe("general");
    expect(unitExplanationStoreKey("detailed", "plain", false)).toBe("detailed");
  });

  it("الأسلوب غير الافتراضي بيتضاف — mode__style", () => {
    expect(unitExplanationStoreKey("general", "simple")).toBe("general__simple");
    expect(unitExplanationStoreKey("detailed", "qa")).toBe("detailed__qa");
  });

  it("bilingual بياخد لاحقة __bilingual — وplain مع bilingual بياخدها (مفيش مفتاح مزدوج)", () => {
    expect(unitExplanationStoreKey("general", "plain", true)).toBe("general__bilingual");
    expect(unitExplanationStoreKey("general", "simple", true)).toBe("general__simple__bilingual");
  });

  it("round-trip: كل تركيبة بتفك لنفس القيم", () => {
    for (const mode of ["general", "summary", "detailed"] as const) {
      for (const style of ["plain", "simple", "academic", "examples", "qa"] as const) {
        for (const bilingual of [false, true]) {
          expect(parseUnitExplanationStoreKey(unitExplanationStoreKey(mode, style, bilingual))).toEqual({
            mode,
            style,
            bilingual,
          });
        }
      }
    }
  });

  it("المفاتيح القديمة (بدون أسلوب) بتفك plain/بدون bilingual", () => {
    expect(parseUnitExplanationStoreKey("general")).toEqual({ mode: "general", style: "plain", bilingual: false });
    expect(parseUnitExplanationStoreKey("summary")).toEqual({ mode: "summary", style: "plain", bilingual: false });
  });

  it("المفاتيح التالفة ⇒ null بصدق", () => {
    expect(parseUnitExplanationStoreKey("")).toBeNull();
    expect(parseUnitExplanationStoreKey("general__unknown-style")).toBeNull();
    expect(parseUnitExplanationStoreKey("unknown__simple")).toBeNull();
    expect(parseUnitExplanationStoreKey("general__simple__legacy-lang")).toBeNull();
    expect(parseUnitExplanationStoreKey("general__simple__bilingual__extra")).toBeNull();
  });
});

/* ═══════════════════ القراءة والكتابة بالمفاتيح المركّبة ═══════════════════ */

describe("readUnitExplanations بالمفاتيح المركّبة", () => {
  it("بتقرا المفاتيح المركّبة والمفاتيح القديمة مع بعض", () => {
    const raw = {
      1: {
        general: makeEntry({ generatedAt: "2026-11-16T11:00:00.000Z" }),
        general__simple: makeEntry({ kind: "text", cited: null, text: "شرح مبسّط", generatedAt: "2026-11-16T11:05:00.000Z" }),
        "detailed__academic__bilingual": makeEntry({ generatedAt: "2026-11-16T11:10:00.000Z" }),
        "general__unknown": makeEntry(), // مفتاح تالف — بيتتجاهل
      },
    };
    const store = readUnitExplanations(raw);
    expect(Object.keys(store["1"]!).sort()).toEqual(["detailed__academic__bilingual", "general", "general__simple"]);
  });

  it("بتحمل fallback: true من الشكل المخزَّن", () => {
    const store = readUnitExplanations({
      2: { general: makeEntry({ kind: "text", cited: null, text: "شرح احتياطي", fallback: true }) },
    });
    expect(store["2"]!.general!.fallback).toBe(true);
    // من غير fallback ⇒ المفتاح مش موجود (متسامح).
    expect(readUnitExplanations({ 2: { general: makeEntry() } })["2"]!.general!.fallback).toBeUndefined();
  });
});

describe("withUnitExplanation / unitEntry بأسلوب وbilingual", () => {
  it("الكتابة بمفتاح مركّب والقراءة بنفس التركيبة", () => {
    const store = withUnitExplanation({}, 1, "detailed", makeEntry(), "academic", true);
    expect(unitEntry(store, 1, "detailed", "academic", true)).toEqual(makeEntry());
    // المفاتيح التانية ملهاش شيء — العزل بين التركيبات.
    expect(unitEntry(store, 1, "detailed", "academic")).toBeNull();
    expect(unitEntry(store, 1, "detailed")).toBeNull();
    // المفتاح المخزَّن فعلاً بالشكل الموثَّق.
    expect(Object.keys(store["1"]!)).toEqual(["detailed__academic__bilingual"]);
  });

  it("plain بيكتب على المفتاح القديم — الإدخالات القديمة بتتقرا زي ما هي", () => {
    const legacy = readUnitExplanations({ 1: { general: makeEntry() } });
    const updated = withUnitExplanation(legacy, 1, "general", makeEntry({ generatedAt: "2026-11-17T11:00:00.000Z" }));
    expect(Object.keys(updated["1"]!)).toEqual(["general"]);
    expect(unitEntry(updated, 1, "general")!.generatedAt).toBe("2026-11-17T11:00:00.000Z");
  });
});

describe("unitStatusesForClient بالمفاتيح المركّبة", () => {
  it("بيخرّج حالات بالمفاتيح المركّبة + fallback — والقديمة بتشتغل زي ما هي", () => {
    const store: UnitExplanationStore = {
      "1": {
        general: makeEntry(),
        "general__simple": makeEntry({ kind: "text", cited: null, text: "مبسّط", generatedAt: "2026-11-16T09:00:00.000Z", fallback: true }),
        "general__unknown": makeEntry(), // تالف — بيتتجاهل
      },
    };
    const statuses = unitStatusesForClient(store, material.uploadedAt);
    expect(Object.keys(statuses["1"]!).sort()).toEqual(["general", "general__simple"]);
    expect(statuses["1"]!.general).toMatchObject({ stale: false, kind: "cited" });
    expect(statuses["1"]!.general!.fallback).toBeUndefined();
    expect(statuses["1"]!["general__simple"]).toMatchObject({ stale: true, kind: "text", fallback: true });
  });
});

/* ═══════════════════ أساليب الشرح + عربي+EN في البرومبت ═══════════════════ */

describe("buildUnitMessages — تعليمات الأساليب والـ bilingual", () => {
  const baseInput = {
    topic: "التحكم الخطي",
    subject: "هندسة",
    material,
    unit: material.units[0]!,
    mode: "general" as const,
  };

  it("plain (الافتراضي) بدون سطر أسلوب", () => {
    const [, user] = buildUnitMessages(baseInput);
    expect(user.content).not.toContain("الأسلوب:");
  });

  it("كل أسلوب له سطر تعليمات في الهيدر", () => {
    for (const style of ["simple", "academic", "examples", "qa"] as const) {
      const [, user] = buildUnitMessages({ ...baseInput, style });
      expect(user.content).toContain("الأسلوب:");
    }
    // المبسّط: بتشرح لطالب فاهم الأساسيات بس.
    const [, simple] = buildUnitMessages({ ...baseInput, style: "simple" });
    expect(simple.content).toContain("طالب فاهم الأساسيات بس");
    // الأكاديمي: مصطلحات دقيقة.
    const [, academic] = buildUnitMessages({ ...baseInput, style: "academic" });
    expect(academic.content).toContain("أكاديمي");
    // بأمثلة واقعية.
    const [, examples] = buildUnitMessages({ ...baseInput, style: "examples" });
    expect(examples.content).toContain("أمثلة واقعية");
    // سؤال وجواب.
    const [, qa] = buildUnitMessages({ ...baseInput, style: "qa" });
    expect(qa.content).toContain("سؤال وجواب");
  });

  it("bilingual ⇒ تعليمة عربي + EN الصريحة (المصطلحات والتعريفات الأساسية إنجليزي)", () => {
    const [, user] = buildUnitMessages({ ...baseInput, bilingual: true });
    expect(user.content).toContain(UNIT_BILINGUAL_INSTRUCTION);
    // بدون bilingual ⇒ مفيش التعليمة.
    const [, plainUser] = buildUnitMessages(baseInput);
    expect(plainUser.content).not.toContain(UNIT_BILINGUAL_INSTRUCTION);
  });

  it("isUnitExplanationStyle — بصدق على الأساليب الخمسة بس", () => {
    expect(isUnitExplanationStyle("plain")).toBe(true);
    expect(isUnitExplanationStyle("simple")).toBe(true);
    expect(isUnitExplanationStyle("academic")).toBe(true);
    expect(isUnitExplanationStyle("examples")).toBe(true);
    expect(isUnitExplanationStyle("qa")).toBe(true);
    expect(isUnitExplanationStyle("bilingual")).toBe(false);
    expect(isUnitExplanationStyle("general")).toBe(false);
    expect(isUnitExplanationStyle(null)).toBe(false);
  });

  it("UNIT_BILINGUAL_SUFFIX = bilingual — ثابت اللاحقة الموثَّقة", () => {
    expect(UNIT_BILINGUAL_SUFFIX).toBe("bilingual");
  });
});

/* ═══════════════════ الـ fallback النصي ═══════════════════ */

describe("buildUnitTextMessages — fallback بدون قيد الـ citations", () => {
  it("مفيش قواعد المراجع ولا JSON schema — نص markdown بس", () => {
    const [system] = buildUnitTextMessages({
      topic: "التحكم الخطي",
      subject: "هندسة",
      material,
      unit: material.units[0]!,
      mode: "general",
    });
    expect(system.content).not.toContain("`seg`");
    expect(system.content).not.toContain("\"quote\"");
    expect(system.content).toContain("نص markdown عادي");
  });

  it("بيحمل نفس تلميحات الوحدة (الأسلوب + bilingual + اللغة)", () => {
    const [, user] = buildUnitTextMessages({
      topic: "التحكم الخطي",
      subject: "هندسة",
      material,
      unit: material.units[1]!,
      mode: "detailed",
      style: "simple",
      bilingual: true,
    });
    expect(user.content).toContain("طالب فاهم الأساسيات بس");
    expect(user.content).toContain(UNIT_BILINGUAL_INSTRUCTION);
    expect(user.content).toContain("[U2]");
  });
});

describe("unitCitedCorrectionMessage", () => {
  it("بتفرّق بين سبب الرفض وتوجّه للاقتباس الحرفي", () => {
    const honesty = unitCitedCorrectionMessage("BAD_HONESTY");
    expect(honesty).toContain("مش متطابقة");
    const shape = unitCitedCorrectionMessage("BAD_SHAPE");
    expect(shape).not.toContain("مش متطابقة");
    for (const msg of [honesty, shape]) {
      expect(msg).toContain("اقتباس حرفي");
    }
  });
});

describe("firstLinesSummary", () => {
  it("بياخد أول سطرين من النص وبيمسح عناوين ## وسطر «الملخص»", () => {
    const text = "## الملخص\nالسطر الأول للملخص.\nالسطر التاني.\n## التفصيل\nالباقي مش مهم.";
    expect(firstLinesSummary(text)).toBe("السطر الأول للملخص. السطر التاني.");
  });

  it("نص فاضي ⇒ سلسلة فاضية", () => {
    expect(firstLinesSummary("")).toBe("");
  });
});
