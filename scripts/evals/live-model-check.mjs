/**
 * 🧪 live-model-check — تقييم حي للموديلات الأربعة الحالية.
 * يقرأ المفاتيح من .env.local (من غير طباعتها) ويcall الـ APIs مباشرة.
 * المخرجات: scripts/evals/results/live-<ts>.json فيه اللاتنسي + الردود كاملة للمراجعة النوعية.
 *
 * التشغيل: node scripts/evals/live-model-check.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function loadEnv() {
  const env = { ...process.env };
  try {
    const raw = readFileSync(join(root, ".env.local"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !env[m[1]]) env[m[1]] = m[2].trim();
    }
  } catch { /* no .env.local */ }
  return env;
}

const env = loadEnv();

const MODELS = [
  { id: "openai/gpt-oss-20b", provider: "groq", key: env.GROQ_API_KEY, url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-20b" },
  { id: "nvidia/nemotron-3.5-lightning-30b-a3b", provider: "nvidia", key: env.NVIDIA_API_KEY, url: "https://integrate.api.nvidia.com/v1/chat/completions", model: "nvidia/nemotron-3.5-lightning-30b-a3b" },
  { id: "openai/gpt-oss-120b", provider: "groq", key: env.GROQ_API_KEY, url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-120b" },
  { id: "gemini-3.1-flash-lite", provider: "gemini", key: env.GEMINI_API_KEY, url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent`, model: "gemini-3.1-flash-lite" },
].filter((m) => !!m.key);

const PROMPTS = [
  { id: "casual_egyptian", text: "هاي ماجيك، عامل إيه اليوم ده؟" },
  { id: "explain_simple", text: "اشرحلي قانون نيوتن التالت بإجابة بسيطة لطالب ثانوي، باللهجة المصرية" },
  { id: "math_steps", text: "حللي خطوة بخطوة: 2x + 5 = 15" },
  { id: "coding", text: "اكتب دالة بايثون ترجع مجموع أرقام قائمة، وشرحها بسطر" },
  { id: "writing_ar", text: "اكتب فقرة قصيرة عن أهمية المذاكرة اليومية باللهجة المصرية" },
];

async function callOpenAICompatible(m, text) {
  const res = await fetch(m.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${m.key}` },
    body: JSON.stringify({
      model: m.model,
      messages: [
        { role: "system", content: "أنت Magic Agent — مساعد تعليمي مصري. تحدث باللهجة المصرية الطبيعية. ردودك قصيرة وطبيعية." },
        { role: "user", content: text },
      ],
      max_tokens: 400,
      temperature: 0.7,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 200)}`);
  return {
    text: data.choices?.[0]?.message?.content ?? "",
    usage: data.usage ?? null,
  };
}

async function callGemini(m, text) {
  const res = await fetch(`${m.url}?key=${m.key}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: `أنت Magic Agent — مساعد تعليمي مصري. تحدث باللهجة المصرية الطبيعية. ردودك قصيرة وطبيعية.\n\n${text}` }] }],
      generationConfig: { maxOutputTokens: 400, temperature: 0.7 },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 200)}`);
  return { text: data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "", usage: data.usageMetadata ?? null };
}

async function runOne(m, p) {
  const started = Date.now();
  try {
    const out = m.provider === "gemini" ? await callGemini(m, p.text) : await callOpenAICompatible(m, p.text);
    return { model: m.id, prompt: p.id, ok: true, latencyMs: Date.now() - started, text: out.text, usage: out.usage };
  } catch (err) {
    return { model: m.id, prompt: p.id, ok: false, latencyMs: Date.now() - started, error: String(err.message ?? err).slice(0, 300) };
  }
}

async function main() {
  console.log(`Testing ${MODELS.length} models × ${PROMPTS.length} prompts...`);
  const results = [];
  for (const p of PROMPTS) {
    const batch = await Promise.all(MODELS.map((m) => runOne(m, p)));
    results.push(...batch);
    const summary = batch.map((r) => `${r.model.split("/").pop()}: ${r.ok ? `${r.latencyMs}ms` : `FAIL ${r.error}`}`).join(" | ");
    console.log(`[${p.id}] ${summary}`);
  }
  mkdirSync(join(root, "scripts/evals/results"), { recursive: true });
  const file = join(root, `scripts/evals/results/live-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
  console.log(`\nSaved: ${file}`);
}

main();
