// Read-only schema drift check: production (DATABASE_URL from .env.local, via pg)
// vs staging Project1 (lgaqgkihhmedtdzcgpnc, via Supabase Management API).
// Staging token: pass via env SUPABASE_MGMT_TOKEN (never printed by this script).
// Usage: node scripts/compare-schemas.mjs

import { readFileSync } from "node:fs";
import pg from "pg";

const STAGING_REF = "lgaqgkihhmedtdzcgpnc";

function loadDbUrl() {
  const text = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  const m = text.match(/^\s*DATABASE_URL\s*=\s*(.+?)\s*$/m);
  return m ? m[1].replace(/^"|"$/g, "") : null;
}

const CATEGORIES = {
  tables: {
    hash: `select md5(coalesce(string_agg(relname, ',' order by relname), '')) h,
      (select string_agg(relname, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname='public' and c.relkind in ('r','p')) names
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname='public' and c.relkind in ('r','p')`,
    namesQuery: `select c.relname name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by 1`,
  },
  columns: {
    hash: `select md5(coalesce(string_agg(x, E'\\n' order by x), '')) h from (
      select c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || coalesce(pg_get_expr(ad.adbin, ad.adrelid),'') || ':' || a.attidentity::text x
      from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
      left join pg_attrdef ad on ad.adrelid=a.attrelid and ad.adnum=a.attnum
      where n.nspname='public' and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped) s`,
    namesQuery: null,
  },
  functions: {
    hash: `select md5(coalesce(string_agg(pg_get_functiondef(p.oid), E'\\n---\\n' order by p.oid::regprocedure::text), '')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`,
    namesQuery: `select p.oid::regprocedure::text name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`,
  },
  indexes: {
    hash: `select md5(coalesce(string_agg(pg_get_indexdef(i.indexrelid), E'\\n' order by pg_get_indexdef(i.indexrelid)), '')) h from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'`,
    namesQuery: `select c.relname name from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' order by 1`,
  },
  constraints: {
    hash: `select md5(coalesce(string_agg(pg_get_constraintdef(con.oid), E'\\n' order by con.conname, con.conrelid::regclass::text), '')) h from pg_constraint con join pg_namespace n on n.oid=con.connamespace where n.nspname='public'`,
    namesQuery: `select con.conname || '@' || con.conrelid::regclass::text name from pg_constraint con join pg_namespace n on n.oid=con.connamespace where n.nspname='public' order by 1`,
  },
  policies: {
    hash: `select md5(coalesce(string_agg(tablename||'.'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||roles::text, E'\\n' order by tablename, policyname), '')) h from pg_policies where schemaname='public'`,
    namesQuery: `select tablename || '.' || policyname name from pg_policies where schemaname='public' order by 1`,
  },
  triggers: {
    hash: `select md5(coalesce(string_agg(pg_get_triggerdef(t.oid), E'\\n' order by t.tgname), '')) h from pg_trigger t join pg_namespace n on n.oid=(select relnamespace from pg_class where oid=t.tgrelid) where n.nspname='public' and not t.tgisinternal`,
    namesQuery: `select tgname || '@' || tgrelid::regclass::text name from pg_trigger t join pg_namespace n on n.oid=(select relnamespace from pg_class where oid=t.tgrelid) where n.nspname='public' and not t.tgisinternal order by 1`,
  },
  extensions: {
    hash: `select md5(coalesce(string_agg(extname||'@'||extversion, ',' order by extname), '')) h from pg_extension where extname <> 'plpgsql'`,
    namesQuery: `select extname name from pg_extension where extname <> 'plpgsql' order by 1`,
  },
  enums: {
    hash: `select md5(coalesce(string_agg(t.typname||':'||(select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid=t.oid), E'\\n' order by t.typname), '')) h from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype='e'`,
    namesQuery: `select typname name from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype='e' order by 1`,
  },
  sequences: {
    hash: `select md5(coalesce(string_agg(sequence_schema||'.'||sequence_name, ',' order by sequence_name), '')) h from information_schema.sequences where sequence_schema='public'`,
    namesQuery: `select sequence_name name from information_schema.sequences where sequence_schema='public' order by 1`,
  },
  views: {
    hash: `select md5(coalesce(string_agg(pg_get_viewdef(c.oid), E'\\n' order by c.relname), '')) h from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m')`,
    namesQuery: `select relname name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m') order by 1`,
  },
};

async function prodRunner() {
  const url = loadDbUrl();
  if (!url) throw new Error("DATABASE_URL not found in .env.local");
  const pool = new pg.Pool({ connectionString: url });
  const client = await pool.connect();
  await client.query("BEGIN TRANSACTION READ ONLY");
  const run = async (sql) => (await client.query(sql)).rows;
  try {
    return run;
  } catch (e) {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
    throw e;
  }
}

function stagingRunner() {
  const token = process.env.SUPABASE_MGMT_TOKEN;
  if (!token) throw new Error("SUPABASE_MGMT_TOKEN env not set");
  return async (sql) => {
    const res = await fetch(`https://api.supabase.com/v1/projects/${STAGING_REF}/database/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sql }),
    });
    if (!res.ok) throw new Error(`Management API HTTP ${res.status}`);
    return res.json();
  };
}

const prodRun = await prodRunner();
const stagingRun = stagingRunner();

let driftCount = 0;
for (const [cat, def] of Object.entries(CATEGORIES)) {
  const [p, s] = [await prodRun(def.hash), await stagingRun(def.hash)];
  const same = p[0].h === s[0].h;
  console.log(`${same ? "OK   " : "DRIFT"} ${cat}`);
  if (!same) {
    driftCount++;
    if (def.namesQuery) {
      const pn = (await prodRun(def.namesQuery)).map((r) => r.name);
      const sn = (await stagingRun(def.namesQuery)).map((r) => r.name);
      const onlyP = pn.filter((x) => !sn.includes(x));
      const onlyS = sn.filter((x) => !pn.includes(x));
      if (onlyP.length) console.log(`     only in PRODUCTION (${onlyP.length}): ${onlyP.slice(0, 10).join(", ")}${onlyP.length > 10 ? " ..." : ""}`);
      if (onlyS.length) console.log(`     only in STAGING (${onlyS.length}): ${onlyS.slice(0, 10).join(", ")}${onlyS.length > 10 ? " ..." : ""}`);
      if (!onlyP.length && !onlyS.length) console.log("     same names, different definitions");
    } else {
      console.log("     (definition-level drift, no name list for this category)");
    }
  }
}
process.exit(driftCount ? 2 : 0);
