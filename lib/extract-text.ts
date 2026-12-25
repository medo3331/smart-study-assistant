import mammoth from 'mammoth';
import { extractText, getDocumentProxy, renderPageAsImage } from 'unpdf';
// ⚠️ استخراج PPTX — `jszip` (من `docx`/`mammoth`/`pptxgenjs`) و`xmldom`
//    (من `mammoth`). الاتنين **مش direct** في package.json — بس جايين من
//    deps مباشرة موجودة، فمستقرة. (تفصيل في `extractPptxSlides`.)
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';

// 🧾 Shadow metering (Phase A) — قياس فقط: لا حجز، لا خصم، لا تعديل رصيد.
import { recordShadowUsage } from './ai/shadow-meter';
// 🔍 P2: جودة الصفحة + كشف/تنقيح العلامات المائية — دوال نقية من نص الصفحة.
import {
  assessPageQuality,
  detectWatermark,
  stripWatermark,
  type PageQuality,
  type WatermarkDetection,
} from './ai/ingest/page-quality';
// 🔭 P3: رؤية الصفحات غير المقروءة فقط — بعد فشل OCR (سقف + كاش بصمة الصورة).
import {
  hasVisionProvider,
  isPageVisionEnabled,
  maxVisionPages,
  maxVisionPrimaryPages,
  transcribePageWithVision,
} from './ai/ingest/page-vision';

/** نوع سياق القياس المظلي — نفس عقد `ShadowMeterContext` في lib/ai/shadow-meter.ts. */
type ExtractMetering = { userId: string | null; operationId?: string | null; idempotencyKey: string };

/* ==========================================================================
   🎨 canvas للـ PDF → صورة (Node.js)
   ============================================================================

   ⚠️ **`renderPageAsImage` في Node بيطلب `canvasImport`** — من غيره بيرمي:
   ```
   Parameter "canvasImport" is required in Node.js environment.
   ```
   و`@napi-rs/canvas` **مثبّت** (م`<unpdf` كـ transitive dep) ⇒ بنمرّره
   استيراد كسول.

   ⚠️ **ليه ده مهمHistorically**: مسار **الـ OCR للـ PDF المصوّر** كان
   بيستدعي `renderPageAsImage` **من غير** `canvasImport` ⇒ كان **بيفشل
   دايمًا** (والخطأ كان متقطّع في catch ⇒ الصفحات بتفضل فاضية والطالب
   بيشوف «صفحات مش متقراية» من غير سبب حقيقي).

   ⇒ التكلفة: ~٠ (الحزمة موجودة) — والمكسب: **الـ OCR بيرجع يشتغل**
   + **معاينة مصغّرة** لصفحة 1.
   ========================================================================== */

/** استيراد كسول للـ canvas — بيحمّله بس وقت الحاجة. */
const canvasImport = () => import('@napi-rs/canvas');
/** رندرة صفحة PNG — مشتركة بين OCR ومسار صورة الصفحة (P4b). */
export { canvasImport as renderCanvasImport };
// PDF parsing is intentionally loaded dynamically inside extractTextFromFile so
// ordinary chat requests never evaluate pdfjs-dist (which requires browser
// globals such as DOMMatrix in Node.js).

/* ==========================================================================
   استخراج النص من ملف مرفوع — الكود المشترك بين راوتين

   ليه اتفصل عن `app/api/analyze-file/route.ts`:
   راوت الديمو المفتوح (`/api/demo`) محتاج نفس القراءة بالظبط بس بحدود
   أصغر بكتير. نسخ الكود كان معناه إن أي إصلاح في قراءة العربي (زي
   حكاية إنجن ٢) يتعمل مرتين — والمرة التانية هتتنسي.

   الفرق الوحيد بين الاستخدامين هو **الحدود**، فالحدود بقت باراميتر
   والمنطق واحد.

   ⚠️ الملف ده مالوش أي علاقة بالمصادقة ولا بحدود الاستخدام — الراوت
   اللي بيناديه هو المسؤول عن ده. الوحدة دي بتقرا ملف وبس.
   ========================================================================== */

/** خطأ بنعرف نصه للمستخدم — أي حاجة تانية بتتحول لرسالة عامة. */
export class ExtractError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 422, code = 'EXTRACTION_FAILED') {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'ExtractError';
  }
}

/** أقل عدد حروف نعتبره نتيجة مقبولة قبل ما نجرّب إنجن أقوى. */
const MIN_USEFUL_CHARS = 12;
/** مهلة نداء الـ OCR — من غيرها الراوت يقدر يستنى للأبد. */
const OCR_TIMEOUT_MS = 25_000;
/**
 * ⚠️ **عدد صفحات PDF اللي بتتقرا بالـ OCR** — سقف تكلفة قابل للضبط.
 *
 * سطر واحد في المستند (مفيش text layer) ⇒ **كل** الصفحات محتاجة OCR.
 * بس كل صفحة = نداء ocr.space بـ ٢٥ ثانية timeout ⇒ الحد الأقصى الأمني
 * هو السقف + ميزانية زمن (أسفل) معًا.
 *
 * ⚠️ **السقف ده للتكلفة مش للقدرة** — الصفحات اللي فوق السقف بتتعلّم
 *   `empty: true` ⇒ المستند يتحفظ `partial` والـ UI يصرّح بالصفحات
 *   اللي متقراشت (مش نعمل كذب). المستند الكبير بيتعالج **تدريجيًا**:
 *   الصفحات المدمجة (text layer) بتتقرا كلها بلا OCR خالص — الـ OCR
 *   للصفحات المصوّرة بس.
 *
 * ⚙️ `OCR_MAX_PAGES` (اختياري في البيئة) — الافتراضي ١٢ (اترفع من ٦ مع
 *    ميزانية الزمن اللي بتحمي من تجاوز مهلة الدالة). مسجّل في
 *    `docs/TECH_DEBT.md` N-013: الحل الدائم OCR محلي بـ tesseract.js.
 */
const MAX_OCR_PDF_PAGES = (() => {
  const parsed = Number(process.env.OCR_MAX_PAGES);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 12;
})();

/**
 * ⏱️ **ميزانية زمن الـ OCR لمستند واحد** (ملي ثانية).
 *
 * كل نداء OCR ممكن يستنى لـ ٢٥ ثانية (وممكن محاولتين لكل صفحة) ⇒ من غير
 * ميزانية، سقف صفحات عالي ممكن يطول أكتر من مهلة الدالة (300s في
 * files/complete) ويوقف الرفع كله. الميزانية بتخلي الـ OCR يوقف في نص
 * الوقت ويصنّف الباقي غير مقروء — المستند بيكمل رفعًا partial.
 */
const OCR_TIME_BUDGET_MS = 150_000;

/**
 * 📄 **.scale المعاينة المصغّرة**.
 *
 * صفحة A4 عند 72dpi ≈ 595px عرض ⇒ `0.25` ≈ **149px** — كفاية لمعاينة
 * في شبكة الملفات (العرض الفعلي ٤٤px ⇒ ٣x للأجهزة الـ retina).
 *
 * ⚠️ **ليه مش أكبر**: المعاينة بتتخزّن كـ base64 في قاعدة البيانات ⇒
 * كل ٠٫٠١ زيادة في الـ scale = ~١٠ ك.ب زيادة لكل ملف.
 */
const THUMBNAIL_SCALE = 0.25;

type OcrAttempt = { engine: 1 | 3 };

export type FileKind = 'pdf' | 'pptx' | 'docx' | 'xlsx' | 'image' | 'text';

/**
 * ⚠️ **نوع الوحدة اللي بنعدّ بيها** — بيختلف حسب نوع الملف:
 *   pdf  → صفحة
 *   pptx → شريحة
 *   docx → فقرة (الـ DOCX مالوش صفحات ثابتة — الـ page count ناتج
 *          rendering مش data، فالمرجع الصحيح هو الفقرة)
 *   نص/صورة → وحدة واحدة
 */
export type DocumentUnitKind = 'page' | 'slide' | 'paragraph';

/** وحدة واحدة (صفحة/شريحة/فقرة) بنصّها. */
export type ExtractedPage = {
  /** 0-based — الداخلي. */
  index: number;
  /** 1-based — اللي بنعرضه للطالب («صفحة ٤»). */
  number: number;
  text: string;
  kind: DocumentUnitKind;
  /** اتقرا بالـ OCR (مش نص مدمج). */
  viaOcr: boolean;
  /** مفيش نص خالص (صفحة مصوّرة اتخطّت بسبب السقف). */
  empty: boolean;
  /** 🔍 P2: النص **قبل** تنقيح العلامة المائية — للمقارنة (لو اتغيّر بس). */
  originalText?: string;
  /** 🔍 P2: جودة الصفحة — تقييم نقّي من نصها النهائي (confirmed/partial/unreadable). */
  quality?: PageQuality;
  /** 🔭 P3: اتقرا بموديل رؤية (بعد فشل OCR) — للشفافية في القياس. */
  viaVision?: boolean;
};

/** المستند بعد الاستخراج: النص المدمج + الوحدات مقصوصة وحدة وحدة. */
export type ExtractedDocument = {
  /** النص المدمج — مطابق لسلوك `extractTextFromFile` القديم. */
  text: string;
  pages: ExtractedPage[];
  pageCount: number;
  kind: FileKind;
  /** أرقام الوحدات اللي متقرتش (1-based) — عشان الـ UI يصرّح. */
  unread: number[];
  /**
   * 📄 **معاينة مصغّرة** (data URL) لأول صفحة/شريحة.
   *
   * بتتخزّن في `documents.thumbnail` وتظهر في شبكة الملفات. الـ PDF بس
   * (للـ PPTX/DOCX مافيش رندر server-side من غير LibreOffice).
   *
   * ⚠️ **مش حرجة**: فشل الرندر **مش** بيفشل الرفع (المعاينة اختيارية).
   */
  thumbnail?: string;
  /** 🔍 P2: العلامات المائية المكتشفة عبر صفحات المستند (لو فيه). */
  watermark?: WatermarkDetection;
};

/** بيحدد نوع الملف من الـ MIME والامتداد، أو null لو مش مدعوم. */
export function detectFileKind(fileType: string, fileName: string): FileKind | null {
  const lower = fileName.toLowerCase();

  if (fileType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';

  // ⚠️ PPTX — كان مش مدعوم خالص (مافيش ingestion للـ pptx في المشروع).
  //    الـ MIME الرسمي + الامتداد (المتصفحات بيبعتوا أنواع تانية أحياناً).
  if (
    fileType ===
      'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    lower.endsWith('.pptx')
  ) {
    return 'pptx';
  }

  if (
    fileType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.docx')
  ) {
    return 'docx';
  }

  // ⚙️ XLSX/XLS — جداول: كل ورقة = وحدة فهرسة (Phase 0.5e).
  if (
    fileType ===
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    fileType === 'application/vnd.ms-excel' ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls')
  ) {
    return 'xlsx';
  }

  if (fileType.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/.test(lower)) {
    return 'image';
  }

  if (
    ['text/plain', 'text/markdown', 'text/csv', 'application/json'].includes(fileType) ||
    /\.(txt|md|csv|json)$/.test(lower)
  ) {
    return 'text';
  }

  return null;
}

/**
 * ينادي ocr.space مرة واحدة بإنجن محدد ويرجّع النص.
 * ⚠️ أهم حاجة هنا: **إنجن ٢ مش بيدعم العربي خالص.** الكود القديم كان
 * بيبعت `OCREngine=2` مع `language=ara`، وocr.space بيتجاهل الـ language
 * بالكامل من غير أي خطأ ويرجّع حروف لاتينية مخربطة أو نص فاضي — وده
 * اللي كان بيوصل للمستخدم كرسالة "مقدرتش أقرا الصورة" وهو الصورة سليمة.
 * العربي موجود على إنجن ١ (أسرع، كوتة ٢٥ ألف) وإنجن ٣ (أدق وبيقرا خط
 * اليد، بس أبطأ وكوتته منفصلة ٢٥٠٠).
 *
 * 🔍 مُصدَّرة للاختبارات (fetch-mock لمسار الكوتة/المفتاح) — الباقي داخلي.
 */
export async function callOcrSpace(
  apiKey: string,
  buffer: Uint8Array,
  fileName: string,
  mimeType: string,
  { engine }: OcrAttempt
): Promise<string> {
  const form = new FormData();
  // النوع لازم يتمرر مع الـ Blob — Blob من غير type بيوصلهم
  // كـ application/octet-stream فيرجّع "Unable to recognize the file type"
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), fileName);
  form.append('OCREngine', String(engine));
  // إنجن ٣ بياخد auto بس، وإنجن ١ محتاج كود اللغة صريح
  form.append('isOverlayRequired', 'false');
  form.append('scale', 'true');
  form.append('detectOrientation', 'true');

  let response: Response;
  try {
    response = await fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      headers: { apikey: apiKey },
      body: form,
      signal: AbortSignal.timeout(OCR_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    console.error('OCR fetch failed:', err);
    throw new ExtractError(
      timedOut
        ? 'قراءة الصورة خدت وقت طويل. جرّب صورة أصغر أو أوضح.'
        : 'مقدرتش أوصل لخدمة قراءة الصور. جرّب تاني بعد شوية.',
      timedOut ? 504 : 502,
      timedOut ? 'OCR_TIMEOUT' : 'OCR_UPSTREAM_FAILED'
    );
  }

  // الكود القديم كان بيعمل response.json() على طول — لو رجع 403 أو
  // صفحة HTML كان بيرمي SyntaxError ويطلع للمستخدم كـ ٥٠٠ مبهمة
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('OCR HTTP error:', response.status, detail.slice(0, 300));
    throw new ExtractError(
      response.status === 403
        ? 'مفتاح خدمة قراءة الصور مرفوض. لازم يتراجع.'
        : 'خدمة قراءة الصور مش متاحة دلوقتي. جرّب تاني بعد شوية.',
      502,
      'OCR_UPSTREAM_FAILED'
    );
  }

  const result = await response.json().catch(() => null);
  if (!result || typeof result !== 'object') {
    throw new ExtractError('رد غير مفهوم من خدمة قراءة الصور.', 502, 'OCR_BAD_RESPONSE');
  }

  // ErrorMessage بييجي مرة string ومرة array على حسب نوع الفشل
  const rawError = (result as { ErrorMessage?: unknown }).ErrorMessage;
  const errorText = Array.isArray(rawError)
    ? rawError.join(' | ')
    : typeof rawError === 'string'
      ? rawError
      : '';

  if ((result as { IsErroredOnProcessing?: boolean }).IsErroredOnProcessing) {
    console.error('OCR processing error:', errorText || result);
    // الكوتة والمفتاح بيرجعوا جوه ErrorMessage مش كـ HTTP status
    if (/E550|invalid.*api key/i.test(errorText)) {
      throw new ExtractError('مفتاح خدمة قراءة الصور غير صالح.', 502, 'OCR_AUTH_FAILED');
    }
    if (/limit|quota|exceed/i.test(errorText)) {
      throw new ExtractError(
        'خدمة قراءة الصور وصلت حدها اليومي. جرّب بكرة أو ابعت الملف كنص.',
        429,
        // ⚠️ الكود لازم يطابق اللي بيفحصه مستهلكو الـ OCR (`OCR_QUOTA_EXCEEDED`)
        //    — كان بيرمي بالكود الافتراضي `EXTRACTION_FAILED` فما كانش
        //    بيتتعرف عليه أبداً وكل صفحة بعدها كانت بتنادي الكوتة الفاضية.
        'OCR_QUOTA_EXCEEDED'
      );
    }
    throw new ExtractError('مقدرتش أقرا الصورة. جرّب صورة أوضح.', 422, 'IMAGE_NO_TEXT');
  }

  // ParsedResults بييجي null في بعض حالات الفشل و [] في التايم أوت
  const parsed = (result as { ParsedResults?: unknown }).ParsedResults;
  if (!Array.isArray(parsed) || parsed.length === 0) return '';

  // بناخد كل الصفحات مش أول واحدة بس — PDF مصوّر بيرجّع نتيجة لكل صفحة
  return parsed
    .map((page) => {
      const text = (page as { ParsedText?: unknown }).ParsedText;
      return typeof text === 'string' ? text : '';
    })
    .join('\n\n')
    .trim();
}

/**
 * بيجرّب إنجن ١ بالعربي الأول (سريع وكوتته كبيرة)، ولو رجع لا شيء
 * أو نص تافه بيرقّي لإنجن ٣ (بيقرا خط اليد و٢٠٠+ لغة).
 * كده الحالة الشائعة بتفضل رخيصة والصور الصعبة لسه بتشتغل.
 */
async function extractTextFromImage(
  apiKey: string,
  buffer: Uint8Array,
  fileName: string,
  mimeType: string,
  // 🧾 Shadow metering — اختياري: كل محاولة engine تُسجَّل (قياس فقط).
  metering?: ExtractMetering & { keySuffix?: string }
): Promise<string> {
  const attempts: OcrAttempt[] = [{ engine: 1 }, { engine: 3 }];

  let lastError: ExtractError | null = null;
  // أحسن نص لقيناه لحد دلوقتي — نص قصير أفيد للمستخدم من رسالة خطأ
  let bestText = '';

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const startedAt = Date.now();
    try {
      const text = await callOcrSpace(apiKey, buffer, fileName, mimeType, attempt);
      if (metering) {
        void recordShadowUsage({
          ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey + (metering.keySuffix ?? '') },
          feature: 'ocr',
          unit: 'pages',
          units: 1,
          attemptNo: i,
          provider: 'ocr.space',
          model: `engine-${attempt.engine}`,
          status: 'completed',
          latencyMs: Date.now() - startedAt,
        });
      }
      if (text.replace(/\s/g, '').length >= MIN_USEFUL_CHARS) return text;
      // نص قصير من إنجن ١ = يستاهل نجرّب الأقوى قبل ما نستسلم
      if (text.trim().length > bestText.length) bestText = text.trim();
    } catch (err) {
      if (metering) {
        void recordShadowUsage({
          ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey + (metering.keySuffix ?? '') },
          feature: 'ocr',
          unit: 'pages',
          units: 0,
          attemptNo: i,
          provider: 'ocr.space',
          model: `engine-${attempt.engine}`,
          status: 'error',
          latencyMs: Date.now() - startedAt,
        });
      }
      if (err instanceof ExtractError) {
        lastError = err;
        // مفتاح غلط أو كوتة خلصت: تكرار المحاولة مش هيفيد.
        // بس لو معانا نص من محاولة قبلها منرميهوش — أي نص أفيد من رسالة خطأ
        if (err.status === 502 || err.status === 429) {
          if (bestText) return bestText;
          throw err;
        }
      } else {
        console.error('OCR attempt failed:', err);
        lastError = new ExtractError('مقدرتش أقرا الصورة. جرّب صورة أوضح.');
      }
    }
  }

  if (bestText) return bestText;
  if (lastError) throw lastError;
  return '';
}

/**
 * سياسة التعامل مع فشل OCR لصفحة — **نقية** (بدون شبكة/ملفات) عشان تتاختبار.
 *
 * - `'stop'`: فشل **دائم** (مفتاح مرفوض أو كوتة خلصت) — أي نداء بعده
 *   هيفشل بنفس الطريقة، فبنوقف بدل ما نضيّع كوتة وزمن على فشل مضمون.
 * - `'skip'`: فشل **عابر** (مهلة/خدمة واطلعة/رد غير مفهوم) — الصفحة
 *   تتعلّم غير مقروءة والباقي يكمّل.
 *
 * ⚠️ مافيش حالة «إسقاط المستند» — فشل صفحة واحدة عمره ما بيسقط الملف كله.
 */
export function ocrPageFailurePolicy(err: unknown): 'stop' | 'skip' {
  if (err instanceof ExtractError) {
    if (err.code === 'OCR_AUTH_FAILED' || err.code === 'OCR_QUOTA_EXCEEDED') {
      return 'stop';
    }
  }
  return 'skip';
}

/**
 * بيخطط أي صفحات PDF محتاجة OCR — **نقية** وقابلة للاختبار.
 *
 * الصفحات اللي ليها نص مدمج كفاية بتتجاهل خالص، وميزانية OCR (السقف)
 * بتتوزع على الصفحات الفاضية **بالترتيب** — الصفحات اللي بعد نفاد
 * الميزانية بتفضل غير مقروءة (المستند بيكمل partial بدل ما يفشل).
 */
export function planOcrPages(
  pageUsable: boolean[],
  maxOcrPages: number,
): boolean[] {
  let budget = Math.max(Math.floor(maxOcrPages), 0);
  return pageUsable.map((usable) => {
    if (usable || budget <= 0) return false;
    budget -= 1;
    return true;
  });
}

export type ExtractOptions = {
  /** أقصى حجم للملفات اللي بتتحلل محلياً (PDF/Word/نص). */
  maxFileBytes: number;
  /**
   * أقصى حجم للصور — أقل بكتير لأن الخطة المجانية في ocr.space بترفض
   * أي صورة أكبر من ١ ميجا **عن طريق الـ API** (الـ ٥ ميجا المكتوبة على
   * موقعهم بتاعة الرفع اليدوي من المتصفح).
   */
  maxImageBytes: number;
  /** أقصى طول نص بنرجّعه. */
  maxTextChars: number;
  /**
   * 🧾 Shadow metering (Phase A) — اختياري: كل نداء ocr.space فعلي يُسجَّل
   *   قياسًا فقط في `ai_usage_events` (لا حجز، لا خصم، لا تعديل رصيد).
   *   سعر الصفحة الفعلي مجهول (plan-only) ⇒ cost_usd_est = null دايمًا.
   */
  metering?: { userId: string | null; operationId?: string | null; idempotencyKey: string };
  /**
   * ⏱️ P2: ميزانية زمن الـ OCR بالمللي ثانية — **للحقن في الاختبارات**.
   * الافتراضي `OCR_TIME_BUDGET_MS` (150s). قيمة 0 ⇒ قطع فوري (بلا نداءات).
   */
  ocrTimeBudgetMs?: number;
  /**
   * 🔭 سقف صفحات الرؤية للمشكوك فقط (بعد فشل OCR) — اختياري: الباقات
   *    المدفوعة بتترفع عن الافتراضي (`maxVisionPages()`).
   */
  visionMaxPages?: number;
  /**
   * 🚀 سقف صفحات الرؤية الأساسية (Gemini قبل ocr.space) — اختياري: الباقات
   *    المدفوعة بتترفع عن الافتراضي (`maxVisionPrimaryPages()`).
   */
  visionPrimaryMaxPages?: number;
};

/* ═══════════════════════════ استخراج PPTX ═══════════════════════════ */

/**
 * ⚠️ **ليه `jszip` + `xmldom` مش `officeparser`**:
 *   `officeparser` بيطلع **نص واحد مدمج** — واحنا محتاجين **حدود
 *   الشرائح بالظبط** (كل شريحة = مرجع/anchor). بنقرا الـ OOXML مباشرة:
 *   `ppt/slides/slideN.xml` فيه نصوص الشريحة في `<a:t>`.
 *
 *   ومكافأة: `ppt/notesSlides/notesSlideN.xml` فيه **ملاحظات المُقدِّم
 *   الأصلية** ⇒ نقدر نستخدمها كمصدر إضافي.
 *
 *   ⚠️ **التبعيات مش direct**: `jszip` جاية من `docx`/`mammoth`/`pptxgenjs`
 *   (كلهم direct) و`@xmldom/xmldom` من `mammoth` (direct). فمستقرة طول
 *   ما الـ deps المباشرة موجودة. (لو هنضيفهم لـ package.json، محتاجين
 *   نعملها في نفس الـ PR بتاع ترقية Next عشان ما نعملش تعارض.)
 */

/** رقم الشريحة من اسم الملف — للترتيب الرقمي (مش الأبجدي). */
function slideNumberFromPath(path: string): number {
  const match = /slide(\d+)\.xml$/i.exec(path);
  return match ? Number(match[1]) : 0;
}

/** يقرا نصوص `<a:t>` من XML بتاع DrawingML. */
function readDrawingText(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const all = doc.getElementsByTagName("*");
  const parts: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i] as unknown as {
      localName?: string;
      namespaceURI?: string;
      textContent?: string;
    };
    // ⚠️ `a:t` بس — الـ namespace بيمنع أي عنصر تاني اسمه `t`.
    if (el.localName !== "t") continue;
    if (!el.namespaceURI || !el.namespaceURI.includes("drawingml")) continue;
    const text = (el.textContent ?? "").trim();
    if (text) parts.push(text);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * يستخرج شرائح العرض (نص + ملاحظات) من ملف PPTX.
 *
 * ⚠️ **ترتيب الشرائح رقمي مش أبجدي**: `slide10.xml` لازم تيجي بعد
 *    `slide2.xml` — الترتيب الأبجدي بيرتّب ١٠ قبل ٢ وبيدمّر التسلسل.
 */
async function extractPptxSlides(
  buffer: ArrayBuffer
): Promise<Array<{ text: string; notes: string }>> {
  const zip = await JSZip.loadAsync(buffer);

  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => slideNumberFromPath(a) - slideNumberFromPath(b));

  const slides: Array<{ text: string; notes: string }> = [];

  for (const slidePath of slidePaths) {
    const entry = zip.file(slidePath);
    if (!entry) continue;

    const xml = await entry.async("text");
    const text = readDrawingText(xml);

    // ⚠️ **الـ notes مرتبطة بالـ slide عن طريق الـ rels** — الترقيم
    //    `notesSlideN` مش مضمون يطابق `slideN`.
    let notes = "";
    try {
      const relsPath = slidePath.replace(
        /slides\/(slide\d+\.xml)$/i,
        "slides/_rels/$1.rels"
      );
      const relsEntry = zip.file(relsPath);
      if (relsEntry) {
        const relsXml = await relsEntry.async("text");
        const relsDoc = new DOMParser().parseFromString(relsXml, "text/xml");
        const rels = relsDoc.getElementsByTagName("Relationship");
        for (let i = 0; i < rels.length; i++) {
          const rel = rels[i] as unknown as {
            getAttribute?: (n: string) => string | null;
          };
          const type = rel.getAttribute?.("Type") ?? "";
          if (!type.endsWith("/notesSlide")) continue;
          const target = rel.getAttribute?.("Target") ?? "";
          // ⚠️ الـ Target نسبي لجوه `ppt/slides/` ⇒ نطبّعه.
          const notesPath = target.startsWith("/")
            ? target.slice(1)
            : `ppt/slides/${target.replace(/^\.\//, "")}`.replace("slides/../", "");
          const notesEntry = zip.file(notesPath);
          if (!notesEntry) continue;
          notes = readDrawingText(await notesEntry.async("text"));
          break;
        }
      }
    } catch (err) {
      // ⚠️ الـ notes مش حرجة — لو مانعرفش نجيبها، نمشي كمان.
      console.error("pptx notes read failed:", err);
    }

    slides.push({ text, notes });
  }

  return slides;
}

/* ════════════════════════════ DOCX HTML → نص ═══════════════════════════ */

/** فكّ الـ HTML entities اللي mammoth بيسيبها في المخرج (`&amp;` … إلخ). */
function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    // ⚠️ `&amp;` آخر واحدة — عشان `&amp;lt;` تطلع `&lt;` مش `<`.
    .replace(/&amp;/g, '&');
}

/**
 * بيبوّض HTML مخرج `mammoth.convertToHtml` لنص خام — **والعناوين بتتشاور
 * بعلامة `#`** (Markdown) عشان التقسيم الوعي بالعناوين
 * (`isHeadingLine` في `lib/text-structure.ts`) يقدر يقصّ عندها.
 *
 * ⚠️ **ليه `convertToHtml` مش `extractRawText`**: الـ raw text بيضيّع بنية
 * العناوين خالص — ملف Word فيه «الفصل الأول / الفصل الثاني» بيرجع كتلة نص
 * واحدة، والتقسيم بيتحول لتخمين. الـ HTML بيدينا العناوين الحقيقية من
 * الملف نفسه (أنماط Heading 1-6 في Word) بدل التخمين بالكلمات المفتاحية.
 *
 * ⚠️ **القوائم (`<li>`) لازم تتقرا**: الإصدار القديم كان بيمسك `<h1-6>/<p>`
 * بس ⇒ عناصر القوائم (تعريفات، خطوات، نقاط مهمة) كانت بتضيع **بصمت** من
 * مستندات Word. هنا بمشي على الوسوم بالترتيب وأمسك `li` كمان، والتداخل
 * (`<li>` جوه `<li>` عبر قائمة فرعية) بيتعامل معاه بمطابقة قوس-قوس مش
 * regex جشع — العنصر الأب مبيبتلعش نص ابنه والعكس.
 *
 * ⚠️ **صافية وقابلة للاختبار** — مافيش mammoth هنا، HTML نص بس.
 */
export function docxHtmlToText(html: string): string {
  const blocks: string[] = [];

  /** عنصر مفتوح لسه ماتقفلش — بنجمّع نصه من الشرائح اللي بين الوسوم. */
  type Frame = {
    tag: string;
    text: string;
    listDepth: number;
    /**
     * موقع أول كتلة **ابن** اتنشرت في `blocks` — نص الأب بينشر عند المرساة
     * دي (قبل أبنائه) عشان ترتيب القراءة يفضل طبيعي مع القوائم المتداخلة.
     */
    firstChildBlock: number | null;
  };
  const stack: Frame[] = [];

  const emit = (frame: Frame, parent: Frame | null) => {
    const text = frame.text.trim();
    if (text !== "") {
      const tag = frame.tag;
      let block: string;
      if (tag.length === 2 && tag[0] === "h") {
        block = `# ${text}`;
      } else if (tag === "li") {
        // عنصر قائمة — علامة `- ` بتحافظ عليه كسطر مستقل (والتداخل بيبان
        // بمستويات المسافة البادئة عشان الترتيب يفضل مفهوم كنص خام).
        block = `${"  ".repeat(Math.max(frame.listDepth - 1, 0))}- ${text}`;
      } else {
        block = text;
      }
      if (frame.firstChildBlock !== null) {
        // الأب عنده أبناء اتنشروا قبله ⇒ نصه بيتحطّ قبلهم (ترتيب القراءة).
        blocks.splice(frame.firstChildBlock, 0, block);
      } else {
        frame.firstChildBlock = blocks.length;
        blocks.push(block);
      }
    }
    // ⚠️ المرساة بتنتشر حتى للعناصر الفاضية (`<ul>`/`<ol>`) — من غيرها
    //    الأب في قائمة متداخلة بينشر بعد أبنائه وترتيب القراءة بيتكسر.
    if (parent && parent.firstChildBlock === null) {
      parent.firstChildBlock = frame.firstChildBlock;
    }
  };

  const tagRe = /<(\/?)(h[1-6]|p|li|ul|ol)\b[^>]*>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    // النص اللي بين الوسم السابق والوسم الحالي — نص العنصر المفتوح الحالي.
    const chunk = html.slice(last, match.index).replace(/<[^>]+>/g, "");
    if (stack.length > 0 && chunk !== "") {
      stack[stack.length - 1].text += decodeHtmlEntities(chunk);
    }
    last = match.index + match[0].length;

    const [, closing, rawTag] = match;
    const tag = rawTag.toLowerCase();

    if (closing) {
      // وسم قافل: نشيل من الستاك لحد ما نلاقي المفتوح المطابق (الوسوم
      // متداخلة صح في مخرج mammoth، بس بنطمن على أي حال).
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          const parent = i > 0 ? stack[i - 1] : null;
          for (let j = stack.length - 1; j >= i; j--) {
            emit(stack[j], j - 1 >= i ? stack[j - 1] : parent);
          }
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const isListItem = tag === "li";
    const listDepth = isListItem
      ? // عمق العنصر = عدد أسلافه من عناصر قوائم (عنصر فرعي جوه عنصر).
        stack.filter((f) => f.tag === "li").length + 1
      : 0;
    stack.push({ tag, text: "", listDepth, firstChildBlock: null });
  }
  // أي نص بعد آخر وسم قافل — عادةً فاضي، بس بنمسكه احتياطًا.
  const tail = html.slice(last).replace(/<[^>]+>/g, "");
  if (stack.length > 0 && tail.trim() !== "") {
    stack[stack.length - 1].text += decodeHtmlEntities(tail);
  }
  for (let j = 0; j < stack.length; j++) {
    emit(stack[j], j > 0 ? stack[j - 1] : null);
  }

  return blocks.join("\n\n");
}

/* ═══════════════════════════ استخراج المستند ═══════════════════════════ */

/**
 * بيقرا ملف مرفوع وبيحوّله لـ **وحدات** (صفحات/شرائح/فقرات).
 *
 * ⚠️ **ليه دالة جديدة مش تعديل على `extractTextFromFile`**: الـ function
 *    القديمة بترجّع `string` وليها ٤+ مستهلكين (راوت الـ analyze-file،
 *    راوت الديمو، مرفقات الشات، صفحة الـ workspace). تغيير الـ return
 *    type = كسر ٤ مواضع. ⇒ `extractTextFromFile` بقى غلاف رقيق على
 *    `extractDocument` فسلوكه ما بيتغيرش **حرفياً**.
 *
 * ⚠️ **الاستثناء الوحيد (متعمّد، DOCX بس)**: نص DOCX بيرجع بعناوينه
 *    متشارة بـ `#` — تحسين لجودة التقسيم، مش تغيير للعقد: نفس التوقيع،
 *    نفس الحدود، ونفس بنية الفقرات. ملفات PDF/PPTX/صور/نصوص مابتتلمسش.
 */
export async function extractDocument(
  file: File,
  options: ExtractOptions
): Promise<ExtractedDocument> {
  if (file.size === 0) {
    throw new ExtractError('الملف فاضي.', 400, 'FILE_EMPTY');
  }

  // النوع الأول، وبعدين البافر — مش العكس. قراءة ٨ ميجا في الذاكرة
  // عشان نكتشف بعدها إن النوع مش مدعوم هدر.
  const kind = detectFileKind(file.type, file.name);
  if (!kind) {
    throw new ExtractError('نوع الملف غير مدعوم حالياً', 415, 'UNSUPPORTED_FILE_TYPE');
  }

  const sizeLimit = kind === 'image' ? options.maxImageBytes : options.maxFileBytes;
  if (file.size > sizeLimit) {
    const mb = Math.round((sizeLimit / (1024 * 1024)) * 10) / 10;
    throw new ExtractError(
      kind === 'image'
        ? `الصورة كبيرة على خدمة القراءة (الحد ${mb} ميجا). صغّرها أو خد سكرين شوت للجزء المهم بس.`
        : `الملف كبير جداً. أقصى حجم مسموح ${mb} ميجا.`,
      413
    );
  }

  const buffer = new Uint8Array(await file.arrayBuffer());
  let pages: ExtractedPage[] = [];
  let text = '';
  // 📄 المعاينة المصغّرة (PDF بس) — بتتعيّن جوه فرع الـ PDF.
  let thumbnail: string | undefined;

  if (kind === 'pdf') {
    // PDF مكسور أو محمي بباسورد بيرمي من جوه pdf-parse — ده خطأ متوقّع
    // مش كراش، فلازم يوصل للمستخدم كرسالة مفهومة.
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try {
      pdf = await getDocumentProxy(buffer);
    } catch (err) {
      console.error('PDF parse failed:', err);
      throw new ExtractError(
        'مقدرتش أفتح ملف الـ PDF ده. لو محمي بباسورد شيل الحماية وجرّب تاني.',
        422,
        'PDF_PARSE_FAILED'
      );
    }

    // ⚠️ **`mergePages: false`** — الـ overload التاني بتاع `unpdf`
    //    بيرجّع `text: string[]` (نص لكل صفحة) بدل نص مدمج. ده اللي
    //    بيخلّي نقدر نشتغل بالصفحات من غير أي مكتبة تانية.
    let pageTexts: string[] = [];
    try {
      const extracted = await extractText(pdf, { mergePages: false });
      pageTexts = Array.isArray(extracted.text) ? extracted.text : [];
    } catch (err) {
      console.error('PDF text extraction failed:', err);
      throw new ExtractError(
        'مقدرتش أفتح ملف الـ PDF ده. لو محمي بباسورد شيل الحماية وجرّب تاني.',
        422,
        'PDF_PARSE_FAILED'
      );
    }

    // ⚠️ **الـ OCR للصفحات الفاضية بس** (مش للملف كله): ملف نصّه مدمج
    //    بس نصوّر بعد ⇒ الصفحات دي هي اللي محتاجة OCR. التخطيط نقّي
    //    (`planOcrPages`) عشان ميزانية السقف تتوزع بالترتيب وتتاختبار.
    const apiKey = process.env.OCR_SPACE_API_KEY?.trim();
    const ocrPlan = planOcrPages(
      pageTexts.map(
        (raw) => raw.trim().replace(/\s/g, '').length >= MIN_USEFUL_CHARS,
      ),
      MAX_OCR_PDF_PAGES,
    );

    // 📄 **معاينة مصغّرة لأول صفحة** — بتظهر في شبكة الملفات.
    //    ⚠️ **مش حرجة**: أي فشل هنا ما بيأثرش على الرفع (نكمّل بدونها).
    try {
      const rendered = await renderPageAsImage(pdf, 1, {
        scale: THUMBNAIL_SCALE,
        toDataURL: true,
        canvasImport,
      });
      if (typeof rendered === 'string' && rendered.startsWith('data:image/')) {
        thumbnail = rendered;
      }
    } catch (err) {
      console.error('PDF thumbnail failed:', err);
    }

    pages = pageTexts.map((raw, i) => {
      const pageText = raw.trim();
      const usable = pageText.replace(/\s/g, '').length >= MIN_USEFUL_CHARS;
      if (usable) {
        return {
          index: i,
          number: i + 1,
          text: pageText,
          kind: 'page' as const,
          viaOcr: false,
          empty: false,
        };
      }

      if (!apiKey || !ocrPlan[i]) {
        // ⚠️ تجاوزنا السقف (أو مفيش مفتاح) ⇒ الصفحة بتتعلّم فاضية
        //    (والـ UI بيصرّح بالصفحات اللي متقرتش).
        return {
          index: i,
          number: i + 1,
          text: '',
          kind: 'page' as const,
          viaOcr: false,
          empty: true,
        };
      }
      return {
        index: i,
        number: i + 1,
        text: '',
        kind: 'page' as const,
        viaOcr: true,
        empty: true,
      };
    });

    // ⚠️ الـ OCR **متزامن** — بنعمله في loop تاني بعد الـ map (عشان
    //    ترتيب الأولوية: الصفحات الفاضية بالترتيب).
    //    ⚠️ **عزل الفشل على مستوى الصفحة**: فشل صفحة واحدة (مهلة/خدمة/رد
    //    فاضي) **عمره ما** بيرمي ولا بيسقط المستند كله — الصفحة بتفضل
    //    غير مقروءة والباقي بيكمل. الاستثناء الوحيد للإيقاف (مش الرمي):
    //    فشل **دائم** (مفتاح مرفوض/كوتة خلصت) — كل نداء بعده هيفشل بنفس
    //    الطريقة، فبنوقف بدل ما نضيّع كوتة/زمن على فشل مضمون.
    if (apiKey) {
      const ocrStartedAt = Date.now();
      const ocrBudgetMs = Math.max(options.ocrTimeBudgetMs ?? OCR_TIME_BUDGET_MS, 0);
      // 🔭 P3: سقف صفحات الرؤية لكل مستند — للمشكوك فقط (بعد فشل OCR).
      //    🆙 حسب الباقة: النداء ممكن يحقن سقف أعلى من الافتراضي (pro/ultra).
      let visionBudget =
        isPageVisionEnabled() && hasVisionProvider()
          ? Math.max(options.visionMaxPages ?? 0, maxVisionPages())
          : 0;
      // 🚀 P-V2: الرؤية **الأساسية** — Gemini يُجرَّب قبل ocr.space لكل صفحة
      //    ممسوحة (أسرع بكتير من مهلة 25s/صفحة، وأدق في العربية، ومش بياخد
      //    من كوتة OCR). منفصلة عن سقف المشكوك عشان الفشل بعد OCR يفضل له فرصة.
      //    🆙 حسب الباقة: النداء ممكن يحقن سقف أعلى من الافتراضي (pro/ultra).
      let visionPrimaryBudget =
        isPageVisionEnabled() && hasVisionProvider()
          ? Math.max(options.visionPrimaryMaxPages ?? 0, maxVisionPrimaryPages())
          : 0;
      for (const page of pages) {
        if (!page.viaOcr) continue;
        // ⏱️ ميزانية الزمن: ما خلصت ⇒ الباقي يتعلّم غير مقروء (partial صادق)
        //    بدل ما مهلة الدالة توقف الرفع كله.
        if (Date.now() - ocrStartedAt >= ocrBudgetMs) {
          console.warn(
            `extract-text: ميزانية زمن الـ OCR خلصت — الصفحات من ${page.number} بتتعلّم غير مقروءة`,
          );
          break;
        }
        let renderedBytes: Uint8Array | null = null;
        try {
          const rendered = await renderPageAsImage(pdf, page.number, {
            scale: 1.5,
            toDataURL: false,
            // ⚠️ **لازم في Node** — من غيره `renderPageAsImage` بيرمي
            //    «canvasImport is required» ⇒ الـ OCR بيفشل دايمًا.
            canvasImport,
          });
          renderedBytes = new Uint8Array(rendered as ArrayBuffer);
          // 🚀 P-V2 — الرؤية الأساسية: Gemini قبل ocr.space. النجاح ⇒ الصفحة
          //    اتحلت وفينشر الـ OCR خالص. الفشل/النص التافه ⇒ OCR كالعادة.
          if (visionPrimaryBudget > 0) {
            visionPrimaryBudget -= 1;
            const primaryStartedAt = Date.now();
            try {
              const primaryText = await transcribePageWithVision(renderedBytes, {
                pageNumber: page.number,
              });
              if (options.metering) {
                void recordShadowUsage({
                  ctx: {
                    userId: options.metering.userId,
                    operationId: options.metering.operationId ?? null,
                    idempotencyKey: `${options.metering.idempotencyKey}:vp${page.number}`,
                  },
                  feature: 'vision',
                  unit: 'pages',
                  units: 1,
                  attemptNo: 0,
                  provider: 'page-vision-primary',
                  status: primaryText ? 'completed' : 'error',
                  latencyMs: Date.now() - primaryStartedAt,
                });
              }
              if (primaryText && primaryText.replace(/\s/g, '').length >= MIN_USEFUL_CHARS) {
                page.text = primaryText.trim();
                page.empty = false;
                page.viaVision = true;
                continue; // الصفحة اتحلت بالرؤية — الـ OCR مش محتاج
              }
            } catch (err) {
              console.warn(`extract-text: فشل الرؤية الأساسية لصفحة ${page.number} — هجرّب OCR:`, err);
            }
          }
          const ocrText = await extractTextFromImage(
            apiKey,
            renderedBytes,
            `page-${page.number}.png`,
            'image/png',
            // 🧾 لكل صفحة مفتاح مستقل — التفرّد على مستوى (الطلب، الصفحة).
            options.metering
              ? { ...options.metering, keySuffix: `:p${page.number}` }
              : undefined
          );
          page.text = ocrText.trim();
          page.empty = page.text.replace(/\s/g, '').length < MIN_USEFUL_CHARS;
        } catch (err) {
          if (ocrPageFailurePolicy(err) === 'stop') {
            console.error(
              `extract-text: فشل OCR دائم (كوتة/مفتاح) — إيقاف محاولات الصفحات المتبقية من ${page.number}:`,
              err,
            );
            break;
          }
          // فشل عابر — صفحة واحدة بس تتعلم غير مقروءة والباقي يكمّل.
          console.error(`extract-text: فشل OCR لصفحة ${page.number} (اتخطّت):`, err);
        }
        // 🔭 **الرؤية للمشكوك فقط**: OCR فشل أو رجّع نص تافه ⇒ محاولة رؤية
        //    واحدة للصفحة (ضمن السقف). فشلها ما يرمي — الصفحة تفضل غير مقروءة.
        if (page.empty && renderedBytes && visionBudget > 0) {
          visionBudget -= 1;
          const visionStartedAt = Date.now();
          try {
            const visionText = await transcribePageWithVision(renderedBytes, {
              pageNumber: page.number,
            });
            if (visionText) {
              page.text = visionText;
              page.empty = visionText.replace(/\s/g, '').length < MIN_USEFUL_CHARS;
              page.viaVision = true;
            }
          } catch (err) {
            console.error(`extract-text: فشل vision لصفحة ${page.number} (اتخطّت):`, err);
          }
          if (options.metering) {
            void recordShadowUsage({
              ctx: {
                userId: options.metering.userId,
                operationId: options.metering.operationId ?? null,
                idempotencyKey: `${options.metering.idempotencyKey}:v${page.number}`,
              },
              feature: 'vision',
              unit: 'pages',
              units: 1,
              attemptNo: 0,
              provider: 'page-vision',
              status: page.viaVision ? 'completed' : 'error',
              latencyMs: Date.now() - visionStartedAt,
            });
          }
        }
      }
    }

    text = pages.map((p) => p.text).join('\n\n');
  } else if (kind === 'pptx') {
    const slides = await extractPptxSlides(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength
      ) as ArrayBuffer
    );
    if (slides.length === 0) {
      throw new ExtractError(
        'مفيش شرائح في الملف ده (أو الملف مش عرض تقديمي سليم).',
        422,
        'PPTX_NO_SLIDES'
      );
    }
    pages = slides.map((slide, i) => ({
      index: i,
      number: i + 1,
      text: slide.text,
      kind: 'slide' as const,
      viaOcr: false,
      empty: slide.text.trim() === '',
    }));
    text = pages.map((p) => p.text).join('\n\n');
  } else if (kind === 'xlsx') {
    // ⚙️ Phase 0.5e — جداول Excel: كل ورقة عمل = صفحة فهرسة مستقلة،
    //    والصفوف نص أنظف للفهم من CSV خام (فواصل عمودية واضحة).
    //    الصفوف فوق 500 لكل ورقة تُقتطع — الجداول الضخمة تتقسم وحدات بعدها
    //    عادي، والمرجع الكامل يظل في الملف الأصلي.
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(Buffer.from(buffer), { type: 'buffer' });
      pages = wb.SheetNames.map((name, i) => {
        const sheet = wb.Sheets[name];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          blankrows: false,
          defval: '',
        });
        const lines = rows
          .slice(0, 500)
          .map((row) =>
            (row as unknown[])
              .map((cell) => String(cell ?? '').trim())
              .filter(Boolean)
              .join(' | '),
          )
          .filter(Boolean);
        const header = `## ورقة العمل: ${name}`;
        const sheetText = [header, ...lines].join('\n');
        return {
          index: i,
          number: i + 1,
          text: sheetText,
          kind: 'page' as const,
          viaOcr: false,
          empty: lines.length === 0,
        };
      });
      text = pages.map((p) => p.text).join('\n\n');
    } catch (err) {
      console.error('XLSX parse failed:', err);
      throw new ExtractError('مقدرتش أفتح ملف الـ Excel ده. جرّب تحفظه بصيغة xlsx تاني.', 422, 'XLSX_PARSE_FAILED');
    }
  } else if (kind === 'docx') {
    try {
      // ⚠️ `convertToHtml` مش `extractRawText` — التفاصيل فوق عند
      //    `docxHtmlToText`: العناوين الحقيقية من أنماط Word بتفضل موجودة
      //    متشارة بـ `#` بدل ما تضيع في كتلة نص واحدة.
      const result = await mammoth.convertToHtml({ buffer: Buffer.from(buffer) });
      text = docxHtmlToText(result.value);
    } catch (err) {
      console.error('DOCX parse failed:', err);
      throw new ExtractError('مقدرتش أفتح ملف الـ Word ده. جرّب تحفظه تاني.', 422, 'DOCX_PARSE_FAILED');
    }
    // ⚠️ **الـ DOCX مالوش صفحات** — الـ page count ناتج rendering مش
    //    data. فالمرجع الصحيح هو **الفقرة**، مش الصفحة.
    const paragraphs = text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    pages = paragraphs.map((paragraph, i) => ({
      index: i,
      number: i + 1,
      text: paragraph,
      kind: 'paragraph' as const,
      viaOcr: false,
      empty: paragraph.length === 0,
    }));
  } else if (kind === 'image') {
    const apiKey = process.env.OCR_SPACE_API_KEY?.trim();
    // مفتاح OCR ناقص = خطأ صريح، مش طلب مجهول بيفشل بصمت
    if (!apiKey) {
      console.error('extract-text: OCR_SPACE_API_KEY غير معرف');
      throw new ExtractError('تحليل الصور غير متاح حالياً.', 503, 'OCR_NOT_CONFIGURED');
    }

    // النوع اللي بنبعته لـ ocr.space: لو المتصفح مبعتش type
    // بنستنتجه من الامتداد (عشان مش نبعته كـ application/octet-stream
    // اللي ocr.space بيرفضه بـ "Unable to recognize the file type")
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const safeMime = file.type.startsWith('image/')
      ? file.type
      : `image/${ext === 'jpg' ? 'jpeg' : ext}`;

    text = await extractTextFromImage(apiKey, buffer, file.name, safeMime, options.metering);
    pages = [
      {
        index: 0,
        number: 1,
        text: text.trim(),
        kind: 'page',
        viaOcr: true,
        empty: text.trim() === '',
      },
    ];
  } else {
    text = Buffer.from(buffer).toString('utf-8');
    pages = [
      {
        index: 0,
        number: 1,
        text: text.trim(),
        kind: 'page',
        viaOcr: false,
        empty: text.trim() === '',
      },
    ];
  }

  // 🔍 **P2: جودة الصفحات + العلامات المائية** — تُطبَّق على كل الأنواع
  //    بعد اكتمال الاستخراج/الـ OCR:
  //    1) كشف العلامات المائية المتكررة (بحد أدنى 4 وحدات — دليل كافٍ).
  //    2) تنقيح نص الصفحة منها — **النص الأصلي يُحفظ** في `originalText`
  //       للمقارنة، والـ empty يُعاد تقييمه بعد التنقيح.
  //    3) تقييم جودة كل صفحة من نصها النهائي (confirmed/partial/unreadable).
  const watermark = detectWatermark(pages.map((p) => p.text));
  if (watermark.detected) {
    for (const page of pages) {
      const sanitized = stripWatermark(page.text, watermark.lines);
      if (sanitized.changed) {
        page.originalText = page.text;
        page.text = sanitized.text;
        page.empty = page.text.replace(/\s/g, '').length < MIN_USEFUL_CHARS;
      }
    }
  }
  for (const page of pages) {
    page.quality = assessPageQuality(page.text);
  }
  // النص المدمج بعد التنقيح — لا علامة مائية في الفهرسة/الملخص/التصنيف.
  text = pages.map((p) => p.text).join('\n\n');

  if (!text.trim()) {
    throw new ExtractError(
      kind === 'image'
        ? 'مفيش نص واضح في الصورة. اتأكد إن الكلام فيها واضح.'
        : 'مفيش نص اتقرا من الملف ده.',
      422,
      kind === 'image' ? 'IMAGE_NO_TEXT' : 'PDF_NO_TEXT'
    );
  }

  // Strip NULL bytes (U+0000) — they break PostgREST JSON serialization (22P05)
  const cleaned = text.replace(/\x00/g, '');
  const unread = pages.filter((p) => p.empty).map((p) => p.number);

  return {
    // ⚠️ نفس القطع（旧） — عشان `materials.content` يفضل زي ما كان.
    text: cleaned.slice(0, options.maxTextChars),
    pages: pages.map((p) => ({ ...p, text: p.text.replace(/\x00/g, '') })),
    pageCount: pages.length,
    kind,
    unread,
    ...(thumbnail ? { thumbnail } : {}),
    ...(watermark.detected ? { watermark } : {}),
  };
}

/**
 * بيقرا ملف مرفوع ويرجّع نصه. بيرمي `ExtractError` برسالة عربية
 * مفهومة للمستخدم في كل حالات الفشل المتوقّعة.
 *
 * ⚠️ **سلوكه ما يتغيرش خالص** — بقى غلاف على `extractDocument`.
 *    (النص المدمج بيتقصّ بنفس الحد القديم بالظبط.)
 */
export async function extractTextFromFile(
  file: File,
  options: ExtractOptions
): Promise<string> {
  const doc = await extractDocument(file, options);
  return doc.text;
}
