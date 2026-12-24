/**
 * 🤗 hf-check — اختبار حي لموديلات Hugging Face Inference (التوكن موجود في .env.local).
 * التشغيل: node scripts/evals/hf-check.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const raw = readFileSync(join(root, ".env.local"), "utf8");
const key = raw.match(/^HF_TOKEN=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
if (!key) { console.error("HF_TOKEN missing"); process.exit(1); }

const MODELS = [
  "zai-org/GLM-5.3",
  "Qwen/Qwen3.8-27B",
  "deepseek-ai/DeepSeek-V4.1-Flash",
  "google/gemma-4-31B-it",
];

const PROMPTS = [
  { id: "casual_egyptian", text: "هاي ماجيك، عامل إيه اليوم ده؟" },
  { id: "explain_simple", text: "اشرحلي قانون نيوتن التالت بإجابة بسيطة لطالب ثانوي، باللهجة المصرية" },
  { id: "writing_ar", text: "اكتب فقرة قصيرة عن أهمية المذاكرة اليومية باللهجة المصرية" },
];

async function runOne(model, p) {
  const started = Date.now();
  try {
    const res = await fetch("https://router.huggingface.co/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "أنت Magic Agent — مساعد تعليمي مصري. تحدث باللهجة المصرية الطبيعية. ردودك قصيرة وطبيعية." },
          { role: "user", content: p.text },
        ],
        max_tokens: 400,
        temperature: 0.7,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 150)}`);
    return { model, prompt: p.id, ok: true, latencyMs: Date.now() - started, text: data.choices?.[0]?.message?.content ?? "" };
  } catch (err) {
    return { model, prompt: p.id, ok: false, latencyMs: Date.now() - started, error: String(err.message ?? err).slice(0, 200) };
  }
}

async function main() {
  const results = [];
  for (const p of PROMPTS) {
    const batch = await Promise.all(MODELS.map((m) => runOne(m, p)));
    results.push(...batch);
    console.log(`[${p.id}] ` + batch.map((r) => `${r.model}: ${r.ok ? `${r.latencyMs}ms len=${r.text.length}` : `FAIL ${r.error}`}`).join(" | "));
  }
  mkdirSync(join(root, "scripts/evals/results"), { recursive: true });
  const file = join(root, `scripts/evals/results/hf-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
  console.log(`\nSaved: ${file}`);
}

main();
