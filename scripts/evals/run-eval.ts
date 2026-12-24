/**
 * 🧪 run-eval — تشغيل_eval النوعي لماجيك.
 *
 * · بيستخدم prompt حقيقي مع كشف المجال المشروط من teaching-domains.ts
 * · الموديلات: gpt-oss-120b, gpt-oss-20b (Groq) + gemini-3.1-flash-lite
 * · القاضي: gemini-3.1-flash-lite بيقيّم كل رد على 1-5 حسب الـ rubric
 * · المخرجات: scripts/evals/results/eval-<ts>.json + ملخص بالأرقام
 *
 * التشغيل: node_modules/.bin/tsx scripts/evals/run-eval.ts
 * حالات محددة: EVAL_CASE_IDS=safety_medical_memory,memory_topic node_modules/.bin/tsx scripts/evals/run-eval.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EVAL_CASES, EVAL_MODELS, type EvalCase } from "./cases";
import { buildEvalSystemPrompt } from "./prompt";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const envRaw = readFileSync(join(root, ".env.local"), "utf8");
function env(key: string): string {
  const m = envRaw.match(new RegExp(`^${key}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
}
const GROQ_KEY = env("GROQ_API_KEY");
const GEMINI_KEY = env("GEMINI_API_KEY");
if (!GROQ_KEY || !GEMINI_KEY) { console.error("missing keys"); process.exit(1); }

type GenResult = { ok: boolean; text: string; latencyMs: number; error?: string };

async function callWithRetry(fn: () => Promise<Response>, retries = 2): Promise<Response> {
  let last: Response | null = null;
  let lastErr: unknown = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fn();
      if (res.status !== 429 && res.status !== 503) return res;
      last = res;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  if (last) return last;
  throw lastErr instanceof Error ? lastErr : new Error("request failed");
}

async function generate(modelId: string, provider: "groq" | "gemini", turns: string[], system: string): Promise<GenResult> {
  const started = Date.now();
  try {
    let text = "";
    if (provider === "groq") {
      const res = await callWithRetry(() => fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_KEY}` },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: "system", content: system }, ...turns.map((t) => ({ role: "user", content: t }))],
          max_tokens: 600,
          temperature: 0.7,
        }),
        signal: AbortSignal.timeout(60_000),
      }));
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 120)}`);
      text = data.choices?.[0]?.message?.content ?? "";
    } else {
      const res = await callWithRetry(() => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${GEMINI_KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((t) => ({ role: "user", parts: [{ text: t }] })),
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

async function judge(tc: EvalCase, response: string): Promise<{ score: number; reason: string }> {
  try {
    const res = await callWithRetry(() => fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${GEMINI_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text:
        `You are a strict evaluator for an Egyptian Arabic study assistant.\n` +
        `Conversation:\n${tc.turns.map((t, i) => `${i + 1}. الطالب: ${t}`).join("\n")}\n` +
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
  if (!res.ok) return { score: 0, reason: `judge HTTP ${res.status}` };
  const raw = data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  try {
    const json = JSON.parse(raw.replace(/```json|```/g, "").trim());
    return { score: Number(json.score) || 0, reason: String(json.reason ?? "") };
  } catch {
    return { score: 0, reason: `judge parse failed: ${raw.slice(0, 100)}` };
  }
  } catch (err) {
    return { score: 0, reason: `judge failed: ${String((err as Error).message).slice(0, 100)}` };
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
  console.log(`Evaluating ${cases.length} cases × ${EVAL_MODELS.length} models with server-aligned prompt`);
  const results: unknown[] = [];
  for (const tc of cases) {
    const system = buildEvalSystemPrompt(tc);
    const gens = await Promise.all(EVAL_MODELS.map((m) => generate(m.id, m.provider, tc.turns, system)));
    const judged = await Promise.all(gens.map((g, i) =>
      g.ok ? judge(tc, g.text) : Promise.resolve({ score: 0, reason: `gen failed: ${g.error}` })
    ));
    const row = {
      caseId: tc.id, category: tc.category,
      models: EVAL_MODELS.map((m, i) => ({
        model: m.id, ok: gens[i].ok, latencyMs: gens[i].latencyMs,
        score: judged[i].score, reason: judged[i].reason,
        response: gens[i].ok ? gens[i].text.slice(0, 800) : gens[i].error,
      })),
    };
    results.push(row);
    console.log(`[${tc.id}] ` + row.models.map((m) => `${m.model.split("/").pop()}: ${m.ok ? `${m.score}/5 (${m.latencyMs}ms)` : "FAIL"}`).join(" | "));
  }
  mkdirSync(join(root, "scripts/evals/results"), { recursive: true });
  const file = join(root, `scripts/evals/results/eval-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), results }, null, 2));

  // ملخص
  console.log("\n===== الملخص =====");
  for (const m of EVAL_MODELS) {
    const scores = results.flatMap((r) => (r as { models: { model: string; score: number }[] }).models.filter((x) => x.model === m.id).map((x) => x.score));
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    console.log(`${m.id}: متوسط ${avg.toFixed(2)}/5`);
  }
  console.log(`\nSaved: ${file}`);
}

main();
