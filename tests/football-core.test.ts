/**
 * عقد Football Core ⚽ (db/137 — Magic Football Universe Phase 1) — static:
 *   - الجداول بـ RLS مالك-بس (النادي/اللاعبين/السوق) وقراءة للتشكيلات.
 *   - FORMATIONS في الواجهة مطابقة لجدول football_formations (مصدر الحقيقة).
 *   - الندرة: نفس الفئات والأسعار بين الواجهة والسيرفر.
 *   - كل الكتابة عبر RPCs — مفيش مصادر كوينز جديدة شغّالة (P1 استهلاك بس).
 *   - البيع نص القيمة، وحماية الفريق (١٤ لاعب / حارسين).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  FORMATIONS, FORMATION_IDS, RARITY_PRICE, RARITY_BAND, FOOTBALL_POSITIONS,
  positionGroup, teamRating, FOOTBALL_SELL_RATE, FOOTBALL_MARKET_SIZE,
  type FootballPlayerRow,
} from "@/lib/games/football";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "137-football-core.sql"), "utf8").replace(/\r\n/g, "\n");
const hubPage = readFileSync(join(root, "app", "games", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

const footballPage = readFileSync(join(root, "app", "games", "football", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const squadPage = readFileSync(join(root, "app", "games", "football", "squad", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const marketPage = readFileSync(join(root, "app", "games", "football", "market", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

/** التشكيلات المزروعة في السيرفر — من جدول football_formations */
function sqlFormations(): Record<string, Array<{ slot: string; position: string }>> {
  const block = sql.slice(sql.indexOf("insert into public.football_formations"));
  const out: Record<string, Array<{ slot: string; position: string }>> = {};
  const re = /\('([^']+)',\s*('(?:[^'\\]|\\.)*'\s*(?:,\s*'[^']*'\s*)*)?\)/g;
  void re;
  const rowRe = /'([\d-]+)',\s*'(\[\{.*?\}\])'/g;
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(block)) !== null) {
    out[m[1]] = JSON.parse(m[2]) as Array<{ slot: string; position: string }>;
  }
  return out;
}

describe("db/137 — الجداول والصلاحيات", () => {
  it("الجداول الأربعة موجودة", () => {
    for (const t of ["football_clubs", "football_players", "football_formations", "football_market"]) {
      expect(sql).toContain(`create table if not exists public.${t}`);
      expect(sql).toContain(`alter table public.${t} enable row level security`);
    }
  });

  it("النادي واحد لكل مستخدم + RLS مالك-بس", () => {
    expect(sql).toContain("user_id        uuid not null unique references public.profiles(id)");
    expect(sql).toContain('using (auth.uid() = user_id)');
  });

  it("لاعبو الفريق بيتقفلوا بملكية النادي (مش أي مستخدم يعدّل أي بطاقة)", () => {
    expect(sql).toMatch(/football_players_owner_all[\s\S]*?football_clubs c\s+where c\.id = football_players\.club_id\s+and c\.user_id = auth\.uid\(\)/);
  });

  it("كل الدوال security definer ومتسحوبة من public ومتمنحة لـ authenticated", () => {
    for (const fn of [
      "football_club_create", "football_squad_save", "football_market_refresh",
      "football_market_buy", "football_market_sell",
    ]) {
      const sig = sql.indexOf(`create or replace function public.${fn}(`);
      expect(sig, fn).toBeGreaterThan(-1);
      const body = sql.slice(sig, sig + 800);
      expect(body, fn).toContain("security definer");
    }
    expect(sql.match(/revoke all on function/g)?.length).toBeGreaterThanOrEqual(9);
    expect(sql.match(/grant execute on function/g)?.length).toBeGreaterThanOrEqual(8);
  });
});

describe("db/137 ↔ lib/games/football.ts — التشكيلات مطابقة", () => {
  const seeded = sqlFormations();

  it("نفس قائمة التشكيلات السبعة", () => {
    expect(FORMATION_IDS.sort()).toEqual(Object.keys(seeded).sort());
  });

  it("نفس slots لكل تشكيل (slot + position + ١١ لاعب)", () => {
    for (const id of FORMATION_IDS) {
      const server = seeded[id] ?? [];
      const client = FORMATIONS[id];
      expect(server.length, id).toBe(11);
      expect(client.length, id).toBe(11);
      expect(client.map((s) => ({ slot: s.slot, position: s.position })), id)
        .toEqual(server);
    }
  });

  it("group المركز متطابق مع football_position_group", () => {
    expect(positionGroup("GK")).toBe("GK");
    for (const p of ["CB", "LB", "RB"]) expect(positionGroup(p)).toBe("DEF");
    for (const p of ["DM", "CM", "AM", "LM", "RM"]) expect(positionGroup(p)).toBe("MID");
    for (const p of ["LW", "RW", "ST"]) expect(positionGroup(p)).toBe("ATT");
    // المراكز اللي السيرفر بيتحقق منها نفسها اللي الواجهة عارفها
    expect(FOOTBALL_POSITIONS.length).toBe(12);
  });
});

describe("db/137 ↔ lib — الندرة والأسعار", () => {
  it("نفس أسعار football_rarity_price", () => {
    expect(sql).toContain("when 'common' then 100");
    expect(sql).toContain("when 'uncommon' then 250");
    expect(sql).toContain("when 'rare' then 500");
    expect(sql).toContain("when 'epic' then 1000");
    expect(sql).toContain("when 'legendary' then 2500");
    expect(sql).toContain("when 'mythic' then 6000");
    expect(Object.values(RARITY_PRICE)).toEqual([100, 250, 500, 1000, 2500, 6000]);
  });

  it("نفس فئات football_rarity_band", () => {
    for (const [r, [lo, hi]] of Object.entries(RARITY_BAND)) {
      expect(sql).toContain(`when '${r}' then array[${lo}, ${hi}]`);
    }
  });

  it("مفيش مصدر كوينز جديد شغّال في P1 — الخصم/الاسترداد مباشر في السجل", () => {
    // الشرا والبيع مبالغ متغيرة — نفس استثناء الاسترداد في db/113
    expect(sql).toContain("'football_buy'");
    expect(sql).toContain("'football_sell'");
    expect(sql).not.toContain("award_coins(");
  });
});

describe("db/137 — قواعد اللعبة", () => {
  it("البيع نص القيمة + حماية ١٤ لاعبًا و٢ حراس", () => {
    expect(sql).toContain("round(v_p.value / 2.0)::int");
    expect(sql).toContain("v_total <= 14");
    expect(sql).toContain("v_gks <= 2");
    expect(FOOTBALL_SELL_RATE).toBe(0.5);
  });

  it("السوق ١٢ قائمة بصلاحية ٣٠ دقيقة", () => {
    expect(sql).toContain("v_need := 12 - v_fresh");
    expect(sql).toContain("interval '30 minutes'");
    expect(FOOTBALL_MARKET_SIZE).toBe(12);
  });

  it("التشكيلة الأساسية ١١ لاعب بدون تكرار + توافق المجموعة", () => {
    expect(sql).toContain("v_count <> 11");
    expect(sql).toContain("v_pid = any(v_seen)");
    expect(sql).toContain("public.football_position_group(p.position)\n             = public.football_position_group(v_pos)");
  });

  it("قفل المحفظة ضد الشرا المزدوج (نفس نمط db/shop.sql)", () => {
    expect(sql).toContain("perform 1 from public.coin_wallets where user_id = v_uid for update");
    expect(sql).toContain("from public.coin_ledger where user_id = v_uid;");
  });
});

describe("الواجهة — الصفحات والربط", () => {
  it("كارت Magic Football في الـ Hub بقى فعلي", () => {
    expect(hubPage).toContain('href="/games/football"');
    expect(hubPage).toContain("Magic Football");
  });

  it("كل الكتابة عبر RPCs — الواجهة ماتبعتش قيم محسوبة", () => {
    for (const page of [footballPage, squadPage, marketPage]) {
      expect(page).not.toMatch(/\.update\(|\.insert\(|\.delete\(/);
    }
    expect(footballPage).toContain('rpc("football_club_create"');
    expect(squadPage).toContain('rpc("football_squad_save"');
    expect(squadPage).toContain('rpc("football_market_sell"');
    expect(marketPage).toContain('rpc("football_market_refresh"');
    // db/151: الشرا بقى بالجنيه المصري — football_market_buy (كوينز) اتقفل
    expect(marketPage).toContain('rpc("football_market_buy_cash"');
  });
});

describe("teamRating — متوسط الأساسيين", () => {
  const mk = (overall: number, slot: string | null): FootballPlayerRow => ({
    id: slot ?? overall + "-" + Math.random(), club_id: "c", name: "p" + overall,
    position: "CM", age: 24, foot: "right", rarity: "common", overall,
    attrs: {}, potential: overall, value: 100, salary: 2, squad_slot: slot,
  });

  it("بيحسب الـ XI بس مش الاحتياطي", () => {
    const players = [mk(90, "cm1"), mk(50, "cm2"), mk(70, null)];
    expect(teamRating(players)).toBe(70);
  });

  it("فريق فاضي = صفر", () => {
    expect(teamRating([])).toBe(0);
  });

  it("لو مفيش أساسيين — متوسط الكل", () => {
    expect(teamRating([mk(80, null), mk(60, null)])).toBe(70);
  });
});
