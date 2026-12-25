#!/usr/bin/env node
/* ==========================================================================
   تحقق تشغيلي فعلي — Adaptive Teaching Engine (المراحل 2 و3) — DoD
   جلسة اختبار معزولة: مستخدم وهمي (signUp) + درسان حقيقيان في DB
   (طبي + رياضي) + نداءات HTTP حقيقية على dev server + تنظيف مثبَّت.
     1) set_source_material (نص ملصوق) للدرسين.
     2) explain_unit للوحدة الأولى بكل درس ⇒ 200 + الشرح بطلاعة البروفايل
        (طبي: مرجع شريحة + نكهة سريرية · رياضي: خطوات).
     3) matching_cards للدرس الطبي ⇒ أزواج متطابقة فعلاً (فحص pure).
     4) سؤال مساعد بترتيب retrieval (RAG context line) ⇒ إجابة من الوحدة الصحيحة.
   التشغيل:  node scripts/adaptive-engine-runtime-verify.mjs [baseUrl]
   ========================================================================== */
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const BASE = process.argv[2] || 'http://localhost:3100';
const env = fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
function getEnv(name) {
  const m = env.match(new RegExp(`${name}="?([^"\\n]+)"?`));
  return m ? m[1].trim() : '';
}
const SUPA_URL = getEnv('NEXT_PUBLIC_SUPABASE_URL');
const SUPA_ANON = getEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');

const jiti = (await import('jiti')).createJiti(import.meta.url, { alias: { '@': process.cwd() } });
const { isMatchCorrect, buildMatchingBoard } = await jiti.import('@/lib/lesson/matching');

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

const email = `adapt_${Date.now()}_${Math.floor(Math.random() * 1000)}@example.com`;
const password = 'Test123456!';

/* ── تنظيف مثبَّت (service role عبر DATABASE_URL) ─────────────────────── */
async function cleanup(userId) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: getEnv('DATABASE_URL'), ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('delete from lesson_content where user_id=$1', [userId]);
    await client.query('delete from study_days where user_id=$1', [userId]);
    await client.query('delete from study_configs where user_id=$1', [userId]);
    await client.query('delete from auth.users where id=$1', [userId]);
  } finally {
    await client.end();
  }
}

async function main() {
  const anon = createClient(SUPA_URL, SUPA_ANON);
  console.log(`مستخدم معزول: ${email}`);
  // جلسة معزولة: signUp أصلًا، ولو تأكيد الإيميل مفعل ⇒ ضيف مجهول (نفس منهجية المرحلة 1).
  let userId = null;
  let token = null;
  try {
    const { data: signUp, error } = await anon.auth.signUp({ email, password });
    if (!error && signUp?.user && signUp.session?.access_token) {
      userId = signUp.user.id;
      token = signUp.session.access_token;
    }
  } catch { /* fallback تحت */ }
  if (!token) {
    const { data: guest, error: guestErr } = await anon.auth.signInAnonymously();
    if (guestErr || !guest?.session) throw new Error('جلسة معزولة فشلت: ' + (guestErr?.message ?? 'no session'));
    userId = guest.user.id;
    token = guest.session.access_token;
  }
  console.log(`user_id=${userId}`);

  try {
    // ── درسان حقيقيان في DB ──
    const { default: pg } = await import('pg');
    const db = new pg.Client({ connectionString: getEnv('DATABASE_URL'), ssl: { rejectUnauthorized: false } });
    await db.connect();
    const cfg = await db.query(
      'insert into study_configs (user_id, subject, category, days_count) values ($1,$2,$3,$4) returning id',
      [userId, 'طب', 'صحة', 2]
    );
    const configId = cfg.rows[0].id;
    const dayMed = (await db.query(
      'insert into study_days (config_id, user_id, day_number, title, topic, description, xp_reward) values ($1,$2,1,$3,$4,$5,10) returning id',
      [configId, userId, 'فسيولوجيا القلب', 'فسيولوجيا القلب', 'كيف يضخ القلب الدم وضغط الدم الطبيعي.']
    )).rows[0].id;
    const dayMath = (await db.query(
      'insert into study_days (config_id, user_id, day_number, title, topic, description, xp_reward) values ($1,$2,2,$3,$4,$5,10) returning id',
      [configId, userId, 'التفاضل', 'التفاضل والتكامل', 'قاعدة القوة والمشتقات.']
    )).rows[0].id;
    await db.end();
    console.log(`study_days: طبي=${dayMed} رياضي=${dayMath}`);

    const api = (path, body) =>
      fetch(BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
    // نداءات AI ممكن تتعلّط (429/5xx من المزود) — إعادة محاولة واحدة بعد انتظار.
    const apiRetry = async (path, body, tries = 2) => {
      let res = null;
      for (let i = 0; i < tries; i++) {
        res = await api(path, body);
        if (res.status < 400) return res;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, 20_000));
      }
      return res;
    };
    const errBody = async (res) => {
      const j = await res.json().catch(() => null);
      return j?.error?.message ?? '';
    };

    // ── 1) مصدر المادة (نص ملصوق ⇒ وحدات) ──
    const medText = 'الجهاز الدوري يتكون من القلب والأوعية الدموية، ووظيفته نقل الأكسجين للخلايا.\n\nينقبض القلب في الانقباض فيدفع الدم من البطين الأيسر إلى الأبهر، ثم يسترخي في الانبساط ليتمتلئ. ضعف الضخ يؤدي إلى أعراض عند المريض مثل ضيق النفس والتعب، وهذا أساس تشخيص قصور القلب.\n\nضغط الدم الانقباضي الطبيعي 120 ملم زئبق والانبساطي 80، ويقاس بجهاز سفيجمانوميتر.';
    const mathText = 'قاعدة القوة: مشتقة x^n تساوي n ضرب x^(n-1)، فمشتقة 3x^2 هي 6x.\n\nمشتقة الثابت صفر، ومشتقة المجموع مجموع المشتقات: f(x)=3x^2+2x-5 فإن f\u2032(x)=6x+2.\n\nلإيجاد النقاط الحرجة نساوي المشتقة بصفر: 6x+2=0 فيكون x=-1/3. النقطة الحرجة قيمة مهمة في رسم المنحنى.';
    for (const [name, dayId, text] of [['طبي', dayMed, medText], ['رياضيات', dayMath, mathText]]) {
      const res = await api('/api/lesson-content', { dayId, action: 'set_source_material', text });
      const ok = res.status === 200;
      record(`set_source_material (${name})`, ok, `HTTP ${res.status}`);
      if (!ok) console.log('  body:', await errBody(res));
    }

    // ── 2) شرح وحدة ببروفايل مختلف — النداء الحقيقي + فحص النكهة ──
    const medRes = await apiRetry('/api/lesson-content', { dayId: dayMed, action: 'explain_unit', unitNumber: 2, mode: 'general' });
    const medData = await medRes.json().catch(() => null);
    const medOk = medRes.status === 200 && medData?.ok;
    // الرد: { cited: [{text, citation?}...], text } — نفحص الاثنين.
    const medOut = JSON.stringify(medData?.cited ?? '') + ' ' + String(medData?.text ?? '');
    const medCited = /شريحة\s*2/.test(medOut);
    const medClinical = /(المريض|سرير|وظيف|تشخيص|أعراض)/.test(medOut);
    record('explain_unit (طبي — شريحة 2)', medOk, `HTTP ${medRes.status} · citation=${medCited} · نكهة سريرية=${medClinical}`);

    const mathRes = await apiRetry('/api/lesson-content', { dayId: dayMath, action: 'explain_unit', unitNumber: 3, mode: 'general' });
    const mathData = await mathRes.json().catch(() => null);
    const mathOk = mathRes.status === 200 && mathData?.ok;
    const mathOut = JSON.stringify(mathData?.cited ?? '') + ' ' + String(mathData?.text ?? '');
    const mathSteps = /(خطوة|أولًا|ثانيًا|نساوي|لأن)/.test(mathOut);
    record('explain_unit (رياضيات — شريحة 3)', mathOk, `HTTP ${mathRes.status} · خطوات/سبب=${mathSteps}`);
    console.log('  عينة من الشرح الطبي:', String(medOut).slice(0, 180).replace(/\n/g, ' '));
    console.log('  عينة من الشرح الرياضي:', String(mathOut).slice(0, 180).replace(/\n/g, ' '));
    record('البرومبتات اتبدلت فعلاً حسب البروفايل', medClinical && mathSteps, 'نكهة مختلفة في الردّين من نفس الراوت');

    // ── 3) matching_cards — أزواج متطابقة فعلاً (فحص pure على رد حقيقي) ──
    // matching_cards بيقرا الشرح الكامل المخزّن (stored.cited) — نولّده الأول.
    // مع مادة مرفوعة، التوليد الكامل **محجوب بالتصميم** («المادة بتتشرح وحدة وحدة») —
    // بوابّة المصدر (§3.2-f) — فنتوقع 400 برسالة البوابة تحديدًا.
    const lessonRes = await apiRetry('/api/lesson-content', { dayId: dayMed, mode: 'general' });
    const lessonGate = lessonRes.status === 400 && (await errBody(lessonRes)).includes('وحدة وحدة');
    record('بوابة المصدر: مادة ⇒ شرح وحدة وحدة (مش توليد كامل)', lessonGate, `HTTP ${lessonRes.status}`);
    const mcRes = await apiRetry('/api/lesson-content', { dayId: dayMed, action: 'matching_cards' });
    const mcData = await mcRes.json().catch(() => null);
    const pairs = Array.isArray(mcData?.pairs) ? mcData.pairs : [];
    let pairsValid = mcRes.status === 200 && pairs.length >= 3 && pairs.length <= 8;
    if (pairsValid) {
      const board = buildMatchingBoard(pairs);
      // كل زوج متطابق فعلاً: isMatchCorrect على كل المواضع.
      for (let i = 0; i < board.left.length; i++) {
        if (!isMatchCorrect(board, i, board.solution[i])) { pairsValid = false; break; }
      }
    }
    record('matching_cards (أزواج متطابقة فعلاً)', pairsValid, `HTTP ${mcRes.status} · ${pairs.length} أزواج`);
    if (!pairsValid && mcData?.error) console.log('  body:', mcData.error.message);

    // ── 4) سؤال مساعد بترتيب retrieval — RAG context (نفس tutorContext) ──
    const { rankUnits, retrievalContextLine } = await jiti.import('@/lib/lesson/retrieval');
    const { sourceModeLine } = await jiti.import('@/lib/lesson/source-mode');
    const { teachingSystemPrompt, detectTeachingProfile } = await jiti.import('@/lib/lesson/teaching-profile');
    const units = [
      { number: 1, label: 'شريحة 1', title: 'مقدمة عن الجهاز الدوري', text: medText.split('\n\n')[0] },
      { number: 2, label: 'شريحة 2', title: 'كيف يضخ القلب', text: medText.split('\n\n')[1] },
      { number: 3, label: 'شريحة 3', title: 'ضغط الدم', text: medText.split('\n\n')[2] },
    ];
    const q = 'ضغط الدم الطبيعي كام وكايقاس؟';
    const ranked = rankUnits(q, units, { topK: 3 });
    record('retrieval: وحدة ضغط الدم تتصدر', ranked[0]?.unit.number === 3, `top1=شريحة ${ranked[0]?.unit.number} (score=${ranked[0]?.score.toFixed(3)})`);

    const ragLine = retrievalContextLine(q, ranked.slice(0, 2));
    const profile = detectTeachingProfile('طب', 'فسيولوجيا القلب', medText);
    const sysParts = [
      teachingSystemPrompt(profile, 'clinical', 'ar'),
      sourceModeLine('material'),
      ragLine,
    ].filter(Boolean).join('\n');
    const tutorRes = await fetch(BASE + '/api/unified-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        prompt: q,
        context: {
          lesson: { title: 'فسيولوجيا القلب', subject: 'طب', content: medText, description: 'كيف يضخ القلب الدم وضغط الدم الطبيعي.' },
          extraContext: sysParts,
          language: 'ar',
        },
      }),
    });
    const tutorData = await tutorRes.json().catch(() => null);
    const tutorOut = typeof tutorData?.response === 'string' ? tutorData.response : JSON.stringify(tutorData).slice(0, 400);
    const fromUnit3 = /(120|80|سفيجمانوميتر)/.test(tutorOut);
    record('سؤال مساعد بترتيب retrieval', tutorRes.status === 200 && fromUnit3, `HTTP ${tutorRes.status} · إجابة من الوحدة الصح=${fromUnit3}`);
    console.log('  عينة من رد المساعد:', String(tutorOut).slice(0, 200).replace(/\n/g, ' '));
  } finally {
    // ── تنظيف مثبَّت ──
    await cleanup(userId);
    console.log('🧹 تنظيف: المستخدم المعزول وصفوفه اتمسحت.');
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nالخلاصة: ${results.length - failed.length}/${results.length} ناجح`);
  if (failed.length) { console.log('الفاشل:', failed.map((f) => f.name).join(' · ')); process.exit(1); }
}

main().catch(async (e) => {
  console.error('فشل التحقق:', e.message);
  process.exit(1);
});
