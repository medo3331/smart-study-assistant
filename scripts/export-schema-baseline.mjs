// Schema-only export (READ ONLY). No data rows are exported, nothing is written
// to the database. Output goes outside the repo on purpose.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const OUTPUT_PATH =
  "C:\\Users\\hp\\AppData\\Local\\Temp\\opencode\\magicly-schema-baseline.sql";
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadDatabaseUrl() {
  const envPath = join(projectRoot, ".env.local");
  const text = readFileSync(envPath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^DATABASE_URL\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[1].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) return value;
  }
  throw new Error("DATABASE_URL not found in .env.local");
}

const qi = (ident) => `"${String(ident).replaceAll('"', '""')}"`;
const qlit = (v) => `'${String(v).replaceAll("'", "''")}'`;
const qualified = (schema, name) => `${qi(schema)}.${qi(name)}`;
const ensureSemicolon = (s) => {
  const t = String(s).trim();
  return t.endsWith(";") ? t : `${t};`;
};
// pg returns some array types (e.g. enum[], name[]) as "{...}" text.
function toArray(v) {
  if (Array.isArray(v)) return v;
  if (v == null) return [];
  const s = String(v).trim();
  if (!s.startsWith("{") || !s.endsWith("}")) return [s];
  const inner = s.slice(1, -1);
  if (!inner) return [];
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuotes) {
      if (ch === "\\" && i + 1 < inner.length) cur += inner[++i];
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const connectionString = loadDatabaseUrl();
function scrub(msg) {
  return String(msg).split(connectionString).join("[redacted]");
}

const client = new pg.Client({
  connectionString,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

const sections = {
  extensions: [],
  enums: [],
  sequences: [],
  tables: [],
  constraints: [],
  indexes: [],
  matviewIndexes: [],
  functions: [],
  views: [],
  triggers: [],
  rls: [],
  sequenceOwnedBy: [],
};

let dbCounts = {};

try {
  await client.connect();
  await client.query("BEGIN TRANSACTION READ ONLY");
  await client.query("SET TRANSACTION READ ONLY");

  const q = async (sql) => (await client.query(sql)).rows;

  // (a) Extensions (skip the built-in plpgsql)
  const extensions = await q(`
    SELECT e.extname, n.nspname AS schema_name
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname <> 'plpgsql'
    ORDER BY e.extname`);
  for (const r of extensions) {
    sections.extensions.push(
      r.schema_name === "pg_catalog"
        ? `CREATE EXTENSION IF NOT EXISTS ${qi(r.extname)};`
        : `CREATE EXTENSION IF NOT EXISTS ${qi(r.extname)} WITH SCHEMA ${qi(r.schema_name)};`,
    );
  }

  // (b) Enum types in public
  const enumTypes = await q(`
    SELECT t.typname,
           array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    JOIN pg_enum e ON e.enumtypid = t.oid
    WHERE n.nspname = 'public' AND t.typtype = 'e'
    GROUP BY t.typname
    ORDER BY t.typname`);
  for (const r of enumTypes) {
    sections.enums.push(
      `CREATE TYPE ${qualified("public", r.typname)} AS ENUM (${toArray(r.labels).map(qlit).join(", ")});`,
    );
  }

  // (c) Sequences in public (values only, never last_value / setval)
  const sequences = await q(`
    SELECT sequencename, start_value, min_value, max_value,
           increment_by, cycle, cache_size
    FROM pg_sequences
    WHERE schemaname = 'public'
    ORDER BY sequencename`);
  for (const r of sequences) {
    const parts = [`CREATE SEQUENCE IF NOT EXISTS ${qualified("public", r.sequencename)}`];
    if (r.increment_by != null) parts.push(`INCREMENT BY ${Number(r.increment_by)}`);
    if (r.min_value != null) parts.push(`MINVALUE ${Number(r.min_value)}`);
    if (r.max_value != null) parts.push(`MAXVALUE ${Number(r.max_value)}`);
    if (r.start_value != null) parts.push(`START WITH ${Number(r.start_value)}`);
    if (r.cache_size != null && Number(r.cache_size) !== 1)
      parts.push(`CACHE ${Number(r.cache_size)}`);
    parts.push(r.cycle ? "CYCLE" : "NO CYCLE");
    sections.sequences.push(parts.join(" ") + ";");
  }

  // (d) Tables in public (ordinary + partitioned), all columns
  const tableRows = await q(`
    SELECT c.relname AS table_name,
           a.attname AS column_name,
           format_type(a.atttypid, a.atttypmod) AS type_name,
           pg_get_expr(d.adbin, d.adrelid) AS default_expr,
           a.attnotnull AS not_null,
           a.attidentity AS identity_kind,
           a.attgenerated AS generated_kind,
           a.attcollation AS collation_oid,
           t.typcollation AS type_collation_oid,
           coll.collname AS collation_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    LEFT JOIN pg_collation coll ON coll.oid = a.attcollation
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, a.attnum`);
  const tablesMap = new Map();
  for (const r of tableRows) {
    if (!tablesMap.has(r.table_name)) tablesMap.set(r.table_name, []);
    let col = `${qi(r.column_name)} ${r.type_name}`;
    // Non-default collation only.
    if (
      r.collation_oid &&
      Number(r.collation_oid) !== 0 &&
      r.type_collation_oid &&
      Number(r.collation_oid) !== Number(r.type_collation_oid) &&
      r.collation_name &&
      r.collation_name !== "default"
    ) {
      col += ` COLLATE ${qi(r.collation_name)}`;
    }
    if (r.identity_kind === "a") {
      col += " GENERATED ALWAYS AS IDENTITY";
    } else if (r.identity_kind === "d") {
      col += " GENERATED BY DEFAULT AS IDENTITY";
    } else if (r.generated_kind) {
      // GENERATED ALWAYS AS (...) STORED — expression lives in pg_attrdef.
      if (r.default_expr) col += ` GENERATED ALWAYS AS (${r.default_expr}) STORED`;
    } else if (r.default_expr) {
      col += ` DEFAULT ${r.default_expr}`;
    }
    if (r.not_null) col += " NOT NULL";
    tablesMap.get(r.table_name).push(col);
  }
  for (const [tableName, cols] of tablesMap) {
    sections.tables.push(
      `CREATE TABLE ${qualified("public", tableName)} (\n    ${cols.join(",\n    ")}\n);`,
    );
  }

  // (e) Constraints PK / UK / CHECK / FK
  const constraints = await q(`
    SELECT c.relname AS table_name, con.conname AS constraint_name,
           pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, con.conname`);
  for (const r of constraints) {
    sections.constraints.push(
      `ALTER TABLE ONLY ${qualified("public", r.table_name)} ADD CONSTRAINT ${qi(r.constraint_name)} ${r.def};`,
    );
  }

  // (f) Indexes not backing a constraint. Indexes on materialized views are
  // deferred to just after the views (section h) so the file replays in order.
  const indexes = await q(`
    SELECT idx.relname AS index_name, parent.relname AS table_name,
           parent.relkind AS parent_kind, pg_get_indexdef(idx.oid) AS def
    FROM pg_class idx
    JOIN pg_namespace n ON n.oid = idx.relnamespace
    JOIN pg_index i ON i.indexrelid = idx.oid
    JOIN pg_class parent ON parent.oid = i.indrelid
    WHERE n.nspname = 'public' AND idx.relkind = 'i'
      AND NOT i.indisprimary
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint con WHERE con.conindid = idx.oid)
    ORDER BY idx.relname`);
  for (const r of indexes) {
    const sql = ensureSemicolon(r.def);
    if (r.parent_kind === "m") sections.matviewIndexes.push(sql);
    else sections.indexes.push(sql);
  }

  // (g) Functions / procedures in public
  const functions = await q(`
    SELECT p.proname AS func_name,
           pg_get_function_identity_arguments(p.oid) AS args,
           pg_get_functiondef(p.oid) AS def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
    ORDER BY p.proname, args`);
  for (const r of functions) sections.functions.push(ensureSemicolon(r.def));

  // (h) Views + materialized views (with explicit column lists)
  const views = await q(`
    SELECT c.relname AS view_name, c.relkind AS kind,
           pg_get_viewdef(c.oid, true) AS def,
           (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
              FROM pg_attribute a
             WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
    ORDER BY c.relname`);
  for (const r of views) {
    const keyword = r.kind === "m" ? "CREATE MATERIALIZED VIEW" : "CREATE VIEW";
    // cols come back comma-joined with server-side quoted idents; strip and
    // re-quote each token in JS for uniformity.
    let colsPart = "";
    if (r.cols) {
      const names = String(r.cols)
        .split(",")
        .map((s) => s.trim().replace(/^"|"$/g, ""))
        .filter(Boolean);
      if (names.length) colsPart = ` (${names.map(qi).join(", ")})`;
    }
    sections.views.push(
      `${keyword} ${qualified("public", r.view_name)}${colsPart} AS\n${ensureSemicolon(r.def)}`,
    );
  }
  for (const sql of sections.matviewIndexes) sections.views.push(sql);

  // (i) Non-internal triggers
  const triggers = await q(`
    SELECT t.tgname AS trigger_name, pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal
    ORDER BY t.tgname`);
  for (const r of triggers) sections.triggers.push(ensureSemicolon(r.def));

  // (j) RLS enable/force + policies
  const rlsTables = await q(`
    SELECT c.relname AS table_name, c.relforcerowsecurity AS forced
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity
    ORDER BY c.relname`);
  for (const r of rlsTables) {
    sections.rls.push(
      `ALTER TABLE ${qualified("public", r.table_name)} ENABLE ROW LEVEL SECURITY;`,
    );
    if (r.forced)
      sections.rls.push(
        `ALTER TABLE ${qualified("public", r.table_name)} FORCE ROW LEVEL SECURITY;`,
      );
  }
  const policies = await q(`
    SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname`);
  for (const r of policies) {
    const roleList = toArray(r.roles).map((role) =>
      role === "public" ? "PUBLIC" : qi(role),
    );
    let sql =
      `CREATE POLICY ${qi(r.policyname)} ON ${qualified(r.schemaname, r.tablename)}` +
      ` AS ${String(r.permissive).toUpperCase() === "RESTRICTIVE" ? "RESTRICTIVE" : "PERMISSIVE"}` +
      ` FOR ${String(r.cmd).toUpperCase()}`;
    if (roleList.length) sql += ` TO ${roleList.join(", ")}`;
    if (r.qual) sql += ` USING (${r.qual})`;
    if (r.with_check) sql += ` WITH CHECK (${r.with_check})`;
    sections.rls.push(sql + ";");
  }

  // (k) ALTER SEQUENCE ... OWNED BY (serial = 'a', identity = 'i')
  const ownedBy = await q(`
    SELECT seq.relname AS seq_name, tbl.relname AS table_name, a.attname AS column_name
    FROM pg_depend d
    JOIN pg_class seq ON seq.oid = d.objid
    JOIN pg_class tbl ON tbl.oid = d.refobjid
    JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = d.refobjsubid
    JOIN pg_namespace n ON n.oid = seq.relnamespace
    WHERE d.classid = 'pg_class'::regclass
      AND d.refclassid = 'pg_class'::regclass
      AND d.deptype IN ('a', 'i')
      AND n.nspname = 'public'
      AND seq.relkind = 'S'
    ORDER BY seq.relname`);
  for (const r of ownedBy) {
    sections.sequenceOwnedBy.push(
      `ALTER SEQUENCE ${qualified("public", r.seq_name)} OWNED BY ${qualified("public", r.table_name)}.${qi(r.column_name)};`,
    );
  }

  // Live counts (same definitions as the export queries above)
  const countOf = async (sql) =>
    Number((await client.query(sql)).rows[0].count);
  dbCounts = {
    tables: await countOf(
      `SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p')`,
    ),
    functions: await countOf(
      `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.prokind IN ('f','p')`,
    ),
    policies: await countOf(
      `SELECT count(*) FROM pg_policies WHERE schemaname='public'`,
    ),
    enums: await countOf(
      `SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
        WHERE n.nspname='public' AND t.typtype='e'`,
    ),
    sequences: await countOf(
      `SELECT count(*) FROM pg_sequences WHERE schemaname='public'`,
    ),
    views: await countOf(
      `SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('v','m')`,
    ),
    triggers: await countOf(
      `SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND NOT t.tgisinternal`,
    ),
    constraints: await countOf(
      `SELECT count(*) FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p')`,
    ),
  };

  await client.query("COMMIT");
} catch (err) {
  try {
    await client.query("ROLLBACK");
  } catch {}
  console.error(`Export failed: ${scrub(err.message || err)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

if (process.exitCode === 1) {
  process.exit(1);
}

// ---- Assemble output -------------------------------------------------------
const isoDate = new Date().toISOString();
const header = [
  "-- ======================================================================",
  "-- MAGICLY — production schema dump (schema-only baseline)",
  `-- Generated: ${isoDate}`,
  "-- Source: production schema (public schema), exported READ-ONLY.",
  "-- WARNING: this is a baseline for review only. Do NOT run it blindly",
  "-- against a live production database. Review diffs before any replay.",
  "-- Contains NO data rows and NO connection credentials.",
  "-- Known omissions: GRANTs/REVOKEs, COMMENTs, statistics objects,",
  "-- publications/subscriptions, identity-sequence restart options,",
  "-- partitioned-index creation nuances, and extension version pinning.",
  "-- ======================================================================",
  "",
].join("\n");

const block = (title, items) =>
  items.length
    ? `\n-- ${title} (${items.length})\n${items.join("\n")}\n`
    : `\n-- ${title} (0)\n`;

const sql =
  header +
  block("Extensions", sections.extensions) +
  block("Enum types", sections.enums) +
  block("Sequences", sections.sequences) +
  block("Tables", sections.tables) +
  block("Constraints", sections.constraints) +
  block("Indexes", sections.indexes) +
  block("Functions / procedures", sections.functions) +
  block("Views / materialized views (+ their indexes)", sections.views) +
  block("Triggers", sections.triggers) +
  block("Row level security + policies", sections.rls) +
  block("Sequence ownership", sections.sequenceOwnedBy);

mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
writeFileSync(OUTPUT_PATH, sql, "utf8");

const exported = {
  tables: sections.tables.length,
  functions: sections.functions.length,
  policies: sections.rls.filter((s) => s.startsWith("CREATE POLICY")).length,
};
console.log(`Wrote ${OUTPUT_PATH}`);
console.log(
  `DB counts: tables=${dbCounts.tables} functions=${dbCounts.functions} policies=${dbCounts.policies} enums=${dbCounts.enums} sequences=${dbCounts.sequences} views=${dbCounts.views} triggers=${dbCounts.triggers} constraints=${dbCounts.constraints}`,
);
console.log(
  `Exported:  tables=${exported.tables} functions=${exported.functions} policies=${exported.policies} enums=${sections.enums.length} sequences=${sections.sequences.length} viewsBlock=${sections.views.length} triggers=${sections.triggers.length} constraints=${sections.constraints.length} indexes=${sections.indexes.length + sections.matviewIndexes.length} extensions=${sections.extensions.length}`,
);
const mismatches = [
  ["tables", exported.tables, dbCounts.tables],
  ["functions", exported.functions, dbCounts.functions],
  ["policies", exported.policies, dbCounts.policies],
  ["enums", sections.enums.length, dbCounts.enums],
  ["sequences", sections.sequences.length, dbCounts.sequences],
  ["triggers", sections.triggers.length, dbCounts.triggers],
  ["constraints", sections.constraints.length, dbCounts.constraints],
].filter(([, a, b]) => a !== b);
if (mismatches.length) {
  console.error(`COUNT MISMATCH: ${JSON.stringify(mismatches)}`);
  process.exitCode = 1;
} else {
  console.log("All exported counts match live DB counts.");
}
