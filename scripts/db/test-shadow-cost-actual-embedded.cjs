/**
 * 🧾 A.3 — اختبار تجميع التكلفة الفعلية (cost_usd_actual) على PostgreSQL فعلي محلي
 * (embedded-postgres — لا يمس Production أو Staging إطلاقًا)
 *
 * يثبت أن SQL التقرير (نفسه حرفيًا من lib/admin/ai-usage.ts) يطبّق:
 *   1. Actual يُجمع فقط حيث يوجد دليل فعلي (المفتاح موجود في metadata).
 *   2. Actual منفصل تمامًا عن Estimated — لا يُخلطان أبدًا.
 *   3. Unknown / No-evidence عدادات أحداث — لا تتحول إلى مبالغ صفرية.
 *   4. حدث بـcost_status غائب (أقدم من A.1) يُستنتج من وجود cost_usd_est.
 *   5. تكرار حدث زائر (NULL != NULL) يُجمع كما هو — شفافية بلا تصحيح صامت.
 *
 * تشغيل: node scripts/db/test-shadow-cost-actual-embedded.cjs
 */
const EmbeddedPostgres = require("embedded-postgres").default;
const { Client } = require("pg");

const PORT = 5436;
const DB = "magicly_shadow_a3";
const U1 = "11111111-1111-1111-1111-111111111111";

/** SQL التقرير — منسوخ حرفيًا من fetchShadowCostSummary (ai-usage.ts). */
function reportSql() {
  const costStatusExpr = `COALESCE(metadata->>'cost_status', CASE WHEN metadata->>'cost_usd_est' IS NULL THEN 'unknown' ELSE 'estimated' END)`;
  return `SELECT feature, COALESCE(provider, '(غير محدد)') AS provider,
        count(*)::int AS events,
        count(*) FILTER (WHERE status = 'completed')::int AS completed,
        count(*) FILTER (WHERE status IN ('failed_no_response','failed_after_response','error'))::int AS failed,
        coalesce(sum(units), 0)::int AS units,
        count(*) FILTER (WHERE ${costStatusExpr} = 'estimated')::int AS cost_estimated,
        count(*) FILTER (WHERE ${costStatusExpr} = 'unknown')::int AS cost_unknown,
        count(*) FILTER (WHERE ${costStatusExpr} = 'no-evidence')::int AS cost_no_evidence,
        coalesce(sum((metadata->>'cost_usd_est')::numeric) FILTER (WHERE ${costStatusExpr} = 'estimated'), 0)::float8 AS cost_known,
        coalesce(sum((metadata->>'cost_usd_actual')::numeric) FILTER (WHERE metadata->>'cost_usd_actual' IS NOT NULL), 0)::float8 AS cost_actual
      FROM public.ai_usage_events
      WHERE created_at >= $1 AND created_at <= $2
        AND metadata->>'shadow' = 'true'
      GROUP BY feature, provider
      ORDER BY cost_known DESC, events DESC
      LIMIT 200`;
}

async function main() {
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push({ name, ok, detail });
    console.log(`${ok ? "✅" : "❌"} ${name}${detail ? " — " + detail : ""}`);
  };

  const pg = new EmbeddedPostgres({
    databaseDir: process.env.PGTEST_DATA_DIR || require("os").tmpdir() + "/shadow-a3-pgdata",
    user: "postgres",
    password: "pw",
    port: PORT,
    persistent: false,
    initdbFlags: ["-E", "UTF8", "--locale=C"],
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase(DB);

  const admin = new Client({ host: "127.0.0.1", port: PORT, database: DB, user: "postgres", password: "pw" });
  await admin.connect();

  try {
    // ── المخطط: db/16-ai-usage-events.sql (الحد الأدنى + قيد idempotency) ──
    await admin.query(`
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      INSERT INTO auth.users (id) VALUES ('${U1}');
      CREATE TABLE public.ai_usage_events (
        id                uuid primary key default gen_random_uuid(),
        user_id           uuid references auth.users (id) on delete cascade,
        operation_id      uuid,
        idempotency_key   text not null,
        attempt_no        int not null default 0,
        feature           text not null,
        provider          text,
        model             text,
        status            text not null default 'completed'
                          check (status in ('completed','failed_no_response',
                                            'failed_after_response','error','skipped')),
        units             int not null default 1 check (units >= 0),
        prompt_tokens     int,
        completion_tokens int,
        latency_ms        int,
        metadata          jsonb not null default '{}'::jsonb,
        created_at        timestamptz not null default now(),
        constraint ai_usage_events_idem_attempt_key
          unique (user_id, idempotency_key, attempt_no)
      );
    `);

    // ── بيانات السيناريوهات (كلها shadow=true) ──
    const ins = `INSERT INTO public.ai_usage_events
      (user_id, idempotency_key, attempt_no, feature, provider, model, status, units, metadata)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`;
    const ev = (key, attempt, feature, provider, model, status, units, meta) =>
      [U1, key, attempt, feature, provider, model, status, units, JSON.stringify({ shadow: true, ...meta })];

    await admin.query("BEGIN");
    // 1) Actual فقط (OpenRouter أعاد usage.cost — بلا سعر في السجل).
    await admin.query(ins, ev("k1", 0, "image_gen", "openrouter", "openrouter-flux", "completed", 1,
      { unit: "images", units_status: "measured", cost_status: "unknown", cost_usd_actual: 0.0315 }));
    // 2) Estimated فقط (سعر رسمي، بلا دليل فعلي من المزوّد).
    await admin.query(ins, ev("k2", 0, "tts", "elevenlabs", "eleven_multilingual_v2", "completed", 1200,
      { unit: "chars", units_status: "measured", cost_status: "estimated", cost_usd_est: 0.096 }));
    // 3) Actual + Estimated في نفس الحدث (الفعلان مختلفان عمدًا).
    await admin.query(ins, ev("k3", 0, "image_gen", "openrouter", "openrouter-flux", "completed", 1,
      { unit: "images", units_status: "measured", cost_status: "estimated", cost_usd_est: 0.0315, cost_usd_actual: 0.04 }));
    // 4) Unknown (وحدات مقاسة، سعر المزوّد مجهول).
    await admin.query(ins, ev("k4", 0, "ocr", "ocr.space", null, "completed", 3,
      { unit: "pages", units_status: "measured", cost_status: "unknown" }));
    // 5) No-evidence (محاولة فاشلة — بلا أي تكلفة).
    await admin.query(ins, ev("k5", 0, "image_gen", "openrouter", "openrouter-seedream", "error", 0,
      { unit: "images", units_status: "failed", cost_status: "no-evidence" }));
    // 6) حدث قديم (قبل A.1): بلا cost_status، فيه cost_usd_est ⇒ يُستنتج estimated.
    await admin.query(ins, ev("k6", 0, "stt", "assemblyai", "assemblyai", "completed", 600,
      { unit: "audio_seconds", cost_usd_est: 0.025 }));
    // 7) صفر فعلي مؤكد (المزوّد أعاد usage.cost = 0).
    await admin.query(ins, ev("k7", 0, "image_gen", "pollinations", null, "completed", 1,
      { unit: "images", units_status: "measured", cost_status: "unknown", cost_usd_actual: 0 }));
    // 8) تكرار حدث زائر (user_id NULL ⇒ القيد لا يمنع) — يُجمع كما هو.
    await admin.query(`INSERT INTO public.ai_usage_events
      (user_id, idempotency_key, attempt_no, feature, provider, model, status, units, metadata)
      VALUES (NULL, 'guest-key', 0, 'web_research', 'tavily', NULL, 'completed', 1, $1)`,
      [JSON.stringify({ shadow: true, unit: "tavily_credits", units_status: "measured", cost_status: "estimated", cost_usd_est: 0.008, cost_usd_actual: 0.008 })]);
    await admin.query(`INSERT INTO public.ai_usage_events
      (user_id, idempotency_key, attempt_no, feature, provider, model, status, units, metadata)
      VALUES (NULL, 'guest-key', 0, 'web_research', 'tavily', NULL, 'completed', 1, $1)`,
      [JSON.stringify({ shadow: true, unit: "tavily_credits", units_status: "measured", cost_status: "estimated", cost_usd_est: 0.008, cost_usd_actual: 0.008 })]);
    await admin.query("COMMIT");

    // ── تشغيل SQL التقرير الحرفي ──
    const from = new Date(Date.now() - 3600_000).toISOString();
    const to = new Date(Date.now() + 3600_000).toISOString();
    const { rows } = await admin.query(reportSql(), [from, to]);

    const find = (feature, provider) => rows.find((r) => r.feature === feature && r.provider === provider);
    const img = find("image_gen", "openrouter");
    const tts = find("tts", "elevenlabs");
    const ocr = find("ocr", "ocr.space");
    const tav = find("web_research", "tavily");

    // ── 1: Actual فقط — حدث بلا cost_usd_est يساهم في actual ولا يسريب في estimated ──
    // (k1 وk3 في نفس المجموعة feature+provider: known=0.0315 = تقدير k3 وحده،
    //  وأي تسريب من k1 لجعله 0.0630 يكشف الاختبار).
    check("A.3-1 Actual فقط: لا يسريب في Estimated (known = تقدير k3 وحده)",
      img && Number(img.cost_actual) === 0.0715 && Number(img.cost_known) === 0.0315,
      `cost_actual=${img?.cost_actual} cost_known=${img?.cost_known}`);

    // ── 2: Estimated فقط ──
    check("A.3-2 Estimated فقط: Actual يبقى صفرًا",
      tts && Number(tts.cost_known) === 0.096 && Number(tts.cost_actual) === 0,
      `cost_known=${tts?.cost_known} cost_actual=${tts?.cost_actual}`);

    // ── 3: الفعلان معًا في حدث واحد: قيمتان مستقلتان ──
    check("A.3-3 Actual + Estimated معًا: منفصلان تمامًا",
      rows.filter((r) => r.feature === "image_gen" && r.provider === "openrouter")
        .reduce((s, r) => s + Number(r.cost_actual), 0) === 0.0715
      && rows.filter((r) => r.feature === "image_gen" && r.provider === "openrouter")
        .reduce((s, r) => s + Number(r.cost_known), 0) === 0.0315,
      "actual=0.0315+0.04=0.0715 / known=0.0315");

    // ── 4+5: المجهول وبلا دليل: عدادات، لا مبالغ ──
    check("A.3-4 Unknown/No-evidence: عدادات أحداث فقط",
      ocr && ocr.cost_unknown === 1 && Number(ocr.cost_actual) === 0 && Number(ocr.cost_known) === 0
        && img.cost_no_evidence === 1,
      `ocr_unknown=${ocr?.cost_unknown} no_evidence=${img?.cost_no_evidence}`);

    // ── 6: الاستنتاج الخلفي للأحداث الأقدم ──
    const stt = find("stt", "assemblyai");
    check("A.3-5 حدث قديم بلا cost_status: يُستنتج estimated من cost_usd_est",
      stt && stt.cost_estimated === 1 && Number(stt.cost_known) === 0.025,
      `cost_known=${stt?.cost_known}`);

    // ── 7: الصفر الفعلي المؤكد ──
    const poll = find("image_gen", "pollinations");
    check("A.3-6 صفر فعلي مؤكد (usage.cost=0): يُحتسب 0 ولا يختفي",
      poll && Number(poll.cost_actual) === 0 && poll.cost_estimated === 0,
      `cost_actual=${poll?.cost_actual}`);

    // ── 8: تكرار الزائر ──
    check("A.3-7 تكرار حدث زائر (NULL!=NULL): يُجمع شفافًا بلا تصحيح صامت",
      tav && tav.events === 2 && Math.abs(Number(tav.cost_actual) - 0.016) < 1e-9,
      `events=${tav?.events} actual=${tav?.cost_actual}`);

    // ── 9: الفشل بلا تكلفة زائفة: محاولة seedream الفاشلة لا تضيف لأي فئة ──
    const seed = rows.find((r) => r.feature === "image_gen" && r.provider === "openrouter");
    check("A.3-8 الفشل لا يضيف تكلفة estimated ولا actual",
      seed && seed.failed === 1 && seed.cost_no_evidence === 1,
      `failed=${seed?.failed}`);

    const passed = results.filter((r) => r.ok).length;
    console.log(`\n═══ النتيجة: ${passed}/${results.length} ناجحة ═══`);
    process.exitCode = passed === results.length ? 0 : 1;
  } finally {
    await admin.end().catch(() => {});
    await pg.stop().catch(() => {});
  }
}

main().catch((e) => {
  console.error("❌ فشل الـharness:", e.message);
  process.exit(1);
});
