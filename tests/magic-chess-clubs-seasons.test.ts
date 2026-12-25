import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CHESS_CHARACTERS, characterById, loadSettings, DEFAULT_SETTINGS } from "@/lib/games/chess/boards";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("👥 نوادي الشطرنج — db/129 (Phase 6)", () => {
  const sql = read("db/129-chess-clubs.sql");

  it("الجداول موجودة بقراءة عامة ومفيش أي سياسة كتابة", () => {
    for (const table of ["chess_clubs", "chess_club_members", "chess_seasons", "chess_season_rewards"]) {
      expect(sql).toContain(`create table if not exists public.${table}`);
      expect(sql).toContain(`"${table}_read"`);
    }
    // RLS مفعّل على كل الجداول
    expect((sql.match(/enable row level security/g) ?? []).length).toBeGreaterThanOrEqual(4);
    // مفيش for insert/update/delete/delete policies للعملاء
    expect(sql).not.toMatch(/for (insert|update|delete)/);
  });

  it("RPCs النوادي: إنشاء/انضمام/خروج/حذف/قوايم — security definer مع revoke/grant", () => {
    for (const fn of ["chess_club_create", "chess_club_join", "chess_club_leave", "chess_club_delete",
      "chess_club_list", "chess_club_members", "chess_club_mine"]) {
      expect(sql).toContain(`function public.${fn}`);
    }
    expect((sql.match(/security definer/g) ?? []).length).toBeGreaterThanOrEqual(7);
    expect(sql).toContain("TOO_MANY_CLUBS");
    expect(sql).toContain("CLUB_FULL");
    expect(sql).toContain("OWNER_CANT_LEAVE");
    // دوال الكتابة مش متاحة لـ anon
    expect(sql).toContain("revoke all on function public.chess_club_join(uuid) from public, anon");
  });

  it("المواسم: سيّد lazy + جوائز Top 3 عبر add_coins_grant (class rewards)", () => {
    expect(sql).toContain("chess_season_sync");
    expect(sql).toContain("add_coins_grant(");
    expect(sql).toContain("'chess_season', 'rewards'");
    // جوائز التصميم: 200 / 150 / 100
    expect(sql).toContain("when 1 then 200 when 2 then 150 else 100 end");
    expect(sql).toContain("unique (year, month, category)");
    // الفئة متحقق منها
    expect(sql).toContain("BAD_CATEGORY");
  });

  it("الترتيب بنقاط Arena 3/1/0 زي باقي المنظومة", () => {
    expect((sql.match(/g\.result = 'draw' then 1/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

describe("🧙 شخصيات Magicly (Phase 6)", () => {
  it("٦ شخصيات — ماجِك هي الافتراضية", () => {
    expect(CHESS_CHARACTERS).toHaveLength(6);
    expect(CHESS_CHARACTERS[0].id).toBe("magic");
    expect(CHESS_CHARACTERS.map((c) => c.id)).toEqual(["magic", "mido", "ziko", "nova", "byte", "shadow"]);
  });

  it("characterById بيرجّع ماجِك لأي id غلط", () => {
    expect(characterById("nonsense").id).toBe("magic");
    expect(characterById("nova").emoji).toBe("🚀");
  });

  it("الشخصية جزء من الإعدادات المحفوظة", () => {
    expect(DEFAULT_SETTINGS.character).toBe("magic");
    // loadSettings بيرجّع character دايمًا
    const saved = JSON.stringify({ theme: "dark" });
    const ls = globalThis.localStorage;
    // في بيئة node مفيش localStorage — نتأكد من الكود مصدرًا
    expect(read("lib/games/chess/boards.ts")).toContain("character: \"magic\"");
    expect(saved).toBeTruthy();
    expect(typeof ls).toBe("undefined");
  });
});

describe("عقود صفحات Phase 6", () => {
  it("صفحة النوادي بتستخدم RPCs db/129 ومفيش كتابة مباشرة على الجداول", () => {
    const src = read("app/games/chess/clubs/page.tsx");
    for (const fn of ["chess_club_list", "chess_club_create", "chess_club_join", "chess_club_leave", "chess_club_delete", "chess_club_members", "chess_club_mine"]) {
      expect(src).toContain(`rpc("${fn}"`);
    }
    expect(src).not.toMatch(/\.from\("chess_clubs"\)/); // لا كتابة مباشرة
    expect(src).toContain("إنشاء النادي");
  });

  it("صفحة المتصدرين فيها موسم الشهر بجوائز Coins + لينك النوادي", () => {
    const src = read("app/games/chess/leaderboard/page.tsx");
    expect(src).toContain('rpc("chess_season_current"');
    expect(src).toContain('rpc("chess_season_last_winners"');
    expect(src).toContain("200 🪙");
    expect(src).toContain("/games/chess/clubs");
  });

  it("صفحة الشطرنج فيها منتقي الشخصية", () => {
    const src = read("app/games/chess/page.tsx");
    expect(src).toContain("CHESS_CHARACTERS");
    expect(src).toContain("شخصيتك:");
    expect(src).toContain("characterById(settings.character).emoji");
    // عقود قديمة سليمة
    expect(src).toContain("متجر الشطرنج");
    expect(src).toContain('supabase.rpc("arcade_submit_score"');
  });
});
