// ===========================================================================
// MAGICLY — Community C39: Redesign — تنقل واضح + توحيد الأقسام (عقود الملفات)
// ===========================================================================
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("app/community/page.tsx", "utf8");

describe("C39 — redesign التنقل", () => {
  it("5 أقسام رئيسية: الرئيسية + المجتمع + غرف المذاكرة + المسابقات + رسائلي", () => {
    expect(src).toContain('{ id: "feed", label: "الرئيسية", icon: Home }');
    expect(src).toContain('{ id: "community", label: "المجتمع", icon: Users }');
    expect(src).toContain('href="/community/study-rooms"');
    expect(src).toContain('href="/community/competitions"');
    expect(src).toContain('href="/community/communication-center"');
    expect(src).toContain("غرف المذاكرة");
    expect(src).toContain("المسابقات");
    expect(src).toContain("رسائلي");
  });

  it("«المزيد» فيه القائمة الفرعية: الترتيب/المحفوظات/الطلبات/ملفي", () => {
    expect(src).toContain("MORE_TABS");
    expect(src).toContain("moreOpen");
    expect(src).toContain('{ id: "rank", label: "🏆 الترتيب والصدارة", icon: Trophy }');
    expect(src).toContain('{ id: "saved", label: "المحفوظات", icon: Bookmark }');
    expect(src).toContain('{ id: "requests", label: "طلبات الصداقة", icon: Bell }');
    expect(src).toContain('{ id: "profile", label: "ملفي", icon: UserIcon }');
    expect(src).toContain('role="menu"');
  });

  it("التاب القديم اتشال: discover/friends/TABS", () => {
    expect(src).not.toContain("const TABS");
    expect(src).not.toContain('tab === "discover"');
    expect(src).not.toContain('tab === "friends"');
    expect(src).toContain('type Tab = "feed" | "community" | "requests" | "saved" | "profile" | "rank"');
  });

  it("الصدارة والتريند اتنقلوا لتاب الترتيب", () => {
    expect(src).toContain('{tab === "rank" && (');
    const rankIdx = src.indexOf('{tab === "rank" && (');
    const lbIdx = src.indexOf("{/* الصدارة");
    expect(lbIdx).toBeGreaterThan(rankIdx);
  });

  it("تاب المجتمع فيه اكتشف + أصدقاء + لينك الجروبات", () => {
    expect(src).toContain("المجتمع: اكتشف + جروبات");
    expect(src).toContain('href="/community/groups"');
    expect((src.match(/tab === "community"/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("الهيرو شيل الروابط المكررة", () => {
    expect(src).not.toContain("bg-white/15 px-4 py-2 text-sm font-semibold text-white backdrop-blur");
  });
});
