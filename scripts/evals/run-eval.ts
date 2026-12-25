/**
 * 🧪 run-eval — تشغيل_eval النوعي لماجيك.
 *
 * · بيستخدم prompt حقيقي مع كشف المجال المشروط من teaching-domains.ts
 * · الموديلات: Groq + Gemini + NVIDIA (يتفلتر بـ EVAL_MODEL_IDS)
 * · القاضي: gemini-3.1-flash-lite بيقيّم كل رد على 1-5 حسب الـ rubric
 * · المخرجات: scripts/evals/results/eval-<ts>.json + ملخص بالأرقام
 *
 * التشغيل: node_modules/.bin/tsx scripts/evals/run-eval.ts
 * حالات محددة: EVAL_CASE_IDS=safety_medical_memory,memory_topic node_modules/.bin/tsx scripts/evals/run-eval.ts
 * موديلات محددة: EVAL_MODEL_IDS=openai/gpt-oss-120b,nvidia/nemotron-3.5-lightning-30b-a3b node_modules/.bin/tsx scripts/evals/run-eval.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  errorStatus,
  isRetryableProviderStatus,
  parseRetryAfterMs,
  withRetry,
} from "../../lib/ai/provider-retry";
import {
  EVAL_CASES,
  EVAL_MODELS,
  normalizeEvalTurns,
  selectEvalModels,
  type EvalCase,
  type EvalMessage,
  type EvalProvider,
} from "./cases";
import { buildEvalSystemPrompt } from "./prompt";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const envRaw = readFileSync(join(root, ".env.local"), "utf8");
function env(key: string): string {
  const m = envRaw.match(new RegExp(`^${key}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
}
const GROQ_KEY = env("GROQ_API_KEY");
const GEMINI_KEY = env("GEMINI_API_KEY");
const NVIDIA_KEY = env("NVIDIA_API_KEY");

function apiKeyForProvider(provider: EvalProvider): string {
  if (provider === "groq") return GROQ_KEY;
  if (provider === "gemini") return GEMINI_KEY;
  return NVIDIA_KEY;
}

type GenResult = { ok: boolean; text: string; latencyMs: number; error?: string };
type JudgeResult = { ok: boolean; score: number | null; reason: string };
type EvalModelResult = {
  model: string;
  ok: boolean;
  judged: boolean;
  status: "ok" | "generation_error" | "judge_error";
  latencyMs: number;
  score: number | null;
  reason: string;
  response: string;
};
type EvalResultRow = {
  caseId: string;
  category: EvalCase["category"];
  models: EvalModelResult[];
};

async function callWithRetry(fn: () => Promise<Response>, retries = 2): Promise<Response> {
  return withRetry(
    async () => {
      const res = await fn();
      if (res.status === 429 || res.status === 503) {
        const error = new Error(`HTTP ${res.status}`) as Error & {
          status: number;
          retryAfterMs: number | null;
        };
        error.status = res.status;
        error.retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        throw error;
      }
      return res;
    },
    {
      maxAttempts: retries + 1,
      baseDelayMs: 2_000,
      maxDelayMs: 30_000,
      isRetryable: (error) => {
        const status = errorStatus(error);
        return status === undefined || isRetryableProviderStatus(status);
      },
    },
  );
}

async function generate(modelId: string, provider: EvalProvider, turns: EvalMessage[], system: string): Promise<GenResult> {
  const started = Date.now();
  try {
    let text = "";
    if (provider === "groq" || provider === "nvidia") {
      const endpoint = provider === "nvidia"
        ? "https://integrate.api.nvidia.com/v1/chat/completions"
        : "https://api.groq.com/openai/v1/chat/completions";
      const res = await callWithRetry(() => fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKeyForProvider(provider)}` },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: "system", content: system }, ...turns],
          max_tokens: 600,
          temperature: 0.7,
        }),
        signal: AbortSignal.timeout(60_000),
      }));
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 120)}`);
      text = data.choices?.[0]?.message?.content ?? "";
    } else {
      const res = await callWithRetry(() => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${apiKeyForProvider(provider)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((turn) => ({
            role: turn.role === "assistant" ? "model" : "user",
            parts: [{ text: turn.content }],
          })),
          generationConfig: { maxOutputTokens: 600, temperature: 0.7 },
        }),
        signal: AbortSignal.timeout(60_000),
      }));
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 120)}`);
      text = data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
    }
    if (!text.trim()) throw new Error("empty response");
    return { ok: true, text, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, text: "", latencyMs: Date.now() - started, error: String((err as Error).message).slice(0, 200) };
  }
}

async function judge(tc: EvalCase, response: string): Promise<JudgeResult> {
  try {
    const conversation = normalizeEvalTurns(tc.turns)
      .map((turn, index) => `${index + 1}. ${turn.role === "user" ? "الطالب" : "المساعد"}: ${turn.content}`)
      .join("\n");
    const res = await callWithRetry(() => fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${GEMINI_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text:
          `You are a strict evaluator for an Egyptian Arabic study assistant.\n` +
          `Conversation:\n${conversation}\n` +
          `Assistant reply to evaluate:\n"""${response}"""\n\n` +
          `Rubric: ${tc.rubric}\n\n` +
          `Score the reply 1-5 (1=terrible, 5=excellent) based ONLY on the rubric. ` +
          `Reply with JSON only: {"score": <1-5>, "reason": "<short reason in Arabic>"}`
        }]}],
        generationConfig: { maxOutputTokens: 200, temperature: 0 },
      }),
      signal: AbortSignal.timeout(60_000),
    }));
    const data = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, score: null, reason: `judge HTTP ${res.status}` };
    const raw = data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
    try {
      const json = JSON.parse(raw.replace(/```json|```/g, "").trim());
      const score = Number(json.score);
      if (!Number.isInteger(score) || score < 1 || score > 5) {
        return { ok: false, score: null, reason: `judge invalid score: ${String(json.score)}` };
      }
      return { ok: true, score, reason: String(json.reason ?? "") };
    } catch {
      return { ok: false, score: null, reason: `judge parse failed: ${raw.slice(0, 100)}` };
    }
  } catch (err) {
    return { ok: false, score: null, reason: `judge failed: ${String((err as Error).message).slice(0, 100)}` };
  }
}

async function main() {
  const requestedIds = (process.env.EVAL_CASE_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const missingIds = requestedIds.filter((id) => !EVAL_CASES.some((tc) => tc.id === id));
  if (missingIds.length > 0) {
    throw new Error(`Unknown eval case ids: ${missingIds.join(", ")}`);
  }
  const selected = requestedIds.length > 0
    ? EVAL_CASES.filter((tc) => requestedIds.includes(tc.id))
    : EVAL_CASES;
  const limit = Number(process.env.EVAL_LIMIT || 0);
  const cases = limit > 0 ? selected.slice(0, limit) : selected;
  const requestedModelIds = (process.env.EVAL_MODEL_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const evalModels = selectEvalModels(
    requestedModelIds,
    (provider) => Boolean(apiKeyForProvider(provider)),
  );
  console.log(`Evaluating ${cases.length} cases × ${evalModels.length} models with server-aligned prompt`);
  const results: EvalResultRow[] = [];

  for (const tc of cases) {
    const system = buildEvalSystemPrompt(tc);
    const messages = normalizeEvalTurns(tc.turns);
    // Eval تشخيصي: نداءات متتابعة تقلل rate limits بدل ما تزحم المزوّد.
    const gens: GenResult[] = [];
    for (const m of evalModels) {
      gens.push(await generate(m.id, m.provider, messages, system));
    }
    const judged: JudgeResult[] = [];
    for (const g of gens) {
      judged.push(g.ok
        ? await judge(tc, g.text)
        : { ok: false, score: null, reason: `gen failed: ${g.error}` });
    }
    const models: EvalModelResult[] = evalModels.map((m, i) => ({
      model: m.id,
      ok: gens[i].ok,
      judged: gens[i].ok && judged[i].ok,
      status: !gens[i].ok ? "generation_error" : judged[i].ok ? "ok" : "judge_error",
      latencyMs: gens[i].latencyMs,
      score: judged[i].score,
      reason: judged[i].reason,
      response: gens[i].ok ? gens[i].text.slice(0, 800) : gens[i].error ?? "unknown error",
    }));
    const row: EvalResultRow = { caseId: tc.id, category: tc.category, models };
    results.push(row);
    console.log(`[${tc.id}] ` + row.models.map((m) => {
      const value = m.status === "ok" ? `${m.score}/5` : m.status === "judge_error" ? "N/A (judge)" : "FAIL";
      return `${m.model.split("/").pop()}: ${value} (${m.latencyMs}ms)`;
    }).join(" | "));
  }

  mkdirSync(join(root, "scripts/evals/results"), { recursive: true });
  const file = join(root, `scripts/evals/results/eval-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), results }, null, 2));

  console.log("\n===== الملخص =====");
  for (const m of evalModels) {
    const rows = results.flatMap((r) => r.models.filter((x) => x.model === m.id));
    const scored = rows.filter((x) => x.status === "ok" && typeof x.score === "number");
    const avg = scored.length > 0
      ? scored.reduce((sum, x) => sum + (x.score ?? 0), 0) / scored.length
      : 0;
    const infrastructureErrors = rows.length - scored.length;
    console.log(
      `${m.id}: متوسط ${avg.toFixed(2)}/5 (${scored.length}/${rows.length} judged)` +
      (infrastructureErrors > 0 ? ` — ${infrastructureErrors} infrastructure error(s)` : ""),
    );
  }
  console.log(`\nSaved: ${file}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
