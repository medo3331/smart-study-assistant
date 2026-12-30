// verify-migrations.mjs — فحص قراءة فقط لتاريخ SQL (لا ينفّذ أي SQL).
// Usage: node scripts/verify-migrations.mjs [--json]
// Checks: duplicate numeric prefixes in db/, .bak files, numbering gaps,
// non-standard / non-chronological supabase/migrations names, and
// CREATE TABLE/FUNCTION object-name collisions across both trees.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbDir = join(root, 'db');
const migDir = join(root, 'supabase', 'migrations');
const asJson = process.argv.includes('--json');

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort((a, b) => a.localeCompare(b));
}
function isFile(p) { try { return statSync(p).isFile(); } catch { return false; } }

// ---- db/ inventory ----
const dbEntries = listFiles(dbDir);
const dbFiles = dbEntries.filter((f) => isFile(join(dbDir, f)));
const dbSql = dbFiles.filter((f) => f.toLowerCase().endsWith('.sql'));
const dbBak = dbFiles.filter((f) => /\.sql\.bak$/i.test(f) || f.toLowerCase().endsWith('.bak'));
const dbNonNumeric = dbSql.filter((f) => !/^\d/.test(f));
const dbOther = dbFiles.filter((f) => !f.toLowerCase().endsWith('.sql'));

const byNum = new Map();
for (const f of dbFiles) {
  const m = f.match(/^(\d+)([a-z]?)(?:[-_]|$)/i);
  if (!m) continue;
  const n = parseInt(m[1], 10);
  if (!byNum.has(n)) byNum.set(n, []);
  byNum.get(n).push(f);
}
const dupNums = [...byNum.entries()]
  .filter(([, v]) => v.length > 1)
  .map(([n, files]) => ({ prefix: n, files }))
  .sort((a, b) => a.prefix - b.prefix);
// Gaps only within the sequential series (<=3-digit prefixes, e.g. 00..188);
// 4-digit prefixes like 2026-... are year-like and excluded, noted separately.
const seqNums = [...byNum.keys()].filter((n) => n < 1000).sort((a, b) => a - b);
const yearLike = dbFiles.filter((f) => /^(\d{4})-/.test(f));
const gaps = [];
if (seqNums.length) {
  const set = new Set(seqNums);
  for (let i = seqNums[0]; i <= seqNums[seqNums.length - 1]; i++) if (!set.has(i)) gaps.push(i);
}
// second numbering series hidden inside db/: supabase-NN-*.sql restarts at 01
const supaSeries = dbFiles.filter((f) => /^supabase-/i.test(f));

// ---- supabase/migrations naming ----
// Standard: YYYYMMDDHHMMSS_name.sql (14 digits). 8-digit date-only is imprecise.
const migFiles = listFiles(migDir).filter((f) => isFile(join(migDir, f)));
const migIssues = [];
const migStamps = new Map();
for (const f of migFiles) {
  const m14 = f.match(/^(\d{14})_.+\.sql$/);
  const m8 = f.match(/^(\d{8})_.+\.sql$/);
  if (m14) {
    const ts = m14[1];
    if (!migStamps.has(ts)) migStamps.set(ts, []);
    migStamps.get(ts).push(f);
    const y = +ts.slice(0, 4), mo = +ts.slice(4, 6), d = +ts.slice(6, 8);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) migIssues.push(`${f} — timestamp غير صالح`);
  } else if (m8) {
    migIssues.push(`${f} — بادئة 8 أرقام (تاريخ فقط، بلا وقت؛ ترتيب داخل اليوم غير محدد)`);
  } else {
    migIssues.push(`${f} — لا يطابق النمط القياسي YYYYMMDDHHMMSS_name.sql`);
  }
}
const dupStamps = [...migStamps.entries()].filter(([, v]) => v.length > 1);
// chronological order = lexicographic order of the timestamp prefix
const migSorted = [...migFiles].sort();
const migOutOfOrder = migSorted.some((f, i) => listFiles(migDir)[i] !== f);

// ---- object collisions: CREATE TABLE / FUNCTION names ----
function scanObjects(dir, files) {
  const tables = new Map(), funcs = new Map();
  const push = (map, k, f) => { if (!map.has(k)) map.set(k, []); map.get(k).push(f); };
  for (const f of files) {
    if (!/\.sql(\.bak)?$/i.test(f)) continue;
    let txt;
    try { txt = readFileSync(join(dir, f), 'utf8'); } catch { continue; }
    for (const m of txt.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?[\w]+"?\.)?"?([\w]+)"?/gi)) {
      const name = m[1].toLowerCase();
      if (name !== 'if') push(tables, name, f); // 'if' = false hit from comments like "-- CREATE TABLE IF NOT EXISTS + ..."
    }
    for (const m of txt.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:[\w"]+\.)?"?([\w]+)"?\s*\(/gi))
      push(funcs, m[1].toLowerCase(), f);
  }
  return { tables, funcs };
}
const unique = (arr) => [...new Set(arr)];
const multi = (map) => [...map.entries()]
  .map(([k, v]) => ({ name: k, files: unique(v) }))
  .filter((x) => x.files.length > 1)
  .sort((a, b) => b.files.length - a.files.length || a.name.localeCompare(b.name));
const dbObj = scanObjects(dbDir, dbFiles);
const migObj = scanObjects(migDir, migFiles);
const overlapTables = [...migObj.tables.keys()]
  .filter((k) => dbObj.tables.has(k)).sort()
  .map((k) => ({ name: k, db: unique(dbObj.tables.get(k)), migrations: unique(migObj.tables.get(k)) }));
const overlapFuncs = [...migObj.funcs.keys()]
  .filter((k) => dbObj.funcs.has(k)).sort()
  .map((k) => ({ name: k, db: unique(dbObj.funcs.get(k)), migrations: unique(migObj.funcs.get(k)) }));

const report = {
  db: {
    totalEntries: dbEntries.length, files: dbFiles.length, sqlFiles: dbSql.length,
    bakFiles: dbBak, otherFiles: dbOther, nonNumericSqlCount: dbNonNumeric.length,
    nonNumericSql: dbNonNumeric, supabasePrefixedSeries: supaSeries,
    yearLikePrefixed: yearLike, duplicatePrefixes: dupNums, gapsInSequentialSeries: gaps,
    sequentialRange: seqNums.length ? [seqNums[0], seqNums[seqNums.length - 1]] : null,
  },
  migrations: {
    count: migFiles.length, files: migFiles, namingIssues: migIssues,
    duplicateTimestamps: dupStamps, lexicographicOrderEqualsReaddirOrder: !migOutOfOrder,
  },
  objects: {
    dbTablesDefinedInMultipleFiles: multi(dbObj.tables),
    dbFunctionsDefinedInMultipleFiles: multi(dbObj.funcs),
    migrationsTablesDefinedInMultipleFiles: multi(migObj.tables),
    overlapTablesDbVsMigrations: overlapTables,
    overlapFunctionsDbVsMigrations: overlapFuncs,
  },
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const L = [];
  L.push('=== تقرير فحص سلسلة migrations (قراءة فقط) ===');
  L.push(`db/: ${dbFiles.length} ملف (${dbSql.length} .sql), مداخل إجمالاً ${dbEntries.length}`);
  L.push(`supabase/migrations/: ${migFiles.length} ملف`);
  L.push('');
  L.push(`[1] أرقام مكررة في db/ (${dupNums.length} رقماً مكرراً):`);
  for (const d of dupNums) L.push(`  - ${d.prefix}: ${d.files.join(' ، ')}`);
  if (!dupNums.length) L.push('  - لا يوجد');
  L.push(`[2] ملفات .bak (${dbBak.length}): ${dbBak.join(' ، ') || 'لا يوجد'}`);
  L.push(`[3] فجوات ترقيم في السلسلة المتسلسلة (<=3 أرقام، ${report.db.sequentialRange?.join('..')}): ${gaps.length} فجوة: ${gaps.join(', ') || 'لا يوجد'}`);
  L.push(`    ملفات بلا بادئة رقمية: ${dbNonNumeric.length} ملف .sql — أمثلة: ${dbNonNumeric.slice(0, 12).join(' ، ')}${dbNonNumeric.length > 12 ? ' …' : ''}`);
  L.push(`    سلسلة ثانية مخفية supabase-NN-*: ${supaSeries.length} ملف (تبدأ من 01)`);
  L.push(`    ملفات ببادئة شبيهة بالسنة (4 أرقام): ${yearLike.join(' ، ') || 'لا يوجد'}`);
  L.push(`    ملفات غير SQL في db/: ${dbOther.join(' ، ') || 'لا يوجد'} + مجلد backups/`);
  L.push(`[4] مشاكل تسمية/ترتيب supabase/migrations/ (${migIssues.length}):`);
  for (const i of migIssues) L.push(`  - ${i}`);
  if (!migIssues.length) L.push('  - لا يوجد');
  L.push(`    طوابع زمنية مكررة: ${dupStamps.length ? dupStamps.map(([k, v]) => `${k}: ${v.join(',')}`).join(' ؛ ') : 'لا يوجد'}`);
  L.push(`[5] تعارض أسماء كائنات CREATE TABLE/FUNCTION:`);
  L.push(`    جداول معرّفة في أكثر من ملف داخل db/: ${report.objects.dbTablesDefinedInMultipleFiles.length} اسماً (الأكثر تكراراً: ${report.objects.dbTablesDefinedInMultipleFiles.slice(0, 5).map((x) => `${x.name}×${x.files.length}`).join('، ') || '—'})`);
  L.push(`    دوال معرّفة في أكثر من ملف داخل db/: ${report.objects.dbFunctionsDefinedInMultipleFiles.length} اسماً (الأكثر تكراراً: ${report.objects.dbFunctionsDefinedInMultipleFiles.slice(0, 5).map((x) => `${x.name}×${x.files.length}`).join('، ') || '—'})`);
  L.push(`    جداول مشتركة بين db/ و migrations/: ${overlapTables.length} اسماً: ${overlapTables.map((x) => x.name).join('، ') || 'لا يوجد'}`);
  L.push(`    دوال مشتركة بين db/ و migrations/: ${overlapFuncs.length} اسماً: ${overlapFuncs.map((x) => x.name).join('، ') || 'لا يوجد'}`);
  console.log(L.join('\n'));
}
