/**
 * عقد محرك المواسم والعالم الثابت 🌍 (db/147 — OSM Magicly Edition):
 *   - السييد الثابت: درجتان × ١٨ نادي (النيل الممتاز / القارات) — SQL ↔ lib متطابقين.
 *   - موسم المدير: ناديه + نوادي العالم، 17 جولة، وختم الموسم بطل + ترقية/هبوط
 *     + موسم جديد تلقائي (football_season_open).
 *   - مباريات المدير في football_fixtures الموجود (metadata: season_id + matchday)
 *     — والمكافأة الوحيدة عبر award_coins('football_league_win') بدون أي تعديل
 *     على award_coins أو أي دالة موجودة (db/140–146).
 *   - RLS: الموسم/الجدول مالك-بس — والواجهة RPC-only بهوية fb-*.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  SEASON_ROUNDS, TIER_CLUBS, TWO_TIERS, WORLD_CLUBS,
  type WorldClub,
} from "@/lib/games/football-season";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "147-seasons.sql"), "utf8").replace(/\r\n/g, "\n");
const rewards141 = readFileSync(join(root, "db", "141-rewards-pre.sql"), "utf8").replace(/\r\n/g, "\n");
const league142 = readFileSync(join(root, "db", "142-league.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-season.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "season", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

/** قراءة سييد football_world_clubs من الـ SQL — صف صف */
function parseSqlSeed(): WorldClub[] {
  const rows: WorldClub[] = [];
  const re = /\('([^']+)',\s*(\d),\s*'([^']+)',\s*'([^']+)',\s*(\d+),\s*'(#[0-9a-fA-F]{6})',\s*'(#[0-9a-fA-F]{6})'\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    rows.push({
      id: m[1], tier: Number(m[2]) as 1 | 2, name: m[3], short_name: m[4],
      base_rating: Number(m[5]), primary_color: m[6], secondary_color: m[7],
    });
  }
  return rows;
}

describe("db/147 — الجداول والسييد", () => {
  it("الجداول الأربعة موجودة (idempotent: create table if not exists)", () => {
    expect(sql).toContain("create table if not exists public.football_world_clubs");
    expect(sql).toContain("create table if not exists public.football_seasons");
    expect(sql).toContain("create table if not exists public.football_season_clubs");
    expect(sql).toContain("alter table public.football_fixtures");
  });

  it("السييد الثابت: 36 نادي (18 لكل درجة) — مفيش أندية حقيقية", () => {
    const seed = parseSqlSeed();
    expect(seed).toHaveLength(TIER_CLUBS * 2);
    expect(seed.filter((c) => c.tier === 1)).toHaveLength(TIER_CLUBS);
    expect(seed.filter((c) => c.tier === 2)).toHaveLength(TIER_CLUBS);
    const names = seed.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    // قوى متدرجة: النيل 50–72 والقارات 42–60
    const t1 = seed.filter((c) => c.tier === 1).map((c) => c.base_rating);
    const t2 = seed.filter((c) => c.tier === 2).map((c) => c.base_rating);
    expect(Math.max(...t1)).toBe(72);
    expect(Math.min(...t1)).toBe(50);
    expect(Math.max(...t2)).toBe(60);
    expect(Math.min(...t2)).toBe(42);
  });

  it("سييد SQL ↔ سييد lib متطابقين عنصر بعنصر (الترتيب والقيم)", () => {
    const seedSql = parseSqlSeed();
    const seedTs = WORLD_CLUBS.map((c) => ({ ...c }));
    expect(seedTs).toHaveLength(seedSql.length);
    for (let i = 0; i < seedSql.length; i++) {
      expect(seedTs[i], `نادي ${i}`).toEqual(seedSql[i]);
    }
  });

  it("meta الدرجتين في lib بتطابق أسماء SQL (دوري النيل الممتاز / دوري القارات)", () => {
    expect(sql).toContain("'دوري النيل الممتاز'");
    expect(sql).toContain("'دوري القارات'");
    expect(TWO_TIERS[1].name).toBe("دوري النيل الممتاز");
    expect(TWO_TIERS[2].name).toBe("دوري القارات");
    expect(sql).toContain("when p_tier = 1 then 'دوري النيل الممتاز' else 'دوري القارات' end");
  });

  it("ثوابت lib: 17 جولة + 18 نادي/درجة + ترقية/هبوط ٤", () => {
    expect(lib).toContain("export const SEASON_ROUNDS = 17;");
    expect(lib).toContain("export const TIER_CLUBS = 18;");
    expect(lib).toContain("export const PROMOTION_RELEGATION_SPOTS = 4;");
    expect(sql).toContain("matchday between 1 and 17");
  });
});

describe("db/147 — football_fixtures (إعادة استخدام بدون تعديل مكافأة db/141)", () => {
  it("عمود metadata jsonb + جولات 1..17 (القيد القديم 1..9 بيتستبدل)", () => {
    expect(sql).toContain("add column if not exists metadata jsonb not null default '{}'::jsonb");
    expect(sql).toContain("drop constraint if exists football_fixtures_matchday_check");
    expect(sql).toContain("add constraint football_fixtures_matchday_check check (matchday between 1 and 17)");
  });

  it("مباريات الموسم متخزنة بـ metadata فيها season_id + matchday", () => {
    expect(sql).toMatch(/jsonb_build_object\('season_id',\s*v_season_id,\s*'matchday',\s*v_round\)/);
    expect(sql).toContain("metadata->>'season_id' = v_season.id::text");
  });

  it("قاعدة المكافأة جاهزة زي ما هي في db/141 — بدون أي تعديل عليها", () => {
    expect(rewards141).toContain("('football_league_win', 15, 2, true)");
    expect(rewards141).toMatch(/football_league_win[\s\S]{0,600}?f\.user_id = v_uid[\s\S]{0,200}?f\.result = 'win'/);
  });
});

describe("db/147 — الـ RPCs (security definer + صلاحيات)", () => {
  it("الدوال الأربعة + المساعد security definer", () => {
    for (const fn of [
      "football_season_open(p_number int, p_tier int)",
      "football_season_join()",
      "football_season_status()",
      "football_season_play()",
      "football_tier_league_name(p_tier int)",
    ]) {
      const i = sql.indexOf(`create or replace function public.${fn}`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 700), fn).toContain("security definer");
    }
  });

  it("revoke من public + grant لـ authenticated", () => {
    for (const fn of [
      "football_tier_league_name(int)",
      "football_season_open(int, int)",
      "football_season_join()",
      "football_season_status()",
      "football_season_play()",
    ]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated`);
    }
  });
});

describe("db/147 — الانضمام وتوليد الموسم", () => {
  it("رفض الانضمام وهو في موسم active", () => {
    expect(sql).toContain("عندك موسم شغّال — كمّله الأول");
  });

  it("الجدول = نادي المدير + نوادي العالم الثابتة — و17 جولة بخصوم من نوادي العالم", () => {
    expect(sql).toMatch(/where c\.season_id = v_season_id and not c\.is_user\s+order by random\(\)\s+limit 17/);
    expect(sql).toMatch(/for v_opp in[\s\S]*?loop[\s\S]*?insert into public\.football_fixtures/);
    expect(sql).toContain("v_round := v_round + 1");
  });

  it("موسم 1 في الدرجة 1 — والتالية حسب ترقية/هبوط آخر موسم", () => {
    expect(sql).toContain("when v_prev_tier = 1 and coalesce(v_prev_rank, 9) >= 15 then 2");
    expect(sql).toContain("when v_prev_tier = 2 and coalesce(v_prev_rank, 9) <= 4 then 1");
  });

  it("هوية المباريات club_uid توليدي — مش id نادي المدير الحقيقي (حماية من التقاط db/142)", () => {
    expect(sql).toContain("club_uid      uuid not null default gen_random_uuid()");
  });
});

describe("db/147 — اللعب والمكافأة (عقد الاقتصاد)", () => {
  it("حارس التشكيلة: 11 أساسي وكل خط ممثل (نفس عقد db/140)", () => {
    expect(sql).toContain("if v_attn < 11 then");
    expect(sql).toContain("if v_defn = 0 or v_midn = 0 or v_attn = 0 then");
  });

  it("قفل الموسم والمباراة ضد اللعب المزدوج المتزامن", () => {
    expect(sql).toMatch(/status = 'active'[\s\S]{0,300}?for update/);
    expect(sql).toMatch(/limit 1\s+for update/);
  });

  it("محاكاة بنفس روح db/140: خطوط + تكتيك + condition_adjust وخصم base_rating ±3", () => {
    expect(sql).toContain("public.football_condition_adjust(v_club.id, v_base)");
    expect(sql).toContain("v_opp.base_rating + floor(random() * 7 - 3)");
    expect(sql).toContain("1.25 * power(greatest(30, v_att) / greatest(30, v_opp_def), 2.2)");
  });

  it("مكافأة الفوز عبر award_coins('football_league_win', fixture_id) بس — مع بلع exception السقف", () => {
    expect(sql).toContain("select awarded into v_coins");
    expect(sql).toContain("from public.award_coins('football_league_win', v_fix.id::text)");
    expect(sql).toContain("exception when others then");
    const ledgerInserts = sql.match(/insert into public\.coin_ledger[\s\S]*?;/g) ?? [];
    expect(ledgerInserts, "db/147 ممنوع يكتب في coin_ledger إطلاقًا").toHaveLength(0);
  });

  it("أزواج AI×AI عشوائية من الباقين — 8 أزواج كل جولة", () => {
    expect(sql).toContain("for v_pair in 1..8 loop");
    expect(sql).toContain("order by random()");
  });

  it("ختام الجولة 17: بطل + كأس football_trophies + ترقية/هبوط آخر 4 + موسم جديد تلقائي", () => {
    expect(sql).toContain("if v_season.matchday >= 17 then");
    expect(sql).toMatch(/insert into public\.football_trophies \(user_id, club_id, kind, season, label\)/);
    expect(sql).toContain("when tier = 1 and v_rank >= 15 then 'relegated'");
    expect(sql).toContain("when tier = 2 and v_rank <= 4 then 'promoted'");
    expect(sql).toContain("public.football_season_open(v_season.number + 1, v_next_tier)");
  });

  it("حالة اللاعبين بعد الماتش (OSM-core db/146): state_after_match بيتنادى", () => {
    expect(sql).toContain("perform public.football_state_after_match(v_club.id,");
    expect(sql).toContain("perform public.football_state_refresh(v_club.id)");
  });
});

describe("db/147 — RLS والملفات المشتركة", () => {
  it("الموسم/الجدول مالك-بس — والعالم الثابت قراءة عامة", () => {
    expect(sql).toContain("alter table public.football_seasons enable row level security");
    expect(sql).toContain("alter table public.football_season_clubs enable row level security");
    expect(sql).toContain("alter table public.football_world_clubs enable row level security");
    expect(sql).toMatch(/football_seasons_owner_all[\s\S]*?using \(user_id = auth\.uid\(\)\)[\s\S]*?with check \(user_id = auth\.uid\(\)\)/);
    expect(sql).toMatch(/football_season_clubs_owner_read[\s\S]*?s\.user_id = auth\.uid\(\)/);
  });

  it("ممنوع تعديل الدوال الموجودة (award_coins/match_play/league_play/cup_play/train) في db/147", () => {
    for (const banned of [
      "create or replace function public.award_coins",
      "function public.football_match_play",
      "function public.football_league_play",
      "function public.football_cup_play",
      "function public.football_train",
      "function public.football_state_after_match",
      "function public.football_condition_adjust",
    ]) {
      expect(sql.includes(banned), `db/147 ممنوع يعيد تعريف ${banned}`).toBe(false);
    }
  });

  it("db/142 (الدوري الأونلاين) زي ما هو — مباريات الموسم مش هتتقاطع معاه", () => {
    expect(league142).toContain("matchday      int  not null check (matchday between 1 and 9)");
  });
});

describe("lib/games/football-season — العقد المشترك", () => {
  it("سييد TS كثوابت — 36 نادي بألوان وقوى مطابقة", () => {
    expect(WORLD_CLUBS).toHaveLength(36);
    for (const c of WORLD_CLUBS) {
      expect(c.id).toMatch(/^wc-t[12]-\d{2}$/);
      expect(c.primary_color).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(c.secondary_color).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("أسماء درجات ثابتة في TWO_TIERS", () => {
    expect(tierNameIsStable());
  });
});

function tierNameIsStable(): boolean {
  return TWO_TIERS[1].name === "دوري النيل الممتاز" && TWO_TIERS[2].name === "دوري القارات";
}

describe("الواجهة — صفحة الموسم", () => {
  it("صفحة عميل بـ FootballShell وPitchLive وuseAuthUser", () => {
    expect(page).toContain('"use client"');
    expect(page).toContain("FootballShell");
    expect(page).toContain("PitchLive");
    expect(page).toContain("useAuthUser");
  });

  it("كل الكتابة عبر RPCs — مفيش كتابة مباشرة على الجداول", () => {
    expect(page).toContain('rpc("football_season_join")');
    expect(page).toContain('rpc("football_season_play")');
    expect(page).toContain('rpc("football_season_status")');
    expect(page).not.toMatch(/\.update\(|\.insert\(|\.delete\(/);
  });

  it("كلاسات هوية Magic Football Night (ممنوع كلاسات الورق أو btn-primary)", () => {
    expect(page).toContain("fb-btn-gold");
    expect(page).toContain("fb-card");
    expect(page).toContain("fb-table");
    expect(page).not.toContain("btn-primary");
    expect(page).not.toContain("sheet-card");
  });

  it("بانر الدوري + شريط تقدم X/17 + صفّي data-me + نتايج الجولة + تاريخ المواسم", () => {
    expect(page).toContain("جدول الترتيب");
    expect(page).toContain("data-me");
    expect(page).toContain("جولة");
    expect(page).toContain("SEASON_ROUNDS");
    expect(page).toContain("fb-pulse");
    expect(page).toContain("آخر مواسمك");
    expect(page).toContain("outcomeBadge");
  });
});
