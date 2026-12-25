/**
 * عقد Magic Penalty 🎯 (db/138 — Football Universe Phase 2):
 *   - game_profiles بيقبل 'football_penalty' (نفس ميكانيكا db/124 كلها:
 *     XP سيرفر-محسوب، أول فوز/يوم ٥ كوين، إنجازات، ترتيب).
 *   - lib/games/arcade.ts فيها اللعبة الجديدة.
 *   - اللعبة بتسجل عبر arcade_submit_score مرة واحدة — ماتبعتش XP خالص.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { ARCADE_GAMES } from "@/lib/games/arcade";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "138-magic-penalty.sql"), "utf8").replace(/\r\n/g, "\n");
const arcade = readFileSync(join(root, "lib", "games", "arcade.ts"), "utf8").replace(/\r\n/g, "\n");
const game = readFileSync(join(root, "app", "games", "football", "penalty", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const clubPage = readFileSync(join(root, "app", "games", "football", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/138 — توسيع قيد الألعاب", () => {
  it("القيد بيشمل football_penalty", () => {
    expect(sql).toContain("drop constraint if exists game_profiles_game_chk");
    expect(sql).toMatch(/add constraint game_profiles_game_chk[\s\S]*?'football_penalty'/);
  });

  it("مفيش جداول جديدة — اللعبة مهارية محلية بتستخدم game_profiles", () => {
    expect(sql).not.toContain("create table");
  });

  it("lib/games/arcade.ts فيها football_penalty", () => {
    expect(ARCADE_GAMES).toContain("football_penalty");
    expect(arcade).toContain('football_penalty: "Magic Penalty ⚽"');
  });
});

describe("اللعبة — العقد مع السيرفر", () => {
  it("بتسجل عبر arcade_submit_score بلعبة football_penalty — ماتبعتش XP", () => {
    expect(game).toContain('rpc("arcade_submit_score"');
    expect(game).toContain('p_game: "football_penalty"');
    expect(game).toMatch(/p_score: score, p_won: won/);
    // التوقيع مافيهوش باراميتر xp — الواجهة مابتديش XP
    expect(game).not.toMatch(/p_xp/);
  });

  it("تسجيل مرة واحدة بس (submitted ref)", () => {
    expect(game).toContain("submitted.current = true");
    expect(game).toContain("if (submitted.current) return;");
  });

  it("الأوضاع الأربعة موجودة", () => {
    for (const m of ["shootout", "sudden", "keeper", "daily"]) {
      expect(game).toContain(`"${m}"`);
    }
  });

  it("فيزياء بخطوة زمنية ثابتة (نفس عقد Magicly Run)", () => {
    expect(game).toContain("STEP_MS = 1000 / 60");
    expect(game).toContain("requestAnimationFrame");
  });

  it("كارت اللعبة فعلي في dashboard النادي", () => {
    expect(clubPage).toContain('href="/games/football/penalty"');
    // وبقّت مش في «قريب»
    expect(clubPage).not.toContain('"Magic Penalty", desc');
  });
});
