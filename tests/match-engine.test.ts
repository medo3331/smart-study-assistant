/**
 * عقد Match Engine + المنشآت + التكتيكات ⚔️🏟️ (db/140 — Football Universe
 * Phase 3 جزء ٢ + Phase 4):
 *   - football_tactics_set: قيم مقيدة (mentality/pressing/tempo) على النادي.
 *   - football_facilities: ٦ منشآت × مستويات ٠–٥، سعر base×(level+1)،
 *     والخصم في coin_ledger (spend) — مفيش مصدر كسب جديد.
 *   - football_match_play: محاكاة ٩٠ دقيقة بأحداث، ومكافأة الفوز عبر
 *     award_coins فقط (سقف من coin_source_rules) — مفيش كتابة كوينز يدوية.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "140-match-engine.sql"), "utf8").replace(/\r\n/g, "\n");
const matchPage = readFileSync(join(root, "app", "games", "football", "match", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const stadiumPage = readFileSync(join(root, "app", "games", "football", "stadium", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const clubPage = readFileSync(join(root, "app", "games", "football", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football.ts"), "utf8").replace(/\r\n/g, "\n");

describe("db/140 — التكتيكات", () => {
  it("أعمدة tactics على football_clubs وقيم مقيدة في football_tactics_set", () => {
    expect(sql).toMatch(/alter table public\.football_clubs[\s\S]*?add column if not exists mentality/);
    expect(sql).toContain("p_mentality not in ('defensive','balanced','attacking')");
    expect(sql).toContain("p_pressing not in ('low','medium','high')");
    expect(sql).toContain("p_tempo not in ('slow','medium','fast')");
  });

  it("security definer + revoke/grant", () => {
    const i = sql.indexOf("create or replace function public.football_tactics_set(");
    expect(i).toBeGreaterThan(-1);
    expect(sql.slice(i, i + 600)).toContain("security definer");
    expect(sql).toContain("revoke all on function public.football_tactics_set(text, text, text) from public");
    expect(sql).toContain("grant execute on function public.football_tactics_set(text, text, text) to authenticated");
  });

  it("خيارات الواجهة مطابقة لقيود السيرفر", () => {
    expect(lib).toContain('id: "defensive"');
    expect(lib).toContain('id: "attacking"');
    expect(lib).toContain('id: "high"');
    expect(lib).toContain('id: "fast"');
    expect(matchPage).toContain('rpc("football_tactics_set"');
  });
});

describe("db/140 — المنشآت", () => {
  it("جدول football_facilities: ٦ منشآت بمستويات ٠–٥ و RLS مالك-بس", () => {
    expect(sql).toContain("create table if not exists public.football_facilities");
    expect(sql).toContain("('main_stadium','training_ground','youth_academy',");
    expect(sql).toContain("level between 0 and 5");
    expect(sql).toContain("alter table public.football_facilities enable row level security");
    expect(sql).toMatch(/football_facilities_owner_all[\s\S]*?c\.user_id = auth\.uid\(\)/);
  });

  it("السعر base × (level+1) — السيرفر هو المصدر", () => {
    expect(sql).toContain("v_cost := public.football_facility_base(p_facility) * (v_level + 1)");
    expect(sql).toContain("when 'main_stadium' then 500");
    expect(sql).toContain("when 'vip_stands' then 600");
  });

  it("الخصم في coin_ledger (spend) — مفيش كوينز من غير سجل", () => {
    expect(sql).toContain("'football_facility', -v_cost, 'spend'");
    const i = sql.indexOf("create or replace function public.football_facility_upgrade(");
    expect(sql.slice(i, i + 3000)).not.toContain("award_coins(");
  });

  it("الواجهة: كل الكتابة عبر RPC وأسعار العرض من نفس المعادلة", () => {
    expect(stadiumPage).toContain('rpc("football_facility_upgrade"');
    expect(stadiumPage).not.toMatch(/\.update\(|\.insert\(|\.delete\(/);
    expect(lib).toContain("return FACILITY_BASE[f] * (level + 1);");
    expect(lib).toContain("main_stadium: 500");
    expect(lib).toContain("vip_stands: 600");
  });
});

describe("db/140 — محرك المباريات", () => {
  it("football_matches بـ RLS مالك-بس", () => {
    expect(sql).toContain("create table if not exists public.football_matches");
    expect(sql).toContain('create policy "football_matches_owner_all"');
    expect(sql).toContain("using (auth.uid() = user_id)");
  });

  it("محاكاة ٩٠ دقيقة بأحداث مرتبة + صافرة النهاية", () => {
    expect(sql).toContain("for v_minute in 1..90 loop");
    expect(sql).toContain("'minute', 90, 'type', 'fulltime'");
  });

  it("football_match_play security definer ومتسحوب من public", () => {
    const i = sql.indexOf("create or replace function public.football_match_play()");
    expect(i).toBeGreaterThan(-1);
    expect(sql.slice(i, i + 600)).toContain("security definer");
    expect(sql).toContain("revoke all on function public.football_match_play() from public");
    expect(sql).toContain("grant execute on function public.football_match_play() to authenticated");
  });

  it("مكافأة الفوز عبر award_coins بس — مفيش كتابة مباشرة في coin_ledger للمكافأة", () => {
    const i = sql.indexOf("create or replace function public.football_match_play()");
    const body = sql.slice(i, sql.indexOf("revoke all on function public.football_match_play()", i));
    expect(body).toContain("from public.award_coins('football_win', v_match::text)");
    expect(body).not.toMatch(/insert into public\.coin_ledger[\s\S]*?'football_win'/);
  });

  it("قاعدة football_win: ١٥ كوين بسقف ٢ فوز/يوم في coin_source_rules", () => {
    expect(sql).toContain("values ('football_win', 15, 2, true)");
    expect(sql).toContain("when 'football_win' then");
    expect(sql).toMatch(/football_win[\s\S]{0,600}?m\.result = 'win'/);
  });

  it("award_coins محدّثة فعليًا بالـ branch — والقيم معايرة في دالة واحدة", () => {
    const i = sql.indexOf("CREATE OR REPLACE FUNCTION public.award_coins");
    expect(i).toBeGreaterThan(-1);
    expect(sql.slice(i, i + 20000)).toContain("when 'football_win' then");
    // مفيش price/amount مشتتين — المصدر الوحيد coin_source_rules
    expect(sql.slice(i, sql.indexOf("$function$;", i))).not.toContain("v_amount := 15");
  });
});

describe("الواجهة — صفحات المباريات والملعب", () => {
  it("Match Center: الكتابة عبر RPCs بس، والأحداث بتتعرض حيًا عبر PitchLive", () => {
    expect(matchPage).toContain('rpc("football_match_play")');
    expect(matchPage).toContain('rpc("football_tactics_set"');
    expect(matchPage).not.toMatch(/\.update\(|\.insert\(|\.delete\(/);
    expect(matchPage).toContain("PitchLive");
    expect(matchPage).toContain("events={last.events}");
  });

  it("Stadium: الترقية عبر RPC والسقف ٥ مستويات", () => {
    expect(stadiumPage).toContain("FACILITY_MAX_LEVEL");
    expect(stadiumPage).toContain('rpc("football_facility_upgrade"');
  });

  it("dashboard النادي فيه كروت المباريات والملعب", () => {
    expect(clubPage).toContain('href="/games/football/match"');
    expect(clubPage).toContain('href="/games/football/stadium"');
    // Match Center مبقاش في COMING_SOON — بقى كارت فعلي بلينك
    const comingSoon = clubPage.slice(clubPage.indexOf("const COMING_SOON"), clubPage.indexOf("];", clubPage.indexOf("const COMING_SOON")));
    expect(comingSoon).not.toContain("Match Center");
  });
});
