/**
 * 📊 استهلاك المزوّدين عبر الزمن — تاب «المزوّدين» في /admin/ai (2026-12-18)
 * ═══════════════════════════════════════════════════════════════════════════
 * قراءة فقط من ai_usage_events (نفس نمط lib/admin/ai-usage.ts — pg مباشر).
 * بيجاوب: مين الشايل الحمل؟ واتجاه الاستهلاك ماشي في إيه؟ وatin 429 فين؟
 */

import { isPgConfigured, pgQuery } from "./pg";

export type ProviderUsageRow = {
  provider: string;
  events: number;
  completed: number;
  failed: number;
  /** 429/فشل قبل الرد — مؤشر الضغط الأساسي. */
  failedNoResponse: number;
  promptTokens: number;
  completionTokens: number;
  latencyAvgMs: number | null;
};

export type ProviderDailyRow = {
  day: string;
  provider: string;
  events: number;
  failed: number;
  promptTokens: number;
  completionTokens: number;
};

export type ProviderUsageReport = {
  available: boolean;
  message: string | null;
  days: number;
  rows: ProviderUsageRow[];
  daily: ProviderDailyRow[];
  generatedAt: string;
};

function num(v: unknown): number {
  const n = typeof v === "bigint" ? Number(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

export async function fetchProviderUsage(days = 7): Promise<ProviderUsageReport> {
  const generatedAt = new Date().toISOString();
  if (!isPgConfigured()) {
    return { available: false, message: "DATABASE_URL غير متاح — تحليلات الاستهلاك غير قابلة للعرض.", days, rows: [], daily: [], generatedAt };
  }
  try {
    const reg = await pgQuery<{ reg: string | null }>("SELECT to_regclass('public.ai_usage_events')::text AS reg");
    if (!reg[0]?.reg) {
      return { available: false, message: "جدول ai_usage_events غير موجود — التتبع مش مفعّل.", days, rows: [], daily: [], generatedAt };
    }
    const rows = await pgQuery<{
      provider: string | null;
      events: number;
      completed: number;
      failed: number;
      failed_no_response: number;
      prompt_tokens: bigint;
      completion_tokens: bigint;
      latency_avg_ms: string | number | null;
    }>(
      `SELECT COALESCE(provider, '(غير محدد)') AS provider,
              count(*)::int AS events,
              count(*) FILTER (WHERE status = 'completed')::int AS completed,
              count(*) FILTER (WHERE status IN ('failed_no_response','failed_after_response','error'))::int AS failed,
              count(*) FILTER (WHERE status = 'failed_no_response')::int AS failed_no_response,
              COALESCE(sum(prompt_tokens), 0)::bigint AS prompt_tokens,
              COALESCE(sum(completion_tokens), 0)::bigint AS completion_tokens,
              avg(latency_ms) FILTER (WHERE latency_ms IS NOT NULL) AS latency_avg_ms
       FROM public.ai_usage_events
       WHERE created_at >= now() - ($1 || ' days')::interval
       GROUP BY provider ORDER BY events DESC LIMIT 20`,
      [String(days)],
    );
    const daily = await pgQuery<{
      day: string;
      provider: string | null;
      events: number;
      failed: number;
      prompt_tokens: bigint;
      completion_tokens: bigint;
    }>(
      `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
              COALESCE(provider, '(غير محدد)') AS provider,
              count(*)::int AS events,
              count(*) FILTER (WHERE status IN ('failed_no_response','failed_after_response','error'))::int AS failed,
              COALESCE(sum(prompt_tokens), 0)::bigint AS prompt_tokens,
              COALESCE(sum(completion_tokens), 0)::bigint AS completion_tokens
       FROM public.ai_usage_events
       WHERE created_at >= now() - ($1 || ' days')::interval
       GROUP BY day, provider ORDER BY day DESC, events DESC LIMIT 200`,
      [String(days)],
    );
    return {
      available: true,
      message: null,
      days,
      rows: rows.map((r) => ({
        provider: String(r.provider ?? "(غير محدد)"),
        events: num(r.events),
        completed: num(r.completed),
        failed: num(r.failed),
        failedNoResponse: num(r.failed_no_response),
        promptTokens: num(r.prompt_tokens),
        completionTokens: num(r.completion_tokens),
        latencyAvgMs: r.latency_avg_ms === null ? null : Math.round(num(r.latency_avg_ms)),
      })),
      daily: daily.map((r) => ({
        day: String(r.day),
        provider: String(r.provider ?? "(غير محدد)"),
        events: num(r.events),
        failed: num(r.failed),
        promptTokens: num(r.prompt_tokens),
        completionTokens: num(r.completion_tokens),
      })),
      generatedAt,
    };
  } catch (e) {
    return { available: false, message: e instanceof Error ? e.message : String(e), days, rows: [], daily: [], generatedAt };
  }
}
