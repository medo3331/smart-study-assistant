/**
 * 🧠 Magic Editions — السجل الموحّد لإصدارات نماذج ماجيك.
 *
 * مصدر واحد للحقيقة يستخدم في:
 *   · صفحة الخطط: عرض الإصدار المتاح لكل باقة مع التفاصيل والتكلفة.
 *   · routing.ts: اختيار أعلى إصدار **نشط** حسب باقة المستخدم.
 *
 * القواعد:
 *   · الترتيب تصاعدي: V1 → V2 → V3.
 *   · `status: "planned"` يعني البيانات موجودة للعرض، لكن الموديل **مش مستخدم**
 *     في Routing لحد ما eval يأكده. ده بيمنع وعد كاذب في صفحة الخطط.
 *   · تكلفة الكريدت بتتجاب من `chatCreditCostForModel` — مفيش تسعير مكرر.
 *   · بيانات الجودة أرقام eval داخلية (2026-12-23)، مش وعد تسويقي.
 */

import { chatCreditCostForModel } from "./chat-model-pricing";

export type MagicPlanKey = "free" | "basic" | "pro" | "ultra";
export type MagicEditionId = "v1" | "v2" | "v3";
export type MagicEditionStatus = "active" | "planned";

export interface MagicEdition {
  id: MagicEditionId;
  /** الترتيب التصاعدي — V1=1، V2=2، V3=3. */
  order: number;
  version: string;
  name: string;
  /** 🏷️ الاسم التجاري الظاهر للمستخدم في الشات — بدون كشف الموديل الفعلي خلفه. */
  brand: string;
  title: string;
  modelId: string;
  provider: "groq" | "gemini" | "nvidia";
  summary: string;
  /** توجيه سلوكي server-side يميّز الإصدار عن غيره في الـ system prompt. */
  directive: string;
  /** تفاصيل ما يقدمه الموديل للطالب — نصوص قصيرة وواضحة. */
  details: readonly string[];
  /** ترتيب الموديلات داخل الإصدار — للتوثيق والاختبار. */
  modelOrder: readonly string[];
  creditCostPerMessage: number;
  /** متوسط eval داخلي إن كان موجودًا. */
  qualityScore?: number;
  status: MagicEditionStatus;
  /** الباقات اللي الإصدار مشمول فيها. */
  plans: readonly MagicPlanKey[];
}

const ALL_PLANS: readonly MagicPlanKey[] = ["free", "basic", "pro", "ultra"];
const PAID_PLANS: readonly MagicPlanKey[] = ["pro", "ultra"];

export const MAGIC_EDITIONS: readonly MagicEdition[] = [
  {
    id: "v1",
    order: 1,
    version: "V1.1",
    name: "GPT NORMAL",
    brand: "MAG_GPT",
    title: "MAGIC V1.1 GPT NORMAL",
    modelId: "openai/gpt-oss-120b",
    provider: "groq",
    summary: "النسخة الأساسية السريعة والمستقرة للمحادثة والمذاكرة اليومية.",
    directive:
      "أنت MAGIC V1.1 GPT NORMAL — ردود سريعة وواضحة باللهجة المصرية الطبيعية. ركّز على الإجابة المفيدة والخطوة التالية، من غير تعقيد أو حشو.",
    details: [
      "GPT-OSS 120B عبر Groq — سرعة رد عالية.",
      "شرح وحل مسائل وكود بلغة قريبة من الطالب.",
      "تحويل تلقائي إلى نسخة أسرع عند الحاجة.",
    ],
    modelOrder: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    creditCostPerMessage: chatCreditCostForModel("openai/gpt-oss-120b"),
    qualityScore: 3.71,
    status: "active",
    plans: ALL_PLANS,
  },
  {
    id: "v2",
    order: 2,
    version: "V2.2",
    name: "GEMINI HIGH",
    brand: "MAG_GEMINI",
    title: "MAGIC V2.2 GEMINI HIGH",
    modelId: "gemini-3.1-flash-lite",
    provider: "gemini",
    summary: "أعلى جودة مقاسة للعربية واللهجة المصرية في الشرح والذاكرة.",
    directive:
      "أنت MAGIC V2.2 GEMINI HIGH — جودة عربية أعلى من V1: شرح أعمق، استعمال أفضل لسياق المحادثة والذاكرة، مع الحفاظ على المصرية الطبيعية والردود المختصرة المفيدة.",
    details: [
      "Gemini 3.1 Flash Lite — أفضل نتيجة في eval داخلي: 4.43/5.",
      "أقوى في الشرح والذاكرة والمعلومات الحديثة من V1.",
      "عند الازدحام بيرجع تلقائيًا إلى V1 بدون خطأ ظاهر للطالب.",
    ],
    modelOrder: ["gemini-3.1-flash-lite", "openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    creditCostPerMessage: chatCreditCostForModel("gemini-3.1-flash-lite"),
    qualityScore: 4.43,
    status: "active",
    plans: PAID_PLANS,
  },
  {
    id: "v3",
    order: 3,
    version: "V3.3",
    name: "SUPER",
    brand: "MAG_SUPER",
    title: "MAGIC V3.3 SUPER",
    modelId: "nvidia/nemotron-3-ultra-550b-a55b",
    provider: "nvidia",
    summary: "الإصدار الثقيل للشرح العميق والاستدلال — قيد التقييم حاليًا.",
    directive:
      "أنت MAGIC V3.3 SUPER — استخدم التفكير العميق خطوة بخطوة للشرح المعقد والمسائل الصعبة، ورتّب المنطق قبل الإجابة. للاستخدام في المهام اللي محتاجة عمق فقط.",
    details: [
      "Nemotron 3 Ultra 550B — موديل ضخم للتفكير العميق.",
      "مخصص للمهام المعقدة أكثر من الدردشة اليومية.",
      "مش متاح بعد: هيتقيس حيًا قبل التفعيل، وقد يفضل V2 هو الأعلى.",
      "يتطلب باقة Ultra وصلاحية advanced-study.",
    ],
    modelOrder: [
      "nvidia/nemotron-3-ultra-550b-a55b",
      "gemini-3.1-flash-lite",
      "openai/gpt-oss-120b",
    ],
    creditCostPerMessage: chatCreditCostForModel("nvidia/nemotron-3-ultra-550b-a55b"),
    status: "planned",
    plans: ["ultra"],
  },
];

/** توافق مع أسماء الباقات القديمة — premium = pro. */
export function normalizeMagicPlanKey(planKey: string): MagicPlanKey | null {
  if (planKey === "premium") return "pro";
  return ALL_PLANS.includes(planKey as MagicPlanKey) ? (planKey as MagicPlanKey) : null;
}

/** الإصدارات المشمولة في باقة معينة، مرتبة تصاعديًا V1 → V2 → V3. */
export function magicEditionsForPlan(planKey: string): MagicEdition[] {
  const normalized = normalizeMagicPlanKey(planKey);
  if (!normalized) return [];
  return MAGIC_EDITIONS.filter((edition) => edition.plans.includes(normalized)).sort(
    (a, b) => a.order - b.order,
  );
}

/**
 * أعلى إصدار **نشط** متاح للباقة — ده اللي بيستخدمه Routing.
 * V3 planned مش هيدخل في الحساب لحد ما يتفعّل.
 */
export function magicEditionForPlan(planKey: string): MagicEdition | undefined {
  const active = magicEditionsForPlan(planKey).filter((edition) => edition.status === "active");
  return active[active.length - 1];
}
