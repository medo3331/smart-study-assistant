/**
 * Unified error-code catalog for Magicly.
 * Shared across:
 *  - Client error UI (UnifiedChat, FloatingAssistant, etc.)
 *  - Support auto-reply AI (diagnoses root cause from the code)
 *  - Admin runtime errors & Admin AI Assistant
 */

export interface MagicErrorDef {
  code: string;
  category: "ai" | "credits" | "storage" | "db" | "auth" | "payload" | "unknown";
  titleAr: string;
  userMessageAr: string;
  supportHintAr: string;
  escalate: boolean;
}

export const ERROR_CATALOG: Record<string, MagicErrorDef> = {
  "MAG-AI-500": {
    code: "MAG-AI-500",
    category: "ai",
    titleAr: "عطل مؤقت في خدمة الذكاء الاصطناعي",
    userMessageAr: "حصل عطل فني مؤقت أثناء الاتصال بالذكاء الاصطناعي. جرّب تاني بعد لحظات.",
    supportHintAr: "فشل مزود الذكاء الاصطناعي أو انتهاء المهلة (timeout). افحص حالة المزودين في لوحة الأدمن.",
    escalate: true,
  },
  "MAG-AI-429": {
    code: "MAG-AI-429",
    category: "ai",
    titleAr: "تجاوز الحد المؤقت للطلبات",
    userMessageAr: "وصلت للحد المؤقت للرسائل. خد نفسك وقفة قصيرة وجرّب تاني.",
    supportHintAr: "Rate limit — يوضّح للمستخدم موعد التجديد أو تقسيم الطلب.",
    escalate: false,
  },
  "MAG-AI-403": {
    code: "MAG-AI-403",
    category: "ai",
    titleAr: "النموذج غير متاح على الباقة الحالية",
    userMessageAr: "النموذج ده غير متاح على باقتك الحالية. اختار نموذج مجاني أو رقّي باقتك.",
    supportHintAr: "صلاحية موديل — يمكن توجيه المستخدم لصفحة الباقات أو النماذج المجانية.",
    escalate: false,
  },
  "MAG-CRD-402": {
    code: "MAG-CRD-402",
    category: "credits",
    titleAr: "رصيد الكريديت غير كافٍ",
    userMessageAr: "رصيد الكريديت الحالي غير كافٍ لإتمام العملية.",
    supportHintAr: "نفاد رصيد — توجيه المستخدم للمتجر أو توضيح النافذة المجانية.",
    escalate: false,
  },
  "MAG-STG-507": {
    code: "MAG-STG-507",
    category: "storage",
    titleAr: "مشكلة في مساحة التخزين أو رفع الملف",
    userMessageAr: "تعذّر رفع الملف حالياً بسبب مساحة التخزين. جرّب ملف أصغر أو بلّغ الدعم بالكود.",
    supportHintAr: "فشل رفع ملف أو امتلاء باكيت Supabase Storage — يحتاج مراجعة المساحة أو التنظيف.",
    escalate: true,
  },
  "MAG-PLD-413": {
    code: "MAG-PLD-413",
    category: "payload",
    titleAr: "حجم الرسالة أو الملف أكبر من المسموح",
    userMessageAr: "الرسالة أو الملف المرفق أطول من الحد المسموح للنموذج.",
    supportHintAr: "الطلب كبير جداً — انصح المستخدم بتقسيمه لأجزاء أصغر.",
    escalate: false,
  },
  "MAG-DB-500": {
    code: "MAG-DB-500",
    category: "db",
    titleAr: "عطل فني في قاعدة البيانات",
    userMessageAr: "حصل عطل فني مؤقت في حفظ أو قراءة البيانات. جرّب تاني بعد قليل.",
    supportHintAr: "خطأ قاعدة بيانات Postgres/Supabase — يتطلب تصعيد فوري للدعم الفني.",
    escalate: true,
  },
  "MAG-GEN-500": {
    code: "MAG-GEN-500",
    category: "unknown",
    titleAr: "عطل فني غير مصنّف",
    userMessageAr: "حصل عطل فني غير متوقع. ابعت كود العطل للدعم الفني وهنحلهولك فوراً.",
    supportHintAr: "عطل جديد غير موجود في القائمة — يجب مراجعة تفاصيله وتصنيفه في الكتالوج.",
    escalate: true,
  },
};

/**
 * Resolves any HTTP status / raw error message into a known catalog entry.
 * Unknown errors automatically map to `MAG-GEN-500` so they are never lost
 * and can be logged & escalated by the admin assistant.
 */
export function classifyError(input: {
  status?: number;
  rawCode?: string | null;
  message?: string | null;
}): MagicErrorDef {
  const status = input.status ?? 0;
  const rawCode = (input.rawCode ?? "").toUpperCase();
  const msg = (input.message ?? "").toLowerCase();

  if (rawCode && ERROR_CATALOG[rawCode]) return ERROR_CATALOG[rawCode];
  if (status === 402 || rawCode.includes("INSUFFICIENT") || msg.includes("insufficient credit")) {
    return ERROR_CATALOG["MAG-CRD-402"];
  }
  if (status === 403 || rawCode === "MODEL_ACCESS_REQUIRED") {
    return ERROR_CATALOG["MAG-AI-403"];
  }
  if (status === 413 || rawCode === "PAYLOAD_TOO_LARGE") {
    return ERROR_CATALOG["MAG-PLD-413"];
  }
  if (status === 429 || rawCode.includes("RATE_LIMIT") || rawCode.includes("QUOTA")) {
    return ERROR_CATALOG["MAG-AI-429"];
  }
  if (status === 507 || msg.includes("storage") || msg.includes("bucket") || msg.includes("quota exceeded")) {
    return ERROR_CATALOG["MAG-STG-507"];
  }
  if (msg.includes("postgres") || msg.includes("database") || msg.includes("supabase")) {
    return ERROR_CATALOG["MAG-DB-500"];
  }
  if (status >= 500 || msg.includes("timeout") || msg.includes("provider")) {
    return ERROR_CATALOG["MAG-AI-500"];
  }

  return ERROR_CATALOG["MAG-GEN-500"];
}

/**
 * Builds a ready-to-send support message containing the error code & context.
 */
export function buildSupportErrorMessage(params: {
  def: MagicErrorDef;
  userCode?: string | null;
  page?: string | null;
}): string {
  const parts = [
    `مرحباً دعم ماجيكلي، واجهتني مشكلة فنية.`,
    `كود العطل: ${params.def.code} (${params.def.titleAr})`,
  ];
  if (params.userCode) parts.push(`كود الحساب: ${params.userCode}`);
  if (params.page) parts.push(`الصفحة: ${params.page}`);
  return parts.join("\n");
}
