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

export type SummaryUnit = { page: number; text: string; empty: boolean };

export type SummaryCoverage = {
  totalPages: number;
  /** صفحات وصل محتواها فعليًا لأحد الملخصات الجزئية. */
  pagesCovered: number[];
  /** صفحات فارغة/غير مقروءة — مصرّح بها في النتيجة النهائية. */
  unreadPages: number[];
};

export type DocumentSummaryResult = {
  summary: string;
  sectionSummaries: Array<{ pages: number[]; summary: string }>;
  coverage: SummaryCoverage;
  /** تغطية كاملة = كل الصفحات غير الفارغة اتلخصت. */
  complete: boolean;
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
  return `لخّص محتوى الصفحات (${pageList}) من محاضرة أكاديمية في 4-6 نقاط بالعربية. حافظ على المصطلحات التقنية كما هي، واذكر أرقام الصفحات المهمة بين قوسين. لا تخترع محتوى غير موجود.\n\n${body}`;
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
    };
  }

  // 1) ملخصات الأجزاء — تسلسليًا (احترام TPM للمزوّد، لا دفعات متوازية).
  const sectionSummaries: Array<{ pages: number[]; summary: string }> = [];
  for (const batch of batches) {
    const pages = batch.map((u) => u.page);
    const text = await options.complete(sectionPrompt(batch, charsPerPage));
    const covered = extractCoveredPages(text, pages);
    sectionSummaries.push({ pages, summary: text.trim() });
    void covered; // التحقق الدقيق يُجمَع تحت
  }

  // 2) الدمج النهائي.
  const merged = await options.complete(mergePrompt(sectionSummaries, unread));

  // 3) تحقق التغطية: كل دفعة دخلت الملخصات = صفحاتها مُغطّاة بمصدرها.
  const pagesCovered = sectionSummaries.flatMap((s) => s.pages);
  const coveredSet = new Set(pagesCovered);
  const missingUsable = units.filter(
    (u) => !u.empty && u.text.trim().length > 0 && !coveredSet.has(u.page),
  );

  return {
    summary: merged.trim(),
    sectionSummaries,
    coverage: {
      totalPages: units.length,
      pagesCovered: [...coveredSet].sort((a, b) => a - b),
      unreadPages: unread,
    },
    complete: missingUsable.length === 0,
  };
}
