/**
 * عقد الماتش السريع ⚡ (db/154 — Quick Match):
 *   - football_quick_play: security definer + revoke من anon/public
 *     + grant لـ authenticated بس.
 *   - سقف ٦ ماتشات سريعة/يوم — عدّاد من football_matches (يوم القاهرة).
 *   - 🔒 ممنوع أي كتابة مباشرة في coin_ledger / football_cash_ledger —
 *     الكوينز عبر award_coins بس والجنيه عبر football_cash_earn بس.
 *   - قايمة أندية AI مطابقة SQL↔lib (الأسماء والإيموجي والألوان).
 *   - الواجهة RPC-only: الزر بينادي football_quick_play ومفيش قراءة
 *     أو كتابة مباشرة لأي جدول للماتش السريع.
 *   - نفس محرك الماتش: جمل السكورر و state_after_match و state_refresh.
 *
 * ⚠️ الجنيه عملة داخل اللعبة — مش فلوس حقيقية ولا شرا بالفلوس.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "154-quick.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-quick.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "match", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

/** قايمة الأندية اللي المفروض تكون متطابقة في SQL والـ lib */
const AI_CLUBS = [
  { name: "Red Wolves", emoji: "🐺", color: "#ef4444" },
  { name: "Thunder United", emoji: "⚡", color: "#f59e0b" },
  { name: "Cairo Eagles", emoji: "🦅", color: "#10b981" },
  { name: "Neon City", emoji: "🌃", color: "#22d3ee" },
  { name: "Shadow Wolves", emoji: "🌑", color: "#6b7280" },
  { name: "Royal Magic", emoji: "👑", color: "#a855f7" },
  { name: "Pharaoh FC", emoji: "🏺", color: "#eab308" },
  { name: "Cyber United", emoji: "🤖", color: "#3b82f6" },
  { name: "Blue Titans", emoji: "🔵", color: "#2563eb" },
  { name: "Legends FC", emoji: "🏆", color: "#f97316" },
];

describe("db/154 — football_quick_play: الأمان", () => {
  it("الدالة موجودة security definer", () => {
    expect(sql).toContain("create or replace function public.football_quick_play()");
    expect(sql).toMatch(/create or replace function public\.football_quick_play\(\)\s*\nreturns jsonb\s*\nlanguage plpgsql\s*\nsecurity definer\s*\nset search_path = public, pg_catalog/);
  });

  it("revoke من public و anon و authenticated + grant لـ authenticated بس", () => {
    expect(sql).toContain("revoke all on function public.football_quick_play() from public;");
    expect(sql).toContain("revoke all on function public.football_quick_play() from anon;");
    expect(sql).toContain("revoke all on function public.football_quick_play() from authenticated;");
    expect(sql).toContain("grant execute on function public.football_quick_play() to authenticated;");
    // مفيش grant تاني لأي دور تاني
    expect(sql.match(/grant execute on function public\.football_quick_play\(\)/g)?.length).toBe(1);
  });

  it("حارس الزائر: anonymous مرفوض زي كل RPCs كرة القدم", () => {
    expect(sql).toContain("football_quick_play: الزائر مايلعبش — سجّل حساب");
  });

  it("🔒 ممنوع أي كتابة مباشرة في coin_ledger / football_cash_ledger", () => {
    expect(sql).not.toMatch(/insert\s+into\s+public\.coin_ledger/);
    expect(sql).not.toMatch(/insert\s+into\s+public\.football_cash_ledger/);
    expect(sql).not.toMatch(/update\s+public\.coin_ledger/);
    expect(sql).not.toMatch(/delete\s+from\s+public\.coin_ledger/);
    // الكوينز عبر award_coins('football_win', match_id) بس
    expect(sql).toContain("public.award_coins('football_win', v_match::text)");
    // الجنيه عبر football_cash_earn بس — تذاكر + جايزة فوز
    expect(sql).toContain("public.football_cash_earn('football_tickets'");
    expect(sql).toContain("public.football_cash_earn('football_match_cash'");
    expect(sql.match(/public\.football_cash_earn\(/g)?.length).toBe(2);
  });

  it("الجدول مش بيتعدل — مفيش alter/add column على football_matches", () => {
    expect(sql).not.toMatch(/alter\s+table\s+public\.football_matches/);
    expect(sql).not.toMatch(/create\s+table/);
    // الماتش بيتسجل في football_matches زي محرك db/140
    expect(sql).toContain("insert into public.football_matches");
  });
});

describe("db/154 — سقف ٦ ماتشات سريعة/يوم", () => {
  it("السقف ٦ مطبّق في SQL", () => {
    expect(sql).toContain("v_quick_cap   int := 6;");
    expect(sql).toMatch(/if v_quick_today >= v_quick_cap then/);
    expect(sql).toContain("football_quick_play: السقف اليومي خلص");
  });

  it("العدّاد من football_matches لصاحب النادي — يوم القاهرة", () => {
    expect(sql).toMatch(/select count\(\*\) into v_quick_today\s*\n\s*from public\.football_matches\s*\n\s*where user_id = v_uid/);
    expect(sql).toContain("public.cairo_day()::timestamp at time zone 'Africa/Cairo'");
  });

  it("الثوابت في الـ lib مطابقة: سقف ٦", () => {
    expect(lib).toContain("export const QUICK_MATCH_DAILY_CAP = 6;");
    expect(lib).toMatch(/QUICK_OPP_RATING_MIN = 42/);
    expect(lib).toMatch(/QUICK_OPP_RATING_MAX = 88/);
    expect(lib).toMatch(/QUICK_OPP_RATING_SPREAD = 6/);
  });
});

describe("db/154 — الخصم AI المولّد", () => {
  it("قايمة الأندية مطابقة SQL↔lib — الأسماء", () => {
    // الأسماء في مصفوفة SQL
    expect(sql).toMatch(/v_opp_names\s+text\[\] := array\['Red Wolves','Thunder United','Cairo Eagles','Neon City','Shadow Wolves','Royal Magic','Pharaoh FC','Cyber United','Blue Titans','Legends FC'\];/);
    for (const c of AI_CLUBS) {
      expect(lib).toContain(`name: "${c.name}"`);
    }
    // نفس العدد: ١٠ أندية
    expect(AI_CLUBS.length).toBe(10);
    expect(lib.match(/name: "/g)?.length).toBe(10);
  });

  it("قايمة الإيموجي والألوان مطابقة SQL↔lib وبنفس الترتيب", () => {
    expect(sql).toMatch(/v_opp_emojis\s+text\[\] := array\['🐺','⚡','🦅','🌃','🌑','👑','🏺','🤖','🔵','🏆'\];/);
    expect(sql).toMatch(/v_opp_colors\s+text\[\] := array\['#ef4444','#f59e0b','#10b981','#22d3ee','#6b7280','#a855f7','#eab308','#3b82f6','#2563eb','#f97316'\];/);
    for (const c of AI_CLUBS) {
      expect(lib).toContain(`emoji: "${c.emoji}"`);
      expect(lib).toContain(`color: "${c.color}"`);
    }
    // نفس الترتيب: اسم النادي في الـ lib ملازم إيموجيه ولونه
    const libBlocks = lib.match(/\{ name: "[^"]+", emoji: "[^"]+", color: "[^"]+" \}/g) ?? [];
    const parsed = libBlocks.map((b) => {
      const m = b.match(/name: "([^"]+)", emoji: "([^"]+)", color: "([^"]+)"/)!;
      return { name: m[1], emoji: m[2], color: m[3] };
    });
    expect(parsed.map((b) => b.name)).toEqual(AI_CLUBS.map((c) => c.name));
    expect(parsed.map((b) => b.emoji)).toEqual(AI_CLUBS.map((c) => c.emoji));
    expect(parsed.map((b) => b.color)).toEqual(AI_CLUBS.map((c) => c.color));
  });

  it("قوة الخصم محصورة ٤٢–٨٨ و ±٦ من قوة فريقك", () => {
    expect(sql).toMatch(/v_opp_rating := least\(88, greatest\(42, v_base \+ floor\(random\(\) \* 13 - 6\)::int\)\);/);
  });
});

describe("db/154 — نفس محرك الماتش والحالة والجوائز", () => {
  it("نفس جمل السكورر (٩٠ دقيقة + صافرة النهاية)", () => {
    expect(sql).toContain("'⚽ جول! ' || coalesce(v_scorer, 'لاعب') || ' يسجّل لـ ' || v_club.name");
    expect(sql).toContain("'text', '😔 جول لـ ' || v_opp_name");
    expect(sql).toContain("'text', '🟨 كارت أصفر'");
    expect(sql).toContain("'text', '🚑 إصابة لاعب — المركز الطبي بيتعامل معاها'");
    expect(sql).toContain("'text', '📢 صافرة النهاية'");
    expect(sql).toContain("for v_minute in 1..90 loop");
  });

  it("حالة الفريق: state_refresh قبل + condition_adjust + state_after_match بعد", () => {
    expect(sql).toContain("perform public.football_state_refresh(v_club.id);");
    expect(sql).toContain("public.football_condition_adjust(v_club.id, v_base)::int");
    expect(sql).toMatch(/perform public\.football_state_after_match\(v_club\.id,/);
  });

  it("جواز الجنيه بنفس معادلة db/151: تذاكر × ١٥٠ + جايزة min(٥م، ٢م + (الخصم−٤٥)×١٠٠ألف)", () => {
    expect(sql).toContain("public.football_stadium_capacity(");
    expect(sql).toContain("::bigint * 150");
    expect(sql).toContain("least(5000000, 2000000 + greatest(0, v_opp_rating - 45) * 100000)");
  });

  it("بلع exception على الجنيه والكوينز — الماتش مبيتعطلش", () => {
    expect(sql.match(/exception when others then/g)?.length).toBe(3);
  });

  it("الريسبونس فيه الخصم المولّد + الجنيه + عدّاد السقف", () => {
    for (const key of ["'match_id', v_match", "'opponent', v_opp_name", "'opp_emoji', v_opp_emoji",
      "'opp_color', v_opp_color", "'coins', v_coins, 'cash', v_cash",
      "'quick_played_today', v_quick_today + 1", "'quick_remaining', v_quick_cap - (v_quick_today + 1)"]) {
      expect(sql).toContain(key);
    }
  });
});

describe("db/154 — الواجهة RPC-only", () => {
  it("الزر ⚡ بينادي football_quick_play عبر rpc بس", () => {
    expect(page).toContain('supabase.rpc("football_quick_play")');
    // مفيش أي وصول مباشر لجدول خاص بالماتش السريع من الصفحة
    expect(page).not.toMatch(/\.from\(["']football_quick/);
  });

  it("زر الماتش السريع بارز fb-btn-gold بجانب زر الماتش العادي", () => {
    expect(page).toContain("⚡ ماتش سريع");
    expect(page).not.toMatch(/⚡ ماتش سريع[^"]*"[^>]*class="(?!fb-btn-gold|fb-btn )/);
    // الزرين جنب بعض في نفس الـ container
    expect(page).toMatch(/onClick=\{playQuick\}[^>]*className="fb-btn fb-btn-gold/);
  });

  it("المنطق الحالي محفوظ — الماتش العادي شغال زي ما هو", () => {
    expect(page).toContain('supabase.rpc("football_match_play")');
    expect(page).toContain("⚽ انزل الملعب");
    expect(page).toContain("⚽ الماتش بيلعب…");
    expect(page).toContain("فوز! 🏆 +");
    expect(page).toContain('supabase.rpc("football_tactics_set"');
    // PitchLive لسه هو العرض الحي للماتشين
    expect(page).toContain("<PitchLive");
  });

  it("عرض الكوينز والجنيه بعد ماتش سريع", () => {
    expect(page).toContain("quick.coins");
    expect(page).toContain("quick.cash");
    expect(page).toContain("quick.quick_remaining");
    expect(page).toContain("quick.opp_emoji");
  });
});

describe("lib/games/football-quick.ts — الأنواع", () => {
  it("QuickMatchResultRow بيطابق الريسبونس", () => {
    for (const field of ["match_id", "opponent", "opp_emoji", "opp_color", "my_goals", "opp_goals",
      "result", "team_rating", "opp_rating", "events", "coins", "cash", "quick_played_today", "quick_remaining"]) {
      expect(lib).toContain(field);
    }
    expect(lib).toContain('import type { MatchEvent } from "./football"');
  });
});
