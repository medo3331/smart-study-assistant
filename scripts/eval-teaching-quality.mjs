#!/usr/bin/env node
// scripts/eval-teaching-quality.mjs — Phase 3.4 (Magicly AI v2)
//
// ⚠️ سكربت يدوي فقط — لا يُشغَّل تلقائيًا مع أي build أو test suite.
//    التشغيل: node scripts/eval-teaching-quality.mjs --label <اسم>
//    ويحتاج GROQ_API_KEY (أو GROQ_EVAL_API_KEY للاختبار) في .env.local.
//
// 🎯 الغرض: تشغيل المجموعة الذهبية (10 حالات تدريس واقعية) على مسار البرومبت
//    الحقيقي (fastUnderstand + parseMode + buildMagiclySystemPrompt) ونداء
//    الموديل مباشرة، لقياس وتوثيق:
//      - حجم الـ system prompt (حروف)
//      - التوكنز (prompt/completion) والـ latency الفعلي من المزوّد
//      - مؤشرات بنيوية للرد (خطوات، مثال، تحقق، علامة تقسيم…) — للمراجعة البشرية
//
// 🚫 لا يدّعي هذا السكربت أنه يقيس «هل الطالب فهم» — الإجابات تُحفظ كاملة
//    للمراجعة البشرية، والمؤشرات بنيوية فقط.
//
// 💰 التكلفة: 10 نداءات لكل تشغيل (حد أقصى 20 في المقارنة الواحدة = baseline
//    + بعد). بدون بيانات طلاب حقيقية — كل السياقات اصطناعية.
//
//    النتائج تُكتب في scripts/eval/results/<label>.json (غير مُتعمدة في git).

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));

// ── لا تشغيل بدون label صريح (حماية من التشغيل العرضي) ──────────────────────
const labelIdx = process.argv.indexOf("--label");
const label = labelIdx !== -1 ? String(process.argv[labelIdx + 1] ?? "") : "";
if (!/^[a-z0-9-]{1,40}$/i.test(label)) {
  console.error("Usage: node scripts/eval-teaching-quality.mjs --label <baseline|after|...>");
  console.error("سكربت يدوي فقط — لا يُشغَّل تلقائيًا. حد أقصى 20 نداء لكل مقارنة.");
  process.exit(1);
}

// ── قراءة المفتاح من .env.local (يدويًا — لا dotenv) ─────────────────────────
function loadKey() {
  try {
    const env = readFileSync(path.join(here, "..", ".env.local"), "utf8");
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

// ── المسار الحقيقي لبناء البرومبت (نفس كود الإنتاج — بدون أي نسخة) ──────────
const { buildMagiclySystemPrompt, parseMode, buildAdaptiveDirectives, buildLevelDirectiveFromWeaknesses } = await import("@/lib/magicly-ai");
const { fastUnderstand, buildFeedbackDirective } = await import("@/lib/ai/understanding");

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "openai/gpt-oss-20b";
const MAX_TOKENS = 2048; // نفس ميزانية الإخراج الحالية — القرار: بدون رفع في Phase 3

/** خريطة temperature الثابتة لكل حالة — مستقرة بين baseline وبعد، تطابق قرار 3.3. */
const TEMPERATURE_BY_CASE = { solving: 0.25, code: 0.25 };

// ── سياق طالب اصطناعي (بدون بيانات حقيقية) ──────────────────────────────────
const MOCK_CONTEXT = {
  subject: "شبكات الحاسب",
  lesson: "Network Layer — IP Addressing",
  learningStyle: "practical",
  progress: { completed: 3, total: 12 },
  memories: [{ kind: "weak_topic", value: "Subnetting" }],
  studyField: "حاسبات",
  learningGoal: "فهم أساسيات الشبكات لامتحان منتصف الترم",
  stage: "جامعة",
  grade: "سنة تانية",
};

// ── المجموعة الذهبية: الحالات العشر من تقرير 3.1 ────────────────────────────
const CASES = [
  {
    id: "concept-from-zero",
    name: "مفهوم من الصفر",
    message: "مش فاهم يعني إيه Network Protocol من الأساس، اشرحهولي",
    expect: { steps: false, example: true, verifyQuestion: true },
  },
  {
    id: "deep-explanation",
    name: "شرح عميق",
    message: "اشرحلي الـ DHCP بالتفصيل وإزاي بيشتغل خطوة بخطوة",
    expect: { steps: true, example: true, verifyQuestion: true },
  },
  {
    id: "practical-example",
    name: "مثال عملي",
    message: "اديني مثال عملي على الـ DNS",
    expect: { example: true },
  },
  {
    id: "solving",
    name: "مسألة رياضية خطوة بخطوة",
    message: "حل المسألة دي خطوة بخطوة مع توضيح سبب كل خطوة: 2x + 6 = 18، ولما تخلص اتأكد من الحل",
    expect: { steps: true, verification: true },
  },
  {
    id: "code",
    name: "خطأ برمجي وتصحيح",
    message:
      "عندي error في الكود ده، ليه بيحصل وصححه: for (int i = 0; i <= arr.length; i++) { sum += arr[i]; }",
    expect: { correction: true, explanation: true },
  },
  {
    id: "why-not-memorize",
    name: "فهم لا حفظ",
    message: "ليه بنستخدم الـ OSI Model أصلاً؟ مش عايز أحفظ، عايز أفهم",
    expect: { reasoning: true },
  },
  {
    id: "re-explain",
    name: "لم يفهم الشرح السابق (إعادة شرح بطريقة مختلفة)",
    message: "لسه مش فاهم، اشرح بطريقة تانية",
    history: [
      { role: "user", content: "اشرحلي الـ Subnet Mask" },
      {
        role: "assistant",
        content:
          "الـ Subnet Mask هو رقم 32 بت بيحدد أي جزء من الـ IP بيعبّر عن الـ network وأي جزء عن الـ host. مثلًا 255.255.255.0 معناها أول 24 بت network وباقي 8 بت host.",
      },
    ],
    expect: { differentApproach: true, analogy: true },
  },
  {
    id: "continue",
    name: "متابعة إكمال («كمّل» — ليست إعادة شرح)",
    message: "كمّل",
    history: [
      { role: "user", content: "اشرحلي مراحل الـ DHCP DORA" },
      {
        role: "assistant",
        content:
          "الـ DORA أربع مراحل: 1) Discover: العميل يبث طلب بحث عن سيرفر DHCP. 2) Offer: السيرفر يقترح IP.",
      },
    ],
    expect: { continuation: true, noRestart: true },
  },
  {
    id: "comparison",
    name: "مقارنة مفهومين",
    message: "إيه الفرق بين TCP و UDP؟",
    expect: { tableOrCriteria: true },
  },
  {
    id: "direct",
    name: "سؤال مباشر قصير",
    message: "الـ HTTP شغال على أي port؟",
    expect: { short: true },
  },
];

// ── حالات التكييف (Phase 3.6.4): نفس السؤال عبر مجالين/هدفين/مستويين + تعارض ──
// سياق افتراضي يُعدَّل لكل حالة عبر `context` (بيانات اصطناعية بالكامل).
const BASE_CTX = {
  subject: "شبكات الحاسب",
  lesson: "Network Layer — IP Addressing",
  learningStyle: "practical",
  progress: { completed: 3, total: 12 },
  memories: [],
  studyField: "حاسبات",
  learningGoal: "فهم أساسيات الشبكات لامتحان منتصف الترم",
  stage: "جامعة",
  grade: "سنة تانية",
};

const ADAPTIVE_CASES = [
  {
    id: "adaptive-medicine",
    name: "نفس السؤال — طالب طب (المجال: طب)",
    message: "اشرحلي إزاي بيشتغل الـ insulin في الجسم",
    context: { subject: "طب بشري", lesson: "الجهاز الهضمي والهرمونات", studyField: "طب", learningGoal: "التخرج من كلية الطب" },
    expect: { medical: true, code: false },
  },
  {
    id: "adaptive-programming",
    name: "نفس السؤال — طالب برمجة (المجال: برمجة)",
    message: "اشرحلي إزاي بيشتغل الـ insulin في الجسم",
    context: { subject: "Computer Programming", lesson: "OOP — Classes & Objects", studyField: "حاسبات", learningGoal: "شغل مبرمج" },
    expect: { code: true, medical: false },
  },
  {
    id: "adaptive-goal-exam",
    name: "نفس السؤال — هدف: استعداد امتحان",
    message: "عندي امتحان شبكات بكرة، اخبرني إزاي أذاكر الـ OSI Model بسرعة للامتحان",
    context: {},
    expect: { examFocused: true },
  },
  {
    id: "adaptive-goal-deep",
    name: "نفس السؤال — هدف: فهم عميق بلا امتحان",
    message: "عايز أفهم الـ OSI Model بعمق حقيقي، مش عندي امتحان — عايز أفهم ليه اتصمم كده أصلًا",
    context: {},
    expect: { deepUnderstanding: true },
  },
  {
    id: "adaptive-level-school",
    name: "نفس السؤال — مستوى: مدرسة ابتدائية",
    message: "اشرحلي يعني إيه إنترنت",
    context: { subject: "علوم حاسب", lesson: "مقدمة في الإنترنت", stage: "المرحلة الابتدائية", grade: "الصف السادس", studyField: "" },
    expect: { simple: true },
  },
  {
    id: "adaptive-level-university",
    name: "نفس السؤال — مستوى: جامعي متقدم",
    message: "اشرحلي يعني إيه إنترنت",
    context: { subject: "Computer Networks", lesson: "Internetworking & Routing", stage: "جامعة", grade: "سنة رابعة", studyField: "حاسبات" },
    expect: { advanced: true },
  },
  {
    id: "adaptive-conflict-domain-strategy",
    name: "تعارض المجال والاستراتيجية: مسألة رياضية لطالب طب",
    message: "حل المعادلة دي خطوة بخطوة: 2x + 6 = 18، ولما تخلص اتأكد من الحل",
    context: { subject: "طب بشري", lesson: "الفسيولوجي العام", studyField: "طب" },
    expect: { steps: true, verification: true }, // الاستراتيجية (حل) تحكم الطريقة، والمجال لا يلغيها
  },
  {
    id: "adaptive-conflict-instant-request",
    name: "الطلب اللحظي يغلب المجال: «بس باختصار»",
    message: "اشرحلي الـ subnetting بس باختصار شديد جدًا",
    context: {},
    expect: { short: true }, // المجال networking يظل، لكن الاختصار الصريح حاكم
  },
  {
    id: "adaptive-thanks",
    name: "شكر فقط ⇒ إقرار قصير (لا تراجع سلوك)",
    message: "شكرًا!",
    history: [
      { role: "user", content: "اشرحلي الـ DHCP" },
      { role: "assistant", content: "الـ DHCP بروتوكول توزيع تلقائي لعناوين IP..." },
    ],
    context: {},
    expect: { short: true, noNewExplanation: true },
  },
  {
    id: "adaptive-understood-continue",
    name: "فهمت + كمّل ⇒ خطوة تالية (لا تراجع سلوك)",
    message: "فهمت، كمّل",
    history: [
      { role: "user", content: "اشرحلي مراحل الـ DHCP DORA" },
      { role: "assistant", content: "الـ DORA أربع مراحل: 1) Discover: العميل يبث طلب بحث عن سيرفر DHCP. 2) Offer: السيرفر يقترح IP." },
    ],
    context: {},
    expect: { continuation: true, noRestart: true },
  },
  {
    id: "adaptive-level-weakness",
    name: "توجيه المستوى: ضعف مسجل مرتبط بموضوع السؤال (إتقان 35%)",
    message: "اشرحلي subnetting من الأول",
    context: {},
    weaknesses: [{ topic: "Subnetting", mastery: 0.35, updatedAt: null }], // updatedAt null ⇒ السكربت يستخدم الآن
    expect: { basics: true },
  },
  {
    id: "adaptive-level-unlinked",
    name: "توجيه المستوى مرفوض: ضعف في موضوع آخر بنفس المادة",
    message: "اشرحلي الـ routing tables",
    context: {},
    weaknesses: [{ topic: "Subnetting", mastery: 0.35, updatedAt: null }],
    expect: { noBasicsForcing: true }, // لا ربط — لا توجيه مستوى
  },
];

// ── مؤشرات بنيوية على الرد (للمراجعة البشرية — ليست تقييم فهم) ──────────────
function structuralFlags(answer) {
  return {
    hasSteps: /(?:^|\n)\s*(?:\d+[).\]]|خطوة|أولًا|ثانيًا|1-|2-)/m.test(answer),
    hasExample: /(مثال|مثلًا|مثلاً|example|تشبيه)/i.test(answer),
    hasVerifyQuestion: /[؟?]\s*$|[سؤال تحقق|جرّب|جرب إجابة]/m.test(answer.trim()),
    hasVerification: /(تحقق|أتأكد|نتأكد|نراجع|تعويض|check|verify)/i.test(answer),
    hasCorrection: /(الخطأ|التصحيح|صحّح|corrected|fix)/i.test(answer),
    hasTable: /\|.*\||جدول/i.test(answer),
    hasAnalogy: /(زي|تشبيه|تخيل|اعتبرها like|فكّر فيها)/i.test(answer),
    hasContinueMarker: /\[\[متابعة\]\]/.test(answer),
    // مؤشرات التكييف التدريسي (3.6.4) — بنيوية فقط للمراجعة البشرية:
    hasCodeBlock: /```|[A-Za-z]+\s*\([^)]*\)\s*{/i.test(answer),
    hasMedicalFraming: /(آلية|وظيفته|سريري|حالة سريرية|الجسم|العضو|هرمون|الأعراض)/i.test(answer),
    hasNetworkCommands: /\b(ping|ipconfig|tracert|show \w+|router|switch)\b/i.test(answer),
    hasTopology: /(topology|مخطط|mermaid|topologi)/i.test(answer),
    startsFromBasics: /(من الأساس|من الصفر|نبدأ من|التعريف|أساسيات)/i.test(answer),
    lengthWords: answer.split(/\s+/).filter(Boolean).length,
  };
}

async function callGroq(messages, temperature) {
  const startedAt = Date.now();
  // 🛡️ حد TPM المجاني ضيق (8000/دقيقة وكل نداء ~4k توكن) — إعادة محاولة على 429
  //    بانتظار قصير (نفس سياسة attemptGroq في المحرك). بلا إعادة: نصف المجموعة بيفشل.
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODEL, messages, temperature, max_tokens: MAX_TOKENS }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      if (res.status === 429 && attempt < 3) {
        const rawRetry = res.headers.get("retry-after");
        const parsed = rawRetry === null ? NaN : Number(rawRetry);
        const delayMs = Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed * 1000, 30_000) : 25_000;
        console.log(`  ↻ 429 — انتظار ${Math.round(delayMs / 1000)}s قبل إعادة المحاولة…`);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return { ok: false, status: res.status, detail: detail.slice(0, 300), latencyMs: Date.now() - startedAt };
    }
    const json = await res.json();
    return {
      ok: true,
      answer: json.choices?.[0]?.message?.content ?? "",
      finishReason: json.choices?.[0]?.finish_reason,
      usage: json.usage ?? null,
      latencyMs: Date.now() - startedAt,
    };
  }
}

async function main() {
  // فلتر اختياري لتكملة حالات فاشلة في تشغيل سابق (بدون إعادة كل المجموعة):
  // node scripts/eval-teaching-quality.mjs --label baseline --only practical-example,re-explain
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx !== -1 ? String(process.argv[onlyIdx + 1] ?? "").split(",").filter(Boolean) : [];
  // --set adaptive = حالات التكييف (3.6.4) بدل المجموعة الذهبية الأساسية.
  const setIdx = process.argv.indexOf("--set");
  const setName = setIdx !== -1 ? String(process.argv[setIdx + 1] ?? "") : "golden";
  const sourceCases = setName === "adaptive" ? ADAPTIVE_CASES : CASES;
  const cases = only.length ? sourceCases.filter((c) => only.includes(c.id)) : sourceCases;
  const results = [];
  for (const c of cases) {
    // 1) فهم النية — المسار الحقيقي (fastUnderstand: regex + إشارات المهمة).
    const u = fastUnderstand(c.message);
    // سياق الطالب: الافتراضي لل golden، ومخصص لكل حالة adaptive (بيانات اصطناعية).
    const ctx = { ...BASE_CTX, ...(c.context ?? {}) };
    // 📈 نقاط الضعف الاصطناعية — updatedAt الحالي افتراضيًا (حداثة كافية للاعتماد).
    const weaknesses = (c.weaknesses ?? []).map((w) => ({
      ...w,
      updatedAt: w.updatedAt ?? new Date().toISOString(),
    }));
    // 🎓📈 نفس مسار المسارات: حسم المجال والمستوى + توجيه الشكر/التأكيد.
    const adaptive = buildAdaptiveDirectives(ctx, c.message, weaknesses);
    const feedbackDirective = buildFeedbackDirective(
      { taskHint: u.taskHint, isReExplain: u.isReExplain, thanks: u.thanks, understood: u.understood },
      c.message,
    );
    const extras = {
      // إشارات المهمة — الكود القديم (baseline) يتجاهلها، الجديد يستخدمها.
      taskHint: u.taskHint ?? null,
      isReExplain: u.isReExplain ?? false,
      modeIsExplicit: false,
      domainDirective: adaptive.domainDirective,
      levelDirective: adaptive.levelDirective,
      ...(feedbackDirective ? { extraInstructions: [feedbackDirective] } : {}),
    };
    // 2) الوضع والبرومبت — نفس دوال الإنتاج.
    const mode = parseMode(null, c.message, u.intent);
    const system = buildMagiclySystemPrompt(ctx, mode, [], null, [], extras);
    const messages = [
      { role: "system", content: system },
      ...(c.history ?? []),
      { role: "user", content: c.message },
    ];
    const temperature = TEMPERATURE_BY_CASE[c.id] ?? 0.7;
    // 3) نداء الموديل — نداء واحد لكل حالة.
    const r = await callGroq(messages, temperature);
    const record = {
      case: c.id,
      name: c.name,
      temperature,
      systemChars: system.length,
      historyTurns: c.history?.length ?? 0,
      adaptive: {
        domain: adaptive.domain,
        domainSource: adaptive.domainSource,
        domainDirectiveChars: adaptive.domainDirective?.length ?? 0,
        levelDirectiveActive: Boolean(adaptive.levelDirective),
        feedbackDirectiveActive: Boolean(feedbackDirective),
      },
      understanding: {
        intent: u.intent,
        isFollowUp: u.isFollowUp,
        taskHint: u.taskHint ?? null,
        isReExplain: u.isReExplain ?? false,
        thanks: u.thanks,
        understood: u.understood,
        source: u.source,
      },
      mode,
      ok: r.ok,
      status: r.status,
      promptTokens: r.usage?.prompt_tokens ?? null,
      completionTokens: r.usage?.completion_tokens ?? null,
      latencyMs: r.latencyMs,
      finishReason: r.finishReason,
      error: r.ok ? undefined : r.detail,
      answer: r.ok ? r.answer : undefined,
      flags: r.ok ? structuralFlags(r.answer) : undefined,
      expected: c.expect ?? null,
    };
    results.push(record);
    console.log(
      `${r.ok ? "✓" : "✗"} ${c.id.padEnd(34)} sys=${system.length}ch domain=${adaptive.domain ?? "null"}(${adaptive.domainSource}) lvl=${adaptive.levelDirective ? "Y" : "n"} fb=${feedbackDirective ? "Y" : "n"} tok=${r.usage?.prompt_tokens ?? "?"}+${r.usage?.completion_tokens ?? "?"} ${r.latencyMs}ms`
    );
    // 💤 حد TPM المجاني ضيق (~3.9k توكن/نداء على 8000/دقيقة) — فاصل بين الحالات
    //    يمنع تراكم 429 ويجعل التشغيل موحدًا بين baseline وبعد.
    await new Promise((r) => setTimeout(r, 35_000));
  }
  const outDir = path.join(here, "eval", "results");
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${label}.json`);
  writeFileSync(outFile, JSON.stringify({ label, model: MODEL, maxTokens: MAX_TOKENS, ranAt: new Date().toISOString(), results }, null, 2));
  const okCount = results.filter((r) => r.ok).length;
  const totalPrompt = results.reduce((s, r) => s + (r.promptTokens ?? 0), 0);
  const totalCompletion = results.reduce((s, r) => s + (r.completionTokens ?? 0), 0);
  console.log(`\n${okCount}/${results.length} ناجحة — prompt=${totalPrompt} توكن، completion=${totalCompletion} توكن`);
  console.log(`النتائج: ${outFile}`);
}

main().catch((e) => {
  console.error("فشل التشغيل:", e.message);
  process.exit(1);
});
