/* ═══════════════════════════════════════════════════════════════════════
 * MAGICLY — Phase A: Shadow Metering (قياس فقط، بلا أي تأثير مالي)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * ⚠️ **اقرأ ده قبل أي استخدام:**
 *
 *   🔴 الوحدة دي **Shadow Metering** حصرًا — قرارات المالك (5 ديسمبر 2026):
 *      - قياس وتسجيل فقط: **لا حجز، لا خصم، لا refund، لا تعديل رصيد**.
 *      - **ممنوع** استيراد أو استدعاء أي شيء من نظام الـcredits هنا
 *        (ai-credit-guard / ledger / reserve-settle-refund) — القياس
 *        لازم يبقى منفصل تمامًا عن المحاسبة.
 *      - الأسعار في السجل أدناه **مقترحة غير مفعّلة**: بتُستخدم لإنتاج
 *        `cost_usd_est` في metadata فقط — مش خصم ولا عرض للمستخدم.
 *      - **السعر المجهول ≠ صفر**: موديل بلا سعر موثّق يرجّع
 *        `costUsd: null` + `verified: false` — عمره ما بيرجّع 0.
 *
 *   ✅ الكتابة بتتم عبر `recordAiUsage` (lib/ai/usage-accounting.ts):
 *      fire-and-forget، fire-safe (فشل القياس لا يعطّل الخدمة)،
 *      idempotent على `(user_id, idempotency_key, attempt_no)`،
 *      ومُعقّم من أي محتوى حساس. **القياس لا يضيف خصمًا ولا يكرّر
 *      الحجز** — الجدول ده بيانات تشغيلية مستقلة عن الـledger.
 *
 *   🧭 **Fallback Tracking**: كل محاولة مزوّد (أساسية أو fallback)
 *      تُسجّل كمحاولة مستقلة بنفس `idempotencyKey` و`attemptNo`
 *      متزايد — فميزانية "المحاولات الفعلية" بتبقى مقاسة من الكود
 *      نفسه، مش من افتراض نجاح المحاولة الأولى.
 *
 *   💸 **Cost Snapshot**: كل حدث بيحمل `pricing_version` (نسخة
 *      السجل وقت التنفيذ) + `cost_usd_est` + `cost_verified` —
 *      فتغير الأسعار لاحقًا ما بيمسّحش تفسير التكلفة التاريخية.
 * ═══════════════════════════════════════════════════════════════════════ */

import { recordAiUsage, type UsageStatus } from "./usage-accounting";

/* ═════════════════ نسخة التسعير (Pricing Version) ═════════════════ */

/**
 * نسخة سجل الأسعار وقت التنفيذ. أي تغيير في الأسعار = نسخة جديدة —
 * الأحداث القديمة بتحتفظ بنسختها في metadata (أثر تدقيقي).
 */
export const SHADOW_PRICING_VERSION = "shadow-2026-12-05";

/* ═══════════════════════ الأنواع ═══════════════════════ */

/** الميزات المغطاة بالقياس في المرحلة A (+ `vision` من P3: رؤية الصفحات). */
export type ShadowFeature = "stt" | "tts" | "image_gen" | "ocr" | "web_research" | "vision";

/** وحدة القياس الفعلية لكل خدمة (منطق المزوّد، مش توكنز نصية). */
export type ShadowUnit =
  | "audio_seconds"
  | "chars"
  | "images"
  | "pages"
  | "tavily_credits";

/** سياق الطلب المنطقي — **ييجي من المستدعي** (نفس عقد usage-accounting). */
export type ShadowMeterContext = {
  /** `null` = زائر. الزائر بيتقاس تكلفته (مزوّد مدفوع فعليًا) بلا نسبة لحساب. */
  userId: string | null;
  /** معرّف الطلب المنطقي (تذكرة/حجز/operation) — اختياري لكن مُوصى به. */
  operationId?: string | null;
  /** 🔑 مفتاح idempotency ثابت للطلب المنطقي كله — إجباري (المحاولات تُفرَّق بـ attemptNo). */
  idempotencyKey: string;
};

/** سجل سعر واحد — نسخة موثّقة من مصدر رسمي أو unknown صريح. */
export interface ProviderRateEntry {
  /** مزوّد بصيغة الكود (مثل "assemblyai" / "elevenlabs" / "openrouter"). */
  provider: string;
  /** معرّف الموديل كما يُرسل للمزوّد؛ `null` = افتراضي المزوّد. */
  model: string | null;
  /** وحدة الفوترة. */
  unit: ShadowUnit;
  /** سعر الدولار لوحدة الفوترة؛ `null` = مجهول/مُدعّم — لا يُقدَّر أبدًا. */
  rateUsdPerUnit: number | null;
  /** أساس السعر: رسمي / نطاق رسمي / مدعّم (free tier) / مجهول. */
  rateBasis: "official-list" | "official-list-range" | "subsidized-free-tier" | "unknown";
  /** مصدر السعر (URL توثيقي). */
  sourceUrl: string | null;
  /** تاريخ سريان السعر (YYYY-MM أو YYYY-MM-DD). */
  effectiveDate: string | null;
}

/* ═══════════════════════ سجل الأسعار ═══════════════════════ */
/**
 * الأسعار المؤكدة من التدقيق (MAGICLY_CREDITS_PRICING_MODEL.csv،
 * عمود verified). **غير مفعّلة للخصم** — قراءة فقط لتقدير التكلفة
 * في الظل. أي سعر مش موجود هنا = مجهول ⇒ `costUsd: null`.
 */
export const PROVIDER_RATE_REGISTRY: readonly ProviderRateEntry[] = [
  // ── STT ──────────────────────────────────────────────────────────
  {
    provider: "assemblyai",
    model: "assemblyai",
    unit: "audio_seconds",
    rateUsdPerUnit: 0.15 / 3600,
    rateBasis: "official-list",
    sourceUrl: "https://www.assemblyai.com/pricing ($0.15/hour Universal-2)",
    effectiveDate: "2026-11",
  },
  {
    provider: "groq",
    model: "whisper-large-v3-turbo",
    unit: "audio_seconds",
    rateUsdPerUnit: null,
    rateBasis: "subsidized-free-tier",
    sourceUrl: "https://groq.com/pricing",
    effectiveDate: "2026-11",
  },
  {
    provider: "elevenlabs",
    model: "scribe_v2",
    unit: "audio_seconds",
    rateUsdPerUnit: null,
    rateBasis: "unknown",
    sourceUrl: null,
    effectiveDate: null,
  },
  {
    provider: "deepgram",
    model: "nova-2",
    unit: "audio_seconds",
    rateUsdPerUnit: null,
    rateBasis: "unknown",
    sourceUrl: null,
    effectiveDate: null,
  },
  // ── TTS ──────────────────────────────────────────────────────────
  {
    provider: "elevenlabs",
    model: "eleven_multilingual_v2",
    unit: "chars",
    rateUsdPerUnit: 0.08 / 1000,
    rateBasis: "official-list-range",
    sourceUrl: "https://elevenlabs.io/pricing (range $0.08–0.10/1k — lower bound)",
    effectiveDate: "2026-12",
  },
  {
    provider: "elevenlabs",
    model: "eleven_multilingual_v3",
    unit: "chars",
    rateUsdPerUnit: 0.08 / 1000,
    rateBasis: "official-list-range",
    sourceUrl: "https://elevenlabs.io/pricing (range $0.08–0.10/1k — lower bound)",
    effectiveDate: "2026-12",
  },
  {
    provider: "elevenlabs",
    model: "eleven_flash_v2_5",
    unit: "chars",
    rateUsdPerUnit: 0.04 / 1000,
    rateBasis: "official-list",
    sourceUrl: "https://elevenlabs.io/pricing ($0.04/1k Flash/Turbo)",
    effectiveDate: "2026-12",
  },
  {
    provider: "groq",
    model: "canopylabs/orpheus-arabic-saudi",
    unit: "chars",
    rateUsdPerUnit: null,
    rateBasis: "subsidized-free-tier",
    sourceUrl: "https://groq.com/pricing",
    effectiveDate: "2026-12",
  },
  {
    provider: "groq",
    model: "canopylabs/orpheus-v1-english",
    unit: "chars",
    rateUsdPerUnit: null,
    rateBasis: "subsidized-free-tier",
    sourceUrl: "https://groq.com/pricing",
    effectiveDate: "2026-12",
  },
  // ── الصور ────────────────────────────────────────────────────────
  {
    // الموديل المُستدعى فعليًا عبر OpenRouter (راجع التدقيق §4).
    provider: "openrouter",
    model: "openrouter-flux",
    unit: "images",
    rateUsdPerUnit: 0.0315,
    rateBasis: "official-list",
    sourceUrl: "https://openrouter.ai ($0.03/MP — 1024x1024 ≈ 1.05MP)",
    effectiveDate: "2026-12",
  },
  {
    provider: "openrouter",
    model: "openrouter-seedream",
    unit: "images",
    rateUsdPerUnit: null,
    rateBasis: "unknown",
    sourceUrl: null,
    effectiveDate: null,
  },
  {
    provider: "pollinations",
    model: null,
    unit: "images",
    rateUsdPerUnit: null,
    rateBasis: "subsidized-free-tier",
    sourceUrl: "https://pollinations.ai",
    effectiveDate: "2026-12",
  },
  // ── OCR ──────────────────────────────────────────────────────────
  {
    provider: "ocr.space",
    model: null,
    unit: "pages",
    rateUsdPerUnit: null,
    rateBasis: "unknown",
    sourceUrl: "https://ocr.space/ocrapi (per-page economics unknown — plan-only pricing)",
    effectiveDate: "2026-12",
  },
  // ── Web Research ─────────────────────────────────────────────────
  {
    provider: "tavily",
    model: null,
    unit: "tavily_credits",
    rateUsdPerUnit: 0.008,
    rateBasis: "official-list",
    sourceUrl: "https://tavily.com ($0.008/credit PAYG; basic=1, advanced=2)",
    effectiveDate: "2026-12",
  },
];

/** مفتاح سجل: `provider:model` أو `provider:*` للافتراضي. */
function rateKeyOf(entry: ProviderRateEntry): string {
  return `${entry.provider}:${entry.model ?? "*"}`;
}

const registryByKey = new Map(PROVIDER_RATE_REGISTRY.map((e) => [rateKeyOf(e), e]));

/* ═══════════════════ تقدير التكلفة (Cost Snapshot) ═══════════════════ */

export interface CostEstimate {
  /** تكلفة الدولار المقدَّرة؛ `null` = سعر مجهول/مُدعّم — **ليست صفرًا أبدًا**. */
  costUsd: number | null;
  /** هل السعر رسمي مؤكد (official-list)؟ */
  verified: boolean;
  /** مفتاح السجل المستخدم (`provider:model` أو `provider:*`). */
  rateKey: string | null;
  /** نسخة التسعير المستخدمة في الحساب. */
  pricingVersion: string;
  /** أساس السعر — للتشخيص والتدقيق. */
  rateBasis: ProviderRateEntry["rateBasis"] | null;
  /**
   * تصنيف التكلفة (Phase A.1):
   *   - `estimated`: وحدات مقاسة + سعر رسمي ⇒ تقدير قابل للتفسير.
   *   - `unknown`: وحدات مقاسة لكن سعر المزوّد مجهول/مُدعّم.
   *   - `no-evidence`: محاولة فاشلة أو بلا وحدات — **لا دليل على أي تكلفة**.
   */
  costStatus: "estimated" | "unknown" | "no-evidence";
}

/**
 * يقدّر تكلفة دولارية لعملية مقاسة من السجل الموحد.
 *
 * ⚠️ **العقد:** مدخل مجهول (موديل غير مسجّل أو سعر null) يرجّع
 * `costUsd: null` — **عمره ما بيرجّع 0**، لأن صفر = "مجاني مؤكد"
 * وده ادعاء ما عندناش دليل عليه. المُدعّم (free tier) بيرجع null
 * كمان لكن بـ `rateBasis: "subsidized-free-tier"` عشان التقرير
 * يفرّق بين "مش عارفين" و"مجاني مش مضمون".
 */
export function estimateCostUsd(
  provider: string,
  model: string | null | undefined,
  unit: ShadowUnit,
  units: number,
): CostEstimate {
  const pricingVersion = SHADOW_PRICING_VERSION;
  if (!Number.isFinite(units) || units <= 0) {
    return { costUsd: null, verified: false, rateKey: null, pricingVersion, rateBasis: null, costStatus: "no-evidence" };
  }
  const exact = registryByKey.get(`${provider}:${model ?? "*"}`) ?? undefined;
  const entry = exact ?? registryByKey.get(`${provider}:*`);
  if (!entry || entry.unit !== unit) {
    return { costUsd: null, verified: false, rateKey: null, pricingVersion, rateBasis: null, costStatus: "unknown" };
  }
  if (entry.rateUsdPerUnit === null) {
    return {
      costUsd: null,
      verified: false,
      rateKey: rateKeyOf(entry),
      pricingVersion,
      rateBasis: entry.rateBasis,
      costStatus: "unknown",
    };
  }
  const costUsd = Number((units * entry.rateUsdPerUnit).toFixed(8));
  return {
    costUsd,
    // النطاق الرسمي (official-list-range) سعر رسمي موثّق — مجرد حد أدنى/أعلى.
    verified: entry.rateBasis === "official-list" || entry.rateBasis === "official-list-range",
    rateKey: rateKeyOf(entry),
    pricingVersion,
    rateBasis: entry.rateBasis,
    costStatus: "estimated",
  };
}

/* ═══════════════════════ التسجيل المظلي ═══════════════════════ */

export interface ShadowUsageInput {
  /** سياق الطلب المنطقي — `idempotencyKey` إجباري (نفس عقد usage-accounting). */
  ctx: ShadowMeterContext;
  feature: ShadowFeature;
  /** وحدة القياس الفعلية. */
  unit: ShadowUnit;
  /** عدد الوحدات المُستهلكة فعليًا (ثواني صوت/حروف/صور/صفحات/كريدتات بحث). */
  units: number;
  /** 0 = المحاولة الأساسية، 1+ = fallback. */
  attemptNo?: number;
  provider: string;
  model?: string | null;
  status?: UsageStatus;
  latencyMs?: number | null;
  /** حقول تشخيصية إضافية — تُعقَّم مثل بقية الـmetadata (بلا محتوى مستخدم). */
  extraMetadata?: Record<string, unknown>;
}

/**
 * 🧾 يسجّل **محاولة مزوّد واحدة** في `ai_usage_events` مع لقطة تكلفة ظلّية.
 *
 * ═══ الضمانات (نفس عقد usage-accounting) ═══
 *   - **مش بترمي أبدًا** — فشل القياس لا يعطّل الخدمة ولا يغيّر الرد.
 *   - **لا يمس الـledger نهائيًا** — لا حجز، لا خصم، لا refund.
 *   - idempotent على `(user_id, idempotency_key, attempt_no)`.
 *   - الـmetadata مُعقّمة: ممنوع محتوى محادثات/ملفات/نصوص حساسة.
 */
export async function recordShadowUsage(input: ShadowUsageInput): Promise<void> {
  /* ═══ تصنيف الاستخدام والتكلفة (Phase A.1) ═══
   *   - completed + وحدات > 0  ⇒ usage مقاس، والتكلفة تُقدَّر إن وُجد سعر.
   *   - completed + وحدات = 0  ⇒ **unmeasured**: المزوّد لم يُرجع قياسًا —
   *     الغياب ليس دليلًا على تكلفة صفر؛ التكلفة تبقى Unknown.
   *   - فشل (أي status غير completed) ⇒ **no-evidence**: ممنوع افتراض
   *     تكلفة أو صفر — ماتثبته استجابة المزوّد فقط. الوحدات المُرسلة
   *     تُسجَّل كمقياس "المحاولة" في metadata لكنها لا تدخل تقدير التكلفة.
   */
  const isCompleted = (input.status ?? "completed") === "completed";
  const hasMeasuredUnits = isCompleted && Number.isFinite(input.units) && input.units > 0;
  const estimate = hasMeasuredUnits
    ? estimateCostUsd(input.provider, input.model, input.unit, input.units)
    : { ...estimateCostUsd(input.provider, input.model, input.unit, 0), costStatus: (isCompleted ? "unknown" : "no-evidence") as "unknown" | "no-evidence" };
  const unitsStatus = isCompleted
    ? hasMeasuredUnits
      ? "measured"
      : "unmeasured"
    : "failed";
  await recordAiUsage({
    userId: input.ctx.userId,
    feature: input.feature,
    operationId: input.ctx.operationId ?? null,
    idempotencyKey: input.ctx.idempotencyKey,
    attemptNo: input.attemptNo ?? 0,
    provider: input.provider,
    model: input.model ?? null,
    status: input.status ?? "completed",
    // القياس هنا بالوحدات الفعلية (ثواني/حروف/...) — عمود units عدد صحيح
    // فنُقرّب لأسفل للثواني/الحروف الكبيرة. الدقة الكاملة محفوظة في metadata.
    units: Math.max(0, Math.floor(input.units)),
    latencyMs: input.latencyMs ?? null,
    metadata: {
      shadow: true,
      pricing_version: estimate.pricingVersion,
      unit: input.unit,
      units_exact: input.units,
      units_status: unitsStatus,
      cost_usd_est: estimate.costUsd,
      cost_status: estimate.costStatus,
      cost_verified: estimate.verified,
      rate_key: estimate.rateKey,
      rate_basis: estimate.rateBasis,
      ...(input.extraMetadata ?? {}),
    },
  });
}
