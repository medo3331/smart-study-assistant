/**
 * تقييم تكلفة عمليات الدفتر قبل تنفيذها — دوال نقية (client-safe).
 *
 * نفس أرقام السيرفر في /api/ai/notebook-ask:
 *  - CHUNK_CHARS = 9000، MAX_CHUNKS = 8
 *  - العملية كلها بكريدت واحد مهما كان عدد الشرائح
 *  - تقديرات التوكن: حروف/2.8 (نفس تقدير Groq في lib/ai/groq.ts)
 */

export const NOTEBOOK_CHUNK_CHARS = 9000;
export const NOTEBOOK_MAX_CHUNKS = 8;
export const NOTEBOOK_SINGLE_PASS_MAX = 14000; // من العميل: فوق ده بيتفعّل التقطيع
export const CHARS_PER_TOKEN = 2.8;
/** كريدت عملية الشات/الأدوات = 1 (CREDIT_COSTS.chat) */
export const NOTEBOOK_OPERATION_CREDITS = 1;
/** TTS — 1 كريدت لكل 500 حرف (ttsCreditCost) */
export const TTS_CHARS_PER_CREDIT = 500;

export interface CostSource {
  title: string;
  content: string;
}

export interface NotebookCostEstimate {
  /** إجمالي حروف المصادر */
  totalChars: number;
  /** عدد الشرائح المتوقعة */
  chunks: number;
  /** عدد النداءات للهوية (شرائح + طلب تجميعي لو أكثر من شريحة) */
  requests: number;
  /** كريدت العملية على الطالب */
  credits: number;
  /** تقدير توكنات البرومبت */
  approxPromptTokens: number;
  /** فيه مصدر كبير واتقطع (وصل سقف الشرائح) */
  truncated: boolean;
  /** محتاج تأكيد مسبق من الطالب */
  needsConfirmation: boolean;
}

/** تقدير تكلفة سؤال على مصادر الدفتر (نفس منطق notebook-ask). */
export function estimateNotebookAsk(sources: CostSource[]): NotebookCostEstimate {
  const totalChars = sources.reduce((s, src) => s + (src.content?.length ?? 0), 0);
  const chunks: number[] = [];
  let truncated = false;
  for (const src of sources) {
    const len = src.content?.length ?? 0;
    if (len === 0) continue;
    const parts = Math.max(1, Math.ceil(len / NOTEBOOK_CHUNK_CHARS));
    if (parts >= NOTEBOOK_MAX_CHUNKS && len > NOTEBOOK_MAX_CHUNKS * NOTEBOOK_CHUNK_CHARS) truncated = true;
    chunks.push(Math.min(parts, NOTEBOOK_MAX_CHUNKS));
    if (chunks.reduce((a, b) => a + b, 0) >= NOTEBOOK_MAX_CHUNKS) break;
  }
  const chunkCount = chunks.reduce((a, b) => a + b, 0);
  /* <= السقف العادي ⇒ طلب واحد من غير تقطيع (نفس سلوك العميل) */
  const singlePass = totalChars <= NOTEBOOK_SINGLE_PASS_MAX;
  const requests = singlePass ? 1 : chunkCount > 1 ? chunkCount + 1 : Math.max(1, chunkCount);
  const promptChars = singlePass
    ? totalChars + 600
    : chunks.reduce((s, n) => s + n * (NOTEBOOK_CHUNK_CHARS + 600), 0) + 6 * 1500 + 600;
  return {
    totalChars,
    chunks: singlePass ? Math.max(1, sources.filter((s) => (s.content?.length ?? 0) > 0).length) : chunkCount,
    requests,
    credits: NOTEBOOK_OPERATION_CREDITS,
    approxPromptTokens: Math.ceil(promptChars / CHARS_PER_TOKEN),
    truncated,
    needsConfirmation: totalChars > NOTEBOOK_SINGLE_PASS_MAX,
  };
}

/** تقدير تكلفة أداة على مستوى الدفتر (تلخيص/كروت/امتحان/بودكاست/سبورة). */
export function estimateNotebookTool(
  sources: CostSource[],
  opts?: { ttsScriptChars?: number },
): { totalChars: number; credits: number; approxPromptTokens: number; ttsCredits: number; needsConfirmation: boolean } {
  const totalChars = sources.reduce((s, src) => s + (src.content?.length ?? 0), 0);
  const capped = Math.min(totalChars, 16000);
  const ttsCredits = opts?.ttsScriptChars
    ? Math.ceil(opts.ttsScriptChars / TTS_CHARS_PER_CREDIT)
    : 0;
  return {
    totalChars,
    credits: NOTEBOOK_OPERATION_CREDITS + ttsCredits,
    approxPromptTokens: Math.ceil((capped + 600) / CHARS_PER_TOKEN),
    ttsCredits,
    needsConfirmation: totalChars > NOTEBOOK_SINGLE_PASS_MAX,
  };
}

/** صياغة تحذير التكلفة بالعربي — reused in the confirmation UI. */
export function formatCostWarning(est: NotebookCostEstimate, locale: "ar" | "en" = "ar"): string {
  if (locale === "en") {
    return `Large notebook (${est.totalChars.toLocaleString()} chars) → ${est.chunks} chunks, ${est.requests} requests, ~${est.credits} credit(s), ~${est.approxPromptTokens.toLocaleString()} prompt tokens.`;
  }
  return `مصادر الدفتر كبيرة (${est.totalChars.toLocaleString("ar-EG")} حرف) ⇒ هتنقسم ${est.chunks.toLocaleString("ar-EG")} شرائح في ${est.requests.toLocaleString("ar-EG")} طلبات، التكلفة ≈ ${est.credits} كريدت و~${est.approxPromptTokens.toLocaleString("ar-EG")} توكن برومبت${est.truncated ? " — وبعض المحتوى هيطول" : ""}.`;
}
