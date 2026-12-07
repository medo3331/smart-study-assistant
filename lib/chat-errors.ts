/**
 * 🔎 خريطة أخطاء الشات للعميل — السبب الحقيقي فقط.
 *
 * القاعدة: الواجهة **لا تترجم** كل فشل HTTP إلى «اشترك / خلصت حصتك المجانية /
 * اشترِ باقة». الكود من السيرفر هو مصدر الرسالة؛ الخريطة هنا فقط للأكواد
 * المعروفة ولتجنب الرسائل المضللة القديمة (مثل 429 ⇒ «رقّي خطتك»).
 *
 * Client-safe — بلا أي استيرادات سيرفر.
 */

export type ChatErrorInfo = {
  message: string;
  code: string;
  /** أول وقت تتاح فيه رسالة جديدة (UTC) — للعدّاد التنازلي عند الحد المؤقت. */
  retryAt?: string | null;
  remaining?: number;
  limit?: number;
};

const KNOWN_CODES: Record<string, string> = {
  // 💳 رصيد المحفظة الموحدة لا يكفي فعليًا — الرسالة صحيحة (مش اشتراك).
  INSUFFICIENT_CREDITS:
    "رصيد الكريدتس في محفظتك لا يكفي لإتمام الطلب. اشترِ كريدتس من المتجر أو جرّب موديل أخف.",
  // 💬 حد العنفة المؤقت — ليس حصة دفع ولا اشتراك.
  CHAT_RATE_LIMIT_REACHED:
    "وصلت الحد المؤقت للرسايل (100 رسالة كل 5 ساعات). رصيد الكريدتس مايتأثرش — جرّب تاني بعد ما العدّاد يخلص.",
  CHAT_LIMIT_UNAVAILABLE:
    "تعذر التحقق من حد الرسائل المؤقت حاليًا. حاول بعد قليل.",
  // 🧩 الموديل
  MODEL_NOT_AVAILABLE: "الموديل المطلوب غير متاح حاليًا. جرّب موديل تاني.",
  MODEL_ENTITLEMENT_REQUIRED:
    "الموديل المحدد يتطلب صلاحية غير متوفرة لديك. اختر موديلًا أساسيًا أو اشترِ الصلاحية من المتجر.",
  MODEL_ACCESS_REQUIRED:
    "الموديل المحدد يتطلب صلاحية غير متوفرة لديك. اختر موديلًا أساسيًا أو اشترِ الصلاحية من المتجر.",
  // 🔌 المزوّد
  PROVIDER_RATE_LIMIT: "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية.",
  PROVIDER_UNAVAILABLE: "مزوّد الذكاء الاصطناعي غير متاح حاليًا. حاول تاني بعد قليل.",
  PROVIDER_ERROR: "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.",
  REQUEST_TIMEOUT: "استغرق الرد وقتًا أطول من المسموح. حاول تاني.",
  RATE_LIMIT_UNAVAILABLE: "تعذر التحقق من حدود الاستخدام حاليًا. حاول بعد قليل.",
  INVALID_REQUEST: "الطلب غير صالح.",
  INTERNAL_ERROR: "حصل خطأ غير متوقع. حاول تاني.",
};

const LEGACY_STATUS_FALLBACK: Record<number, string> = {
  // 402 من الحارس الحقيقي = نقص رصيد الكريدتس (ليس اشتراك).
  402: KNOWN_CODES.INSUFFICIENT_CREDITS,
  // 429 بدون كود معروف = حد استخدام مؤقت — **مش** «رقّي خطتك».
  429: "وصلت حد استخدام مؤقت. حاول تاني بعد قليل.",
  503: KNOWN_CODES.PROVIDER_UNAVAILABLE,
  504: KNOWN_CODES.REQUEST_TIMEOUT,
  502: KNOWN_CODES.PROVIDER_ERROR,
};

function pickString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/** يبني رسالة الخطأ من استجابة /api/chat (أو أي راوت AI بنفس العقد). */
export function mapChatError(status: number, data: unknown): ChatErrorInfo {
  const payload = (data ?? {}) as {
    error?: { message?: unknown; code?: unknown; retryAt?: unknown; remaining?: unknown; limit?: unknown } | string;
    code?: unknown;
    message?: unknown;
    reasonAr?: unknown;
    retryAt?: unknown;
  };

  const err =
    typeof payload.error === "string"
      ? { message: payload.error, code: undefined }
      : payload.error ?? {};
  const code =
    pickString(err.code) ?? pickString(payload.code) ?? (status === 402 ? "INSUFFICIENT_CREDITS" : "");
  const serverMessage =
    pickString(err.message) ?? pickString(payload.message) ?? pickString(payload.reasonAr) ?? "";
  const retryAt = pickString(err.retryAt) ?? pickString(payload.retryAt) ?? null;

  // 1) كود معروف ⇒ رسالته الموحدة (ولو السيرفر بعت نصًا قديمًا مضللًا).
  if (code && KNOWN_CODES[code]) {
    return {
      message: KNOWN_CODES[code],
      code,
      retryAt,
      remaining: typeof err.remaining === "number" ? err.remaining : undefined,
      limit: typeof err.limit === "number" ? err.limit : undefined,
    };
  }

  // 2) رسالة سيرفر حقيقية (الأكواد الجديدة بتصف السبب نفسه) — تبقى كما هي.
  if (serverMessage) return { message: serverMessage, code: code || "UNKNOWN", retryAt };

  // 3) fallback حسب الحالة — بلا أي صياغة «اشترك/رقّي خطتك».
  return {
    message: LEGACY_STATUS_FALLBACK[status] ?? "خطأ في الاتصال. حاول تاني.",
    code: code || "UNKNOWN",
    retryAt,
  };
}
