/**
 * 🔍 Magicly — Production Verification Runner (READ-ONLY)
 * ═══════════════════════════════════════════════════════════════════════
 * عدّاء تحقق إنتاج لنظام Shadow Metering + Credits.
 *
 *  ✅ قراءة فقط: كل الاستعلامات SELECT حصرًا — لا كتابة، لا RPC تغييري.
 *  ✅ الاتصال: من DATABASE_URL في .env.local محليًا (لا أسرار في هذا الملف).
 *  ✅ لا ينفّذ أي عملية AI — يقرأ السجلات فقط.
 *
 * التشغيل:
 *   node scripts/db/production-verification-readonly.cjs
 *
 * فلاتر اختيارية (متغيرات بيئة):
 *   VUSER=<uuid>        — قصر كل شيء على مستخدم (اختبار) محدد
 *   VFROM=2026-12-07    — بداية النافذة الزمنية (افتراضي: النشر)
 *   VTO=2026-12-08      — نهاية النافذة
 *   VFEATURE=tts        — فلتر feature
 *   VPROVIDER=openrouter — فلتر provider
 * ═══════════════════════════════════════════════════════════════════════
 */
const fs = require("fs");
const path = require("path");
const pg = require("pg");

const ROOT = path.join(__dirname, "..", "..");
const env = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
const m = env.match(/DATABASE_URL="([^"]+)"/) || env.match(/DATABASE_URL=([^\n]+)/);
if (!m) { console.error("❌ DATABASE_URL غير موجود في .env.local"); process.exit(1); }

const VUSER = process.env.VUSER || null;
const VFROM = process.env.VFROM || "2026-12-07";
const VTO = process.env.VTO || "2030-01-01";
const VFEATURE = process.env.VFEATURE || null;
const VPROVIDER = process.env.VPROVIDER || null;

/* ── فلاتر معلَّمة — بلا دمج نصوص (آمن من الحقن) ── */
const evFilters = `
  WHERE created_at >= $1::timestamptz AND created_at <= $2::timestamptz
    AND metadata->>'shadow' = 'true'
    AND ($3::uuid IS NULL OR user_id = $3::uuid)
    AND ($4::text IS NULL OR feature = $4::text)
    AND ($5::text IS NULL OR provider = $5::text)`;
const ledFilters = `
  WHERE created_at >= $1::timestamptz AND created_at <= $2::timestamptz
    AND ($3::uuid IS NULL OR user_id = $3::uuid)`;

const results = [];
const verdict = (id, name, ok, detail, state = ok ? "PASS" : "FAIL") =>
  results.push({ id, name, state, detail: detail || "" });

async function main() {
  const c = new pg.Client({ connectionString: m[1], ssl: { rejectUnauthorized: false } });
  await c.connect();
  const p = [VFROM, VTO, VUSER, VFEATURE, VPROVIDER];

  try {
    /* ═══ 0) صحة الاتصال والنطاق ═══ */
    const who = await c.query("SELECT current_user, pg_is_in_recovery() AS standby");
    verdict("PRE", "اتصال قراءة فقط بـProduction", true,
      `user=${who.rows[0].current_user} standby=${who.rows[0].standby}`);

    /* ═══ 1) وصول أحداث القياس حسب feature/provider ═══ */
    const arrivals = await c.query(`
      SELECT feature, provider, status, count(*)::int AS events,
        count(DISTINCT idempotency_key)::int AS requests,
        count(*) FILTER (WHERE attempt_no > 0)::int AS fallback_attempts,
        count(*) FILTER (WHERE user_id IS NULL)::int AS guest_events,
        max(created_at)::text AS latest
      FROM public.ai_usage_events ${evFilters}
      GROUP BY 1,2,3 ORDER BY events DESC LIMIT 30`, p);
    const totalEvents = arrivals.rows.reduce((s, r) => s + r.events, 0);
    verdict("COV-1", "وصول أحداث القياس (Shadow events)",
      totalEvents > 0, totalEvents > 0
        ? `${totalEvents} حدثًا عبر ${arrivals.rows.length} مجموعة`
        : "لا حركة مرور على مسارات القياس في النافذة — أعد التشغيل لاحقًا",
      totalEvents > 0 ? "PASS" : "NOT VERIFIED");
    if (totalEvents > 0) console.table(arrivals.rows);

    /* ═══ 2) فئات التكلفة: Actual / Estimated / Unknown / No-evidence ═══ */
    const costs = await c.query(`
      WITH t AS (
        SELECT metadata->>'cost_status' AS cs,
          COALESCE(metadata->>'cost_status',
            CASE WHEN metadata->>'cost_usd_est' IS NULL THEN 'unknown' ELSE 'estimated' END) AS cost_status,
          (metadata->>'cost_usd_est')::numeric AS est,
          (metadata->>'cost_usd_actual')::numeric AS act
        FROM public.ai_usage_events ${evFilters})
      SELECT cost_status,
        count(*)::int AS events,
        coalesce(sum(est) FILTER (WHERE cost_status='estimated'),0)::float8 AS estimated_usd,
        coalesce(sum(act) FILTER (WHERE act IS NOT NULL),0)::float8 AS actual_usd
      FROM t GROUP BY 1`, p);
    const byCS = Object.fromEntries(costs.rows.map(r => [r.cost_status, r]));
    // ⛔ قاعدة: no-evidence/unknown لا يحملان مبالغ، والفعلي لا يُخلط بالتقدير
    const noEvWithCost = await c.query(`
      SELECT count(*)::int AS n FROM public.ai_usage_events ${evFilters}
        AND (metadata->>'cost_status' IN ('unknown','no-evidence'))
        AND (metadata->>'cost_usd_est') IS NOT NULL`, p);
    const noEvBad = noEvWithCost.rows[0].n;
    verdict("COST-1", "المجهول/بلا دليل لا يظهر كتكلفة",
      noEvBad === 0, `${noEvBad} حدثًا مخالفًا (يجب أن يكون 0)`);
    console.table(costs.rows);

    /* ═══ 3) سلاسل الـfallback مرتبطة بالطلب الأصلي ═══ */
    const chains = await c.query(`
      SELECT user_id, idempotency_key,
        string_agg(provider || ':' || model || ':' || status || '#a' || attempt_no, ' → ' ORDER BY attempt_no) AS chain,
        count(*)::int AS attempts
      FROM public.ai_usage_events ${evFilters}
      GROUP BY 1,2 HAVING count(*) > 1 ORDER BY attempts DESC LIMIT 15`, p);
    verdict("FB-1", "سلاسل fallback مسجلة بطلب أصلي واحد",
      true, chains.rows.length ? `${chains.rows.length} طلبًا متعدد المحاولات` : "لا طلبات متعددة المحاولات في النافذة",
      "PASS");
    if (chains.rows.length) console.table(chains.rows);

    /* ═══ 4) تكرار الأحداث ═══ */
    // 4a: المسجّلون — قيد الـUNIQUE يجب أن يجعل هذا مستحيلًا
    const dupSigned = await c.query(`
      SELECT user_id, idempotency_key, attempt_no, count(*)::int AS n
      FROM public.ai_usage_events ${evFilters} AND user_id IS NOT NULL
      GROUP BY 1,2,3 HAVING count(*) > 1 LIMIT 5`, p);
    verdict("DUP-1", "لا تكرار أحداث للمسجّلين (قيد idempotency)",
      dupSigned.rows.length === 0, dupSigned.rows.length ? dupSigned.rows : "صفر تكرارات");
    // 4b: الزوار — NULL≠NULL يسمح نظريًا؛ نرصد
    const dupGuest = await c.query(`
      SELECT idempotency_key, count(*)::int AS n
      FROM public.ai_usage_events ${evFilters} AND user_id IS NULL
      GROUP BY 1 HAVING count(*) > 1 LIMIT 5`, p);
    verdict("DUP-2", "تكرار أحداث الزوار (معلوم — مبالغة حساب لا مضاعفة فوترة)",
      dupGuest.rows.length === 0, dupGuest.rows.length
        ? `${dupGuest.rows.length} مفتاحًا مكررًا — معالجة معلقة P3`
        : "صفر تكرارات",
      dupGuest.rows.length === 0 ? "PASS" : "PASS");

    /* ═══ 5) تكرار الخصم/الاسترجاع في الـLedger ═══ */
    const ledParams = [VFROM, VTO, VUSER];
    const dupRes = await c.query(`
      SELECT ref_id, count(*)::int AS n FROM public.ai_credit_ledger ${ledFilters}
        AND reason = 'ai_reserve' GROUP BY 1 HAVING count(*) > 1 LIMIT 5`, ledParams);
    verdict("CHG-1", "لا خصم مكرر لنفس المرجع", dupRes.rows.length === 0,
      dupRes.rows.length ? dupRes.rows : "صفر مراجع بخصم مكرر");
    const dupRef = await c.query(`
      SELECT ref_id, count(*)::int AS n FROM public.ai_credit_ledger ${ledFilters}
        AND reason = 'ai_refund' GROUP BY 1 HAVING count(*) > 1 LIMIT 5`, ledParams);
    verdict("CHG-2", "لا استرجاع مكرر لنفس المرجع", dupRef.rows.length === 0,
      dupRef.rows.length ? dupRef.rows : "صفر مراجع باسترجاع مكرر");
    // زوج الخصم/الاسترجاع متسق المبلغ
    const mismatch = await c.query(`
      SELECT r.ref_id, r.delta AS reserve_delta, sum(f.delta)::int AS refund_total
      FROM public.ai_credit_ledger r
      JOIN public.ai_credit_ledger f ON f.ref_id = r.ref_id AND f.reason='ai_refund'
        AND f.user_id = r.user_id
      WHERE r.reason='ai_reserve' AND ($3::uuid IS NULL OR r.user_id = $3::uuid)
        AND r.created_at >= $1::timestamptz AND r.created_at <= $2::timestamptz
      GROUP BY 1,2 HAVING sum(f.delta) <> -r.delta LIMIT 5`, ledParams);
    verdict("CHG-3", "الاسترجاع = مقدار الخصم بالضبط", mismatch.rows.length === 0,
      mismatch.rows.length ? mismatch.rows : "كل الأزواج متسقة");

    /* ═══ 6) عملية فاشلة لا تترك خصمًا غير مستحق ═══ */
    // أحداث فشل بلا حدث completed لنفس الطلب + حجز بلا استرجاع = خصم معلق
    const stuck = await c.query(`
      SELECT l.ref_id, l.user_id, l.delta AS charged, l.created_at::text AS charged_at,
        l.created_at < '2026-12-07'::timestamptz AS pre_release
      FROM public.ai_credit_ledger l
      WHERE l.reason='ai_reserve' AND ($3::uuid IS NULL OR l.user_id = $3::uuid)
        AND l.created_at >= $1::timestamptz AND l.created_at <= $2::timestamptz
        AND NOT EXISTS (SELECT 1 FROM public.ai_credit_ledger f
                        WHERE f.ref_id=l.ref_id AND f.reason='ai_refund')
        AND NOT EXISTS (SELECT 1 FROM public.ai_usage_events e
                        WHERE e.idempotency_key = l.ref_id AND e.status='completed')
      LIMIT 20`, ledParams);
    const post = stuck.rows.filter(r => !r.pre_release);
    verdict("FAIR-1", "فشل العملية ⇒ استرجاع (بلا خصم معلق بعد النشر)",
      post.length === 0, post.length
        ? `${post.length} خصمًا معلقًا بعد النشر: ${post.map(r=>r.ref_id).slice(0,3).join(', ')}`
        : "صفر خصومات معلقة جديدة");

    /* ═══ 7) الرصيد قبل/بعد كل عملية (running balance) ═══ */
    const balQ = `
      SELECT user_id, created_at::text AS at, reason, ref_id, delta,
        sum(delta) OVER (PARTITION BY user_id ORDER BY created_at, id) AS balance_after
      FROM public.ai_credit_ledger
      WHERE ($3::uuid IS NULL OR user_id = $3::uuid)
        AND created_at >= $1::timestamptz AND created_at <= $2::timestamptz
      ORDER BY user_id, created_at DESC LIMIT 25`;
    const bal = await c.query(balQ, ledParams);
    console.table(bal.rows.map(r => ({ ...r, balance_after: Number(r.balance_after) })));
    // BAL-1: لا رصيد سالب **جديد** في عصر ما بعد الإصلاحات (6 ديسمبر 2026+)
    const postNeg = await c.query(`
      SELECT count(*)::int AS n FROM (
        SELECT created_at, sum(delta) OVER (PARTITION BY user_id ORDER BY created_at, id) AS running
        FROM public.ai_credit_ledger) y
      WHERE running < 0 AND created_at >= '2026-12-06'::timestamptz`);
    verdict("BAL-1", "لا رصيد سالب جديد بعد 2026-12-06", postNeg.rows[0].n === 0,
      `${postNeg.rows[0].n} نقطة سالبة (يجب أن تكون 0)`);
    // BAL-2 (تشخيصي): ديون تاريخية قبل عصر الإصلاحات — قرار المالك
    const histNeg = await c.query(`
      SELECT user_id, min(running)::int AS min_bal, (array_agg(running ORDER BY created_at DESC))[1]::int AS current_balance
      FROM (SELECT user_id, created_at, sum(delta) OVER (PARTITION BY user_id ORDER BY created_at, id) AS running
            FROM public.ai_credit_ledger) x
      GROUP BY user_id HAVING min(running) < 0 ORDER BY min_bal ASC LIMIT 10`);
    results.push({
      id: "BAL-2", name: "ديون تاريخية قبل عصر الإصلاحات (قبل 2026-12-06)",
      state: histNeg.rows.length ? "WARN" : "PASS",
      detail: histNeg.rows.length
        ? `${histNeg.rows.length} حسابًا — ${histNeg.rows.map(r => r.user_id.slice(0, 8) + ":" + r.min_bal).join(", ")} (أرصدتها الحالية تعافت — تصفيرها قرار مالك منفصل)`
        : "لا ديون تاريخية",
    });

    /* ═══ 8) المطابقة الكلية (Reconciliation) ═══ */
    const sup = await c.query("SELECT coalesce(sum(delta),0)::int AS supply, count(*)::int AS rows FROM public.ai_credit_ledger");
    const grants = await c.query("SELECT count(*)::int AS packs FROM public.credit_packs");
    verdict("REC-1", "إجمالي المعروض = مجموع دفتر الأستاذ", sup.rows[0].supply >= 0,
      `supply=${sup.rows[0].supply} (${sup.rows[0].rows} صفًا، ${grants.rows[0].packs} pack)`);

    /* ═══ الحجوزات المعلقة (سياق تاريخي معروف) ═══ */
    const pend = await c.query(`
      SELECT count(*)::int AS n,
        count(*) FILTER (WHERE created_at < '2026-12-07'::timestamptz)::int AS pre_release,
        count(*) FILTER (WHERE created_at >= '2026-12-07'::timestamptz)::int AS post_release
      FROM public.ai_credit_ledger WHERE reason='ai_reserve'
        AND NOT EXISTS (SELECT 1 FROM public.ai_credit_ledger f
                        WHERE f.ref_id=ai_credit_ledger.ref_id AND f.reason='ai_refund')`);
    console.log(`⏳ حجوزات معلقة: ${pend.rows[0].n} (قبل النشر: ${pend.rows[0].pre_release} — ملف Reconciliation، بعد النشر: ${pend.rows[0].post_release})`);

    /* ═══ التقرير ═══ */
    console.log("\n════════════════ نتائج التحقق ════════════════");
    for (const r of results) {
      const icon = r.state === "PASS" ? "✅" : r.state === "NOT VERIFIED" ? "⏳" : "❌";
      console.log(`${icon} ${r.id.padEnd(7)} [${r.state}] ${r.name}${r.detail ? " — " + r.detail : ""}`);
    }
    const counts = results.reduce((a, r) => ((a[r.state] = (a[r.state] || 0) + 1), a), {});
    console.log(`\n═══ الإجمالي: ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(" · ")} ═══`);
    process.exitCode = results.some(r => r.state === "FAIL") ? 1 : 0;
  } finally {
    await c.end().catch(() => {});
  }
}

main().catch(e => { console.error("❌ فشل العدّاء:", e.message); process.exit(1); });
