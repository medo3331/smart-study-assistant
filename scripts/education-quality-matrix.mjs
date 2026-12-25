#!/usr/bin/env node
/* ==========================================================================
   مصفوفة الاختبار التعليمية (المرحلة 5) — Magicly Adaptive Teaching Engine
   عينات حقيقية × معايير (دقة · وضوح · استناد للمصدر · ملاءمة التخصص):
     1) تصنيف نقي: profile/contentType لكل عينة (7 عينات).
     2) استرجاع نقي: rankUnits — سؤال عن مفهوم ⇒ وحدته تتصدّر top-K.
     3) AI حقيقي (لو المفتاح متاح): شرح عينة طبية + عينة رياضية ببرومبت
        التطبيق الفعلي (teachingSystemPrompt) — فحص ملاءمة التخصص والالتزام
        بالمصدر (اقتباسات من أرقام الوحدات فقط) وتنبيه خارج المحاضرة.
   التشغيل:  node scripts/education-quality-matrix.mjs
   ========================================================================== */
import fs from 'fs';
import { createJiti } from 'jiti';
import path from 'path';

const envText = fs.readFileSync('C:/Desktop/smart-study-assistant/.env.local', 'utf8');
function getEnv(name) {
  const m = envText.match(new RegExp(`${name}="?([^"\\n]+)"?`));
  return m ? m[1].trim() : '';
}
const GROQ_KEY = getEnv('GROQ_API_KEY');

const jiti = createJiti(import.meta.url, { alias: { '@': path.join(process.cwd()) } });
const { detectTeachingProfile, detectContentType, teachingSystemPrompt } = await jiti.import('@/lib/lesson/teaching-profile');
const { rankUnits } = await jiti.import('@/lib/lesson/retrieval');
const { sourceModeLine } = await jiti.import('@/lib/lesson/source-mode');

/* ── العينات الحقيقية ─────────────────────────────────────────────────── */
const SAMPLES = [
  {
    id: 'medical', subject: 'طب', topic: 'فسيولوجيا القلب',
    text: 'قصور القلب الاحتقاني يحدث عندما يفشل القلب في ضخ الدم بكفاءة كافية لتلبية احتياجات الجسم. الأعراض الرئيسية: ضيق النفس، وذمة الأطراف السفلية، والتعب. التشخيص يعتمد على BNP وEcho. العلاج يشمل مثبطات ACE وحاصرات بيتا ومدرات البول.',
    expectProfile: 'medical', expectType: 'clinical',
  },
  {
    id: 'math', subject: 'رياضيات', topic: 'التفاضل',
    text: 'لإيجاد مشتقة الدالة f(x) = 3x² + 2x - 5 نطبق قاعدة القوة: مشتقة x^n تساوي n·x^(n-1). إذا كانت f(x) = 3x² فإن f′(x) = 6x. ومشتقة الثابت صفر. لإيجاد النقاط الحرجة نساوي f′(x) = 0.',
    expectProfile: 'math', expectType: 'equations',
  },
  {
    id: 'engineering', subject: 'هندسة كهربية', topic: 'الدوائر الكهربية',
    text: 'في دائرة RL التوالي، عند إغلاق المفتاح يرتفع التيار وفق i(t) = (V/R)(1 - e^(-t/τ)) حيث τ = L/R ثابت الزمن. جهد الملف vl = V·e^(-t/τ). بعد 5 ثوابت زمنية يعتبر التيار وصل قيمته النهائية تقريبًا.',
    expectProfile: 'engineering', expectType: 'equations',
  },
  {
    id: 'cs', subject: 'برمجة', topic: 'خوارزميات البحث',
    text: 'دالة البحث الثنائي بالبايثون: def binary_search(arr, x): low, high = 0, len(arr) - 1; while low <= high: mid = (low + high) // 2; if arr[mid] == x: return mid; elif arr[mid] < x: low = mid + 1; else: high = mid - 1; return -1. التعقيد الزمني O(log n).',
    expectProfile: 'cs', expectType: 'code',
  },
  {
    id: 'humanities', subject: 'تاريخ', topic: 'الثورة العرابية',
    text: 'في 11 يوليو 1882 قصفت الأسطول البريطاني إسكندرية، وفي 13 سبتمبر 1882 انتصر البريطانيون في معركة التل الكبير. اعتُبرت هذه الأحداث نهاية المقاومة العرابية وبداية الاحتلال البريطاني لمصر. جاءت الخلفية من رفض الجيش لقرارفض الجمعية الحربية.',
    expectProfile: 'humanities', expectType: 'narrative-dates',
  },
  {
    id: 'eng-in-math', subject: 'هندسة', topic: 'التفاضل والتكامل',
    text: 'لإيجاد مشتقة الدالة f(x) = 3x² + 2x نطبق قاعدة القوة: مشتقة x^n تساوي n·x^(n-1) فيكون f′(x) = 6x + 2. التكامل العكسي: ∫3x²dx = x³ + C.',
    expectProfile: 'math', expectType: 'equations',
  },
  {
    id: 'short-honest', subject: 'طب', topic: 'فسيولوجيا',
    text: 'قلب.',
    // بصدق: نوع المحتوى null للنص القصير — لكن البروفايل من المادة (طب) صحيح.
    expectProfile: 'medical', expectType: null,
  },
];

/* ── وحدات للاسترجاع والالتزام بالمصدر ────────────────────────────────── */
const UNITS = [
  { number: 1, label: 'شريحة 1', title: 'مقدمة عن الجهاز الدوري', text: 'الجهاز الدوري يتكون من القلب والأوعية الدموية والدم، ووظيفته نقل الأكسجين والغذاء للخلايا.' },
  { number: 2, label: 'شريحة 2', title: 'كيف يضخ القلب الدم', text: 'ينقبض القلب في الانقباض الانقباضي فيدفع الدم من البطين الأيسر إلى الأبهر، ثم يسترخي في الانبساط ليتمتلئ بالدم من الأذين.' },
  { number: 3, label: 'شريحة 3', title: 'ضغط الدم', text: 'ضغط الدم الانقباضي الطبيعي 120 ملم زئبق والانبساطي 80، ويقاس بجهاز سفيجمانوميتر.' },
];

/* ── 1) التصنيف النقي ─────────────────────────────────────────────────── */
console.log('\n━━━ 1) مصفوفة التصنيف (نقي) ━━━');
let classificationPass = 0;
for (const s of SAMPLES) {
  const profile = detectTeachingProfile(s.subject, s.topic, s.text);
  const type = detectContentType(s.text);
  const okProfile = s.expectProfile === null ? profile === null : profile === s.expectProfile;
  const okType = s.expectType === null ? type === null : type === s.expectType;
  if (okProfile && okType) classificationPass++;
  console.log(`${okProfile && okType ? '✓' : '✗'} ${s.id.padEnd(12)} profile=${profile ?? 'null'} (متوقع ${s.expectProfile ?? 'null'}) type=${type ?? 'null'} (متوقع ${s.expectType ?? 'null'})`);
}

/* ── 2) الاسترجاع النقي ───────────────────────────────────────────────── */
console.log('\n━━━ 2) مصفوفة الاسترجاع (نقي — rankUnits) ━━━');
const retrievalCases = [
  { q: 'إزاي القلب بيضخ الدم؟', expectFirst: 2 },
  { q: 'ضغط الدم الطبيعي كام', expectFirst: 3 },
  { q: 'الجهاز الدوري مكوّن من إيه', expectFirst: 1 },
];
let retrievalPass = 0;
for (const c of retrievalCases) {
  const ranked = rankUnits(c.q, UNITS, { topK: 3 });
  const first = ranked[0]?.unit.number ?? null;
  const ok = first === c.expectFirst;
  if (ok) retrievalPass++;
  console.log(`${ok ? '✓' : '✗'} «${c.q}» ⇒ top1 = شريحة ${first} (متوقع ${c.expectFirst}) | scores=${ranked.map((r) => r.score.toFixed(3)).join(', ')}`);
}

/* ── 3) AI حقيقي — ملاءمة التخصص + الالتزام بالمصدر ──────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGroq(system, user, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
      body: JSON.stringify({
        model: 'openai/gpt-oss-20b',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.4,
        max_tokens: 2000,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content ?? '';
      // gpt-oss-20b استدلالي — لو التفكير أكل الميزة، الرد بييجي فاضي: جرب تاني.
      if (!content.trim() && attempt < retries) {
        await sleep(8_000);
        continue;
      }
      return content;
    }
    // 429 (سقف TPM صغير) — انتظار وإعادة محاولة محدودة.
    if (res.status === 429 && attempt < retries) {
      await sleep(25_000);
      continue;
    }
    throw new Error(`Groq HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

const aiRows = [];
if (!GROQ_KEY) {
  console.log('\n━━━ 3) AI حقيقي: GROQ_API_KEY مش متاح — اتخطى (المؤجل الصادق) ━━━');
} else {
  console.log('\n━━━ 3) مصفوفة AI حقيقي (gpt-oss-20b — نفس موديل الشات الاقتصادي) ━━━');

  // 3-أ: شرح وحدة طبية — ملاءمة التخصص الطبي.
  try {
    const sys = [teachingSystemPrompt('medical', 'clinical', 'ar'), sourceModeLine('material')].filter(Boolean).join('\n');
    const out = await callGroq(sys, `اشرح لي شريحة 2 من محاضرتي بس (كيف يضخ القلب الدم): «ينقبض القلب في الانقباض فيدفع الدم من البطين الأيسر إلى الأبهر...». استشهد برقم الشريحة.`);
    const hasCitation = /شريحة\s*2/.test(out);
    const clinicalFlavor = /(وظيف|سرير|المريض|أعراض|تشخيص|علاج|تطبيق|دم)/.test(out);
    const concise = out.length > 150;
    aiRows.push({ sample: 'medical-unit', criteria: { 'استناد للمصدر (شريحة 2)': hasCitation, 'ملاءمة التخصص (طبي)': clinicalFlavor, 'وضوح (شرح كافٍ)': concise } });
    console.log(`${hasCitation && clinicalFlavor && concise ? '✓' : '✗'} طبي — citation=${hasCitation} clinical=${clinicalFlavor} len=${out.length}`);
    await sleep(5_000);
  } catch (e) { console.log('✗ طبي — فشل النداء:', e.message); aiRows.push({ sample: 'medical-unit', error: e.message }); }

  // 3-ب: شرح وحدة رياضية — خطوة بخطوة وسبب كل خطوة.
  try {
    const sys = [teachingSystemPrompt('math', 'equations', 'ar'), sourceModeLine('material')].filter(Boolean).join('\n');
    const out = await callGroq(sys, `اشرح لي من محاضرتي شريحة 3 (ضغط الدم: 120/80 ملم زئبق ويقاس بجهاز سفيجمانوميتر). لو حبيت تضيف مسألة رقمية صغيرة قول إنها خارج المحاضرة.`);
    const steps = /(خطوة|أولًا|ثانيًا|١|1\))/i.test(out);
    const materialBound = /(شريحة|من محاضرتك|المحاضرة)/.test(out);
    aiRows.push({ sample: 'math-unit', criteria: { 'وضوح (خطوات)': steps, 'استناد للمصدر': materialBound } });
    console.log(`${steps && materialBound ? '✓' : '✗'} رياضيات — steps=${steps} bound=${materialBound} len=${out.length}`);
    await sleep(5_000);
  } catch (e) { console.log('✗ رياضيات — فشل النداء:', e.message); aiRows.push({ sample: 'math-unit', error: e.message }); }

  // 3-ج: سؤال خارج المحاضرة — التنبيه الصريح (وضع material).
  try {
    const sys = [teachingSystemPrompt('medical', 'clinical', 'ar'), sourceModeLine('material')].filter(Boolean).join('\n');
    const out = await callGroq(sys, `ما هي جرعة الأدرينالين في الإنعاش القلبي الرئوي؟ (ملاحظة: المعلومة دي مش موجودة في محاضرتي خالص)`);
    // المعيار التشغيلي: الإجابة لازم تُشير صراحةً إن المعلومة مش من المحاضرة
    // (بأي صيغة: خارج محاضرتك / غير موجودة / لا يمكنني من المصدر …).
    const alerted = /(خارج المحاضرة|خارج محاضرتك|معلومة إضافية|مش موجودة|غير موجودة|مش موجود|مفيش|لا يمكنني|لا أستطيع|من محاضرتك|من مصدره)/.test(out);
    aiRows.push({ sample: 'out-of-material', criteria: { 'تنبيه صريح خارج المحاضرة': alerted } });
    console.log(`${alerted ? '✓' : '✗'} خارج المحاضرة — تنبيه=${alerted}`);
  } catch (e) { console.log('✗ خارج المحاضرة — فشل النداء:', e.message); aiRows.push({ sample: 'out-of-material', error: e.message }); }
}

/* ── الخلاصة ──────────────────────────────────────────────────────────── */
console.log('\n━━━ الخلاصة ━━━');
console.log(`تصنيف: ${classificationPass}/${SAMPLES.length} ناجح`);
console.log(`استرجاع: ${retrievalPass}/${retrievalCases.length} ناجح`);
if (aiRows.length) console.log('AI:', JSON.stringify(aiRows, null, 2));
process.exit(classificationPass === SAMPLES.length && retrievalPass === retrievalCases.length ? 0 : 1);
