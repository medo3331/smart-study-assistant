import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 🔧 regression — chess_room_create: column reference "code" is ambiguous.
 *
 * RETURNS TABLE في plpgsql بيعمل متغيرات output بنفس أسماء الأعمدة —
 * فأي استعلام داخلي بيقول `where code = ...` بيرمي 42702 وبيبوّظ إنشاء
 * الغرف الخاصة. الفيكس (db/130): تأهيل العمود باسم الجدول (cr.code).
 */
const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("db/130 — فيكس الغموض في chess_room_create", () => {
  it("الفيكس بيأهل عمود code باسم الجدول", () => {
    const fix = read("db/130-chess-room-fix.sql");
    expect(fix).toContain("cr.code = new_code");
    // الصيغة الغامضة مش موجودة في كود فعلي (فحص الاستعلام نفسه مش الكومنت)
    expect(fix).not.toMatch(/from public\.chess_rooms where code/);
    expect(fix).toContain("create or replace function public.chess_room_create");
    // نفس التوقيع والصلاحيات
    expect(fix).toContain("returns table (room_id uuid, code text)");
    expect(fix).toContain("grant execute on function public.chess_room_create(text, int, int, boolean, uuid) to authenticated");
    expect(fix).toContain("revoke all on function public.chess_room_create(text, int, int, boolean, uuid) from public, anon");
  });

  it("مفيش صيغة غامضة في النسخ الحية (db/130 + db/129) — db/126 الأصلية موثّقة كمُستبدلة", () => {
    // db/126 الأصلية فيها الغموض لكن db/130 عرّفها تاني — الفحص على الحية بس
    for (const file of ["db/130-chess-room-fix.sql", "db/129-chess-clubs.sql", "db/125-chess-online.sql"]) {
      const src = read(file);
      const blocks = src.split("create or replace function").slice(1);
      for (const block of blocks) {
        if (!block.includes("language plpgsql")) continue;
        expect(
          block,
          `${file}: استعلام غامض على عمود code جوه plpgsql`,
        ).not.toMatch(/from\s+public\.chess_rooms\s+where\s+code\b/);
        expect(
          block,
          `${file}: صيغة where code = new_code الغامضة`,
        ).not.toMatch(/where\s+code\s*=\s*new_code/);
      }
    }
    // والنسخة الحية فيها التأهيل
    expect(read("db/130-chess-room-fix.sql")).toContain("cr.code = new_code");
  });

  it("عميل الغرف لسه بيقرأ code من رد chess_room_create بدون تغيير", () => {
    const page = read("app/games/chess/online/page.tsx");
    expect(page).toContain('rpc("chess_room_create"');
    expect(page).toContain("code: string");
  });
});
