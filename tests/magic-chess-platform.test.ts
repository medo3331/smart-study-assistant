/**
 * عقد Magic Chess Platform — Phase 1 (Master Spec) — static:
 *   - AI بـ ٨ مستويات + ٥ شخصيات لعب (+ المتوازن) في lib/games/chess/ai.ts.
 *   - ٨ رقع + ٣ أطقم قطع + إعدادات محفوظة في lib/games/chess/boards.ts.
 *   - أصوات Web Audio بأنواع move/capture/check/win/lose.
 *   - صفحة الشطرنج: منتقي شخصية + إعدادات + أصوات + حفظ المباريات.
 *   - صفحة «مبارياتي» موجودة وتقرأ نفس مفتاح localStorage.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { AI_LEVELS, AI_PERSONALITIES, type Difficulty } from "@/lib/games/chess/ai";
import { BOARD_THEMES, PIECE_SETS, boardThemeById, glyphFor, DEFAULT_SETTINGS } from "@/lib/games/chess/boards";
import { initialGame } from "@/lib/games/chess/engine";

const root = join(__dirname, "..");
const ai = readFileSync(join(root, "lib", "games", "chess", "ai.ts"), "utf8").replace(/\r\n/g, "\n");
const boards = readFileSync(join(root, "lib", "games", "chess", "boards.ts"), "utf8").replace(/\r\n/g, "\n");
const sounds = readFileSync(join(root, "lib", "games", "chess", "sounds.ts"), "utf8").replace(/\r\n/g, "\n");
const chessPage = readFileSync(join(root, "app", "games", "chess", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const boardView = readFileSync(join(root, "app", "games", "chess", "BoardView.tsx"), "utf8").replace(/\r\n/g, "\n");
const historyPage = readFileSync(join(root, "app", "games", "chess", "history", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("Magic Chess AI — ٨ مستويات و٥ شخصيات", () => {
  it("المستويات ١..٨ كلها معرفة بعمق وميزانية وقت", () => {
    for (const d of [1, 2, 3, 4, 5, 6, 7, 8] as Difficulty[]) {
      expect(AI_LEVELS[d].depth).toBeGreaterThan(0);
      expect(AI_LEVELS[d].budget).toBeGreaterThan(0);
      expect(AI_LEVELS[d].label.length).toBeGreaterThan(0);
    }
    expect(AI_LEVELS[8].depth).toBeGreaterThanOrEqual(AI_LEVELS[1].depth);
    expect(AI_LEVELS[1].jitter).toBeGreaterThan(0); // المبتدئ بيلعب بالأخطاء
    expect(AI_LEVELS[8].jitter).toBe(0); // المحترف بدون عشوائية
  });

  it("شخصيات اللعب: متوازن + هجومي/دفاعي/استراتيجي/تكتيكي/عشوائي", () => {
    const ids = AI_PERSONALITIES.map((p) => p.id);
    for (const id of ["default", "aggressive", "defensive", "strategic", "tactical", "random"]) {
      expect(ids).toContain(id);
    }
  });

  it("شخصيات بتأثر على الاختيار — تعديلات لكل شخصية في الكود", () => {
    for (const id of ["aggressive", "defensive", "strategic", "tactical", "random"]) {
      expect(ai).toContain(`case "${id}"`);
    }
    expect(ai).toContain("personalityAdjust");
  });
});

describe("Magic Chess الرقع وأطقم القطع والإعدادات", () => {
  it("٨ رقع، كلها بألوان فاتح/غامق/إطار وأسماء", () => {
    expect(BOARD_THEMES.length).toBeGreaterThanOrEqual(8);
    for (const t of BOARD_THEMES) {
      expect(t.light).toMatch(/^#/);
      expect(t.dark).toMatch(/^#/);
      expect(t.frame).toMatch(/^#/);
      expect(t.name.length).toBeGreaterThan(0);
    }
    // العقد المعروضة في المواصفة
    for (const id of ["wooden", "walnut", "marble", "dark", "neon", "blue", "minimal", "egyptian"]) {
      expect(BOARD_THEMES.some((t) => t.id === id)).toBe(true);
    }
  });

  it("boardThemeById بيرجع افتراضي لأي id غلط", () => {
    expect(boardThemeById("not-exist").id).toBe(BOARD_THEMES[0].id);
  });

  it("٤ أطقم قطع — المينيمال بيرموز مفرغة مختلفة عن الكلاسيك (الفرعوني premium من Phase 6)", () => {
    expect(PIECE_SETS.map((s) => s.id)).toEqual(["classic", "minimal", "neon", "pharaoh"]);
    const g = initialGame();
    const queen = g.board.find((p) => p && p.t === "q")!;
    expect(glyphFor("classic", queen)).not.toBe(glyphFor("minimal", queen));
  });

  it("الإعدادات بتتحفظ في magic-chess-settings بكل الحقول", () => {
    expect(boards).toContain('"magic-chess-settings"');
    expect(DEFAULT_SETTINGS).toMatchObject({ theme: "wooden", pieceSet: "classic", sound: true, showLegal: true, coords: true, flipped: false });
  });
});

describe("Magic Chess الأصوات", () => {
  it("playSound بأنواع move/capture/check/win/lose — Web Audio بدون ملفات", () => {
    expect(sounds).toContain("export type SoundKind");
    for (const kind of ["move", "capture", "check", "win", "lose"]) {
      expect(sounds).toContain(`case "${kind}"`);
    }
    expect(sounds).toContain("AudioContext");
    expect(sounds).not.toContain("new Audio("); // بدون assets
  });
});

describe("صفحة الشطرنج — تكامل Phase 1", () => {
  it("٨ مستويات + منتقي شخصيات + الإعدادات + الأصوات", () => {
    expect(chessPage).toContain("[1, 2, 3, 4, 5, 6, 7, 8] as Difficulty[]");
    expect(chessPage).toContain("AI_PERSONALITIES.map");
    expect(chessPage).toContain("boardThemeById");
    expect(chessPage).toContain("PieceSvg"); // قطع SVG حقيقية — بنمط المنصات العالمية
    expect(chessPage).toContain("playSound");
    expect(chessPage).toContain("updateSettings({ flipped");
  });

  it("حفظ المباراة عند النهاية في magic-chess-history + رابط مبارياتي", () => {
    expect(chessPage).toContain('"magic-chess-history"');
    expect(chessPage).toContain("saveHistory");
    expect(chessPage).toContain('href="/games/chess/history"');
  });

  it("عقد اللعب القديم لسه ثابت — إرسال النتيجة واللوحة الثابتة والالوان", () => {
    expect(chessPage).toContain('supabase.rpc("arcade_submit_score"');
    expect(chessPage).toContain('p_game: "chess"');
    // اللوحة بقت في BoardView المشترك (Phase 3) — والصفحة بتستخدمه
    expect(chessPage).toContain("BoardView");
    expect(boardView).toContain("aspect-square"); // مربعات مربعة متجاوبة
    expect(boardView).toContain("max-w-[512px]");
    // النقلات الممكنة بنمط chess.com: نقطة + حلقة أكل (من غير تلوين المربع كله)
    expect(boardView).toContain("bg-[#3f6212]/45");
    expect(boardView).toContain("ring-[#a04b38]/70");
    expect(boardView).toContain("!bg-[#f2e394]");
    expect(chessPage).toContain("↩️ تراجع");
    expect(chessPage).toContain("ماجِك — مدربك");
  });

  it("BoardView — سلاسة الحركة: زحلقة بالـ WAAPI + أكل pop + أسهم SVG", () => {
    expect(boardView).toContain("el.animate(");
    expect(boardView).toContain("transform: `translate(${slide.dx * 100}%, ${slide.dy * 100}%)`");
    expect(boardView).toContain('transform: "scale(1.35)"');
    expect(boardView).toContain("arrowHead");
    expect(boardView).toContain("<polygon");
    expect(boardView).toContain("viewBox=\"0 0 8 8\"");
  });
});

describe("صفحة مبارياتي", () => {
  it("موجودة وتقرأ نفس مفتاح السجل وفيها مسح", () => {
    expect(historyPage).toContain('"magic-chess-history"');
    expect(historyPage).toContain("clear");
    expect(historyPage).toContain('href="/games/chess"');
  });
});
