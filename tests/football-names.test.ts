/**
 * عقد الأسماء الواقعية ⚽🪪 (db/152):
 *   - football_player_name(p_nation): اسم واقعي مرتبط بالجنسية — ١٢ جنسية
 *     (نفس v_nation في db/137) × ≥٦ أسماء أول + ≥٦ ألقاب شائعة، مفيش أسماء
 *     نجوم حقيقيين ولا ألقاب خيالية (ستيرلينغ/فانتوم…).
 *   - football_player_nation(p_id): جنسية ثابتة مشتقة من الـ id (بدون عمود).
 *   - create or replace لـ football_spawn_player (db/137) و
 *     football_transfer_pool (db/148) — الاسم من football_player_name.
 *   - football_names_refresh(): RPC security definer callable من authenticated
 *     لمالك النادي — يعيد تسمية لاعبي النادي + لاعبي العالم غير المتفاوض
 *     عليهم، وبيرفض من غير نادي.
 *   - idempotent بالكامل (كل الدوال create or replace — مفيش لمس db/137-148).
 * ملاحظة: أسماء اللاعبين بقت سيرفر-سايد ديناميكية (مولّدة حسب الجنسية) —
 * مفيش ثوابت أسماء لاعبين في lib/games (WORLD_CLUB_NAMES دي أندية، مش لاعبين).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "152-names.sql"), "utf8").replace(/\r\n/g, "\n");
const core = readFileSync(join(root, "db", "137-football-core.sql"), "utf8").replace(/\r\n/g, "\n");
const transfer = readFileSync(join(root, "db", "148-transfer.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-transfer.ts"), "utf8").replace(/\r\n/g, "\n");

/** الجنسيات الـ ١٢ — نفس مصفوفة v_nation في db/137 */
const NATIONS = [
  "مصر", "المغرب", "السعودية", "الجزائر", "البرازيل", "فرنسا",
  "إسبانيا", "إنجلترا", "اليابان", "نيجيريا", "البرتغال", "ألمانيا",
];

/** تحليل قوائم الأسماء من db/152: nation → { first, last } */
function parseNationLists(src: string): Record<string, { first: string[]; last: string[] }> {
  const out: Record<string, { first: string[]; last: string[] }> = {};
  const re = /when '([^']+)' then\s*\n\s*v_first := array\[([^\]]+)\];\s*\n\s*v_last\s*:= array\[([^\]]+)\];/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const parse = (a: string) => a.split(",").map((x) => x.trim().replace(/^'|'$/g, ""));
    out[m[1]] = { first: parse(m[2]), last: parse(m[3]) };
  }
  return out;
}

/** ألقاب خيالية قديمة — ممنوع ترجع في أي مولّد أسماء */
const FANTASY_SURNAMES = ["ستيرلينغ", "بلايز", "فانتوم", "تيتان", "فالكون", "شادو", "كرونوس", "دراكس", "بليد"];

describe("db/152 — مولّد الأسماء حسب الجنسية", () => {
  const lists = parseNationLists(sql);

  it("١٢ جنسية متطابقة مع v_nation في db/137", () => {
    const inSql = sql.indexOf("public.football_player_name(p_nation text)") > -1;
    expect(inSql).toBe(true);
    expect(Object.keys(lists).sort()).toEqual([...NATIONS].sort());
    // نفس الجنسيات في v_nation بتاع db/137
    const m = core.match(/v_nation\s+text\[\] := array\[([^\]]+)\]/);
    expect(m).not.toBeNull();
    const coreNations = m![1].split(",").map((x) => x.trim().replace(/^'|'$/g, ""));
    expect(coreNations.sort()).toEqual([...NATIONS].sort());
  });

  it("٦–٨ أسماء أول و٦–٨ ألقاب لكل جنسية — كلها غير فارغة", () => {
    for (const n of NATIONS) {
      expect(lists[n].first.length, n).toBeGreaterThanOrEqual(6);
      expect(lists[n].first.length, n).toBeLessThanOrEqual(8);
      expect(lists[n].last.length, n).toBeGreaterThanOrEqual(6);
      expect(lists[n].last.length, n).toBeLessThanOrEqual(8);
      for (const x of [...lists[n].first, ...lists[n].last]) {
        expect(x.length, `${n}: ${x}`).toBeGreaterThan(1);
      }
    }
  });

  it("مفيش ألقاب خيالية قديمة في القوائم ولا في كود الملف (التعليقات التوثيقية مسموحة)", () => {
    for (const n of NATIONS) {
      for (const f of FANTASY_SURNAMES) {
        expect(lists[n].first, `${n}/${f}`).not.toContain(f);
        expect(lists[n].last, `${n}/${f}`).not.toContain(f);
      }
    }
    // كود الملف فقط (من غير سطور التعليقات --)
    const code = sql
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/ستيرلينغ|فانتوم|كرونوس|دراكس/);
  });

  it("fallback: جنسية null أو غير معروفة → جنسية عشوائية (نداء واحد أقصى)", () => {
    expect(sql).toContain("return public.football_player_name(");
    expect(sql).toContain("coalesce(p_nation, '')");
    expect(sql).toContain("v_pool[1 + floor(random() * array_length(v_pool, 1))::int]");
  });

  it("الجنسية الثابتة من الـ id — stable ومشتقة من md5 (بدون عمود مخزّن)", () => {
    const i = sql.indexOf("create or replace function public.football_player_nation(p_id uuid)");
    expect(i).toBeGreaterThan(-1);
    expect(sql.slice(i, i + 400)).toContain("stable");
    expect(sql.slice(i, i + 400)).toContain("security definer");
    expect(sql.slice(i, i + 600)).toContain("md5(p_id::text)");
  });
});

describe("db/152 — تعديل المولّدين القدامين (create or replace من غير لمس الملفات)", () => {
  it("football_spawn_player: الاسم من football_player_name والخلطة الخيالية شالتها", () => {
    const i = sql.indexOf("create or replace function public.football_spawn_player(");
    expect(i).toBeGreaterThan(-1);
    const body = sql.slice(i, sql.indexOf("$$;", i));
    expect(body).toContain("public.football_player_name(v_nation_pick)");
    expect(body).not.toContain("v_first");
    expect(body).not.toContain("v_last");
    // باقي عقد db/137 زي ما هو: security definer + جنسيات الـ ١٢
    expect(sql.slice(i, i + 400)).toContain("security definer");
    expect(body).toContain("public.football_rarity_band(p_rarity)");
    expect(body).toContain("public.football_rarity_price(p_rarity)");
  });

  it("db/137 و db/148 نفسهم متلمسوش — فيهم الخلطة القديمة (التعديل كله في db/152)", () => {
    expect(core).toContain("v_last       text[] := array['ستيرلينغ'");
    expect(transfer).toContain("v_last   text[] := array['ستيرلينغ'");
  });

  it("football_transfer_pool: الاسم من football_player_name بجنسية عشوائية لكل لاعب", () => {
    const i = sql.indexOf("create or replace function public.football_transfer_pool(p_refresh bool default false)");
    expect(i).toBeGreaterThan(-1);
    const body = sql.slice(i, sql.indexOf("$function$", i) > -1 ? sql.indexOf("$$;", i) : sql.length);
    expect(body).not.toContain("v_first");
    expect(body).not.toContain("v_last");
    expect(body).toContain("public.football_player_name(");
    expect(body).toContain("v_nation[1 + floor(random() * array_length(v_nation, 1))::int]");
    // أندية العالم زي ما هي — متلمسوش
    expect(body).toContain("Inter Volcano");
    expect(body).toContain("public.football_rarity_price(v_rarity)");
  });

  it("كله idempotent: كل الدوال الخمسة create or replace", () => {
    for (const f of [
      "public.football_player_nation(p_id uuid)",
      "public.football_player_name(p_nation text)",
      "public.football_spawn_player(",
      "public.football_transfer_pool(p_refresh bool default false)",
      "public.football_names_refresh()",
    ]) {
      expect(sql).toContain(`create or replace function ${f}`);
    }
  });
});

describe("db/152 — football_names_refresh: RPC إعادة التسمية", () => {
  it("security definer + revoke from public + grant لـ authenticated", () => {
    const i = sql.indexOf("create or replace function public.football_names_refresh()");
    expect(i).toBeGreaterThan(-1);
    expect(sql.slice(i, i + 400)).toContain("security definer");
    expect(sql).toContain("revoke all on function public.football_names_refresh() from public");
    expect(sql).toContain("grant execute on function public.football_names_refresh() to authenticated");
  });

  it("بيرفض: بدون حساب، زائر، أو من غير نادي", () => {
    const i = sql.indexOf("create or replace function public.football_names_refresh()");
    const body = sql.slice(i, sql.indexOf("$$;", i));
    expect(body).toContain("football_names_refresh: لازم تكون داخل بحسابك");
    expect(body).toContain("football_names_refresh: الزائر مالوش نادي");
    expect(body).toContain("football_names_refresh: معكش نادي");
  });

  it("بيعيد تسمية لاعبي النادي + لاعبي العالم غير المتفاوض عليهم فقط", () => {
    const i = sql.indexOf("create or replace function public.football_names_refresh()");
    const body = sql.slice(i, sql.indexOf("$$;", i));
    // النادي
    expect(body).toContain("update public.football_players");
    expect(body).toContain("where club_id = v_club");
    // لاعبو العالم: نفس شرط الـ refresh في db/148 (اللي عليهم فاوضات بيفضلوا)
    expect(body).toContain("update public.football_world_players w");
    expect(body).toContain("not exists (\n         select 1 from public.football_transfer_bids b\n          where b.world_player_id = w.id\n       )");
    // الجنسية الثابتة من الـ id في الاتنين
    expect(body.match(/public\.football_player_name\(public\.football_player_nation\(/g)?.length).toBe(2);
  });
});

describe("db/152 — الواجهة والـ lib", () => {
  it("مفيش تغيير واجهات: الاسم بيتعرض كما هو — ومفيش ثوابت أسماء لاعبين في الـ lib", () => {
    // أسماء اللاعبين بقت ديناميكية من السيرفر — عقد الـ lib بيفضل على أندية العالم بس
    expect(lib).toContain("WORLD_CLUB_NAMES");
    expect(lib).not.toMatch(/ستيرلينغ|فانتوم/);
    // ثابتات الـ lib المرتبطة بالسوق زي ما هي
    expect(lib).toContain("TRANSFER_POOL_SIZE = 24");
  });
});
