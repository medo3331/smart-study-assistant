import { describe, expect, it } from "vitest";

import {
  attachUnitLabels,
  buildSourceMaterial,
  materialToSegments,
  materialWithFileId,
  readSourceMaterial,
  MIN_SOURCE_TEXT_CHARS,
} from "@/lib/lesson/source-material";
import type { LessonCitedExplanation } from "@/lib/lesson/citations";

const longText = (n: number) =>
  Array.from({ length: n }, (_, i) => `الفقرة رقم ${i} فيها نص كافي للفحص بمحتوى حقيقي ومتنوع`).join("\n\n");

describe("buildSourceMaterial", () => {
  it("يبني الوحدات بوسوم عربية حسب النوع", () => {
    const material = buildSourceMaterial({
      fileName: "محاضرة 1.pdf",
      kind: "pdf",
      units: [
        { number: 1, text: longText(3) },
        { number: 2, text: longText(3) },
      ],
      uploadedAt: "2026-11-16T10:00:00.000Z",
    });
    expect(material).not.toBeNull();
    expect(material!.units[0].label).toBe("صفحة 1");
    expect(material!.units[1].label).toBe("صفحة 2");
    expect(material!.pageCount).toBe(2);
    expect(material!.text).toContain("الفقرة رقم 0");
  });

  it("وسم الشرائح والفقرات حسب kind", () => {
    const slide = buildSourceMaterial({
      fileName: "عرض.pptx",
      kind: "pptx",
      units: [{ number: 3, text: longText(3) }],
      uploadedAt: "2026-11-16T10:00:00.000Z",
    });
    expect(slide!.units[0].label).toBe("شريحة 3");

    const paragraph = buildSourceMaterial({
      fileName: "ملف.docx",
      kind: "docx",
      units: [{ number: 5, text: longText(3) }],
      uploadedAt: "2026-11-16T10:00:00.000Z",
    });
    expect(paragraph!.units[0].label).toBe("فقرة 5");
  });
  it("نص أقل من الحد الأدنى ⇒ null (PDF ممسوح ضوئيًا)", () => {
    const material = buildSourceMaterial({
      fileName: "ممسوح.pdf",
      kind: "pdf",
      units: [{ number: 1, text: "كلمتين بس" }],
      uploadedAt: "2026-11-16T10:00:00.000Z",
    });
    expect(material).toBeNull();
    expect("كلمتين بس".length).toBeLessThan(MIN_SOURCE_TEXT_CHARS);
  });

  it("بيتجاهل الوحدات الفاضية ويقتطع عند الحد الأقصى للوحدات", () => {
    const units = [
      { number: 1, text: "   " },
      ...Array.from({ length: 200 }, (_, i) => ({ number: i + 2, text: `وحدة ${i} — نص طويل كفاية عشان يعدي الحد الأدنى للنص الكلي بسهولة جدا` })),
    ];
    const material = buildSourceMaterial({ fileName: "كبير.pdf", kind: "pdf", units, uploadedAt: "2026-11-16T10:00:00.000Z" });
    expect(material!.units.length).toBeLessThanOrEqual(120);
    expect(material!.units[0].number).toBe(2); // الفاضية اتشالت
  });
});

describe("readSourceMaterial", () => {
  it("أي شكل تالف ⇒ null", () => {
    expect(readSourceMaterial(null)).toBeNull();
    expect(readSourceMaterial("نص")).toBeNull();
    expect(readSourceMaterial({})).toBeNull();
    expect(readSourceMaterial({ units: [] })).toBeNull();
    expect(readSourceMaterial({ units: [{ number: 1, text: "" }] })).toBeNull();
  });

  it("قراءة شكل سليم مع fallback للوسم المفقود", () => {
    const material = readSourceMaterial({
      fileName: "مادة.pdf",
      kind: "pdf",
      units: [{ number: 2, text: "نص الصفحة التانية الكافي" }],
      unread: [1],
      uploadedAt: "2026-11-16T10:00:00.000Z",
    });
    expect(material).not.toBeNull();
    expect(material!.units[0].label).toBe("صفحة 2");
    expect(material!.unread).toEqual([1]);
  });
});

describe("materialToSegments + attachUnitLabels", () => {
  const material = buildSourceMaterial({
    fileName: "مادة.pdf",
    kind: "pdf",
    units: [
      { number: 1, text: "نص الصفحة الأولى فيه تعريف النظام والإشارة — " + longText(1) },
      { number: 2, text: "نص الصفحة التانية فيه مثال محلول بالتفصيل — " + longText(1) },
    ],
    uploadedAt: "2026-11-16T10:00:00.000Z",
  })!;

  it("الوحدات ⇒ مقاطع بنفس شكل TimedSegment — index = رقم الوحدة (1-based، يطابق أرقام الـ slides)", () => {
    const segments = materialToSegments(material);
    expect(segments.map((s) => s.index)).toEqual([1, 2]);
    expect(segments[0].start).toBe(0);
    expect(segments[1].text).toContain("مثال محلول");
  });

  it("المراجع بعد التحقق بتاخد وسم الوحدة ومفيشهاش توقيت", () => {
    const cited: LessonCitedExplanation = {
      sections: [
        {
          heading: "التعريف",
          claims: [
            { text: "النظام تحويل للإشارة", seg: 1, start: 0, quote: "تعريف النظام والإشارة" },
            { text: "جملة من غير مرجع", seg: null, start: null, quote: "" },
          ],
        },
      ],
    };
    const labeled = attachUnitLabels(cited, material);
    expect(labeled.sections[0].claims[0].unitLabel).toBe("صفحة 1");
    expect(labeled.sections[0].claims[0].start).toBeNull();
    // المرجع المرفوض زي ما هو — من غير وسم.
    expect(labeled.sections[0].claims[1].unitLabel).toBeUndefined();
    expect(labeled.sections[0].claims[1].start).toBeNull();
  });
});

describe("fileId جوّه source_material (عارض المحاضرة)", () => {
  it("buildSourceMaterial بيخزّن fileId الاختياري", () => {
    const material = buildSourceMaterial({
      fileName: "محاضرة.pdf",
      kind: "pdf",
      units: [{ number: 1, text: longText(3) }],
      uploadedAt: "2026-11-16T10:00:00.000Z",
      fileId: "file-abc-123",
    });
    expect(material!.fileId).toBe("file-abc-123");
  });

  it("بدون fileId المفتاح مش موجود — ونص ملصوق ملوش ملف", () => {
    const material = buildSourceMaterial({
      fileName: "نص ملصوق",
      kind: "text",
      units: [{ number: 1, text: longText(3) }],
      uploadedAt: "2026-11-16T10:00:00.000Z",
    });
    expect(material!.fileId).toBeUndefined();
  });

  it("readSourceMaterial بيرجّع fileId المخزَّن (jsonb متسامح)", () => {
    const material = buildSourceMaterial({
      fileName: "محاضرة.pdf",
      kind: "pdf",
      units: [{ number: 1, text: longText(3) }],
      uploadedAt: "2026-11-16T10:00:00.000Z",
      fileId: "file-abc-123",
    });
    const round = readSourceMaterial(JSON.parse(JSON.stringify(material)));
    expect(round!.fileId).toBe("file-abc-123");
    // شكل قديم بدون fileId ⇒ يفضل يقرا عادي.
    const legacy = readSourceMaterial({ units: [{ number: 1, text: longText(3) }], fileName: "قديم.pdf", kind: "pdf" });
    expect(legacy!.fileId).toBeUndefined();
    expect(legacy!.units.length).toBe(1);
  });
});

describe("materialWithFileId", () => {
  const validRaw = {
    fileName: "محاضرة 3.pdf",
    kind: "pdf",
    units: [{ number: 1, label: "صفحة 1", text: longText(3) }],
    text: longText(3),
    pageCount: 1,
    unread: [],
    uploadedAt: "2026-11-16T10:00:00.000Z",
  };

  it("بيرجّع نسخة جديدة فيها fileId مع الحفاظ على باقي الحقول — بدون تغيير الأصل", () => {
    const merged = materialWithFileId(validRaw, " file-xyz-9 ");
    expect(merged).not.toBeNull();
    expect(merged!.fileId).toBe("file-xyz-9"); // مقصوص من الفراغات
    expect(merged!.fileName).toBe("محاضرة 3.pdf");
    expect("fileId" in validRaw).toBe(false); // الأصل ما اتلمسش
  });

  it("بيرجّع null لأي raw تالف أو معرّف فاضي — صامت", () => {
    expect(materialWithFileId(null, "f1")).toBeNull();
    expect(materialWithFileId("نص", "f1")).toBeNull();
    expect(materialWithFileId([1, 2], "f1")).toBeNull();
    expect(materialWithFileId(validRaw, "   ")).toBeNull();
  });

  it("المخرج بيتقرا تاني بـ readSourceMaterial ومعاه fileId (round-trip)", () => {
    const merged = materialWithFileId(validRaw, "file-9");
    expect(merged).not.toBeNull();
    const material = readSourceMaterial(merged);
    expect(material!.fileId).toBe("file-9");
    expect(material!.units.length).toBe(1);
  });

  it("بيرجّع null لو fileId أطول من الحد بعد القص الفاضي — القص بيتطبق على 64 حرف", () => {
    const merged = materialWithFileId(validRaw, "f".repeat(100));
    expect(merged!.fileId).toHaveLength(64);
  });
});
