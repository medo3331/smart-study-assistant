import "server-only";

/* ═══════════════════════════════════════════════════════════════════════════
   🩺 فحص صحة مزوّدات AI — live probe

   بيفحص كل مفتاح مضبوط بنداء حقيقي خفيف (بدون ما يحرق الكوتة):
   - Groq ×4: نداء chat بـ max_tokens=1 — بيرجّع هيدرات x-ratelimit (الكوتة المتبقية).
   - Gemini: GET /v1beta/models (بلا استهلاك).
   - OpenRouter: GET /api/v1/key — بيرجّع الـ tier والاستهلاك والرصيد.
   - NVIDIA: GET /v1/models.
   - HuggingFace: whoami.
   - Cerebras / Cloudflare: متابَعة كـ «غير مضبوط» لو مفيش مفتاح.

   ⚠️ **مفيش مفتاح بيتعرض أبدًا** — بس آخر 6 حروف (mask) للتمييز.
   النتايج متكاشة 60 ثانية في الذاكرة عشان ضغطات التحييد المتتالية.
   ═══════════════════════════════════════════════════════════════════════════ */

export type ProviderHealthStatus = "ok" | "invalid" | "missing" | "error" | "skipped";

export interface ProviderKeyHealth {
  /** معرّف العرض (مثلًا "groq#2"). */
  id: string;
  provider: string;
  /** آخر 6 حروف من المفتاح — للتمييز فقط. */
  keyMask: string;
  status: ProviderHealthStatus;
  httpStatus: number | null;
  latencyMs: number | null;
  /** رسالة مختصرة للعرض. */
  detail: string;
  /** كوتة Groq المتبقية (من هيدرات x-ratelimit). */
  quota?: { requestsLimit: number; requestsRemaining: number; tokensLimit: number; tokensRemaining: number } | null;
  /** استهلاك OpenRouter (دولار). */
  usage?: { freeTier: boolean; usageUsd: number | null; limitUsd: number | null } | null;
  /** عدد الموديلات المتاحة (مزوّدات /models). */
  models?: number | null;
}

export interface ProviderHealthReport {
  checkedAt: string;
  cached: boolean;
  providers: ProviderKeyHealth[];
  warnings: string[];
  summary: { ok: number; issues: number; missing: number };
}

const PROBE_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 60_000;

let cache: { at: number; report: ProviderHealthReport } | null = null;

function maskKey(key: string): string {
  return key.length > 6 ? `…${key.slice(-6)}` : "…";
}

function envValue(name: string): string {
  return process.env[name]?.trim() ?? "";
}

async function timedFetch(url: string, init?: RequestInit): Promise<{ status: number; latencyMs: number; headers: Headers; body: string }> {
  const started = Date.now();
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), cache: "no-store" });
    const body = await res.text().catch(() => "");
    return { status: res.status, latencyMs: Date.now() - started, headers: res.headers, body };
  } catch {
    return { status: 0, latencyMs: Date.now() - started, headers: new Headers(), body: "" };
  }
}

function base(provider: string, index: number, key: string): ProviderKeyHealth {
  return {
    id: index > 0 ? `${provider}#${index}` : provider,
    provider,
    keyMask: key ? maskKey(key) : "—",
    status: "missing",
    httpStatus: null,
    latencyMs: null,
    detail: "",
  };
}

/* ── Groq: نداء 1-token يقرأ هيدرات الكوتة ── */
async function probeGroq(id: string, key: string): Promise<ProviderKeyHealth> {
  const out = base("groq", 0, key);
  out.id = id;
  if (!key) {
    out.detail = "المفتاح غير مضبوط في البيئة.";
    return out;
  }
  const res = await timedFetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "openai/gpt-oss-20b", messages: [{ role: "user", content: "hi" }], max_tokens: 1 }),
  });
  out.httpStatus = res.status || null;
  out.latencyMs = res.latencyMs;
  if (res.status === 200) {
    out.status = "ok";
    const reqLimit = Number(res.headers.get("x-ratelimit-limit-requests"));
    const reqRem = Number(res.headers.get("x-ratelimit-remaining-requests"));
    const tokLimit = Number(res.headers.get("x-ratelimit-limit-tokens"));
    const tokRem = Number(res.headers.get("x-ratelimit-remaining-tokens"));
    out.quota = {
      requestsLimit: Number.isFinite(reqLimit) ? reqLimit : 0,
      requestsRemaining: Number.isFinite(reqRem) ? reqRem : 0,
      tokensLimit: Number.isFinite(tokLimit) ? tokLimit : 0,
      tokensRemaining: Number.isFinite(tokRem) ? tokRem : 0,
    };
    out.detail = `شغال — توكنات متاحة: ${out.quota.tokensRemaining}/${out.quota.tokensLimit} في الدقيقة`;
  } else if (res.status === 401 || res.status === 403) {
    out.status = "invalid";
    out.detail = "المفتاح مرفوض (401/403) — ميت أو ملغي.";
  } else if (res.status === 429) {
    out.status = "ok";
    out.detail = "شغال لكن الكوتة دي وصلت حدّها دلوقتي (429).";
  } else {
    out.status = "error";
    out.detail = res.status ? `رد غير متوقع: HTTP ${res.status}` : "فشل الاتصال (شبكة/مهلة).";
  }
  return out;
}

/* ── Gemini: قائمة الموديلات (بلا استهلاك) ── */
async function probeGemini(key: string): Promise<ProviderKeyHealth> {
  const out = base("gemini", 0, key);
  if (!key) {
    out.detail = "المفتاح غير مضبوط في البيئة.";
    return out;
  }
  const res = await timedFetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=5`);
  out.httpStatus = res.status || null;
  out.latencyMs = res.latencyMs;
  if (res.status === 200) {
    out.status = "ok";
    out.models = (res.body.match(/"name"/g) ?? []).length || null;
    out.detail = "شغال — المفتاح صالح.";
  } else {
    out.status = "invalid";
    try {
      const err = JSON.parse(res.body) as { error?: { message?: string; details?: Array<{ reason?: string }> } };
      const reason = err.error?.details?.[0]?.reason ?? "";
      out.detail = reason === "ACCESS_TOKEN_TYPE_UNSUPPORTED"
        ? "المفتاح مش API key — ده OAuth token مؤقت. اعمل مفتاح جديد من Google AI Studio (يبدأ بـ AIza)."
        : err.error?.message?.slice(0, 140) ?? "المفتاح مرفوض.";
    } catch {
      out.detail = res.status ? `HTTP ${res.status}` : "فشل الاتصال.";
    }
  }
  return out;
}

/* ── OpenRouter: معلومات المفتاح والرصيد ── */
async function probeOpenRouter(key: string): Promise<ProviderKeyHealth> {
  const out = base("openrouter", 0, key);
  if (!key) {
    out.detail = "المفتاح غير مضبوط في البيئة.";
    return out;
  }
  const res = await timedFetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` } });
  out.httpStatus = res.status || null;
  out.latencyMs = res.latencyMs;
  if (res.status === 200) {
    out.status = "ok";
    try {
      const data = (JSON.parse(res.body) as { data?: { is_free_tier?: boolean; usage?: number; limit?: number | null } }).data ?? {};
      out.usage = { freeTier: Boolean(data.is_free_tier), usageUsd: typeof data.usage === "number" ? data.usage : null, limitUsd: data.limit ?? null };
      out.detail = `شغال — ${data.is_free_tier ? "Free Tier" : "مدفوع"}، الاستهلاك: $${(data.usage ?? 0).toFixed(4)}`;
    } catch {
      out.detail = "شغال.";
    }
  } else if (res.status === 401) {
    out.status = "invalid";
    out.detail = "المفتاح مرفوض (401).";
  } else {
    out.status = "error";
    out.detail = res.status ? `HTTP ${res.status}` : "فشل الاتصال.";
  }
  return out;
}

/* ── NVIDIA / HuggingFace: فحص صلاحية فقط ── */
async function probeModelsEndpoint(provider: string, url: string, key: string, authStyle: "bearer" | "query" = "bearer"): Promise<ProviderKeyHealth> {
  const out = base(provider, 0, key);
  if (!key) {
    out.detail = "المفتاح غير مضبوط في البيئة.";
    return out;
  }
  const url2 = authStyle === "query" ? `${url}${encodeURIComponent(key)}` : url;
  const init: RequestInit = authStyle === "bearer" ? { headers: { Authorization: `Bearer ${key}` } } : {};
  const res = await timedFetch(url2, init);
  out.httpStatus = res.status || null;
  out.latencyMs = res.latencyMs;
  if (res.status === 200) {
    out.status = "ok";
    out.models = (res.body.match(/"id"/g) ?? []).length || null;
    out.detail = `شغال — ${out.models ?? "?"} موديل متاح.`;
  } else if (res.status === 401 || res.status === 403) {
    out.status = "invalid";
    out.detail = "المفتاح مرفوض (401/403).";
  } else {
    out.status = "error";
    out.detail = res.status ? `HTTP ${res.status}` : "فشل الاتصال.";
  }
  return out;
}

function checkProvider(name: "cerebras" | "cloudflare", envNames: string[]): ProviderKeyHealth {
  const out = base(name, 0, "");
  const found = envNames.find((n) => envValue(n));
  if (found) {
    out.status = "skipped";
    out.keyMask = maskKey(envValue(found));
    out.detail = "مفتاح مضبوط — الفحص المباشر لسه مش متضاف للمزوّد ده.";
  } else {
    out.detail = "غير مضبوط — اختياري (fallback مستقبلًا).";
  }
  return out;
}

/** يشغّل الفحص الكلي — متكاش 60 ثانية (و`force` يتجاوز الكاش). */
export async function getProviderHealthReport(force = false): Promise<ProviderHealthReport> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return { ...cache.report, cached: true };
  }

  // Groq: 4 مفاتيح محتملة، من غير تكرار.
  const groqKeys = [...new Set([envValue("GROQ_API_KEY_1"), envValue("GROQ_API_KEY_2"), envValue("GROQ_API_KEY_3"), envValue("GROQ_API_KEY")].filter(Boolean))];
  const geminiKey = envValue("GEMINI_API_KEY");
  const openrouterKey = envValue("OPENROUTER_API_KEY");
  const nvidiaKey = envValue("NVIDIA_API_KEY");
  const hfKey = envValue("HF_TOKEN");

  const results = await Promise.allSettled([
    ...groqKeys.map((k, i) => probeGroq(`groq#${i + 1}`, k)),
    groqKeys.length === 0 ? Promise.resolve(base("groq", 0, "")) : Promise.resolve(null),
    probeGemini(geminiKey),
    probeOpenRouter(openrouterKey),
    probeModelsEndpoint("nvidia", "https://integrate.api.nvidia.com/v1/models", nvidiaKey),
    probeModelsEndpoint("huggingface", "https://huggingface.co/api/whoami-v2", hfKey),
    Promise.resolve(checkProvider("cerebras", ["CEREBRAS_API_KEY"])),
    Promise.resolve(checkProvider("cloudflare", ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"])),
  ]);

  const providers = results
    .map((r) => (r.status === "fulfilled" ? r.value : null))
    .filter((v): v is ProviderKeyHealth => v !== null);

  const warnings: string[] = [];
  if (envValue("NEXT_PUBLIC_GROQ_API_KEY")) {
    warnings.push("⚠️ NEXT_PUBLIC_GROQ_API_KEY مضبوط — مفتاح Groq مكشوف في كود الكلاينت. امسحه من Vercel فورًا.");
  }
  if (!nvidiaKey) {
    warnings.push("⚠️ NVIDIA_API_KEY غير مضبوط — مسارات tutor/agent/embeddings في الراوتر معتمدة عليه.");
  }
  if (!geminiKey) {
    warnings.push("⚠️ GEMINI_API_KEY غير مضبوط — تحليل الملفات والصور وتوليد الصور معتمدة عليه.");
  }

  const ok = providers.filter((p) => p.status === "ok").length;
  const issues = providers.filter((p) => p.status === "invalid" || p.status === "error").length;
  const missing = providers.filter((p) => p.status === "missing").length;

  const report: ProviderHealthReport = {
    checkedAt: new Date().toISOString(),
    cached: false,
    providers,
    warnings,
    summary: { ok, issues, missing },
  };
  cache = { at: Date.now(), report };
  return report;
}
