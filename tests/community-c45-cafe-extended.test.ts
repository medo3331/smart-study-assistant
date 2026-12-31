// ===========================================================================
// MAGICLY — Community C45: كافيه — طلبيات + ديكورات + صوت + فعاليات
// ===========================================================================
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C45 — قاعدة الكافيه الموسعة", () => {
  it("الجداول الثلاثة موجودة", () => {
    const sql = readFileSync("db/145-cafe-extended.sql", "utf8");
    for (const t of ["cafe_orders", "cafe_settings", "cafe_events"]) {
      expect(sql).toContain(`create table if not exists public.${t}`);
      expect(sql).toContain(`alter table public.${t} enable row level security`);
    }
    expect(sql).toContain("'decor', 'auto'");
  });
});

describe("C45 — الديكور الموسمي (Unit)", () => {
  it("autoDecor: شتا في ديسمبر ويناير وفبراير", async () => {
    const { autoDecor } = await import("@/lib/community/cafe");
    expect(autoDecor(new Date("2026-12-15T12:00:00Z"))).toBe("winter");
    expect(autoDecor(new Date("2027-01-10T12:00:00Z"))).toBe("winter");
    expect(autoDecor(new Date("2027-02-01T12:00:00Z"))).toBe("winter");
  });

  it("autoDecor: رمضان في نطاقاتها", async () => {
    const { autoDecor } = await import("@/lib/community/cafe");
    expect(autoDecor(new Date("2026-03-01T12:00:00Z"))).toBe("ramadan");
    expect(autoDecor(new Date("2027-02-20T12:00:00Z"))).toBe("ramadan");
  });

  it("autoDecor: باقي السنة عادي", async () => {
    const { autoDecor } = await import("@/lib/community/cafe");
    expect(autoDecor(new Date("2026-11-20T12:00:00Z"))).toBe("none");
    expect(autoDecor(new Date("2026-06-15T12:00:00Z"))).toBe("none");
  });
});

describe("C45 — الطلبيات والديكور والفعاليات", () => {
  it("مسار الكافيه: orders + decor + events + تقديم الويتر التلقائي", () => {
    const src = readFileSync("app/api/community/workstation/route.ts", "utf8");
    expect(src).toContain("cafe_orders");
    expect(src).toContain("getActiveDecor");
    expect(src).toContain("cafe_events");
    expect(src).toContain('body?.action === "order"');
    expect(src).toContain("45_000");
    expect(src).toContain("socialNotify");
  });

  it("مسار الأدمن: ديكور + فعاليات بصلاحية المشرف", () => {
    const p = "app/api/admin/cafe/route.ts";
    expect(existsSync(p)).toBe(true);
    const src = readFileSync(p, "utf8");
    expect(src).toContain("community.moderate");
    expect(src).toContain("cafe_settings");
    expect(src).toContain("cafe_events");
    expect(src).toContain('"ramadan"');
  });

  it("مؤثرات صوتية Web Audio", () => {
    const src = readFileSync("lib/cafe/sounds.ts", "utf8");
    expect(src).toContain("startCafeAmbience");
    expect(src).toContain("AudioContext");
    expect(src).toContain("HIJAZ");
  });

  it("صفحة الكافيه: ديكورات + صوت + طلبات + فعاليات", () => {
    const src = readFileSync("app/community/workstation/page.tsx", "utf8");
    expect(src).toContain("cafe-snow");
    expect(src).toContain("cafe-lantern");
    expect(src).toContain("رمضان كريم");
    expect(src).toContain("startCafeAmbience");
    expect(src).toContain("orderFromWaiter");
    expect(src).toContain("events.map");
    expect(src).toContain("soundOn");
  });
});
