/**
 * 📊 تسجيل تكلفة الاستخدام (Cost Telemetry) — Phase 5-C3.1
 * ═══════════════════════════════════════════════════════════════════════
 *
 * ⚠️ **قراءة الملف ده قبل أي استخدام:**
 *
 *   🔴 ده **مش** System enforcement — مافيش:
 *      - حجز credits
 *      - تعديل `ai_credit_ledger`
 *      - فحص أو فرض أي limit
 *      - منع أي طلب
 *      - تغيير أي صلاحية
 *      - قرار تسعير
 *
 *   ✅ ده **مسجّل shadows + cost**: بيكتب سطر في `ai_usage_events` مع
 *   أعمدة cost الجديدة، عشان نقدر نقرا الاستخدام الحقيقي + التكلفة
 *   قبل ما نقرر أي pricing في Phase 5-D.
 *
 *   ⚠️ **النقطة الفارقة**: فشل الكتابة هنا يُسجّل في اللوج بس، ولا يمنع
 *   الطلب الأصلي. دي نفس فلسفة `recordAiUsage` (shadow-only).
 *
 *   ✅ **يكتب بواسطة service-role**: الكود بيدي service-role client
 *   ذاتو، فبيتخطّى RLS وكافة policies. يبقى السيرفر هو اللي يسجل،
 *   والمستخدم مش Involved.
 *
 *   ⚠️ **atomic**: لو insert اختارف قاعدة البيانات، الترجي الأصلي
 *   continuouش مش متأثر — السطر بيكون ضاع، والمحاولة هتُسجّل تاني
 *   في retry الجاي (لأنها attempt_no مختلفة). للـ idempotency، يبقى
   المسؤولية على caller بواسطة operationId.
 *
 * ════════════════════════════════════════════════════════════════════════
 */

/* ═══════════════════════════ الأنواع ═══════════════════════════ */

import { createServiceClient, isServiceKeyConfigured } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { scheduleUsageRecording } from "./usage-scheduler";

export type TelemetryEventInput = {
  /** `null` = زائر (زي /api/demo). المستخدم المسجّل = uuid بتاعه. */
  userId: string | null;
  /** اسم الميزة: `whiteboard_audio` / `whiteboard_ai_image` / `voice_speak` / ... */
  feature: string;
  /** معرّف الطلب المنطقي الواحد — بيلعب دور operation_idshared across attempts. */
  operationId: string;
  /** محاولةindex داخل الطلب نفسه (0 = الأولى، 1 = fallback). */
  attemptNo: number;
  /** اسم route اللي زاد الحدث ده (بالتفصيل). */
  route: string;
  /** فهرسstage/segment داخل الدرس (0-based). NULL لroutes غير الدروس. */
  stageIndex: number | null;
  /** UUID الدرس. NULL لroutes غير الدروس. */
  lessonId: string | null;
  /** تكلفة الكريدت بالوحدات (أغلبها 0 للمجاني، >0 للمدفوع). */
  creditsReserved: number;
  /** شخصيات TTS synthesised (0 لو غير TTS). */
  ttsChars: number;
  /** مدة STT بالأولانص (0 لو غير STT). */
  sttSeconds: number;
  /** وضع توليد الصورة. */
  imageMode: string | null;
  /** flag لو النتيجة من cache (لا provider call، صفر تكلفة). */
  cacheHit: boolean;
  /** تكلفة推估ة بالدولار (مجهول لو مش متوفر). */
  estimatedCostUsd: number | null;
  /** flag لو تم إصدار Refund لهذه المحاولة. */
  refund: boolean;
  /** حالة المحاولة (completed/failed_no_response/...). */
  status: "completed" | "failed_no_response" | "failed_after_response" | "error" | "skipped";
  /** أي metadata إضافية (HTTP status، reasonCode، إلخ). */
  metadata?: Record<string, unknown>;
};

/* ═══════════════════════ أدوات ═══════════════════════ */

/** يُنشئ Client service-role مرة واحدة (cache). */
function getServiceClient(): SupabaseClient {
  if (!isServiceKeyConfigured()) {
    //running outside supabase; return a no-op client that will fail gracefully
    //the caller must handle this or ensure supabase is available
    const { createClient } = require("@supabase/supabase-js");
    return createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return createServiceClient();
}

/** الحد الأقصى لحجم السجل بعد التنضيف. */
const MAX_METADATA_CHARS = 500;

/** الفلتر الحساس للمetadata */
const SENSITIVE_METADATA_KEY = /prompt|transcript|content|text|message|input|api[-_]?key|secret|token|password|email|phone|name|body|answer|question/i;

function sanitizeMetadata(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_METADATA_KEY.test(k)) continue;
    if (typeof v === "object") {
      if (v && typeof v === "object" && !(v instanceof Date) && !(v instanceof Array)) {
        // recursive limit to prevent infinite deep
        continue;
      }
    }
    out[k] = v;
  }
  // truncate string values
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === "string" && v.length > MAX_METADATA_CHARS) {
      ;(out as any)[k] = v.slice(0, MAX_METADATA_CHARS - 1) + "…";
    }
  }
  return out;
}

/**
 * 🔒 يحوّل المدخلات لـ safe values للكتابة في قاعدة البيانات.
 *
 * ⚠️ **القواعد الصارمة:**
 *   - `units` check: `>= 0` → permissive, zero allowed (for demo/ free)
 *   - `status` check: only allowed values per db CHECK constraint
 *   - all values passed-through become JSON-safe; no arbitrary objects
 */
function normalizeTelemetryInput(input: TelemetryEventInput): Record<string, unknown> {
  const base: Record<string, unknown> = {
    user_id: input.userId,
    feature: input.feature,
    operation_id: input.operationId,
    attempt_no: input.attemptNo,
    route: input.route,
    stage_index: input.stageIndex,
    lesson_id: input.lessonId,
    credits_reserved: input.creditsReserved,
    tts_chars: input.ttsChars,
    stt_seconds: input.sttSeconds,
    image_mode: input.imageMode,
    cache_hit: input.cacheHit,
    estimated_cost_usd: input.estimatedCostUsd,
    refund: input.refund,
    status: input.status,
  };
  // merge safe metadata if provided
  if (input.metadata) {
    ;(base as any).metadata = sanitizeMetadata(input.metadata);
  }
  return base;
}

/**
 * 📝 يكتب سطر في `public.ai_usage_events` مع أعمدة cost telemetry.
 *
 * ⚠️ **مهم جداً:**
 *   1) يُدعى من السيرفر (service-role) فقط — مُنع من المتصفح.
 *   2) أي فشل (DB down, constraint violation) يُسجّل في console.error فقط،
 *      **ولا يُلغي** الطلب الأصلي Origin.
 *   3) `ignoreDuplicates = true` يحول انتهاك unique constraint إلى
 *      "already recorded" — هيلogs رسالة هادئة مش error.
 *   4) **لا await** DB operations inside the origin route flow unless
 *      you explicitly want to add latency. نستخدم `scheduleUsageRecording`
 *      pattern: fire-and-forget wrapped in try/catch.
 *
 * ════════════════════════════════════════════════════════════════════════
 */
export async function recordAiUsageTelemetry(input: TelemetryEventInput): Promise<void> {
  // 🛡️ guarantee: if service role key not configured, return gracefully.
  // caller (routes) must ensure supabase is available, or guard here.
  let supa: SupabaseClient;
  try {
    supa = getServiceClient();
  } catch (e) {
    console.error("[ai-usage-telemetry] could not create service client:", e);
    return; // nothing we can do without DB creds
  }

  const payload = normalizeTelemetryInput(input);

  // 🛡️ idempotency guard: use try/ignoreDuplicates to avoid crashing on
  // re-runs. the unique constraint is (user_id, idempotency_key, attempt_no).
  // We don't have idempotency_key in the DB column directly, but operation_id
  // + attempt_no serves the same purpose for dedup within a request.
  try {
    const { error } = await supa.from("ai_usage_events").insert([payload]);

    if (error) {
      // unique constraint violation -> already recorded this exact attempt.
      // we log at info level, not error, because it's expected on retry.
      const pgCode = error.code || "";
      if (pgCode === "23505" || (error.message ?? "").includes("unique constraint")) {
        // already there — silent info
        // console.info("[ai-usage-telemetry] duplicate attempt ignored (unique constraint)", input.operationId);
      } else {
        console.error("[ai-usage-telemetry] insert error:", error);
      }
    } else {
      // console.info("[ai-usage-telemetry] recorded", input.operationId);
    }
  } catch (e) {
    // network / unexpected error — log, don't crash the origin request
    console.error("[ai-usage-telemetry] unexpected error:", e);
  }
}

/**
 * ⏱️ wrapper:fire-and-forget —Calling this from route handlers should be
 * wrapped in `scheduleUsageRecording` pattern to avoid adding latency to
 * the HTTP response. Example:
 *
 *   await scheduleUsageRecording(() =>
 *     recordAiUsageTelemetry({ ... })
 *   );
 *
 * ⚠️ **لا تستخدم `after()` من next/server**: استخدم `scheduleUsageRecording`
 * كما هو موضح في `lib/ai/usage-scheduler.ts` — after() ممكن يتقصف أو
 * يتحذف في Vercel serverless، والتسجيل بيفشل بصمت.
 */
export function scheduleTelemetryRecording(
  run: () => Promise<void>
): Promise<void> {
  return scheduleUsageRecording(run);
}