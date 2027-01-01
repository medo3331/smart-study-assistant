// ===========================================================================
// MAGICLY — Community C44: كافيه المذاكرة — تصميم SVG جديد
// ===========================================================================
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C44 — كافيه المذاكرة", () => {
  it("مايجريشن 144: عمود المشروب", () => {
    const sql = readFileSync("db/144-cafe-drinks.sql", "utf8");
    expect(sql).toContain("add column if not exists drink");
    expect(sql).toContain("'qahwa','shay','nescafe','orange','water'");
  });

  it("المسارات: drink في اللوحة والانضمام", () => {
    const src = readFileSync("app/api/community/workstation/route.ts", "utf8");
    expect(src).toContain("DRINKS");
    expect(src).toContain("drink: r.drink");
    expect(src).toContain("drink, last_seen_at");
  });

  it("الصفحة: تستخدم مكوّن CafeDesign الجديد + لوحة الطلب", () => {
    const src = readFileSync("app/community/workstation/page.tsx", "utf8");
    expect(src).toContain("CafeDesign");
    expect(src).toContain("كافيه المذاكرة");
    expect(src).toContain("DRINKS");
    expect(src).toContain("الملف الشخصي");
    expect(src).toContain("تحدي أسئلة");
    expect(src).toContain("إضافة صديق");
  });

  it("الشخصيات موجودة في تصميم الكافيه", () => {
    const src = readFileSync("app/community/workstation/CafeDesign.tsx", "utf8");
    expect(src).toContain("سلمى");
    expect(src).toContain("أحمد");
    expect(src).toContain("ليلى");
    expect(src).toContain("سارة");
    expect(src).toContain("بارستا");
  });

  it("قائمة الأغاني (track list) في تصميم الكافيه", () => {
    const src = readFileSync("app/community/workstation/CafeDesign.tsx", "utf8");
    expect(src).toContain("الأغاني");
    expect(src).toContain("setTracks");
  });

  it("التنقل مسمّيها كافيه المذاكرة", () => {
    const src = readFileSync("app/community/page.tsx", "utf8");
    expect(src).toContain("كافيه المذاكرة");
    expect(src).toContain('href="/community/workstation"');
  });
});
