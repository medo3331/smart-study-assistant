/**
 * عقد Magic League 🏆 (db/142 — Football Universe Phase 5):
 *   - دوري ١٠ فرق (مديرين + AI) غير متزامن — انضمام يولّد جدول الذهاب (٤٥ مباراة).
 *   - اللعب محاكاة سيرفر — المكافأة الوحيدة فوز عبر award_coins('football_league_win')
 *     (١٥ كوين، سقف ٢/يوم — قاعدة db/141). مفيش أي كتابة كوينز مباشرة.
 *   - RLS: المدير يشوف صفه ومبارياته بس — والترتيب عبر security definer.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "142-league.sql"), "utf8").replace(/\r\n/g, "\n");
const rewards141 = readFileSync(join(root, "db", "141-rewards-pre.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-league.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "league", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/142 — الجداول والصلاحيات", () => {
  it("الجداول الثلاثة موجودة (idempotent: create table if not exists)", () => {
    expect(sql).toContain("create table if not exists public.football_leagues");
    expect(sql).toContain("create table if not exists public.football_league_members");
    expect(sql).toContain("create table if not exists public.football_fixtures");
  });

  it("RLS مفعّل على الثلاثة", () => {
    for (const t of ["football_leagues", "football_league_members", "football_fixtures"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security`);
    }
  });

  it("الميمبرز: unique(league_id, club_id) + صفوف AI بـ user_id null وقوة ٤٠..٩٠", () => {
    expect(sql).toMatch(/football_league_members[\s\S]*?primary key \(league_id, club_id\)/);
    expect(sql).toContain("ai_rating between 40 and 90");
    // النقاط عمود مولّد — مستحيل تنحرف عن النتائج
    expect(sql).toContain("generated always as (won * 3 + drawn) stored");
  });

  it("الـ fixtures: جدول ذهاب (جولات ١..٩) + عمود user_id/result لدليل مكافأة db/141", () => {
    expect(sql).toContain("matchday      int  not null check (matchday between 1 and 9)");
    expect(sql).toMatch(/football_fixtures[\s\S]*?user_id\s+uuid/);
    expect(sql).toMatch(/result\s+text check \(result in \('win','draw','loss'\)\)/);
  });

  it("سياسات RLS: الميمبرز مالك-بس، والـ fixtures لأطراف المباراة، والدوريات للأعضاء", () => {
    expect(sql).toMatch(/football_league_members_owner_read[\s\S]*?using \(auth\.uid\(\) = user_id\)/);
    expect(sql).toMatch(/football_fixtures_side_read[\s\S]*?auth\.uid\(\) = user_id[\s\S]*?or auth\.uid\(\) = home_user_id[\s\S]*?or auth\.uid\(\) = away_user_id/);
    expect(sql).toMatch(/football_leagues_member_read[\s\S]*?using \(exists \(/);
  });
});

describe("db/142 — الـ RPCs (security definer + صلاحيات)", () => {
  it("الدوال الأربعة security definer", () => {
    for (const fn of [
      "football_league_join()",
      "football_league_play()",
      "football_league_standings(p_league_id uuid default null)",
    ]) {
      const i = sql.indexOf(`create or replace function public.${fn}`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 700), fn).toContain("security definer");
    }
  });

  it("revoke من public + grant لـ authenticated", () => {
    expect(sql).toContain("revoke all on function public.football_league_join() from public");
    expect(sql).toContain("revoke all on function public.football_league_play() from public");
    expect(sql).toContain("revoke all on function public.football_league_standings(uuid) from public");
    expect(sql).toContain("grant execute on function public.football_league_join() to authenticated");
    expect(sql).toContain("grant execute on function public.football_league_play() to authenticated");
    expect(sql).toContain("grant execute on function public.football_league_standings(uuid) to authenticated");
  });
});

describe("db/142 — الانضمام وتوليد الجدول", () => {
  it("دوري ١٠ فرق: تعبئة النواقص بفرق AI بـ user_id null", () => {
    expect(sql).toContain("while v_i < 10 loop");
    expect(sql).toMatch(/insert into public\.football_league_members[\s\S]*?gen_random_uuid\(\), null, v_name, v_rating/);
  });

  it("توليد جدول الذهاب بطريقة الدائرة: ٩ جولات × ٥ مباريات", () => {
    expect(sql).toContain("for v_round in 1..9 loop");
    expect(sql).toContain("for v_pair in 1..5 loop");
  });

  it("قفل الدوري ضد سباق الانضمام + إعادة الانضمام بترجع نفس الدوري", () => {
    expect(sql).toContain("for update");
    expect(sql).toContain("'already', true");
  });
});

describe("db/142 — اللعب والمكافأة (عقد الاقتصاد)", () => {
  it("حارس التشكيلة: ١١ أساسي وكل خط ممثّل (نفس عقد db/140)", () => {
    expect(sql).toContain("if v_attn < 11 then");
    expect(sql).toContain("التشكيلة ناقصة");
    expect(sql).toContain("if v_defn = 0 or v_midn = 0 or v_attn = 0 then");
  });

  it("قفل المباراة ضد اللعب المزدوج + رفض مباراة ملعوبة", () => {
    expect(sql).toMatch(/limit 1\s+for update/);
    expect(sql).toContain("مفيش مباراة دوري مستنية");
  });

  it("المكافأة الوحيدة عبر award_coins('football_league_win') — مفيش كتابة ledger مباشرة", () => {
    expect(sql).toContain("select awarded into v_coins");
    expect(sql).toContain("from public.award_coins('football_league_win', v_fixture_id::text)");
    expect(sql).toContain("exception when others then");
    const ledgerInserts = sql.match(/insert into public\.coin_ledger[\s\S]*?;/g) ?? [];
    expect(ledgerInserts, "db/142 ممنوع يكتب في coin_ledger إطلاقًا").toHaveLength(0);
  });

  it("قاعدة المكافأة جاهزة في db/141: ١٥ كوين، سقف ٢/يوم، بدليل فوز مملوك", () => {
    expect(rewards141).toContain("('football_league_win', 15, 2, true)");
    expect(rewards141).toMatch(/football_league_win[\s\S]{0,600}?f\.user_id = v_uid[\s\S]{0,200}?f\.result = 'win'/);
  });

  it("مباريات AI×AI بتتحل مع جولة المدير — الدوري يفضل حي", () => {
    expect(sql).toMatch(/mh\.user_id is null and ma\.user_id is null/);
    expect(sql).toContain("f.matchday = v_matchday");
  });
});

describe("db/142 — الترتيب", () => {
  it("مرتب بالنقاط ثم الفارق ثم له — ويرجع فاضي لمش منضم", () => {
    expect(sql).toContain("order by r.points desc, r.gd desc, r.goals_for desc");
    expect(sql).toMatch(/if v_league_id is null then\s+return;/);
  });

  it("يرجع أسماء الأندية (حقيقية من football_clubs وAI من club_name)", () => {
    expect(sql).toContain("left join public.football_clubs c on c.id = m.club_id");
    expect(sql).toContain("coalesce(nullif(c.name, ''), m.club_name, 'فريق AI')");
  });
});

describe("lib/games/football-league — العقد المشترك", () => {
  it("ثوابت الدوري مطابقة لـ db/142 وdb/141", () => {
    expect(lib).toContain("export const LEAGUE_SIZE = 10;");
    expect(lib).toContain("export const LEAGUE_WIN_COINS = 15;");
    expect(lib).toContain("export const LEAGUE_WIN_DAILY_CAP = 2;");
    expect(lib).toContain("export const LEAGUE_MATCHDAYS = LEAGUE_SIZE - 1;");
  });

  it("أسماء أندية AI العشرة بتطابق قائمة db/142 بالحرف", () => {
    const m = lib.match(/export const AI_CLUB_NAMES = \[([\s\S]*?)\] as const;/);
    expect(m).toBeTruthy();
    const names = (m?.[1].match(/"([^"]+)"/g) ?? []).map((s) => s.slice(1, -1));
    expect(names).toHaveLength(10);
    expect(new Set(names).size).toBe(10);
    for (const n of names) {
      expect(sql, `الاسم ${n} مش في قائمة db/142`).toContain(`'${n}'`);
    }
  });
});

describe("الواجهة — صفحة الدوري", () => {
  it("صفحة عميل بـ PageShell وuseAuthUser", () => {
    expect(page).toContain('"use client"');
    expect(page).toContain("PageShell");
    expect(page).toContain("useAuthUser");
  });

  it("كل الكتابة/القراءة عبر RPCs — مفيش كتابة مباشرة على الجداول", () => {
    expect(page).toContain('rpc("football_league_join")');
    expect(page).toContain('rpc("football_league_play")');
    expect(page).toContain('rpc("football_league_standings")');
    expect(page).not.toMatch(/\.update\(|\.insert\(|\.delete\(/);
  });

  it("كلاسات الواجهة المعتمدة (ممنوع btn-primary أو input)", () => {
    expect(page).toContain("btn btn-marker");
    expect(page).toContain("btn btn-quiet");
    expect(page).toContain("sheet-card");
    expect(page).toContain("tag");
    expect(page).not.toContain("btn-primary");
    expect(page).not.toMatch(/className="[^"]*\binput\b/);
  });

  it("يعرض الترتيب والجولات وسجل الموسم ومكافأة الكوينز", () => {
    expect(page).toContain("جدول الترتيب");
    expect(page).toContain("المباريات القادمة");
    expect(page).toContain("آخر النتائج");
    expect(page).toContain("LEAGUE_WIN_COINS");
    expect(page).toContain("fixturePerspective");
  });
});
