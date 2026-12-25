/**
 * 🌐 P2 — اختبارات OCR الحقيقية: مسار الشبكة بالكامل بـ fetch-mock.
 *
 * تغطي الثغرات التي لم تغطيها اختبارات الوحدات النقية في P1:
 *   1) مسار الكوتة في `callOcrSpace` نفسه (رمي OCR_QUOTA_EXCEEDED).
 *   2) عزل فشل صفحة **داخل المسار الحقيقي** (extractDocument بـ PDF فعلي
 *      مُولَّد برمجيًا) — فشل صفحة والباقي يكمّل.
 *   3) قطع ميزانية الزمن داخل المسار الحقيقي — صفر نداءات شبكة.
 *   4) توقف مبكر عند فشل دائم — لا إهدار نداءات مضمونة الفشل.
 *
 * لا شبكة فعلية: `global.fetch` مُستبدل بالكامل داخل كل اختبار.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";

import { callOcrSpace, extractDocument, ExtractError } from "@/lib/extract-text";
import { clearVisionCacheForTests } from "@/lib/ai/ingest/page-vision";

/* ═══════════ PDF fixture مُولَّد برمجيًا (بلا تبعيات خارجية) ═══════════ */

/**
 * يبني PDF حقيقي بعدد صفحات محدد مع xref سليم.
 * `null` = صفحة بيضاء بلا طبقة نص (تحتاج OCR) — `string` = نص ASCII.
 */
function buildPdf(pages: Array<string | null>): Uint8Array {
  const objects: string[] = [];
  const n = pages.length;
  const kids = pages.map((_, i) => `${3 + i} 0 R`).join(" ");

  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  pages.forEach((_, i) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Contents ${3 + n + i} 0 R /Resources << /Font << /F1 ${3 + 2 * n + i} 0 R >> >> >>`,
    );
  });
  pages.forEach((text) => {
    if (text === null) {
      objects.push(`<< /Length 0 >>\nstream\n\nendstream`);
    } else {
      // كل سطر = عملية نص مستقلة بموضعه — كما في ملفات PDF الحقيقية.
      const lines = text.split("\n");
      const ops = lines
        .map((line, i) => `BT /F1 12 Tf 72 ${700 - i * 20} Td (${line}) Tj ET`)
        .join("\n");
      objects.push(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    }
  });
  pages.forEach(() => {
    objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

function pdfFile(pages: Array<string | null>): File {
  return new File([buildPdf(pages) as unknown as BlobPart], "lecture.pdf", {
    type: "application/pdf",
  });
}

const EXTRACT_OPTIONS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxImageBytes: 1024 * 1024,
  maxTextChars: 100_000,
};

function timeoutError(): Error {
  const err = new Error("The operation was aborted due to timeout");
  err.name = "TimeoutError";
  return err;
}

/** رد ocr.space ناجح بنص مُستخرَج. */
function ocrSuccess(text: string): Response {
  return new Response(
    JSON.stringify({ ParsedResults: [{ ParsedText: text }] }),
    { status: 200 },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OCR_SPACE_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.PAGE_VISION_MAX_PAGES;
  delete process.env.PAGE_VISION_DISABLED;
  delete process.env.PAGE_VISION_PRIMARY_MAX_PAGES;
});

/* ═══════════ 1) مسار الكوتة في callOcrSpace نفسه ═══════════ */

describe("callOcrSpace — مسار الشبكة (fetch-mock)", () => {
  it("كوتة مستنفدة في ErrorMessage ⇒ ExtractError بكود OCR_QUOTA_EXCEEDED (regression: كان EXTRACTION_FAILED)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            IsErroredOnProcessing: true,
            ErrorMessage: "Daily request limit exceeded - 25000",
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    );

    try {
      await callOcrSpace("key", new Uint8Array(10), "p.png", "image/png", { engine: 1 });
      expect.unreachable("كان المفروض يرمي");
    } catch (err) {
      expect(err).toBeInstanceOf(ExtractError);
      expect((err as ExtractError).code).toBe("OCR_QUOTA_EXCEEDED");
      expect((err as ExtractError).status).toBe(429);
    }
  });

  it("مفتاح مرفوض (E550) ⇒ OCR_AUTH_FAILED", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            IsErroredOnProcessing: true,
            ErrorMessage: "Invalid api key E550",
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    );

    await expect(
      callOcrSpace("bad", new Uint8Array(10), "p.png", "image/png", { engine: 1 }),
    ).rejects.toMatchObject({ code: "OCR_AUTH_FAILED" });
  });

  it("رد ناجح ⇒ نص ParsedText لكل الصفحات", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ParsedResults: [{ ParsedText: "نص الصفحة" }] }), { status: 200 })) as unknown as typeof fetch,
    );
    const text = await callOcrSpace("key", new Uint8Array(10), "p.png", "image/png", { engine: 1 });
    expect(text).toBe("نص الصفحة");
  });

  it("HTTP 403 ⇒ OCR_UPSTREAM_FAILED (لا crash خام)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Forbidden", { status: 403 })) as unknown as typeof fetch,
    );
    await expect(
      callOcrSpace("key", new Uint8Array(10), "p.png", "image/png", { engine: 1 }),
    ).rejects.toMatchObject({ code: "OCR_UPSTREAM_FAILED" });
  });
});

/* ═══════════ 2) المسار الحقيقي: عزل فشل صفحة داخل extractDocument ═══════════ */

describe("extractDocument — عزل فشل OCR في المسار الحقيقي (PDF فعلي)", () => {
  it("صفحة مصوّرة تفشل (مهلة) والصفحة التالية تنجح ⇒ المستند يكمّل partial", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        // نداءا الصفحة 1 (إنجن 1 ثم إنجن 3) يفشلان بمهلة؛ الصفحة 2 تنجح.
        if (calls <= 2) throw timeoutError();
        return ocrSuccess("TCP transmission layer provides reliable ordered delivery of segments between hosts across the network with retransmission");
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(pdfFile([null, null]), EXTRACT_OPTIONS);

    expect(doc.pageCount).toBe(2);
    expect(doc.unread).toEqual([1]); // الصفحة 1 غير مقروءة فقط
    expect(doc.pages[0].empty).toBe(true);
    expect(doc.pages[0].quality?.level).toBe("unreadable");
    expect(doc.pages[1].text).toContain("TCP transmission layer");
    expect(doc.pages[1].viaOcr).toBe(true);
    expect(doc.pages[1].quality?.level).toBe("confirmed");
    // الصفحتان اتروحتا بالـ OCR (2 فاشلة + 1 ناجحة) — لا انهيار مبكر.
    expect(calls).toBe(3);
    // النص المدمج يحتوي الصفحة الناجحة — المستند عاش.
    expect(doc.text).toContain("TCP transmission");
  });

  it("فشل دائم (كوتة) على أول صفحة مصوّرة ⇒ توقف مبكر — بقية الصفحات بلا نداءات مهدرة", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return new Response(
          JSON.stringify({
            IsErroredOnProcessing: true,
            ErrorMessage: "Daily request limit exceeded",
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    );

    // مستند بلا أي صفحة مقروءة ⇒ فشل صريح PDF_NO_TEXT (صادق: مفيش نص).
    await expect(
      extractDocument(pdfFile([null, null, null]), EXTRACT_OPTIONS),
    ).rejects.toMatchObject({ code: "PDF_NO_TEXT" });

    // نداء واحد فقط (إنجن 1 من الصفحة 1) — الكوتة رمت ⇒ توقف فوري.
    // لو السياسة ما وقفتش، الصفحتان 2 و3 كانوا ضافوا نداءين إضافيين.
    expect(calls).toBe(1);
  });

  it("كوتة مع صفحة نصية مدمجة ⇒ المستند يكمّل بالصفحة المقروءة (partial صادق)", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ IsErroredOnProcessing: true, ErrorMessage: "limit exceeded" }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    );

    const doc = await extractDocument(
      pdfFile([
        null,
        "Native text layer describes how TCP delivers reliable ordered streams between applications across networks",
      ]),
      EXTRACT_OPTIONS,
    );

    expect(doc.unread).toEqual([1]); // المصوّرة فقط غير مقروءة
    expect(doc.pages[1].text).toContain("Native text layer");
    expect(doc.text).toContain("Native text layer");
  });
});

/* ═══════════ 3) المسار الحقيقي: ميزانية الزمن ═══════════ */

describe("extractDocument — جودة الصفحات + العلامات المائية (تكامل كامل)", () => {
  it("PDF نصي بعلامة مائية قطرية متكررة ⇒ تنقيح + حفظ الأصل + جودة كل صفحة", async () => {
    const WM = "e-commerce_all_chapters 261206_140817";
    const body = (n: number) =>
      `Study body content page ${n}: TCP basics for computer networks and reliable delivery`;
    // العلامة تتكرر مرتين في كل صفحة (كما في الملفات الممسوحة فعليًا).
    const pages = [1, 2, 3, 4].map(
      (n) => `${WM}\n${body(n)}\n${WM}`,
    );

    const doc = await extractDocument(pdfFile(pages), EXTRACT_OPTIONS);

    // العلامة مكتشفة ومصرّحة.
    expect(doc.watermark?.detected).toBe(true);
    expect(doc.watermark?.lines.length).toBeGreaterThan(0);
    // النص المنقّح خالٍ من العلامة.
    expect(doc.text).not.toContain("261206_140817");
    expect(doc.pages.every((p) => !p.text.includes(WM))).toBe(true);
    // النص الأصلي محفوظ للمقارنة.
    for (const page of doc.pages) {
      expect(page.originalText).toContain(WM);
      expect(page.quality?.level).toBe("confirmed");
      // المحتوى التعليمي لم يُمس.
      expect(page.text).toContain(`Study body content page ${page.number}`);
    }
  });
});

describe("extractDocument — ميزانية زمن OCR (حقن ocrTimeBudgetMs)", () => {
  it("ميزانية صفر ⇒ صفر نداءات شبكة والصفحة المصوّرة تتعلّم غير مقروءة", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return ocrSuccess("should never be reached");
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(
      pdfFile([
        null,
        "Native TCP page explains congestion control and flow windows in depth for students",
      ]),
      {
        ...EXTRACT_OPTIONS,
        ocrTimeBudgetMs: 0,
      },
    );

    expect(calls).toBe(0); // قطع فوري قبل أول نداء
    expect(doc.unread).toEqual([1]);
    expect(doc.pages[1].text).toContain("Native TCP page");
    expect(doc.pages[1].quality?.level).toBe("confirmed");
  });
});


/* ═══════════ 4) P3 — الرؤية للمشكوك فقط (تكامل كامل داخل extractDocument) ═══════════ */


/** رد OpenRouter ناجح (شكل OpenAI القياسي) بنص صفحة. */
function openRouterSuccess(text: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: text } }] }),
    { status: 200 },
  );
}

const VISION_REPLY =
  "B2B e-commerce involves electronic transactions between companies while B2C sells directly to consumers online";

describe("extractDocument — الرؤية للمشكوك فقط (fetch-mock: ocr.space + openrouter.ai)", () => {
  beforeEach(() => {
    clearVisionCacheForTests(); // الكاش داخل العملية — لازم يتفرّغ بين الاختبارات
  });

  it("OCR كله بيوقّع (مهلة) ⇒ الصفحات تتفسّر بالرؤية viaVision=true والمستند يعيش", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    // P-V2: بنعطّل الرؤية الأساسية عشان الاختبار ده يختبر مسار «الرؤية
    // للمشكوك فقط» (بعد فشل OCR) بالظبط زي العقد الأصلي.
    process.env.PAGE_VISION_PRIMARY_MAX_PAGES = "0";
    let ocrCalls = 0;
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          visionCalls += 1;
          return openRouterSuccess(VISION_REPLY);
        }
        // api.ocr.space — الخدمة كله واقعة (مهلة على كل المحاولات).
        ocrCalls += 1;
        throw timeoutError();
      }) as unknown as typeof fetch,
    );

    // «p1.» / «p2.»: أقل من MIN_USEFUL_CHARS ⇒ تُعتبر محتاجة OCR،
    // ومحتواها المرسوم مختلف ⇒ صور PNG مختلفة (لا dedupe بالكاش).
    const doc = await extractDocument(pdfFile(["p1.", "p2."]), EXTRACT_OPTIONS);

    expect(ocrCalls).toBeGreaterThan(0); // الـ OCR اتحاول فعلًا قبل الرؤية
    expect(visionCalls).toBe(2); // صفحتان مختلفتان ⇒ نداءا رؤية
    for (const page of doc.pages) {
      expect(page.viaVision).toBe(true);
      expect(page.text).toContain("B2B e-commerce");
      expect(page.empty).toBe(false);
      expect(page.quality?.level).toBe("confirmed");
    }
    expect(doc.unread).toEqual([]); // مفيش صفحات غير مقروءة — الرؤية أنقذتهم
    expect(doc.text).toContain("B2C sells directly");
  });

  it("صفحتان فاضيتان متطابقتان ⇒ كاش الرؤية يمنع النداء المكرر (نداء واحد لصفحتين)", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          visionCalls += 1;
          return openRouterSuccess(VISION_REPLY);
        }
        throw timeoutError();
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(pdfFile([null, null]), EXTRACT_OPTIONS);

    // الصفحتان المرسومتين متطابقتان ⇒ بصمة PNG واحدة ⇒ نداء رؤية واحد فقط.
    expect(visionCalls).toBe(1);
    expect(doc.pages[0].viaVision).toBe(true);
    expect(doc.pages[1].viaVision).toBe(true);
    expect(doc.unread).toEqual([]);
  });

  it("سقف الرؤية PAGE_VISION_MAX_PAGES=1 ⇒ نداء رؤية واحد فقط والباقي يفضل غير مقروء", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    process.env.PAGE_VISION_MAX_PAGES = "1";
    // P-V2: تعطيل الرؤية الأساسية — الاختبار ده لسقف «الرؤية للمشكوك».
    process.env.PAGE_VISION_PRIMARY_MAX_PAGES = "0";
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          visionCalls += 1;
          return openRouterSuccess(VISION_REPLY);
        }
        throw timeoutError(); // OCR واقع دايمًا
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(pdfFile(["p1.", "p2.", "p3."]), EXTRACT_OPTIONS);

    expect(visionCalls).toBe(1); // السقف اتحترم — لا إغراق نداءات
    expect(doc.pages[0].viaVision).toBe(true);
    expect(doc.pages[0].text).toContain("B2B e-commerce");
    for (const page of doc.pages.slice(1)) {
      expect(page.viaVision).toBeUndefined();
      expect(page.quality?.level).toBe("unreadable");
    }
    expect(doc.unread).toEqual([2, 3]); // partial صادق
  });

  it("من غير مفتاح OpenRouter (ولا مفتاح Gemini صالح) ⇒ صفر رؤية والصفحات تبقى غير مقروءة", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    // OPENROUTER_API_KEY مقصود غير مضبوط.
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          visionCalls += 1;
          return openRouterSuccess(VISION_REPLY);
        }
        throw timeoutError();
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(
      pdfFile([null, "Native text page about TCP congestion control and flow windows in depth"]),
      EXTRACT_OPTIONS,
    );

    expect(visionCalls).toBe(0); // لا مزوّد رؤية ⇒ لا نداءات
    expect(doc.unread).toEqual([1]);
    expect(doc.pages[1].text).toContain("Native text page");
  });
});

/* ═══════════ 4b) P-V2 — الرؤية الأساسية (قبل ocr.space) ═══════════ */

describe("extractDocument — الرؤية الأساسية (P-V2: Gemini/OpenRouter قبل OCR)", () => {
  beforeEach(() => {
    clearVisionCacheForTests();
  });

  it("الرؤية الأساسية ناجحة ⇒ الصفحات تتفسّر بالرؤية والـ OCR عمره ما اتنادى", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    let ocrCalls = 0;
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          visionCalls += 1;
          return openRouterSuccess(VISION_REPLY);
        }
        ocrCalls += 1;
        throw timeoutError();
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(pdfFile(["p1.", "p2."]), EXTRACT_OPTIONS);

    expect(visionCalls).toBe(2);
    expect(ocrCalls).toBe(0); // الرؤية حلت الصفحتين — ocr.space مش محتاج
    for (const page of doc.pages) {
      expect(page.viaVision).toBe(true);
      expect(page.text).toContain("B2B e-commerce");
    }
    expect(doc.unread).toEqual([]);
  });

  it("الرؤية الأساسية بتقع ⇒ رجوع لـ OCR كالعادة (عقد الاحتياط محفوظ)", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    let ocrCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          throw new Error("vision provider down");
        }
        ocrCalls += 1;
        return ocrSuccess(`Native OCR page ${ocrCalls} with plenty of useful text content for the student`);
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(pdfFile(["p1.", "p2."]), EXTRACT_OPTIONS);

    expect(ocrCalls).toBeGreaterThan(0); // OCR استُخدم كاحتياط فعليًا
    expect(doc.pages.every((p) => !p.viaVision)).toBe(true);
    expect(doc.unread).toEqual([]);
  });

  it("سقف الرؤية الأساسية PAGE_VISION_PRIMARY_MAX_PAGES=1 ⇒ نداء رؤية واحد والباقي بـ OCR", async () => {
    process.env.OCR_SPACE_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    process.env.PAGE_VISION_PRIMARY_MAX_PAGES = "1";
    let ocrCalls = 0;
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("openrouter.ai")) {
          visionCalls += 1;
          return openRouterSuccess(VISION_REPLY);
        }
        ocrCalls += 1;
        return ocrSuccess(`Native OCR page ${ocrCalls} with plenty of useful text content for the student`);
      }) as unknown as typeof fetch,
    );

    const doc = await extractDocument(pdfFile(["p1.", "p2.", "p3."]), EXTRACT_OPTIONS);

    expect(visionCalls).toBe(1); // السقف اتحترم
    expect(ocrCalls).toBe(2); // الباقي اتقرا بـ OCR كالعادة
    expect(doc.pages[0].viaVision).toBe(true);
    for (const page of doc.pages.slice(1)) {
      expect(page.viaVision).toBeUndefined();
      expect(page.text).toContain("Native OCR page");
    }
    expect(doc.unread).toEqual([]);
  });
});
