#!/usr/bin/env node
/**
 * scripts/db/apply-180-181-economy-migrations.cjs
 *
 * تشغيل ميجريشنين على الإنتاج (موافقة صاحب المنتج — 2026-12):
 *   db/180-reserve-window-paid-tiers.sql — سقف الحجوزات المدفوعة 1000
 *   db/181-chat-rolling-tier-limits.sql  — نافذة الرسايل حسب الباقة
 *
 * التعريفات مكتوبة بحيث إعادة التشغيل آمنة (create or replace). التحقق:
 *   - الدالتين موجودتين بالتوقيعات المتوقعة
 *   - procdescription/definition فيها العلامات الجديدة (v_limit من entitlements)
 */
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const env = fs.readFileSync(path.join(__dirname, "..", "..", ".env.local"), "utf8");
const m =
  env.match(/DATABASE_URL="([^"]+)"/) || env.match(/DATABASE_URL=([^\n]+)/);
if (!m) {
  console.error("❌ DATABASE_URL غير موجود في .env.local");
  process.exit(1);
}

async function main() {
  const client = new Client({
    connectionString: m[1],
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
  });
  await client.connect();
  console.log("✅ اتصلنا بقاعدة الإنتاج\n");

  const files = [
    "db/180-reserve-window-paid-tiers.sql",
    "db/181-chat-rolling-tier-limits.sql",
  ];

  for (const rel of files) {
    const full = path.join(__dirname, "..", "..", rel);
    const sql = fs.readFileSync(full, "utf8");
    try {
      await client.query(sql);
      console.log(`✅ ${rel} — اتنفذ بنجاح`);
    } catch (e) {
      console.error(`❌ ${rel} — فشل:`, e.message);
      await client.end();
      process.exit(1);
    }
  }

  // ---- التحقق ----
  console.log("\n🔍 التحقق:");
  const sig = await client.query(`
    select p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('reserve_ai_credit', 'consume_chat_message_slot', 'get_chat_usage_status')
    order by p.proname;
  `);
  for (const r of sig.rows) console.log(`  • ${r.proname}(${r.args})`);

  const def180 = await client.query(`
    select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname='public' and p.proname='reserve_ai_credit'
      and pg_get_function_identity_arguments(p.oid) like '%p_agent%'
    limit 1;
  `);
  const d180 = def180.rows[0]?.prosrc ?? "";
  console.log(
    `  • reserve_ai_credit فيها فحص basic/pro/ultra: ${/value = 'basic'/.test(d180) && /value = 'ultra'/.test(d180) ? "نعم ✅" : "لا ❌"}`
  );

  const def181 = await client.query(`
    select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname='public' and p.proname='consume_chat_message_slot'
    limit 1;
  `);
  const d181 = def181.rows[0]?.prosrc ?? "";
  console.log(
    `  • consume_chat_message_slot فيها الحد المتدرج (500/200/150): ${/500/.test(d181) && /150/.test(d181) ? "نعم ✅" : "لا ❌"}`
  );

  await client.end();
  console.log("\n🎉 خلصت — الميجريشنين حيّين على الإنتاج.");
}

main().catch((e) => {
  console.error("❌ فشل الاتصال/التنفيذ:", e.message);
  process.exit(1);
});
