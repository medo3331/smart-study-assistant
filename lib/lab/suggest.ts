// lib/lab/suggest.ts
//
// Phase 8 — بوابة اقتراح مختبر الكود (نقي، صفر LLM، صفر I/O).
//
// نفس فلسفة shouldEscalateToLlm الضيقة: الاقتراح فقط عندما يوجد **دليل فعلٍ
// برمجي** — نية كود مكشوفة بـ regex (detectTaskHint === "code") أو مجال محسوم
// `programming`. أي حالة أخرى: لا اقتراح (الغالبية) — مختبر الكود ليس
// «لكل رسالة».
//
// التوجيه المرجَع: LAB_ACTION_DIRECTIVE في lib/agent/actions.ts — يُحقن في
// Zone 1 عبر unified-ai route (تموير مؤجل — الملف يملكه وكيل الأمن).

import { detectTaskHint } from "@/lib/ai/understanding";
import { LAB_ACTION_DIRECTIVE } from "@/lib/agent/actions";

export interface LabSuggestSignals {
  message: string;
  /** المجال المحسوم سيرفر-سايد (detectDomain) — null يعني لا مجال. */
  domain: string | null;
  /** هل بيئة التنفيذ مضبوطة؟ اقتراح بلا بيئة = تجربة فاشلة للطالب. */
  executionConfigured: boolean;
}

export function shouldSuggestLab(signals: LabSuggestSignals): boolean {
  if (!signals.executionConfigured) return false;
  if (signals.domain === "programming") return true;
  return detectTaskHint(signals.message) === "code";
}

/** التوجيه الجاهز للحقن في Zone 1 — null يعني لا حقن شيء (نمط domain/level: null ⇒ لا شيء). */
export function resolveLabDirective(signals: LabSuggestSignals): string | null {
  return shouldSuggestLab(signals) ? LAB_ACTION_DIRECTIVE : null;
}
