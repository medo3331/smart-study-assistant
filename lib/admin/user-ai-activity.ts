/**
 * 👤 نشاط AI لمستخدم واحد — ملف الطالب (2026-12-18)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * العقد: الصفحة بتجاوب على 3 أسئلة عن طالب معين:
 *   ١) إيه اللي استخدمه ومين رد عليه وإيه اللي فشل؟  → ai_usage_events
 *   ٢) رصيده اتحرك إزاي؟ (حجز / استهلاك / استرداد)   → ai_credit_ledger
 *   ٣) إيه المشاكل اللي وصلته؟                        → runtime_error_events
 *
 * قراءة فقط (service client يتجاوز RLS — نفس نمط بقية صفحة ملف الطالب).
 * كل الاستعلامات محدودة بـ limit — مفيش تصدير ولا pagination هنا.
 */

import { createServiceClient } from "@/lib/supabase/admin";
import { requireAdminSessionActor } from "@/lib/admin/service-guard";

export type UserAiAttempt = {
  createdAt: string;
  feature: string;
  provider: string | null;
  model: string | null;
  status: string;
  attemptNo: number;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
  error: string | null;
};

export type UserLedgerRow = {
  createdAt: string;
  delta: number;
  reason: string;
  refId: string | null;
};

export type UserErrorRow = {
  createdAt: string;
  route: string;
  category: string;
  errorType: string;
  message: string | null;
  provider: string | null;
  model: string | null;
};

export type UserAiActivity = {
  /** الرصيد الحالي = مجموع كل الـ delta — نفس تعريف ai_credit_balance(). */
  balance: number;
  totals30d: {
    attempts: number;
    completed: number;
    failed: number;
    promptTokens: number;
    completionTokens: number;
    /** صافي الاستهلاك الفعلي: مجموع الدلتا السالبة خلال 30 يوم. */
    creditsSpent: number;
  };
  attempts: UserAiAttempt[];
  ledger: UserLedgerRow[];
  errors: UserErrorRow[];
  generatedAt: string;
};

const STATUS_AR: Record<string, string> = {
  completed: "نجح",
  failed_no_response: "فشل — مفيش رد",
  failed_after_response: "فشل — رد غير صالح",
  error: "خطأ غير متوقع",
  skipped: "اتشال من السلسلة",
};

export function statusAr(status: string): string {
  return STATUS_AR[status] ?? status;
}

const REASON_AR: Record<string, string> = {
  ai_reserve: "حجز رصيد",
  ai_charge: "استهلاك فعلي",
  ai_settle: "تسوية استهلاك",
  ai_refund: "استرداد",
  admin_grant: "منحة إدارية",
  admin_adjust: "تعديل إداري",
  signup_grant: "رصيد ترحيبي",
  expiry: "انتهاء صلاحية",
};

export function ledgerReasonAr(reason: string): string {
  return REASON_AR[reason] ?? reason;
}

function asNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function errFromMetadata(md: unknown): string | null {
  if (!md || typeof md !== "object") return null;
  const m = md as Record<string, unknown>;
  for (const key of ["error", "errorCode", "reason", "httpStatus", "lastFailure"]) {
    const v = m[key];
    if (typeof v === "string" && v.trim()) return v.slice(0, 160);
    if (typeof v === "number") return String(v);
  }
  return null;
}

export async function fetchUserAiActivity(userId: string): Promise<UserAiActivity> {
  await requireAdminSessionActor();
  const service = createServiceClient();
  const since30d = new Date(Date.now() - 30 * 86400_000).toISOString();

  const [attemptsRes, ledgerRes, errorsRes, totalsRes, balanceRes] = await Promise.all([
    service
      .from("ai_usage_events")
      .select("created_at, feature, provider, model, status, attempt_no, prompt_tokens, completion_tokens, latency_ms, metadata")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(60),
    service
      .from("ai_credit_ledger")
      .select("created_at, delta, reason, ref_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(30),
    service
      .from("runtime_error_events")
      .select("created_at, route, category, error_type, message_sanitized, provider, model")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(20),
    service
      .from("ai_usage_events")
      .select("status, prompt_tokens, completion_tokens")
      .eq("user_id", userId)
      .gte("created_at", since30d),
    service
      .from("ai_credit_ledger")
      .select("delta")
      .eq("user_id", userId),
  ]);

  const attempts: UserAiAttempt[] = (attemptsRes.data ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      createdAt: String(row.created_at ?? ""),
      feature: String(row.feature ?? "?"),
      provider: (row.provider as string | null) ?? null,
      model: (row.model as string | null) ?? null,
      status: String(row.status ?? "completed"),
      attemptNo: asNum(row.attempt_no) ?? 0,
      promptTokens: asNum(row.prompt_tokens),
      completionTokens: asNum(row.completion_tokens),
      latencyMs: asNum(row.latency_ms),
      error: errFromMetadata(row.metadata),
    };
  });

  const ledger: UserLedgerRow[] = (ledgerRes.data ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      createdAt: String(row.created_at ?? ""),
      delta: asNum(row.delta) ?? 0,
      reason: String(row.reason ?? "?"),
      refId: (row.ref_id as string | null) ?? null,
    };
  });

  const errors: UserErrorRow[] = (errorsRes.data ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      createdAt: String(row.created_at ?? ""),
      route: String(row.route ?? "?"),
      category: String(row.category ?? "?"),
      errorType: String(row.error_type ?? "?"),
      message: (row.message_sanitized as string | null)?.slice(0, 200) ?? null,
      provider: (row.provider as string | null) ?? null,
      model: (row.model as string | null) ?? null,
    };
  });

  let completed = 0;
  let failed = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  for (const r of totalsRes.data ?? []) {
    const row = r as Record<string, unknown>;
    const status = String(row.status ?? "");
    if (status === "completed") completed += 1;
    else failed += 1;
    promptTokens += asNum(row.prompt_tokens) ?? 0;
    completionTokens += asNum(row.completion_tokens) ?? 0;
  }

  let balance = 0;
  let creditsSpent = 0;
  for (const r of balanceRes.data ?? []) {
    const delta = asNum((r as Record<string, unknown>).delta) ?? 0;
    balance += delta;
    if (delta < 0) creditsSpent += -delta;
  }

  return {
    balance,
    totals30d: {
      attempts: completed + failed,
      completed,
      failed,
      promptTokens,
      completionTokens,
      creditsSpent,
    },
    attempts,
    ledger,
    errors,
    generatedAt: new Date().toISOString(),
  };
}
