/**
 * lib/ai/chat-model-pricing.ts — تسعير رسالة الشات حسب النموذج المطلوب.
 *
 * موافقة صاحب المنتج: سُلّم 1/2/4 (شراء الكريدت — 6 حزم EGP).
 *   - 1 كريدت: النماذج المجانية/الصغيرة (والافتراضي لأي معرّف غير مسجّل —
 *     لا نعاقب على نموذج جديد نسينا تسعيره).
 *   - 2 كريدت: نماذج متوسطة (استدلال كبير / مزوّد مدفوع).
 *   - 4 كريدت: flagship.
 *
 * السياسة: **الحجز = الخصم النهائي** بسعر الموديل المطلوب/الأساسي.
 *   - fallback لموديل أغلى لا يخصم زيادة (لا double-charge)، وتكلفته
 *     الفعلية عند المزوّد تُسجَّل منفصلة في by_model/provider_cost.
 *   - أسعار المزوّد بالدولار شيء، وأسعار الكريدت للطالب شيء آخر — لا خلط.
 */

/** النماذج ذات سعر مختلف عن 1 — أي معرّف آخر = 1 كريدت. */
const CHAT_MODEL_CREDIT_COSTS: Readonly<Record<string, 2 | 4>> = {
  // متوسطة — 2 كريدت
  "openai/gpt-oss-120b": 2,
  "nvidia/nemotron-3-super-120b-a12b": 2,
  "deepseek-ai/deepseek-v4-flash-0731": 2,
  "gemini-3.1-flash-lite": 2,
  "gemini-3-flash-preview": 2,
  "gemini-3.6-flash": 2,
  // flagship — 4 كريدت
  "nvidia/nemotron-3-ultra-550b-a55b": 4,
};

/** تكلفة رسالة الشات بالكريدت حسب النموذج — السيرفر هو المرجع الوحيد. */
export function chatCreditCostForModel(modelId?: string | null): number {
  if (!modelId) return 1;
  return CHAT_MODEL_CREDIT_COSTS[modelId.toLowerCase()] ?? 1;
}
