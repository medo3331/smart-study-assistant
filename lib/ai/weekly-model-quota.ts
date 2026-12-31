import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceClient } from "@/lib/supabase/admin";
import { MODEL_REGISTRY } from "./models";
import type { AiChatRequest, AiTokenUsage } from "./types";

/**
 * Weekly free-provider quota. This module never writes ai_credit_ledger and
 * never changes the user's credit price. Only enabled, registry-confirmed free
 * models are eligible; paid/gated/unknown-tier models keep their old policy.
 */

export const WEEKLY_QUOTA_DEFAULT_UNITS = 1_000_000;
export const WEEKLY_QUOTA_DEFAULT_REQUESTS = 500;
export const WEEKLY_QUOTA_OUTPUT_TOKEN_WEIGHT = 2;
export const WEEKLY_QUOTA_DEFAULT_MAX_OUTPUT_TOKENS = 2_048;
export const WEEKLY_QUOTA_MAX_OUTPUT_TOKENS = 8_192;

export type WeeklyModelQuotaPolicy = {
  modelId: string;
  /** Multiplies token consumption to account for model capability/cost. */
  weight: number;
  weeklyUnits: number;
  weeklyRequests: number;
};

export type WeeklyQuotaReservation = {
  userId: string;
  modelId: string;
  idempotencyKey: string;
  estimatedUnits: number;
  policy: WeeklyModelQuotaPolicy;
  supabase: SupabaseClient;
};

export type WeeklyQuotaReserveResult = {
  allowed: boolean;
  /** null means no reservation was needed or the request is degraded fail-open. */
  reservation: WeeklyQuotaReservation | null;
  degraded?: boolean;
  resetAt?: string | null;
  remainingUnits?: number;
  remainingRequests?: number;
};

export type WeeklyQuotaUsage = AiTokenUsage & {
  providerCostUsd?: number | null;
  providerCostKnown?: boolean;
};

const MODEL_WEIGHTS: Readonly<Record<string, number>> = {
  "openai/gpt-oss-120b": 2,
  "nvidia/nemotron-3.5-super-vl:free": 3,
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free": 3,
};

function positiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  const normalized = Number.isFinite(value) ? Math.floor(value) : 0;
  return normalized > 0 ? normalized : fallback;
}

function failClosed(): boolean {
  return process.env.WEEKLY_MODEL_QUOTA_FAIL_CLOSED?.trim().toLowerCase() === "true";
}

/** Only confirmed free models participate in this new free-provider quota. */
export function weeklyModelQuotaPolicy(modelId?: string | null): WeeklyModelQuotaPolicy | null {
  if (!modelId) return null;
  const model = MODEL_REGISTRY.find((entry) => entry.id === modelId);
  if (!model || !model.enabled || !model.freeEndpoint || model.tier !== "free") return null;
  return {
    modelId: model.id,
    weight: MODEL_WEIGHTS[model.id] ?? 1,
    weeklyUnits: positiveIntegerEnv("WEEKLY_MODEL_QUOTA_UNITS", WEEKLY_QUOTA_DEFAULT_UNITS),
    weeklyRequests: positiveIntegerEnv("WEEKLY_MODEL_QUOTA_REQUESTS", WEEKLY_QUOTA_DEFAULT_REQUESTS),
  };
}

function textLength(content: AiChatRequest["messages"][number]["content"]): number {
  if (typeof content === "string") return content.length;
  return content.reduce((sum, part) => sum + (part.type === "text" ? part.text.length : 0), 0);
}

/** Conservative server-side estimate used only for the pre-call reservation. */
export function estimateWeeklyQuotaUnits(
  modelId: string,
  input: AiChatRequest,
): number | null {
  const policy = weeklyModelQuotaPolicy(modelId);
  if (!policy) return null;
  const characters = input.messages.reduce((sum, message) => sum + textLength(message.content), 0);
  const estimatedInputTokens = Math.max(1, Math.ceil(characters / 3));
  const requestedMax = Number(input.maxTokens);
  const estimatedOutputTokens = Number.isFinite(requestedMax) && requestedMax > 0
    ? Math.max(1, Math.min(WEEKLY_QUOTA_MAX_OUTPUT_TOKENS, Math.floor(requestedMax)))
    : WEEKLY_QUOTA_DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.max(
    policy.weight,
    Math.ceil(
      (estimatedInputTokens + estimatedOutputTokens * WEEKLY_QUOTA_OUTPUT_TOKEN_WEIGHT)
      * policy.weight,
    ),
  );
}

export function calculateWeeklyQuotaUnits(
  policy: WeeklyModelQuotaPolicy,
  usage: AiTokenUsage,
): number | null {
  const input = usage.promptTokens;
  const output = usage.completionTokens;
  if (
    typeof input !== "number" || typeof output !== "number"
    || !Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0
  ) return null;
  return Math.ceil((input + output * WEEKLY_QUOTA_OUTPUT_TOKEN_WEIGHT) * policy.weight);
}

export function weeklyQuotaIdempotencyKey(
  contextKey: string,
  provider: string,
  modelId: string,
  attemptNo: number,
): string {
  return `${contextKey}:weekly:${provider}:${modelId}:${attemptNo}`.slice(0, 500);
}

function numberValue(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isoValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  return null;
}

function rpcRow(data: unknown): Record<string, unknown> | null {
  const raw = Array.isArray(data) ? data[0] : data;
  return raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
}

let cachedServiceClient: SupabaseClient | null = null;

function clientFor(supabase?: SupabaseClient): SupabaseClient | null {
  if (supabase) return supabase;
  if (cachedServiceClient) return cachedServiceClient;
  try {
    cachedServiceClient = createServiceClient();
    return cachedServiceClient;
  } catch {
    return null;
  }
}

function degradedResult(failOpen: boolean): WeeklyQuotaReserveResult {
  return failOpen
    ? { allowed: true, reservation: null, degraded: true }
    : { allowed: false, reservation: null, degraded: true };
}

function logQuotaError(operation: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  // Do not log request bodies, provider responses, or credentials.
  console.warn(`[weekly-model-quota] ${operation} unavailable: ${message.slice(0, 240)}`);
}

function isMissingQuotaSchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /schema cache|could not find the function|function .*weekly_model_quota.*does not exist|relation .*weekly_model_quota.*does not exist|migration missing/i.test(message);
}

/**
 * Reserve before a provider attempt. The RPC is atomic and idempotent on the
 * supplied key. A missing migration is fail-open during rollout; other DB
 * errors fail closed. WEEKLY_MODEL_QUOTA_FAIL_CLOSED=true makes every error
 * fail closed, including a missing client/configuration.
 */
export async function reserveWeeklyModelQuota(args: {
  userId?: string | null;
  modelId?: string | null;
  idempotencyKey: string;
  input: AiChatRequest;
  supabase?: SupabaseClient;
}): Promise<WeeklyQuotaReserveResult> {
  const policy = weeklyModelQuotaPolicy(args.modelId);
  if (!policy || !args.userId) return { allowed: true, reservation: null };
  const estimatedUnits = estimateWeeklyQuotaUnits(policy.modelId, args.input);
  if (estimatedUnits === null) return { allowed: true, reservation: null };
  const supabase = clientFor(args.supabase);
  if (!supabase) return degradedResult(!failClosed());

  try {
    const { data, error } = await supabase.rpc("reserve_weekly_model_quota", {
      p_user_id: args.userId,
      p_model_id: policy.modelId,
      p_idempotency_key: args.idempotencyKey,
      p_estimated_units: estimatedUnits,
      p_weekly_units_limit: policy.weeklyUnits,
      p_weekly_requests_limit: policy.weeklyRequests,
    } as unknown as Record<string, unknown>);
    if (error) throw error;
    const row = rpcRow(data);
    if (!row || typeof row.allowed !== "boolean") {
      throw new Error("reserve_weekly_model_quota: unexpected response shape");
    }
    const remainingUnits = numberValue(row.remaining_units);
    const remainingRequests = numberValue(row.remaining_requests);
    const resetAt = isoValue(row.reset_at);
    if (!row.allowed) {
      return {
        allowed: false,
        reservation: null,
        resetAt,
        remainingUnits: remainingUnits ?? 0,
        remainingRequests: remainingRequests ?? 0,
      };
    }
    return {
      allowed: true,
      reservation: {
        userId: args.userId,
        modelId: policy.modelId,
        idempotencyKey: args.idempotencyKey,
        estimatedUnits,
        policy,
        supabase,
      },
      resetAt,
      remainingUnits: remainingUnits ?? undefined,
      remainingRequests: remainingRequests ?? undefined,
    };
  } catch (error) {
    logQuotaError("reserve", error);
    // Missing migration is a rollout compatibility case. Other DB failures
    // fail closed unless the operator explicitly chose the legacy fail-open mode.
    return degradedResult(!failClosed() && isMissingQuotaSchema(error));
  }
}

/** Settle actual usage; missing usage keeps the conservative reservation. */
export async function settleWeeklyModelQuota(
  reservation: WeeklyQuotaReservation | null,
  usage?: WeeklyQuotaUsage,
): Promise<void> {
  if (!reservation) return;
  const actualUnits = usage ? calculateWeeklyQuotaUnits(reservation.policy, usage) : null;
  const providerCostKnown = Boolean(
    usage?.providerCostKnown
    && typeof usage.providerCostUsd === "number"
    && Number.isFinite(usage.providerCostUsd),
  );
  try {
    const { error } = await reservation.supabase.rpc("settle_weekly_model_quota", {
      p_user_id: reservation.userId,
      p_model_id: reservation.modelId,
      p_idempotency_key: reservation.idempotencyKey,
      p_actual_units: actualUnits ?? reservation.estimatedUnits,
      p_input_tokens: Math.max(0, Math.floor(Number(usage?.promptTokens) || 0)),
      p_output_tokens: Math.max(0, Math.floor(Number(usage?.completionTokens) || 0)),
      p_provider_cost_usd: providerCostKnown ? usage?.providerCostUsd : null,
      p_provider_cost_known: providerCostKnown,
    } as unknown as Record<string, unknown>);
    if (error) throw error;
  } catch (error) {
    // Keep the reserved estimate; a later retry must not double-settle.
    logQuotaError("settle", error);
  }
}

export type WeeklyQuotaModelStatus = {
  modelId: string;
  usedUnits: number;
  usedRequests: number;
  remainingUnits: number;
  remainingRequests: number;
  weeklyUnitsLimit: number;
  weeklyRequestsLimit: number;
  /** 0..100 — أقصى نسبة استهلاك بين الوحدات والطلبات (الأقرب للاستنفاد). */
  percentUsed: number;
};

export type WeeklyQuotaStatus = {
  weekStart: string;
  resetAt: string;
  models: WeeklyQuotaModelStatus[];
  /** الموديل الأقرب للاستنفاد — أساس شريط الواجهة الرئيسي. */
  headlineModelId: string | null;
  degraded: boolean;
};

/** بداية الأسبوع (الإثنين UTC) — نفس تعريف الـ RPC: date_trunc('week', …UTC). */
export function weeklyQuotaWeekStart(now = new Date()): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // الإثنين = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d;
}

/**
 * حالة الكوتا الأسبوعية الحالية للواجهة (قراءة فقط).
 * تُدمج الموديلات المجانية المسجّلة حتى لو لم تُستخدم بعد (المتبقي = الحد كاملاً).
 * أي خطأ قراءة (مثل migration غير مطبّقة) ⇒ degraded=true وقوائم فارغة،
 * والواجهة تخفي الشريط بدل إنذار كاذب — الشات نفسه لا يتأثر أبدًا.
 */
export async function getWeeklyQuotaStatus(args?: {
  userId?: string | null;
  supabase?: SupabaseClient;
  now?: Date;
}): Promise<WeeklyQuotaStatus> {
  const now = args?.now ?? new Date();
  const weekStart = weeklyQuotaWeekStart(now);
  const resetAtDate = new Date(weekStart);
  resetAtDate.setUTCDate(resetAtDate.getUTCDate() + 7);
  const base: WeeklyQuotaStatus = {
    weekStart: weekStart.toISOString().slice(0, 10),
    resetAt: resetAtDate.toISOString(),
    models: [],
    headlineModelId: null,
    degraded: true,
  };
  if (!args?.userId) return base;
  const supabase = clientFor(args.supabase);
  if (!supabase) return base;
  try {
    const { data, error } = await supabase
      .from("weekly_model_quota_usage")
      .select("model_id, used_units, used_requests")
      .eq("user_id", args.userId)
      .eq("week_start", base.weekStart);
    if (error) throw error;
    const usedByModel = new Map<string, { units: number; requests: number }>();
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      usedByModel.set(String(row.model_id), {
        units: Number(row.used_units ?? 0) || 0,
        requests: Number(row.used_requests ?? 0) || 0,
      });
    }
    const models: WeeklyQuotaModelStatus[] = [];
    for (const entry of MODEL_REGISTRY) {
      const policy = weeklyModelQuotaPolicy(entry.id);
      if (!policy) continue;
      const used = usedByModel.get(entry.id) ?? { units: 0, requests: 0 };
      const remainingUnits = Math.max(policy.weeklyUnits - used.units, 0);
      const remainingRequests = Math.max(policy.weeklyRequests - used.requests, 0);
      const percentUsed = Math.min(
        100,
        Math.max(
          policy.weeklyUnits > 0 ? (used.units / policy.weeklyUnits) * 100 : 0,
          policy.weeklyRequests > 0 ? (used.requests / policy.weeklyRequests) * 100 : 0,
        ),
      );
      models.push({
        modelId: entry.id,
        usedUnits: used.units,
        usedRequests: used.requests,
        remainingUnits,
        remainingRequests,
        weeklyUnitsLimit: policy.weeklyUnits,
        weeklyRequestsLimit: policy.weeklyRequests,
        percentUsed: Math.round(percentUsed * 10) / 10,
      });
    }
    models.sort((a, b) => b.percentUsed - a.percentUsed);
    return {
      ...base,
      models,
      headlineModelId: models[0]?.modelId ?? null,
      degraded: false,
    };
  } catch (error) {
    logQuotaError("status", error);
    return base;
  }
}

/** Refund a failed attempt. Safe to call more than once. */
export async function refundWeeklyModelQuota(
  reservation: WeeklyQuotaReservation | null,
): Promise<void> {
  if (!reservation) return;
  try {
    const { error } = await reservation.supabase.rpc("refund_weekly_model_quota", {
      p_user_id: reservation.userId,
      p_model_id: reservation.modelId,
      p_idempotency_key: reservation.idempotencyKey,
    } as unknown as Record<string, unknown>);
    if (error) throw error;
  } catch (error) {
    // Failing safe leaves the reservation consumed instead of granting free access.
    logQuotaError("refund", error);
  }
}
