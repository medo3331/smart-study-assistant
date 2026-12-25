/**
 * عقد لوحة أدمن كرة القدم (قراءة فقط):
 *   - lib/admin/football.ts: كل الاستعلامات عبر pgQuery و read-only
 *     (مفيش أي كتابة على القاعدة).
 *   - app/admin/football/page.tsx: server component محمي بـ requireAdminPermission
 *     وبيقرأ من lib/admin/football.
 *   - lib/admin/nav.ts: مدخل ⚽ Football بصلاحية users.read.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
function read(p: string): string {
  return readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
}

const lib = read("lib/admin/football.ts");
const page = read("app/admin/football/page.tsx");
const clubSection = read("app/admin/football/ClubPlayersSection.tsx");
const nav = read("lib/admin/nav.ts");

/** مسح كلمات الـ mutation — عقد القراءة فقط */
function assertNoMutation(name: string, src: string) {
  const violations = src.match(/\b(insert|update|delete)\b/gi) ?? [];
  expect(violations, `${name} يحتوي كلمات mutation: ${violations.join(", ")}`).toEqual([]);
}

describe("لوحة أدمن كرة القدم — قراءة فقط", () => {
  it("lib/admin/football.ts بيستعلم عبر pgQuery من lib/admin/pg", () => {
    expect(lib).toContain('import { pgQuery } from "./pg"');
    expect(lib).toMatch(/pgQuery[<(]/);
  });

  it("الاستعلامات كلها read-only — مفيش أي mutation في المكتبة ولا الصفحة", () => {
    assertNoMutation("lib/admin/football.ts", lib);
    assertNoMutation("app/admin/football/page.tsx", page);
    assertNoMutation("app/admin/football/ClubPlayersSection.tsx", clubSection);
  });

  it("الاستعلامات كلها SELECT ولا تلمس جداول الكتابة", () => {
    // كل استعلام SQL في المكتبة لازم يبدأ select (بعد whitespace/comment)
    const sqlCalls = lib.match(/`[^`]*`/g) ?? [];
    const sqls = sqlCalls.filter((s) => /\b(select|with)\b/i.test(s));
    expect(sqls.length).toBeGreaterThan(0);
    for (const sql of sqls) {
      expect(sql.trim(), "كل استعلام لازم يبدأ select/with").toMatch(/^`?\s*(select|with)\b/i);
    }
  });

  it("الصفحة server component محمي بـ requireAdminPermission(users.read)", () => {
    expect(page).toContain('requireAdminPermission("users.read")');
    expect(page).toContain('from "@/lib/admin/football"');
    expect(page).toContain('isPgConfigured()');
  });

  it("nav فيه مدخل ⚽ Football على /admin/football بصلاحية users.read", () => {
    expect(nav).toContain('"/admin/football"');
    expect(nav).toContain('"⚽ Football"');
    const entry = nav.split('href: "/admin/football"')[1]?.split("}")[0] ?? "";
    expect(entry).toContain('permission: "users.read"');
  });

  it("الصفحة فيها البحث بالـ query param وروابط club?= للاعبين", () => {
    expect(page).toMatch(/searchParams/);
    expect(page).toMatch(/name="q"/);
    expect(page).toMatch(/\/admin\/football\?club=\$\{c\.id\}/);
  });

  it("الأرقام منسقة بالعربي والجنيه بصيغة مختصرة", () => {
    expect(page).toContain("formatEgp");
    expect(clubSection).toContain("formatEgp");
    expect(page).toContain("toArabicDigits");
  });

  it("الاستعلامات بتغطي جداول كرة القدم المطلوبة (حية — بدون قيم مدفونة)", () => {
    for (const table of ["football_clubs", "football_players", "football_cash_ledger", "football_seasons", "football_season_clubs", "football_matches"]) {
      expect(lib, `مفقود جدول ${table}`).toContain(table);
    }
  });
});
