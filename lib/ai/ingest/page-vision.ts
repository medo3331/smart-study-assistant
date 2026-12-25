/* ==========================================================================
   🔭 Page Vision (P3) — فهم الصفحات **غير المقروءة فقط** عبر موديل رؤية.
   ==========================================================================
   قاعدة التكلفة الصارمة (قرار المالك P0/P3):
     - OCR أولًا (رخيص) — الرؤية للصفحات اللي فشل OCRها بس.
     - سقف صفحات لكل مستند (default 4) + مستندات كبيرة تتدرّج partial.
     - ممنوع إرسال صفحة نفسها مرتين: كاش بمفتاح بصمة صورة الصفحة (sha256).
     - فشل الرؤية لصفحة **لا يُسقط المستند** — الصفحة تفضل غير مقروءة.
   الغاية: `PAGE_VISION_DISABLED=1` (opt-out) — والتفعيل التلقائي فقط
   لو فيه مزوّد رؤية متاح فعليًا (OpenRouter مُتحقق، Gemini لو مفتاح
   صالح الصيغة `AIza…` أو `AQ.…` — انظر `isPlausibleGeminiKey`).
   ========================================================================== */

import { createHash } from "crypto";

import { GeminiProvider, isPlausibleGeminiKey } from "@/lib/ai/gemini";
import { OpenRouterProvider } from "@/lib/ai/openrouter";

/** أقل عدد حروف نعتبر به رد الرؤية نصًا مفيدًا — نفس عتبة extract-text. */
const MIN_VISION_CHARS = 12;

/** برومبت النسخ الحرفي — صريح ضد الاختراع والوصف. */
const PAGE_TRANSCRIBE_PROMPT =
  "هذه صورة صفحة من مادة أكاديمية. انسخ كل النص الدراسي الظاهر حرفيًا " +
  "بالعربية والإنجليزية كما هو، مع الحفاظ على الترتيب والعناوين. " +
  "لا تصف الصورة، ولا تخترع أي نص غير ظاهر، ولا تضيف تعليقات. " +
  "إذا لم يكن فيها نص واضح قابل للقراءة أجب بكلمة واحدة: EMPTY";

/** كاش نتائج الرؤية — بصمة الصورة ⇒ النص. يمنع نداءً مكررًا لنفس الصفحة. */
const visionCache = new Map<string, string>();
const VISION_CACHE_MAX = 200;

export function clearVisionCacheForTests(): void {
  visionCache.clear();
}

/** هل الرؤية مفعّلة؟ (opt-out عبر PAGE_VISION_DISABLED — الافتراضي مفعّلة) */
export function isPageVisionEnabled(): boolean {
  const disabled = process.env.PAGE_VISION_DISABLED?.trim().toLowerCase();
  return disabled !== "1" && disabled !== "true";
}

/** سقف صفحات الرؤية لكل مستند — للتكلفة (default 4). */
export function maxVisionPages(): number {
  const parsed = Number(process.env.PAGE_VISION_MAX_PAGES);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 4;
}

/**
 * سقف صفحات الرؤية **الأساسية** لكل مستند (P-V2) — Gemini يُجرَّب أولًا
 * قبل ocr.space (أسرع وأدق، ويقطع مهلة 25s/صفحة وكوتة OCR). منفصل عن سقف
 * «الرؤية للمشكوك» عشان صفحات OCR الفاشلة تفضل ليها فرصتها. default 8،
 * opt-out بـ PAGE_VISION_PRIMARY_MAX_PAGES=0.
 */
export function maxVisionPrimaryPages(): number {
  const parsed = Number(process.env.PAGE_VISION_PRIMARY_MAX_PAGES);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 8;
}

/** هل فيه مزوّد رؤية متاح فعليًا؟ (يمنع تفعيل وهمية بلا مفاتيح) */
export function hasVisionProvider(): boolean {
  return (
    !!process.env.OPENROUTER_API_KEY?.trim() ||
    isPlausibleGeminiKey(process.env.GEMINI_API_KEY)
  );
}

function cachePut(key: string, value: string): void {
  if (visionCache.size >= VISION_CACHE_MAX) {
    // أقدم مدخل يُطرد (Map تحافظ على ترتيب الإدراج).
    const oldest = visionCache.keys().next().value;
    if (oldest !== undefined) visionCache.delete(oldest);
  }
  visionCache.set(key, value);
}

/**
 * سلسلة مزوّدي الرؤية المشتركة — Gemini (بمفتاح صالح الصيغة) ثم OpenRouter.
 * @returns النص، أو null لو كل المرشحين فشلوا. **لا يرمي أبدًا.**
 */
async function callVisionWithFallback(
  pngBytes: Uint8Array,
  prompt: string,
  context: { pageNumber: number },
): Promise<string | null> {
  const base64 = Buffer.from(pngBytes).toString("base64");
  const candidates = [
    // Gemini أولًا **فقط** بمفتاح صالح الصيغة — المفتاح الباطل الحالي يُتخطى.
    { available: isPlausibleGeminiKey(process.env.GEMINI_API_KEY), create: () => new GeminiProvider() },
    // OpenRouter nemotron VL — مُتحقق حيًّا (المسار الفعلي للرؤية اليوم).
    { available: !!process.env.OPENROUTER_API_KEY?.trim(), create: () => new OpenRouterProvider() },
  ].filter((c) => c.available);

  for (const candidate of candidates) {
    try {
      const provider = candidate.create();
      const result = await provider.analyzeMedia({
        data: base64,
        mimeType: "image/png",
        prompt,
      });
      return result.content.trim();
    } catch (err) {
      console.error(
        `page-vision: فشل مزوّد الرؤية للصفحة ${context.pageNumber} — جاري تجربة التالي:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  return null;
}

/**
 * ينسخ نص صفحة مصوّرة عبر موديل رؤية — للصفحات اللي فشل OCRها فقط.
 *
 * @returns النص المنسوخ، أو `null` لو الرؤية معطّلة/لا مزوّد/فشل/الصفحة
 *   غير قابلة للقراءة. **لا يرمي أبدًا** — فشل صفحة لا يُسقط المستند.
 */
export async function transcribePageWithVision(
  pngBytes: Uint8Array,
  context: { pageNumber: number },
): Promise<string | null> {
  if (!isPageVisionEnabled() || !hasVisionProvider()) return null;

  // كاش بمفتاح بصمة الصورة نفسها — نفس الصفحة لا تُرسل مرتين أبدًا.
  const cacheKey = createHash("sha256").update(pngBytes).digest("hex");
  const cached = visionCache.get(cacheKey);
  // القيمة الفارغة المُكاشاة = «غير قابلة للقراءة» ⇒ null صريح.
  if (cached !== undefined) return cached === "" ? null : cached;

  const text = await callVisionWithFallback(pngBytes, PAGE_TRANSCRIBE_PROMPT, context);
  if (
    text === null ||
    text === "EMPTY" ||
    text.replace(/\s/g, "").length < MIN_VISION_CHARS
  ) {
    // المزوّد شاف الصفحة وقال غير قابلة للقراءة — نكاشيها كفشل صريح
    // (قيمة فارغة = لا نعيد النداء لنفس الصفحة).
    cachePut(cacheKey, "");
    return null;
  }
  cachePut(cacheKey, text);
  return text;
}

/**
 * 🔍 P4b — تحليل **منطقة محددة** من صفحة (قصّة سيرفر-سايد من الملف الأصلي).
 *
 * يختلف عن النسخ الحرفي: البرومبت حر (شرح/مقارنة/استخراج أسئلة) والمردود
 * شرح وليس نصًا حرفيًا. مدفوع عبر Credits في المسار المستدعي — هنا فقط
 * التنفيذ المحمي بالكاش وسلسلة المزوّدين.
 *
 * @returns الشرح، أو null (لا مزوّد/فشل/رد تافه). لا يرمي أبدًا.
 */
export async function analyzePageRegion(
  pngBytes: Uint8Array,
  context: { pageNumber: number; prompt: string },
): Promise<string | null> {
  if (!isPageVisionEnabled() || !hasVisionProvider()) return null;

  // كاش: بصمة (القصّة + السؤال) — نفس الجزء بنفس السؤال لا يُرسل مرتين.
  const cacheKey = createHash("sha256")
    .update(pngBytes)
    .update(`\u0000${context.prompt}`)
    .digest("hex");
  const cached = visionCache.get(cacheKey);
  if (cached !== undefined) return cached === "" ? null : cached;

  const text = await callVisionWithFallback(pngBytes, context.prompt, {
    pageNumber: context.pageNumber,
  });
  if (text === null || text.replace(/\s/g, "").length < MIN_VISION_CHARS) {
    cachePut(cacheKey, "");
    return null;
  }
  cachePut(cacheKey, text);
  return text;
}
