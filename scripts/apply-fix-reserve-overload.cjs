/**
 * يطبّق db/182-reserve-credit-single-overload.sql على الإنتاج (DATABASE_URL)
 * ويتحقق بالاختبار الحقيقي:
 *   1) الدالة بقت نسخة واحدة بس (مفيش overload تاني)
 *   2) نداء RPC فعلي بحجز 1 كريدت لد مستخدم حقيقي — داخل BEGIN/ROLLBACK
 *      فمفيش أي أثر دائم — والخطأ القديم "Could not choose the best
 *      candidate function" اختفى.
 *
 * الاستخدام: node scripts/apply-fix-reserve-overload.cjs
 */
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

function readEnvUrl() {
  const envPath = path.join(__dirname, "..", ".env.local");
  const line = fs
    .readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL missing from .env.local");
  const url = line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error("DATABASE_URL is not a postgres URL");
  return url;
}

async function main() {
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "db", "182-reserve-credit-single-overload.sql"),
    "utf8",
  );
  const client = new Client({ connectionString: readEnvUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log("connected");

  // 1) قبل: اطبع الوضع الحالي
  const before = await client.query(`
    select pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'reserve_ai_credit' order by 1`);
  console.log("BEFORE overloads:", before.rows.map((r) => r.args).join("  ||  "));

  // 2) طبّق
  await client.query(sql);
  console.log("182 applied OK");

  // 3) بعد: لازم نسخة واحدة بس
  const after = await client.query(`
    select pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'reserve_ai_credit' order by 1`);
  const sigs = after.rows.map((r) => r.args);
  console.log("AFTER overloads:", sigs.join("  ||  "));
  if (sigs.length !== 1 || !sigs[0].includes("p_source")) {
    throw new Error("VERIFY FAILED: expected exactly one 7-arg overload, got: " + sigs.join(" | "));
  }

  // 4) الاختبار الحاسم: نداء فعلي داخل transaction مع ROLLBACK (صفر أثر دائم)
  //    نختار مستخدم حقيقي مش owner (عشان ندخل المسار الفعلي مش مسار owner_usage)
  const u = await client.query(`
    select id from public.profiles where coalesce(is_owner, false) = false limit 1`);
  if (!u.rows.length) throw new Error("no non-owner profile found for the live call test");
  const userId = u.rows[0].id;
  const refId = "verify-182-" + Date.now();

  await client.query("begin");
  try {
    const call = await client.query(
      `select * from public.reserve_ai_credit(
         p_user_id := $1::uuid, p_ref_id := $2::text, p_amount := 1,
         p_kind := 'text', p_model := 'verify', p_agent := 'verify-182')`,
      [userId, refId],
    );
    console.log("LIVE CALL RESULT:", JSON.stringify(call.rows[0]));
    const row = call.rows[0];
    if (typeof row.success !== "boolean") {
      throw new Error("VERIFY FAILED: response does not carry success boolean");
    }
    console.log(
      row.success
        ? "✅ reserve نجح (داخل transaction — هيتعمله rollback)"
        : "ℹ️ reserve رجع success=false (رصيد المستخدم أقل من 1) — لكن ده إثبات إن الغموض راح: الدالة اتنادت واتنفذت فعلاً",
    );
  } finally {
    await client.query("rollback");
    console.log("rollback — لا يوجد أي أثر دائم");
  }

  // 5) تأكيد إن مفيش ledger اتسجل بالمرجع بتاع الاختبار
  const chk = await client.query(`select count(*)::int as n from public.ai_credit_ledger where ref_id = $1`, [refId]);
  if (chk.rows[0].n !== 0) throw new Error("VERIFY FAILED: test ledger row persisted!");
  console.log("✅ ledger نظيف — الحجز التجريبي اترجع بالكامل");

  await client.end();
  console.log("ALL VERIFICATIONS PASSED");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
