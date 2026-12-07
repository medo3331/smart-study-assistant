/* ==========================================================================
   بحث الويب عبر Tavily — للأسئلة المعرفية وطلبات «ابحث في النت».
   المفتاح من env (TAVILY_API_KEY) — لو مش موجود بنرجّع TAVILY_NOT_CONFIGURED
   والـ route يكمل عادي من غير ما يكسر الرد.
   ========================================================================== */

import { sanitizeUntrustedContent } from "./content-sanitization";
// 🧾 Shadow metering (Phase A) — قياس فقط: لا حجز، لا خصم، لا تعديل رصيد.
import { recordShadowUsage } from "./shadow-meter";

const TAVILY_ENDPOINT = "https://api.tavily.com/search";
const TIMEOUT_MS = 12_000;
const MAX_RESULTS = 5;
// Phase 4.2 — ملخص Tavily (answer) يأتي بحجم حر من صفحات ويب خارجية؛ يُقيَّد
// هنا عند المصدر (التعقيم الدلالي نفسه يجري مركزيًا في assemblePromptV2، وهنا
// تعقيم ثانٍ عند المصدر عالي الخطورة — الوحيد الخارجي فعليًا).
const MAX_ANSWER_CHARS = 1000;

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchOutcome {
  ok: boolean;
  answer?: string;
  results: WebResult[];
  error?: "TAVILY_NOT_CONFIGURED" | "TAVILY_FAILED";
}

export function isWebSearchConfigured(): boolean {
  return Boolean(process.env.TAVILY_API_KEY?.trim());
}

export async function webSearch(
  query: string,
  opts?: { deep?: boolean },
  // 🧾 Shadow metering — اختياري: كل نداء Tavily فعلي يُسجَّل بكريدتاته
  //   (basic=1، advanced=2). السعر موثّق ($0.008/credit). السياق يأتي من
  //   المستدعي؛ غيابه = مافيش تسجيل (لا توليد هوية من الداخل).
  metering?: { userId: string | null; operationId?: string | null; idempotencyKey: string },
): Promise<WebSearchOutcome> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) return { ok: false, results: [], error: "TAVILY_NOT_CONFIGURED" };
  const q = query.trim().slice(0, 400);
  if (!q) return { ok: false, results: [], error: "TAVILY_FAILED" };
  const startedAt = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(TAVILY_ENDPOINT, {
      method: "POST",
      // Tavily الحالية بتفضّل Authorization: Bearer — api_key في الـ body بقى legacy.
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query: q,
        search_depth: opts?.deep ? "advanced" : "basic",
        include_answer: true,
        max_results: MAX_RESULTS,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      console.warn(
        `[web-search] Tavily HTTP ${res.status}${res.status === 401 || res.status === 403 ? " — راجع TAVILY_API_KEY" : ""}`,
      );
      // 🧾 محاولة فاشلة تُسجَّل (قياس فقط) — مفيش كريدتات محسوبة.
      if (metering) {
        void recordShadowUsage({
          ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey },
          feature: "web_research",
          unit: "tavily_credits",
          units: 0,
          provider: "tavily",
          model: opts?.deep ? "advanced" : "basic",
          status: "error",
          latencyMs: Date.now() - startedAt,
        });
      }
      return { ok: false, results: [], error: "TAVILY_FAILED" };
    }
    const data = (await res.json().catch(() => null)) as {
      answer?: string;
      results?: { title?: string; url?: string; content?: string }[];
    } | null;
    const results = (data?.results ?? [])
      .filter((r) => typeof r.url === "string" && r.url)
      .slice(0, MAX_RESULTS)
      .map((r) => ({
        title: (r.title ?? "").slice(0, 200),
        url: r.url as string,
        snippet: (r.content ?? "").slice(0, 500),
      }));
    // 🧾 Shadow metering: نجاح — Tavily بتحاسب بالكريدت: basic=1، advanced=2.
    if (metering) {
      void recordShadowUsage({
        ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey },
        feature: "web_research",
        unit: "tavily_credits",
        units: opts?.deep ? 2 : 1,
        provider: "tavily",
        model: opts?.deep ? "advanced" : "basic",
        status: "completed",
        latencyMs: Date.now() - startedAt,
      });
    }
    return { ok: true, answer: (data?.answer || "").slice(0, MAX_ANSWER_CHARS) || undefined, results };
  } catch (e) {
    console.warn("[web-search] Tavily request failed:", e);
    if (metering) {
      void recordShadowUsage({
        ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey },
        feature: "web_research",
        unit: "tavily_credits",
        units: 0,
        provider: "tavily",
        model: opts?.deep ? "advanced" : "basic",
        status: "error",
        latencyMs: Date.now() - startedAt,
      });
    }
    return { ok: false, results: [], error: "TAVILY_FAILED" };
  }
}

/** تحويل النتيجة لكتلة تُحقن في system prompt — null لو مفيش حاجة مفيدة. */
export function formatWebSearchBlock(outcome: WebSearchOutcome): string | null {
  if (!outcome.ok) return null;
  // Phase 4.2 — كل نص خارجي (ملخص/عناوين/مقتطفات من صفحات ويب طرف ثالث) يمر
  // عبر sanitizeUntrustedContent: رؤوس بنية مزيفة + override + أوامر أدوات
  // تُزال سطريًا. (الكتلة الناتجة تمر مرة ثانية مركزيًا داخل assemblePromptV2.)
  const clean = (s: string) => sanitizeUntrustedContent(s).content.trim();
  const lines: string[] = [];
  if (outcome.answer) {
    const safeAnswer = clean(outcome.answer);
    if (safeAnswer) lines.push(`ملخص سريع من البحث: ${safeAnswer}`);
  }
  if (outcome.results.length > 0) {
    lines.push("مصادر:");
    for (const r of outcome.results) {
      lines.push(`- ${clean(r.title || r.url)} — ${r.url}`);
      if (r.snippet) {
        const safeSnippet = clean(r.snippet);
        if (safeSnippet) lines.push(`  ${safeSnippet}`);
      }
    }
  }
  if (lines.length === 0) return null;
  return lines.join("\n");
}
