/* ==========================================================================
   📚 Hierarchical Document Summary — تلخيص مستند كامل مع تحقق تغطية الصفحات
   ==========================================================================
   ⚠️ **قاعدة صارمة (قرار المالك §7G)**: ممنوع تلخيص أول جزء من مستند 70
   صفحة بصمت. المنهج:
     1) الوحدات (صفحات) تُقسَّم دفعات صغيرة (لا مستند كامل في سياق واحد).
     2) كل دفعة ⇒ ملخص جزئي بأرقام الصفحات المُغطّاة.
     3) الدمج النهائي من الملخصات الجزئية + تقرير تغطية صريح.
   الصفحات غير المقروءة (مصوّرة فشل OCRها) تُعلَّم في التقرير — لا كذب.
   الـ `complete` مُحقَن (provider-agnostic) ⇒ قابل للاختبار بمزوّد وهمي.
   ========================================================================== */

import { normalizeArabic } from "./page-quality";

export type SummaryUnit = { page: number; text: string; empty: boolean };

/**
 * 🔖 ادعاء واحد في ملخص جزئي — مع دليله النصي.
 * `verified` يعني أن كلماته الجوهرية موجودة فعلًا في نص الصفحات المصدر
 * (مطابقة معجمية منمّقة) — لا يكفي ذكر رقم الصفحة.
 */
export type SummaryClaim = {
  text: string;
  verified: boolean;
  /** الصفحات التي وُجد فيها دليل نصي يدعم الادعاء. */
  evidencePages: number[];
};

export type SummaryCoverage = {
  totalPages: number;
  /** صفحات وصل محتواها فعليًا لأحد الملخصات الجزئية. */
  pagesCovered: number[];
  /** صفحات فارغة/غير مقروءة — مصرّح بها في النتيجة النهائية. */
  unreadPages: number[];
};

export type DocumentSummaryResult = {
  summary: string;
  sectionSummaries: Array<{
    pages: number[];
    summary: string;
    /** 🔖 P2: ادعاءات الملخص الجزئي مع أدلتها النصية. */
    claims: SummaryClaim[];
  }>;
  coverage: SummaryCoverage;
  /** تغطية كاملة = كل الصفحات غير الفارغة اتلخصت **و**كل الادعاءات لها دليل. */
  complete: boolean;
  /** 🔖 P2: عدد الادعاءات غير المتحققة (بلا دليل نصي) — للعرض الصادق. */
  unverifiedClaims: number;
};

export type SummarizeOptions = {
  /** دالة إكمال LLM مُحقنة — (prompt) ⇒ نص. ترمي عند الفشل. */
  complete: (prompt: string) => Promise<string>;
  /** أقصى صفحات في الدفعة الواحدة (default 8). */
  pagesPerBatch?: number;
  /** أقصى حروف من كل صفحة تدخل الدفعة (default 3500). */
  charsPerPage?: number;
};

const DEFAULT_PAGES_PER_BATCH = 8;
const DEFAULT_CHARS_PER_PAGE = 3500;

/** تقسيم الوحدات غير الفارغة لدفعات متتالية (ترتيب الصفحات محفوظ). */
export function batchUnits(
  units: SummaryUnit[],
  pagesPerBatch: number,
): SummaryUnit[][] {
  const usable = units.filter((u) => !u.empty && u.text.trim().length > 0);
  const batches: SummaryUnit[][] = [];
  for (let i = 0; i < usable.length; i += pagesPerBatch) {
    batches.push(usable.slice(i, i + pagesPerBatch));
  }
  return batches;
}

/** برومبت ملخص جزء — صريح في أرقام الصفحات للمصدر. */
function sectionPrompt(batch: SummaryUnit[], charsPerPage: number): string {
  const body = batch
    .map((u) => `【صفحة ${u.page}】\n${u.text.slice(0, charsPerPage)}`)
    .join("\n\n");
  const pageList = batch.map((u) => u.page).join("، ");
  return `لخّص محتوى الصفحات (${pageList}) من محاضرة أكاديمية في 4-6 نقاط بالعربية. حافظ على المصطلحات التقنية كما هي، واذكر رقم الصفحة بين قوسين عند كل نقطة، ولا تخترع محتوى غير موجود.\n\n${body}`;
}

/** برومبت الدمج النهائي. */
function mergePrompt(
  sections: Array<{ pages: number[]; summary: string }>,
  unread: number[],
): string {
  const body = sections
    .map((s) => `• الصفحات (${s.pages.join("، ")}):\n${s.summary}`)
    .join("\n\n");
  const unreadNote =
    unread.length > 0
      ? `\n\n⚠️ صفحات لم يُقرأ محتواها (${unread.join("، ")}) — أشر إلى ذلك في نهاية الملخص بجملة واحدة.`
      : "";
  return `اكتب ملخصًا شاملًا منسّقًا (عناوين + نقاط) لمستند أكاديمي من ملخصات أجزائه بالترتيب. لا تكرر، ولا تخترع، والمصطلحات كما هي.${unreadNote}\n\n${body}`;
}

/** استخراج أرقام الصفحات المُغطّاة فعليًا من رد الملخص الجزئي (تحقق تغطية). */
export function extractCoveredPages(
  summaryText: string,
  batchPages: number[],
): number[] {
  const covered: number[] = [];
  for (const page of batchPages) {
    // الصفحة مُغطّاة لو رقمها ذُكر في سياق «صفحة N» داخل الملخص.
    const re = new RegExp(`صفحة\\s*${page}(\\D|$)`);
    if (re.test(summaryText)) covered.push(page);
  }
  return covered;
}

/* ═══════════ 🔖 التحقق من الادعاءات بأدلة نصية (P2) ═══════════ */

/** كلمات وظيفية لا تحمل محتوى — تُستبعد من مطابقة الأدلة. */
const STOPWORDS = new Set([
  "فيه", "في", "من", "على", "عن", "الى", "إلى", "التي", "الذي", "الذين",
  "هذا", "هذه", "ذلك", "تلك", "مع", "كل", "بعض", "بين", "عند", "لقد", "قد",
  "كان", "كانت", "يكون", "حتى", "كما", "لكن", "او", "أو", "ام", "أم", "ثم",
  "بل", "ان", "أن", "ما", "لا", "لم", "لن", "اذا", "إذا", "هو", "هي", "هم",
  "نحن", "and", "the", "for", "with", "this", "that", "from", "are", "was",
  "ملخص", "يشير", "يعرض", "يذكر", "صفحه", "صفحات", "نقاط", "مهمه",
]);

/** أدنى كلمات جوهرية لتُعدّ الجملة ادعاءً قابلاً للتحقق. */
const MIN_CLAIM_TOKENS = 2;
/** نسبة الكلمات الجوهرية الموجودة في المصدر حتى يُعدّ الادعاء مُتحقَّقًا. */
const VERIFIED_TOKEN_RATIO = 0.5;

/** توليد صيغ البحث للكلمة: نفسها + بدون «ال» التعريف + بدون واو العطف. */
function tokenVariants(token: string): string[] {
  const variants = new Set<string>([token]);
  if (token.startsWith("ال") && token.length > 4) variants.add(token.slice(2));
  if (token.startsWith("و") && token.length > 4) variants.add(token.slice(1));
  return [...variants];
}

/**
 * يفحص نص ملخص جزئي ضد نص صفحاته المصدر ويصنّف كل جملة (ادعاء):
 * مُتحقَّقة (كلماتها الجوهرية موجودة في المصدر) أو غير متحققة.
 *
 * ⚠️ **الجملة بلا كلمات جوهرية كافية (< 2) لا تُعدّ ادعاءً** — لا تحمل
 * معلومة قابلة للتحقق أصلًا، فلا تُحتسب ضد التغطية ولا لصالحها.
 */
export function verifyClaims(
  summaryText: string,
  sourcePages: Array<{ page: number; text: string }>,
): SummaryClaim[] {
  const normalizedPages = sourcePages.map((p) => ({
    page: p.page,
    text: normalizeArabic(p.text),
  }));

  const sentences = summaryText
    .split(/[.،؛!؟\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10);

  const claims: SummaryClaim[] = [];
  for (const sentence of sentences) {
    const tokens = normalizeArabic(sentence)
      .split(/\s+/)
      .map((t) => t.replace(/[^\u0600-\u06FFa-z0-9]/g, ""))
      .filter((t) => t.length >= 4 && !STOPWORDS.has(t));

    if (tokens.length < MIN_CLAIM_TOKENS) continue;

    const evidencePages: number[] = [];
    let matched = 0;
    for (const token of tokens) {
      const variants = tokenVariants(token);
      const supportingPage = normalizedPages.find((p) =>
        variants.some((v) => p.text.includes(v)),
      );
      if (supportingPage) {
        matched += 1;
        if (!evidencePages.includes(supportingPage.page)) {
          evidencePages.push(supportingPage.page);
        }
      }
    }

    claims.push({
      text: sentence,
      verified: matched / tokens.length >= VERIFIED_TOKEN_RATIO,
      evidencePages: evidencePages.sort((a, b) => a - b),
    });
  }
  return claims;
}

export async function summarizeDocument(
  units: SummaryUnit[],
  options: SummarizeOptions,
): Promise<DocumentSummaryResult> {
  const pagesPerBatch = options.pagesPerBatch ?? DEFAULT_PAGES_PER_BATCH;
  const charsPerPage = options.charsPerPage ?? DEFAULT_CHARS_PER_PAGE;

  const unread = units.filter((u) => u.empty).map((u) => u.page);
  const batches = batchUnits(units, pagesPerBatch);

  if (batches.length === 0) {
    return {
      summary: "",
      sectionSummaries: [],
      coverage: {
        totalPages: units.length,
        pagesCovered: [],
        unreadPages: unread,
      },
      complete: false,
      unverifiedClaims: 0,
    };
  }

  // 1) ملخصات الأجزاء — تسلسليًا (احترام TPM للمزوّد، لا دفعات متوازية).
  //    ⚠️ **التغطية مُتحقَّقة من المخرجات الفعلية لا مفترضة**: الصفحة لا
  //    تُعدّ مُغطّاة إلا لو رد النموذج على دفعتها ذكر رقمها صراحةً
  //    (`extractCoveredPages`). فشل نداء الدفعة (مزوّد/مهلة) **لا يُسقط
  //    الملخص كله** — صفحات الدفعة تُعلَّم غير مُغطّاة وتُكمّل الباقي.
  const sectionSummaries: Array<{
    pages: number[];
    summary: string;
    claims: SummaryClaim[];
  }> = [];
  const verifiedCovered = new Set<number>();
  let unverifiedClaims = 0;
  for (const batch of batches) {
    const pages = batch.map((u) => u.page);
    try {
      const text = await options.complete(sectionPrompt(batch, charsPerPage));
      // 🔖 تحقق الادعاءات ضد نص الصفحات المصدر — الأدلة من المحتوى نفسه.
      const claims = verifyClaims(text, batch);
      unverifiedClaims += claims.filter((c) => !c.verified).length;
      sectionSummaries.push({ pages, summary: text.trim(), claims });
      for (const page of extractCoveredPages(text, pages)) verifiedCovered.add(page);
    } catch (err) {
      // صفحات الدفعة الفاشلة تبقى خارج verifiedCovered ⇒ complete=false
      // صادقة بدل كذبة «اكتمل». فشل الدمج النهائي وحده هو اللي يرمي.
      console.error(`summary: فشلت دفعة الصفحات (${pages.join("، ")}) — تُعلَّم غير مُغطّاة`, err);
    }
  }

  // 2) الدمج النهائي — بلا ملخصات جزئية لا يوجد ما يُدمج (فشل صريح).
  if (sectionSummaries.length === 0) {
    throw new Error("summary: كل الدفعات فشلت — لا يوجد ملخص جزئي واحد.");
  }
  const merged = await options.complete(mergePrompt(sectionSummaries, unread));

  // 3) تحقق التغطية: الصفحات المُغطّاة = المُتحقَّق منها من ردود النموذج.
  const missingUsable = units.filter(
    (u) => !u.empty && u.text.trim().length > 0 && !verifiedCovered.has(u.page),
  );

  return {
    summary: merged.trim(),
    sectionSummaries,
    coverage: {
      totalPages: units.length,
      pagesCovered: [...verifiedCovered].sort((a, b) => a - b),
      unreadPages: unread,
    },
    // 🔖 الاكتمال الصادق: تغطية كل الصفحات القابلة **و**كل ادعاء له دليل نصي.
    complete: missingUsable.length === 0 && unverifiedClaims === 0,
    unverifiedClaims,
  };
}
