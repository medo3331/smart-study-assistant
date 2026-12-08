/* ==========================================================================
   🔍 Page Quality & Watermark Detection — تقييم جودة كل صفحة + كشف العلامات
   المائية بأمان. **نقية بالكامل** (نص دخل ⇒ حكم خرج): تُحسب عند الطلب من
   نص الصفحات المخزّن، فلا تحتاج أعمدة قاعدة بيانات جديدة ولا هجرة.
   ==========================================================================
   قواعد صارمة (قرار المالك P2):
     - فشل/ضعف صفحة **لا يُسقط المستند** — كل صفحة تحمل حالتها ودرجتها.
     - العلامة المائية المتكررة تُكتشف وتُنقّح، لكن **النص التعليمي المكرر
       (مثل عنوان المادة مرة كل صفحة) لا يُحذف أبدًا** — شرط التكرار داخل
       الصفحة الواحدة يميّز العلامة المائية (تتكرر مرات عديدة في الصفحة)
       عن أي محتوى مشروع.
     - النص الأصلي يبقى محفوظًا (`originalText`) للمقارنة مع المنقّح.
   ========================================================================== */

/** حالة جودة الصفحة — صريحة ومُعلنة، لا حالة صامتة. */
export type PageQualityLevel = "confirmed" | "partial" | "unreadable";

export type PageQuality = {
  level: PageQualityLevel;
  /** 0-1 — ثقة تقديرية في أن النص يمثل محتوى الصفحة الحقيقي. */
  score: number;
  /** أقصر سبب مقروء للحالة (للعرض في الواجهة لاحقًا). */
  reason: string;
};

export type WatermarkDetection = {
  detected: boolean;
  /** الأسطر المرشحة كعلامة مائية (منمّقة) — للعرض والتدقيق. */
  lines: string[];
  /** عدد الصفحات التي ظهر فيها كل مرشح. */
  occurrences: number[];
};

/** أقل عدد حروف ماديّة نعتبر به الصفحة «فيها نص» — نفس عتبة extract-text. */
const MIN_MATERIAL_CHARS = 12;

/** عتبات تقييم الجودة — محافظة: الشك يرفع الصنف لأعلى (أقل ثقة). */
const PARTIAL_MIN_CHARS = 60;
/** نسبة الرموز المشوّهة التي تجعل الصفحة غير مقروءة. */
const UNREADABLE_GARBAGE_RATIO = 0.25;
/** نسبة الحروف من إجمالي المحتوى — تحتها النص «رمادي» (رموز وأرقام غالبة). */
const PARTIAL_LETTER_RATIO = 0.35;

/** إزالة التشكيل وتوحيد الألف/الياء/التاء المربوطة — للمطابقة النصية. */
export function normalizeArabic(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670]/g, "") // تشكيل
    .replace(/\u0640/g, "") // تطويل
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase();
}

/**
 * نسبة «الرموز المشوّهة» في النص — علامات استخراج فاشل: `�`، أنماط
 * `(cid:N)` من PDF بلا خطوط مضمّنة، وحروف تحكم غير قابلة للعرض.
 */
export function garbageRatio(text: string): number {
  const chars = text.replace(/\s/g, "");
  if (chars.length === 0) return 0;
  const cidMatches = text.match(/\(cid:\d+\)/g)?.length ?? 0;
  // كل (cid:N) يمثل عادةً حرفًا كاملًا فاشل — نزنه كعدة حروف مشوهة.
  const cidChars = cidMatches * 7;
  const bad =
    (text.match(/[\uFFFD\u0000-\u0008\u000E-\u001F]/g)?.length ?? 0) + cidChars;
  return Math.min(bad / chars.length, 1);
}

/** نسبة الحروف الأبجدية (عربي/لاتيني) من إجمالي المحتوى غير الفراغي. */
export function letterRatio(text: string): number {
  const chars = text.replace(/\s/g, "");
  if (chars.length === 0) return 0;
  const letters = (text.match(/[\u0600-\u06FF\u0750-\u077Fa-zA-Z]/g) ?? []).length;
  return letters / chars.length;
}

/**
 * تقييم جودة صفحة واحدة من نصها — **قاعدة واحدة للجميع**: أينما احتجنا
 * الحكم على صفحة (رفع، تلخيص، استرجاع) تُستدعى هذه الدالة نفسها، فلا
 * يوجد حكم مكرر أو متضارب، ولا حاجة لتخزين النتيجة (قابلة لإعادة الحساب).
 */
export function assessPageQuality(text: string): PageQuality {
  const material = text.replace(/\s/g, "");

  if (material.length < MIN_MATERIAL_CHARS) {
    return {
      level: "unreadable",
      score: 0,
      reason: "لا يوجد نص كافٍ في الصفحة (فارغة أو فشل استخراجها).",
    };
  }

  const garbage = garbageRatio(text);
  if (garbage >= UNREADABLE_GARBAGE_RATIO) {
    return {
      level: "unreadable",
      score: Math.max(0, 1 - garbage),
      reason: "نص مشوّه (رموز غير مقروءة) — الاستخراج فشل فعليًا.",
    };
  }

  const letters = letterRatio(text);
  if (material.length < PARTIAL_MIN_CHARS || letters < PARTIAL_LETTER_RATIO) {
    return {
      level: "partial",
      score: Math.round(Math.min(letters + 0.3, 0.8) * 100) / 100,
      reason: "نص جزئي أو ضعيف الجودة — قابلة للقراءة بحذر.",
    };
  }

  return {
    level: "confirmed",
    score: Math.round((1 - garbage) * 100) / 100,
    reason: "نص واضح ومقروء.",
  };
}

/* ═══════════════════════ كشف العلامات المائية ═══════════════════════ */

/** أدنى عدد صفحات لتقديم حكم علامة مائية — أقل من ذلك: دليل غير كافٍ. */
const WATERMARK_MIN_PAGES = 4;
/** نسبة الصفحات التي يجب أن يظهر فيها المرشح ليُعتبر علامة مائية. */
const WATERMARK_PAGE_RATIO = 0.6;
/** العلامة المائية تتكرر **داخل** الصفحة — هذا ما يميزها عن عنوان متكرر. */
const WATERMARK_REPEATS_IN_PAGE = 2;

/**
 * يكشف أسطر العلامات المائية المتكررة عبر صفحات المستند.
 *
 * ⚠️ **أمان المحتوى**: المرشح يجب أن يتواجد في ≥60% من الصفحات **و**يتكرر
 * ≥2 مرة داخل صفحة واحدة على الأقل (العلامات المائية القطرية تتكرر مرات
 * عديدة في كل صفحة؛ عنوان المادة أو رأس صفحة تعليمي يظهر مرة واحدة).
 * محتوى تعليمي يتكرر في صفحات قليلة لا يبلغ العتبتين معًا أبدًا.
 * مستند أقل من 4 صفحات ⇒ لا حكم (دليل غير كافٍ).
 */
export function detectWatermark(pagesText: string[]): WatermarkDetection {
  const pageCount = pagesText.length;
  if (pageCount < WATERMARK_MIN_PAGES) {
    return { detected: false, lines: [], occurrences: [] };
  }

  // عدّاد: السطر المنمّق ⇒ { عدد الصفحات التي ظهر فيها، هل تكرر داخل صفحة }.
  const stats = new Map<string, { pages: number; repeatsInPage: boolean }>();

  for (const page of pagesText) {
    const perLine = new Map<string, number>();
    for (const rawLine of page.split(/\n+/)) {
      const line = normalizeArabic(rawLine).trim();
      // أسطر قصيرة جدًا أو طويلة جدًا ليست علامات مائية نموذجية.
      if (line.length < 8 || line.length > 120) continue;
      perLine.set(line, (perLine.get(line) ?? 0) + 1);
    }
    for (const [line, count] of perLine) {
      const entry = stats.get(line) ?? { pages: 0, repeatsInPage: false };
      entry.pages += 1;
      if (count >= WATERMARK_REPEATS_IN_PAGE) entry.repeatsInPage = true;
      stats.set(line, entry);
    }
  }

  const lines: string[] = [];
  const occurrences: number[] = [];
  const threshold = Math.ceil(pageCount * WATERMARK_PAGE_RATIO);
  for (const [line, { pages, repeatsInPage }] of stats) {
    if (pages >= threshold && repeatsInPage) {
      lines.push(line);
      occurrences.push(pages);
    }
  }

  return {
    detected: lines.length > 0,
    lines,
    occurrences,
  };
}

/**
 * ينقّح نص صفحة من أسطر العلامة المائية المكتشفة.
 *
 * ⚠️ **لا يحذف شيئًا آخر**: مطابقة سطر-كامل منمّقة فقط — كلمة داخل جملة
 * تعليمية تمرّ بسلام. النص الأصلي يبقى معروضًا للمقارنة (`originalText`
 * في extract-text) — التنقيح لا يُطبَّق إلا على النص المفهرس/المُلخَّص.
 */
export function stripWatermark(
  text: string,
  watermarkLines: string[],
): { text: string; changed: boolean } {
  if (watermarkLines.length === 0) return { text, changed: false };

  const targets = new Set(watermarkLines.map((l) => normalizeArabic(l).trim()));
  const kept: string[] = [];
  let changed = false;

  for (const rawLine of text.split(/\n+/)) {
    if (targets.has(normalizeArabic(rawLine).trim())) {
      changed = true;
      continue;
    }
    kept.push(rawLine);
  }

  return { text: kept.join("\n").trim(), changed };
}
