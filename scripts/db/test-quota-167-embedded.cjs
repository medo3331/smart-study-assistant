/**
 * 🔒 اختبار PostgreSQL فعلي لـ db/167 — بيئة محلية مؤقتة (embedded-postgres)
 * لا يمس Staging أو Production إطلاقًا.
 *
 * يبني محاكاة Supabase: أدوار anon/authenticated/service_role + auth.uid()/jwt()
 * من GUC، يطبق الحالة "قبل الـmigration" ثم db/167، ثم يشغّل مصفوفة الصلاحيات.
 */
const EmbeddedPostgres = require("embedded-postgres").default;
const { Client } = require("pg");
const fs = require("fs");
const path = require("path");

const MIGRATION = fs.readFileSync(
  path.join(__dirname, "..", "..", "db", "167-quota-rpc-ownership-hardening.sql"),
  "utf8",
);

const UID_A = "11111111-1111-1111-1111-111111111111";
const UID_B = "22222222-2222-2222-2222-222222222222";

async function connectAs(role, uid) {
  const c = new Client({
    host: "127.0.0.1",
    port: 5433,
    database: "magicly_test",
    user: "postgres",
    password: "pw",
  });
  c.on("error", () => {}); // أخطاء الاتصال تُعالج في مكان الاستدعاء
  await c.connect();
  await c.query(`SET ROLE ${role}`);
  // محاكاة JWT الخاص بـSupabase: claims تُقرأ من GUC
  const claims =
    role === "service_role"
      ? JSON.stringify({ role: "service_role" })
      : uid
        ? JSON.stringify({ sub: uid, role: "authenticated" })
        : "{}";
  await c.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  return c;
}

async function expectError(client, fn) {
  try {
    await fn(client);
    return { threw: false };
  } catch (e) {
    return { threw: true, code: e.code, message: e.message };
  }
}

async function main() {
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push({ name, ok, detail });
    console.log(`${ok ? "✅" : "❌"} ${name}${detail ? " — " + detail : ""}`);
  };

  const pg = new EmbeddedPostgres({
    // بيانات المجموعة في مجلد مؤقت — لا تكتب داخل المستودع
    databaseDir: process.env.PGTEST_DATA_DIR || require("os").tmpdir() + "/quota-167-pgdata",
    user: "postgres",
    password: "pw",
    port: 5433,
    persistent: false,
    // UTF8 إلزامي — الإعداد الافتراضي على Windows أعطى WIN1256 وكسر المحارف العربية
    initdbFlags: ["-E", "UTF8", "--locale=C"],
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("magicly_test");

  const admin = new Client({ host: "127.0.0.1", port: 5433, database: "magicly_test", user: "postgres", password: "pw" });
  await admin.connect();

  try {
    // ── بناء محاكاة Supabase ──
    await admin.query(`
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
      $$;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE plpgsql STABLE AS $$
        DECLARE v_sub text;
        BEGIN
          v_sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
          IF v_sub IS NULL THEN RETURN NULL; END IF;
          RETURN v_sub::uuid;
        END;
      $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    `);

    // ── الحالة "قبل الـmigration" (كما قيست على الإنتاج 2026-12-05) ──
    await admin.query(`
      CREATE TABLE public.ai_service_usage_daily (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id uuid NOT NULL,
        service text NOT NULL,
        day date NOT NULL DEFAULT (now() at time zone 'utc')::date,
        used integer NOT NULL DEFAULT 0,
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, service, day)
      );
      ALTER TABLE public.ai_service_usage_daily ENABLE ROW LEVEL SECURITY;
      -- الصلاحيات المكتشفة حيًا (مفتوحة)
      GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
        ON public.ai_service_usage_daily TO anon, authenticated;
      GRANT ALL ON public.ai_service_usage_daily TO service_role;
      -- السياسة المفتوحة المكتشفة حيًا
      CREATE POLICY ai_service_usage_daily_service_all
        ON public.ai_service_usage_daily FOR ALL TO public
        USING (true) WITH CHECK (true);
      CREATE POLICY ai_service_usage_daily_owner_select
        ON public.ai_service_usage_daily FOR SELECT TO public
        USING (auth.uid() = user_id);

      CREATE TABLE public.entitlements (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        kind text NOT NULL,
        value text NOT NULL,
        expires_at timestamptz
      );
      CREATE TABLE public.subscription_plans (
        plan_key text PRIMARY KEY,
        credits_monthly integer
      );
      INSERT INTO public.subscription_plans (plan_key, credits_monthly) VALUES ('pro', 2000), ('free', 5);
      CREATE TABLE public.credit_grants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        amount integer NOT NULL,
        source text NOT NULL,
        grant_ref text UNIQUE,
        expires_at timestamptz,
        notes text
      );
      CREATE TABLE public.ai_credit_ledger (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        delta integer NOT NULL,
        reason text NOT NULL,
        ref_id text,
        metadata jsonb DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      -- مستخدما الاختبار
      INSERT INTO public.entitlements (user_id, kind, value) VALUES ('${UID_A}', 'plan', 'pro');
    `);

    // ── القياس "قبل": إثبات الثغرة الحية ──
    // ننشئ الدوال بالأجسام الحية (لقطة pg_get_functiondef) كي نثبت أن
    // الـharness يعيد إنتاج الثغرة ثم أن الإصلاح يغلقها.
    const oldDefs = fs.readFileSync(path.join(__dirname, "quota-167-live-bodies-snapshot.sql"), "utf8");
    for (const def of oldDefs.split(/(?=CREATE OR REPLACE FUNCTION)/)) {
      const stmt = def.trim();
      if (!stmt) continue;
      try {
        await admin.query(stmt);
      } catch (e) {
        throw new Error(`old fn create failed: ${e.message} | stmt head: ${stmt.slice(0, 80)}`);
      }
    }

    const anonBefore = await connectAs("anon", null);
    const before = await expectError(anonBefore, (c) =>
      c.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 999999)", [UID_B]),
    );
    // في الحالة القديمة: anon يتخطى الفحص وينجح (allowed=true) — هذه هي الثغرة
    check(
      "BEFORE: anon يستطيع استنزاف حصة مستخدم آخر (الثغرة الحية)",
      before.threw === false,
      before.threw ? `لم يُثبت السلوك القديم: ${before.code} ${String(before.message).slice(0, 120)}` : "consume نجح بلا هوية — الثغرة مؤكدة",
    );
    await anonBefore.query("SELECT set_config('request.jwt.claims', '{}', false)");
    // تنظيف ما أنشأناه في إثبات الثغرة
    await admin.query(`DELETE FROM public.ai_service_usage_daily`);

    // ── تطبيق db/167 ──
    await admin.query(MIGRATION);
    check("db/167 طُبّق بلا أخطاء", true);

    // ═══ مصفوفة الصلاحيات "بعد" ═══

    // 1) anon: consume ⇒ مرفوض (EXECUTE مسحوب ⇒ 42501، والرقابة الداخلية احتياط)
    const anon = await connectAs("anon", null);
    const anonConsume = await expectError(anon, (c) =>
      c.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_B]),
    );
    check("anon consume_service_quota ⇒ مرفوض", anonConsume.threw && (anonConsume.code === "42501" || /forbidden/i.test(anonConsume.message)), `code=${anonConsume.code}`);

    const anonPeek = await expectError(anon, (c) =>
      c.query("SELECT * FROM public.peek_service_quota($1::uuid, 'image')", [UID_B]),
    );
    check("anon peek_service_quota ⇒ مرفوض", anonPeek.threw, `code=${anonPeek.code}`);

    const anonGrant = await expectError(anon, (c) =>
      c.query("SELECT * FROM public.grant_monthly_credits($1::uuid)", [UID_B]),
    );
    check("anon grant_monthly_credits ⇒ مرفوض", anonGrant.threw, `code=${anonGrant.code}`);

    // 2) anon: كتابة مباشرة على جدول العدّادات ⇒ مرفوض
    const anonInsert = await expectError(anon, (c) =>
      c.query("INSERT INTO public.ai_service_usage_daily (user_id, service, day, used) VALUES ($1, 'image', current_date, 0)", [UID_B]),
    );
    check("anon INSERT على الجدول ⇒ مرفوض", anonInsert.threw, `code=${anonInsert.code}`);

    const anonTrunc = await expectError(anon, (c) =>
      c.query("TRUNCATE public.ai_service_usage_daily"),
    );
    check("anon TRUNCATE ⇒ مرفوض", anonTrunc.threw, `code=${anonTrunc.code}`);

    // 3) authenticated: استهلاك حصته ⇒ مسموح، حصة مستخدم آخر ⇒ مرفوض
    const authA = await connectAs("authenticated", UID_A);
    const ownConsume = await authA.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_A]);
    check("authenticated consume حصته ⇒ allowed=true", ownConsume.rows[0].allowed === true && ownConsume.rows[0].used === 1);

    const otherConsume = await expectError(authA, (c) =>
      c.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_B]),
    );
    check("authenticated consume حصة مستخدم آخر ⇒ forbidden", otherConsume.threw && /forbidden/i.test(otherConsume.message), otherConsume.message?.slice(0, 60));

    const otherRefund = await expectError(authA, (c) =>
      c.query("SELECT public.refund_service_quota($1::uuid, 'image')", [UID_B]),
    );
    check("authenticated refund حصة مستخدم آخر ⇒ forbidden", otherRefund.threw && /forbidden/i.test(otherRefund.message));

    const otherPeek = await expectError(authA, (c) =>
      c.query("SELECT * FROM public.peek_service_quota($1::uuid, 'image')", [UID_B]),
    );
    check("authenticated peek مستخدم آخر ⇒ forbidden", otherPeek.threw && /forbidden/i.test(otherPeek.message));

    // 4) authenticated: كتابة مباشرة على الجدول ⇒ مرفوض
    const authUpdate = await expectError(authA, (c) =>
      c.query("UPDATE public.ai_service_usage_daily SET used = 0"),
    );
    check("authenticated UPDATE على الجدول ⇒ مرفوض", authUpdate.threw, `code=${authUpdate.code}`);

    const authGrant = await expectError(authA, (c) =>
      c.query("SELECT * FROM public.grant_monthly_credits($1::uuid)", [UID_B]),
    );
    check("authenticated grant_monthly_credits لمستخدم آخر ⇒ مرفوض", authGrant.threw, `code=${authGrant.code}`);

    // 5) الحد اليومي يعمل داخل الدالة (استهلاك حتى p_limit ثم رفض)
    await authA.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_A]);
    await authA.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_A]);
    await authA.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_A]);
    await authA.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_A]);
    const limitHit = await authA.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_A]);
    check("الحد اليومي داخل الدالة يعمل (used=5 ⇒ allowed=false)", limitHit.rows[0].allowed === false && limitHit.rows[0].used === 5);

    // 6) refund حصته ⇒ يعمل ويُرجع العدّاد
    await authA.query("SELECT public.refund_service_quota($1::uuid, 'image')", [UID_A]);
    const afterRefund = await authA.query("SELECT * FROM public.peek_service_quota($1::uuid, 'image')", [UID_A]);
    check("refund حصته ⇒ يعمل (used انخفض)", afterRefund.rows[0].peek_service_quota === 4, `used=${afterRefund.rows[0].peek_service_quota}`);

    // 7) RLS: المالك يرى صفه، الآخر لا يرى شيئًا
    const ownRows = await authA.query("SELECT count(*)::int AS c FROM public.ai_service_usage_daily");
    check("RLS: المالك يرى صفوفه", ownRows.rows[0].c >= 1, `count=${ownRows.rows[0].c}`);

    const authB = await connectAs("authenticated", UID_B);
    const otherRows = await authB.query("SELECT count(*)::int AS c FROM public.ai_service_usage_daily");
    check("RLS: مستخدم آخر لا يرى شيئًا", otherRows.rows[0].c === 0, `count=${otherRows.rows[0].c}`);

    // 8) service_role: كل المسارات الشرعية تعمل
    const svc = await connectAs("service_role", null);
    const svcConsume = await svc.query("SELECT * FROM public.consume_service_quota($1::uuid, 'image', 5)", [UID_B]);
    check("service_role consume ⇒ allowed", svcConsume.rows[0].allowed === true);

    const svcGrant = await svc.query("SELECT * FROM public.grant_monthly_credits($1::uuid)", [UID_A]);
    check("service_role grant_monthly_credits ⇒ granted", svcGrant.rows[0].granted === true, `amount=${svcGrant.rows[0].amount}`);
    const svcGrant2 = await svc.query("SELECT * FROM public.grant_monthly_credits($1::uuid)", [UID_A]);
    check("service_role grant مكرر ⇒ idempotent", svcGrant2.rows[0].granted === false && svcGrant2.rows[0].reason === "already_granted_this_month");

    const ledgerCount = await admin.query(
      "SELECT count(*)::int AS c, coalesce(sum(delta),0)::int AS d FROM public.ai_credit_ledger WHERE user_id = $1 AND reason = 'monthly_grant'",
      [UID_A],
    );
    check("ledger: منح شهري واحد بالمبلغ الصحيح", ledgerCount.rows[0].c === 1 && ledgerCount.rows[0].d === 2000, `rows=${ledgerCount.rows[0].c} delta=${ledgerCount.rows[0].d}`);

    // 9) صلاحيات الجدول بعد الـmigration (فحص الكتالوج)
    const grants = await admin.query(`
      SELECT grantee, string_agg(DISTINCT privilege_type, ',' ORDER BY privilege_type) AS privs
      FROM information_schema.role_table_grants
      WHERE table_name = 'ai_service_usage_daily' AND grantee IN ('anon','authenticated','service_role')
      GROUP BY grantee`);
    const grantsMap = Object.fromEntries(grants.rows.map((r) => [r.grantee, r.privs]));
    check("anon بلا أي صلاحية على الجدول", !grantsMap.anon, JSON.stringify(grantsMap.anon ?? null));
    check("authenticated بلا كتابة (SELECT فقط إن وُجد)", !/(INSERT|UPDATE|DELETE|TRUNCATE)/.test(grantsMap.authenticated ?? ""), grantsMap.authenticated ?? null);
    check("service_role يحتفظ بكامل الصلاحيات", /INSERT/.test(grantsMap.service_role ?? "") && /TRUNCATE/.test(grantsMap.service_role ?? ""));

    const policies = await admin.query(`
      SELECT policyname, cmd, qual FROM pg_policies WHERE tablename = 'ai_service_usage_daily'`);
    const svcAllGone = !policies.rows.some((p) => p.policyname === "ai_service_usage_daily_service_all");
    check("سياسة service_all المفتوحة أُسقطت", svcAllGone, JSON.stringify(policies.rows.map((p) => p.policyname)));

    const fnPrivs = await admin.query(`
      SELECT p.proname,
             has_function_privilege('anon', p.oid, 'EXECUTE') anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_exec,
             has_function_privilege('service_role', p.oid, 'EXECUTE') svc_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('consume_service_quota','refund_service_quota','peek_service_quota','grant_monthly_credits')`);
    const fnMap = Object.fromEntries(fnPrivs.rows.map((r) => [r.proname, r]));
    check("EXECUTE: anon ممنوع من الأربعة", ["consume_service_quota", "refund_service_quota", "peek_service_quota", "grant_monthly_credits"].every((f) => fnMap[f] && fnMap[f].anon_exec === false));
    check("EXECUTE: authenticated ممنوع من grant_monthly_credits", fnMap.grant_monthly_credits.auth_exec === false);
    check("EXECUTE: authenticated يحتفظ بحصصه (consume/refund/peek)", ["consume_service_quota", "refund_service_quota", "peek_service_quota"].every((f) => fnMap[f].auth_exec === true));
    check("EXECUTE: service_role يملك الأربعة", ["consume_service_quota", "refund_service_quota", "peek_service_quota", "grant_monthly_credits"].every((f) => fnMap[f].svc_exec === true));

    // الخلاصة
    const failed = results.filter((r) => !r.ok);
    console.log(`\n═══ ${results.length - failed.length}/${results.length} ناجح ═══`);
    if (failed.length > 0) {
      console.log("FAILED:", JSON.stringify(failed, null, 2));
      process.exitCode = 1;
    }
  } finally {
    await admin.end().catch(() => {});
    try { await pg.stop(); } catch { /* already stopped */ }
  }
}

main().catch((e) => {
  console.error("HARNESS ERROR:", e);
  process.exit(1);
});
