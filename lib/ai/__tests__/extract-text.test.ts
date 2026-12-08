import { describe, it, expect } from "vitest";
import {
  detectFileKind,
  ExtractError,
  docxHtmlToText,
  ocrPageFailurePolicy,
  planOcrPages,
} from "@/lib/extract-text";

describe("extract-text detectFileKind", () => {
  it("detects PDF by mime", () => {
    expect(detectFileKind("application/pdf", "lec.pdf")).toBe("pdf");
  });
  it("detects PDF by extension when mime missing", () => {
    expect(detectFileKind("", "Lec2 Introduction to computer networks.pdf")).toBe("pdf");
  });
  it("detects image", () => {
    expect(detectFileKind("image/png", "x.png")).toBe("image");
  });
  it("returns null for unsupported", () => {
    expect(detectFileKind("application/zip", "a.zip")).toBeNull();
  });
  it("ExtractError carries status", () => {
    const e = new ExtractError("no text", 422);
    expect(e.status).toBe(422);
    expect(e.message).toBe("no text");
  });
});

/* ═══════════ DOCX قوائم — regression: <li> كانت بتضيع بصمت ═══════════ */

describe("docxHtmlToText — قوائم DOCX (regression: فقدان <li> بصمت)", () => {
  it("عناصر القائمة بتظهر كسطور مستقلة بعلامة `-` — لا فقدان محتوى", () => {
    const html =
      "<h1>تعريف الشبكات</h1><p>الشبكة مجموعة أجهزة مترابطة.</p>" +
      "<ul><li>الشبكة المحلية LAN</li><li>الشبكة الواسعة WAN</li></ul>" +
      "<p>ولكل نوع استخداماته.</p>";

    const text = docxHtmlToText(html);

    expect(text).toContain("# تعريف الشبكات");
    expect(text).toContain("- الشبكة المحلية LAN");
    expect(text).toContain("- الشبكة الواسعة WAN");
    expect(text).toContain("الشبكة مجموعة أجهزة مترابطة.");
    expect(text).toContain("ولكل نوع استخداماته.");
    // لا ضجيج وسوم
    expect(text).not.toContain("<li");
    expect(text).not.toContain("<ul");
  });

  it("القوائم المتداخلة: العنصر الأب ما بيلمش نص الابن والعكس — المحتوى كامل بالترتيب", () => {
    const html =
      "<ul><li>أنواع التجارة<ol><li>B2B</li><li>B2C</li></ol></li><li>الخصائص</li></ul>";

    const text = docxHtmlToText(html);

    expect(text).toContain("أنواع التجارة");
    expect(text).toContain("- B2B");
    expect(text).toContain("- B2C");
    expect(text).toContain("- الخصائص");
    // الترتيب محفوظ: الأب قبل أبنائه
    expect(text.indexOf("أنواع التجارة")).toBeLessThan(text.indexOf("B2B"));
    expect(text.indexOf("B2B")).toBeLessThan(text.indexOf("B2C"));
    // مفيش دمج: كل عنصر سطر مستقل
    expect(text).toMatch(/- أنواع التجارة/);
    expect(text).not.toContain("أنواع التجارة B2B");
  });

  it("العناوين والفقرات والـ entities زي ما كانت (سلوك قديم محفوظ)", () => {
    const html =
      "<h1>الفصل الأول</h1><p>نص القسم الأول.</p><h2>مقدمة فرعية</h2><p>نص فرعي.</p>";
    expect(docxHtmlToText(html)).toBe(
      "# الفصل الأول\n\nنص القسم الأول.\n\n# مقدمة فرعية\n\nنص فرعي.",
    );

    expect(
      docxHtmlToText("<p>المقاومة &amp; الجهد &lt;حد أعلى&gt;</p><p><strong>قانون أوم</strong> مهم.</p>"),
    ).toBe("المقاومة & الجهد <حد أعلى>\n\nقانون أوم مهم.");

    expect(docxHtmlToText("<p></p><p>نص.</p><p>   </p>")).toBe("نص.");
  });
});

/* ═══════════ OCR — عزل فشل الصفحة والكوتة والميزانية ═══════════ */

describe("ocrPageFailurePolicy — فشل صفحة واحدة لا يُسقط المستند", () => {
  it("كوتة مستنفدة ⇒ stop (إيقاف المحاولات المضمونة الفشل، مش رمي)", () => {
    const err = new ExtractError("الكوتة خلصت", 429, "OCR_QUOTA_EXCEEDED");
    expect(ocrPageFailurePolicy(err)).toBe("stop");
  });

  it("مفتاح مرفوض ⇒ stop", () => {
    const err = new ExtractError("مفتاح مرفوض", 502, "OCR_AUTH_FAILED");
    expect(ocrPageFailurePolicy(err)).toBe("stop");
  });

  it("مهلة صفحة واحدة ⇒ skip (الصفحة تتعلّم غير مقروءة والباقي يكمّل)", () => {
    const err = new ExtractError("المهلة خلصت", 504, "OCR_TIMEOUT");
    expect(ocrPageFailurePolicy(err)).toBe("skip");
  });

  it("فشل خدمة/رد غير مفهوم/خطأ غريب ⇒ skip — لا استثناء يوصل للمستند", () => {
    expect(
      ocrPageFailurePolicy(new ExtractError("خدمة مش متاحة", 502, "OCR_UPSTREAM_FAILED")),
    ).toBe("skip");
    expect(
      ocrPageFailurePolicy(new ExtractError("رد غير مفهوم", 502, "OCR_BAD_RESPONSE")),
    ).toBe("skip");
    expect(ocrPageFailurePolicy(new Error("boom"))).toBe("skip");
    expect(ocrPageFailurePolicy(undefined)).toBe("skip");
  });

  it("regression: كود الكوتة الافتراضي القديم (EXTRACTION_FAILED) ما كانش بيتتعرف عليه — دلوقتي الكوتة بترمي OCR_QUOTA_EXCEEDED", () => {
    // callOcrSpace نفسها بترمي بالكود ده عند /limit|quota|exceed/ —
    // الاختبار بيثبت أن السياسة بتتعامل معاه كفشل دائم (توقف مبكر).
    const quota = new ExtractError("limit exceeded", 429, "OCR_QUOTA_EXCEEDED");
    expect(quota.code).toBe("OCR_QUOTA_EXCEEDED");
    expect(ocrPageFailurePolicy(quota)).toBe("stop");
  });
});

describe("planOcrPages — سقف OCR وميزانية الصفحات الكبيرة", () => {
  it("مستند مصوّر 40 صفحة مع سقف 12 ⇒ أول 12 بس مرشحة OCR والباقي غير مقروء (partial صادق)", () => {
    const plan = planOcrPages(Array(40).fill(false), 12);
    expect(plan.filter(Boolean)).toHaveLength(12);
    expect(plan.slice(0, 12)).toEqual(Array(12).fill(true));
    expect(plan.slice(12)).toEqual(Array(28).fill(false));
  });

  it("الصفحات اللي ليها نص مدمج عمرها ما بتاخد OCR — الميزانية للمصوّر بس", () => {
    const plan = planOcrPages([true, false, true, false, false], 2);
    expect(plan).toEqual([false, true, false, true, false]);
  });

  it("ميزانية صفر ⇒ ولا صفحة OCR (لا استثناء)", () => {
    expect(planOcrPages([false, false], 0)).toEqual([false, false]);
    expect(planOcrPages([], 12)).toEqual([]);
  });
});
