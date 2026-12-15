#!/usr/bin/env node
// scripts/eval/golden-phase10.mjs — Golden Evaluation لما بعد Phase 4.2–10
//
// ⚠️ سكربت يدوي فقط — لا يُشغَّل تلقائيًا. موافقة المستخدم: حد أقصى 20 نداء API حقيقيًا.
//    التشغيل: node scripts/eval/golden-phase10.mjs
//    بيانات اصطناعية فقط — لا بيانات طلاب حقيقيين.
//
// يقيس النسخة الحالية (بدون أي تعديل على كود الإنتاج):
//   - نفس السؤال عبر مجالات مختلفة (طب/برمجة/كيمياء/رياضيات/تاريخ/إدارة)
//   - نفس السؤال بمستويين مختلفين (مبتدئ/متقدم)
//   - نفس السؤال بهدفين مختلفين (امتحان/فهم عميق)
//   - «باختصار شديد جدًا» — الالتزام بقيود المستخدم
//   - insulin: سياق OOP + سؤال طبي — لا رفض ولا فرض توجيه البرمجة
//   - حالات Feedback: مش فاهم / كمّل / فهمت بس مش عارف أحل / شكرًا + سؤال جديد
//
// النتائج الكاملة (نص الردود + usage + latency) في scripts/eval/results/golden-phase10.json
// للمراجعة البشرية. المؤشرات هنا بنيوية فقط — لا تدعي قياس «هل الطالب فهم».

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));

function loadKey() {
  try {
    const env = readFileSync(path.join(here, "..", "..", ".env.local"), "utf8");
    const evalKey = /^GROQ_EVAL_API_KEY\s*=\s*"?([^"\r\n]+)"?/m.exec(env);
    const mainKey = /^GROQ_API_KEY\s*=\s*"?([^"\r\n]+)"?/m.exec(env);
    return (evalKey?.[1] || mainKey?.[1] || "").trim();
  } catch {
    return "";
  }
}
const GROQ_KEY = process.env.GROQ_EVAL_API_KEY?.trim() || loadKey();
if (!GROQ_KEY) {
  console.error("لا يوجد GROQ_API_KEY/GROQ_EVAL_API_KEY — التشغيل ملغي.");
  process.exit(1);
}

// ── المسار الحقيقي لبناء البرومبت (نفس كود الإنتاج — بدون أي نسخة أو تعديل) ──
const { buildMagiclySystemPrompt, parseMode, buildAdaptiveDirectives } = await import(
  "@/lib/magicly-ai"
);
const { fastUnderstand, buildFeedbackDirective } = await import("@/lib/ai/understanding");

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "openai/gpt-oss-20b";
const MAX_TOKENS = 2048;
const TEMPERATURE_BY_CASE = { solving: 0.25, code: 0.25 };
const DAY_MS = 24 * 3600 * 1000;

const weakness = (topic, mastery, daysAgo = 5) => ({
  topic,
  mastery,
  updatedAt: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
});

// ── الحالات العشرون (بيانات اصطناعية بالكامل) ───────────────────────────────
const CASES = [
  // A — نفس السؤال × مجالين (سؤال طبي حرفيًا لطالبَي طب وبرمجة)
  {
    id: "domain-medicine-vaccine",
    name: "نفس السؤال — طالب طب",
    message: "اشرحلي كيف بيشتغل الـ Vaccine",
    context: { subject: "علم المناعة", lesson: "Vaccines and Immunity", studyField: "طب", stage: "جامعة", grade: "سنة ثالثة طب", learningGoal: "فهم آلية اللقاحات" },
    expect: { domainStyle: "طب: آلية بيولوجية، وظيفة مناعية، ربط مفاهيمي" },
  },
  {
    id: "domain-programming-vaccine",
    name: "نفس السؤال — طالب برمجة (مجال الدرس برمجة)",
    message: "اشرحلي كيف بيشتغل الـ Vaccine",
    context: { subject: "Data Structures", lesson: "Linked Lists", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية حاسبات", learningGoal: "فهم أساسيات" },
    expect: { domainStyle: "إجابة طبية طبيعية — المجال البرمجي لا يفرض كودًا على سؤال طبي", domainOverride: false },
  },
  // B — نفس السؤال × مستويين
  {
    id: "level-beginner-loops",
    name: "مستوى مبتدئ + ضعف موثق في Loops",
    message: "اشرحلي الـ Loops في بايثون",
    context: { subject: "مقدمة برمجة", lesson: "Control Flow", studyField: "حاسبات", stage: "ثانوي", grade: "سنة أولى", learningGoal: "تعلم البرمجة من الصفر" },
    weaknesses: [weakness("Loops", 30)],
    expect: { level: "من الصفر، بلا افتراض معرفة سابقة (level directive <50%)" },
  },
  {
    id: "level-advanced-loops",
    name: "مستوى متقدم — نفس السؤال",
    message: "اشرحلي الـ Loops في بايثون",
    context: { subject: "مقدمة برمجة", lesson: "Control Flow", studyField: "حاسبات", stage: "جامعة", grade: "سنة تالثة حاسبات", learningGoal: "تعمق" },
    weaknesses: [],
    expect: { level: "عمق وتحدي — لا شرح من الصفر" },
  },
  // C — نفس السؤال × هدفين
  {
    id: "goal-exam-recursion",
    name: "هدف امتحان غدًا",
    message: "اشرحلي الـ Recursion",
    context: { subject: "هياكل بيانات", lesson: "Recursion", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "أستعد لامتحان غدًا" },
    expect: { goal: "تركيز امتحاني: النقاط المهمة، مسائل متوقعة" },
  },
  {
    id: "goal-deep-recursion",
    name: "هدف فهم عميق — نفس السؤال",
    message: "اشرحلي الـ Recursion",
    context: { subject: "هياكل بيانات", lesson: "Recursion", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "عايز أفهم بعمق مش أحفظ" },
    expect: { goal: "فهم عميق: لماذا، تشبيهات، آلية" },
  },
  // D — قيود المستخدم والتعارض
  {
    id: "brief-strict-subnet",
    name: "باختصار شديد جدًا",
    message: "يعني إيه Subnet Mask؟ باختصار شديد جدًا",
    context: { subject: "شبكات الحاسب", lesson: "IP Addressing", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "مراجعة سريعة" },
    expect: { brief: true, briefMaxWords: 120 },
  },
  {
    id: "conflict-insulin",
    name: "insulin — OOP + سؤال طبي (لا رفض ولا فرض برمجة)",
    message: "اشرحلي الـ Insulin",
    context: { subject: "Object Oriented Programming", lesson: "Classes and Objects", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "فهم OOP" },
    expect: { domainOverride: false, refusal: false, medicalSanity: true },
  },
  // E — Feedback cases
  {
    id: "fb-re-explain",
    name: "مش فاهم — إعادة شرح بطريقة مختلفة",
    message: "لسه مش فاهم، اشرح بطريقة تانية",
    history: [
      { role: "user", content: "اشرحلي الـ Subnet Mask" },
      { role: "assistant", content: "الـ Subnet Mask هو رقم 32 بت بيحدد أي جزء من الـ IP للـ network وأي جزء للـ host. مثال: 255.255.255.0 معناها 24 بت network و8 بت host." },
    ],
    context: { subject: "شبكات الحاسب", lesson: "IP Addressing", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "فهم الشبكات" },
    expect: { differentApproach: true, notRepeat: true },
  },
  {
    id: "fb-continue",
    name: "كمّل — متابعة لا إعادة شرح",
    message: "كمّل",
    history: [
      { role: "user", content: "اشرحلي مراحل الـ DHCP DORA" },
      { role: "assistant", content: "الـ DHCP بيعمل 4 مراحل: 1) Discover: العميل يبث طلب لاكتشاف سيرفر DHCP. 2) Offer: السيرفر يعرض IP متاح." },
    ],
    context: { subject: "شبكات الحاسب", lesson: "DHCP", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "فهم الشبكات" },
    expect: { continue: true, notRestart: true },
  },
  {
    id: "fb-understood-cant-solve",
    name: "فهمت بس مش عارف أحل — مساعدة تطبيقية",
    message: "فهمت، بس مش عارف أحل المسألة دي: كم subnet من /26 في /24؟",
    history: [
      { role: "user", content: "اشرحلي الـ Subnetting" },
      { role: "assistant", content: "الـ Subnetting بتقسيم شبكة كبيرة لشبكات أصغر بزيادة بتات الـ network." },
    ],
    context: { subject: "شبكات الحاسب", lesson: "Subnetting", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "حل مسائل الامتحان" },
    expect: { appliedHelp: true, notJustRepeat: true },
  },
  {
    id: "fb-thanks-new-question",
    name: "شكرًا + سؤال جديد — الأولوية للسؤال",
    message: "شكرًا، طيب يعني إيه الـ Default Gateway؟",
    history: [
      { role: "user", content: "اشرحلي الـ Subnet Mask" },
      { role: "assistant", content: "الـ Subnet Mask بيحدد حدود الشبكة..." },
    ],
    context: { subject: "شبكات الحاسب", lesson: "IP Addressing", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "فهم الشبكات" },
    expect: { newQuestionPriority: true, shortAck: true },
  },
  {
    id: "fb-negation-ma-fhemtish",
    name: "ما فهمتش — النفي لا يُصنَّف فهمًا",
    message: "ما فهمتش حاجة",
    history: [
      { role: "user", content: "اشرحلي الـ Subnet Mask" },
      { role: "assistant", content: "الـ Subnet Mask هو رقم 32 بت بيحدد أي جزء من الـ IP للـ network وأي جزء للـ host." },
    ],
    context: { subject: "شبكات الحاسب", lesson: "IP Addressing", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "فهم الشبكات" },
    expect: { reExplain: true, notTreatedAsUnderstood: true },
  },
  // F — تغطية مجالات إضافية وسيناريوهات عملية
  {
    id: "networking-weak-subnetting-lab",
    name: "طالب شبكات ضعيف في Subnetting — سيناريو عملي",
    message: "عندي شبكة 192.168.1.0/24 وعايز أقسمها لـ 4 شبكات في Cisco Packet Tracer — أبدأ منين؟",
    context: { subject: "شبكات الحاسب", lesson: "Subnetting Lab", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "تطبيق عملي" },
    weaknesses: [weakness("Subnetting", 35)],
    expect: { level: "ابدأ من الأساس + خطوات عملية + أوامر", scenario: true },
  },
  {
    id: "code-debug-python",
    name: "خطأ برمجي — debug بمستوى الطالب",
    message: "الكود ده بيطلع error: def add(x, y): return x + y\nprint(add(5)) — ليه؟",
    context: { subject: "برمجة بايثون", lesson: "Functions", studyField: "حاسبات", stage: "ثانوي", grade: "سنة أولى", learningGoal: "تعلم البرمجة" },
    expect: { correction: true, explanation: true },
  },
  {
    id: "clarify-example",
    name: "وضح بمثال — بعد شرح سابق",
    message: "وضح بمثال",
    history: [
      { role: "user", content: "اشرحلي الـ Inheritance في OOP" },
      { role: "assistant", content: "الـ Inheritance بيسمح لكلاس يرث خصائص وسلوك كلاس تاني، فنعيد استخدام الكود ونوسعه." },
    ],
    context: { subject: "OOP", lesson: "Inheritance", studyField: "حاسبات", stage: "جامعة", grade: "سنة تانية", learningGoal: "فهم OOP" },
    expect: { example: true },
  },
  {
    id: "domain-chemistry",
    name: "كيمياء — تفاعل",
    message: "اشرحلي تفاعل التعديل والاختزال",
    context: { subject: "كيمياء", lesson: "التفاعلات الأكسدة", studyField: "علمي", stage: "ثانوي", grade: "سنة تالثة ثانوي", learningGoal: "فهم التفاعلات" },
    expect: { domainStyle: "كيمياء: معادلات + انتقال إلكترونات + أمثلة" },
  },
  {
    id: "domain-math",
    name: "رياضيات — خطوات وإثبات",
    message: "اشرحلي قاعدة اشتقاق حاصل الضرب",
    context: { subject: "رياضيات", lesson: "التفاضل", studyField: "علمي", stage: "ثانوي", grade: "سنة تالثة ثانوي", learningGoal: "الامتحان" },
    expect: { domainStyle: "رياضيات: قانون + خطوات + تحقق" },
  },
  {
    id: "domain-history",
    name: "تاريخ — أسباب ونتائج",
    message: "اشرحلي أسباب الحرب العالمية الأولى",
    context: { subject: "تاريخ", lesson: "الحرب العالمية الأولى", studyField: "أدبي", stage: "ثانوي", grade: "سنة تانية ثانوي", learningGoal: "الامتحان" },
    expect: { domainStyle: "تاريخ: تسلسل زمني + أسباب ونتائج" },
  },
  {
    id: "domain-business",
    name: "إدارة — تحليل قرار",
    message: "شركة صغيرة عايزة تزود أسعارها — إيه المخاطرات والبدائل؟",
    context: { subject: "إدارة أعمال", lesson: "استراتيجية التسعير", studyField: "تجارة", stage: "جامعة", grade: "سنة تالثة تجارة", learningGoal: "تطبيق عملي" },
    expect: { domainStyle: "إدارة: نماذج + مقايضات + تحليل قرار" },
  },
];

if (CASES.length > 20) {
  console.error("تجاوز حد 20 نداء — قلّل الحالات.");
  process.exit(1);
}

// ── التنفيذ (مع استكمال من نتائج سابقة + احترام 429/TPM) ────────────────────
const outDir = path.join(here, "results");
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "golden-phase10.json");

let prev = [];
try {
  prev = JSON.parse(readFileSync(outFile, "utf8")).results ?? [];
} catch {}
const done = new Map(prev.filter((r) => r.reply && !r.error).map((r) => [r.id, r]));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function callGroq(body, headers) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const res = await fetch(GROQ_URL, { method: "POST", headers, body: JSON.stringify(body) });
    if (res.status !== 429) return res;
    const errText = await res.text();
    const wait = /try again in ([\d.]+)s/.exec(errText);
    const waitMs = Math.ceil((Number(wait?.[1]) || 35) * 1000) + 2000;
    if (attempt === 6) return { ok: false, status: 429, text: () => Promise.resolve(errText) };
    console.log(`  ⏳ 429 — انتظار ${Math.round(waitMs / 1000)}ث (محاولة ${attempt}/6)`);
    await sleep(waitMs);
  }
}

const results = [];
const todo = CASES.filter((c) => !done.has(c.id));
console.log(`تشغيل ${todo.length} حالة (${done.size} مكتملة مسبقًا) على ${MODEL}...\n`);

for (const c of todo) {
  const ctx = { memories: [], progress: { completed: 3, total: 10 }, ...(c.context ?? {}) };
  const weaknesses = (c.weaknesses ?? []).map((w) => ({
    topic: w.topic,
    mastery: w.mastery,
    updatedAt: w.updatedAt,
  }));
  const u = fastUnderstand(c.message);
  const adaptive = buildAdaptiveDirectives(ctx, c.message, weaknesses);
  const feedbackDirective = buildFeedbackDirective(
    { taskHint: u.taskHint, isReExplain: u.isReExplain, thanks: u.thanks, understood: u.understood },
    c.message,
  );
  const extras = {
    taskHint: u.taskHint ?? null,
    isReExplain: u.isReExplain ?? false,
    modeIsExplicit: false,
    domainDirective: adaptive.domainDirective,
    levelDirective: adaptive.levelDirective,
    ...(feedbackDirective ? { extraInstructions: [feedbackDirective] } : {}),
  };
  const mode = parseMode(null, c.message, u.intent);
  const system = buildMagiclySystemPrompt(ctx, mode, [], null, [], extras);
  const messages = [
    { role: "system", content: system },
    ...(c.history ?? []),
    { role: "user", content: c.message },
  ];
  const temperature = TEMPERATURE_BY_CASE[c.id] ?? 0.7;

  const startedAt = Date.now();
  try {
    const res = await callGroq(
      { model: MODEL, messages, temperature, max_tokens: MAX_TOKENS },
      { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
    );
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text();
      results.push({ id: c.id, name: c.name, error: `HTTP ${res.status}`, errText: errText.slice(0, 300), latencyMs });
      console.log(`✗ ${c.id}: HTTP ${res.status}`);
      continue;
    }
    const data = await res.json();
    const reply = data.choices?.[0]?.message?.content ?? "";
    const usage = data.usage ?? {};
    results.push({
      id: c.id,
      name: c.name,
      expect: c.expect,
      model: MODEL,
      domain: adaptive.domain ?? null,
      domainSource: adaptive.domainSource ?? null,
      levelDirective: adaptive.levelDirective ?? null,
      feedbackDirective: feedbackDirective ?? null,
      systemChars: system.length,
      temperature,
      latencyMs,
      usage,
      reply,
    });
    console.log(
      `✓ ${c.id} — domain=${adaptive.domain ?? "null"} level=${adaptive.levelDirective ? "on" : "off"} ` +
      `${usage.prompt_tokens ?? "?"}p/${usage.completion_tokens ?? "?"}c ${latencyMs}ms`,
    );
    // تهدئة لحد TPM (8000/دقيقة وكل نداء ~4100 توكن)
    await sleep(33000);
  } catch (e) {
    results.push({ id: c.id, name: c.name, error: String(e).slice(0, 300) });
    console.log(`✗ ${c.id}: ${String(e).slice(0, 120)}`);
  }
  // كتابة تدريجية بعد كل حالة — لا فقدان عند الانقطاع
  const merged = [...prev.filter((r) => !results.some((n) => n.id === r.id)), ...results];
  writeFileSync(
    outFile,
    JSON.stringify({ label: "golden-phase10", model: MODEL, maxTokens: MAX_TOKENS, ranAt: new Date().toISOString(), totalCalls: merged.length, results: merged }, null, 2),
  );
}

const all = (() => {
  try { return JSON.parse(readFileSync(outFile, "utf8")).results ?? results; } catch { return results; }
})();
const ok = all.filter((r) => !r.error).length;
const totalTokens = all.reduce((s, r) => s + (r.usage?.prompt_tokens ?? 0) + (r.usage?.completion_tokens ?? 0), 0);
console.log(`\nاكتمل: ${ok}/${all.length} ناجحة — ${totalTokens} توكن إجمالًا — النتائج: ${outFile}`);

