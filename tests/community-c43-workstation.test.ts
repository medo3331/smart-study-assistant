// ===========================================================================
// MAGICLY — Community C43: ورشة العمل (Workstation)
// ===========================================================================
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C43 — ورشة العمل", () => {
  it("مايجريشن 143: جدول الحضور + RLS", () => {
    const sql = readFileSync("db/143-workstation.sql", "utf8");
    expect(sql).toContain("create table if not exists public.workstation_presence");
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("workstation_insert_own");
    expect(sql).toContain("user_id = auth.uid()");
    expect(sql).toContain("status in ('studying','break')");
  });

  it("مسار الورشة: لوحة حية + انضمام/خروج/نبض + فحص محتوى المادة", () => {
    const src = readFileSync("app/api/community/workstation/route.ts", "utf8");
    expect(src).toContain("export async function GET");
    expect(src).toContain("export async function POST");
    expect(src).toContain("export async function DELETE");
    expect(src).toContain("workstation_presence");
    expect(src).toContain("scanCommunityText");
    expect(src).toContain("show_academic_info");
    expect(src).toContain("ONLINE_WINDOW_MS");
  });

  it("مسار التحدي: إشعار للطالب المستهدف", () => {
    const p = "app/api/community/workstation/[userId]/challenge/route.ts";
    expect(existsSync(p)).toBe(true);
    const src = readFileSync(p, "utf8");
    expect(src).toContain("socialNotify");
    expect(src).toContain("مينفعش تتحدى نفسك");
    expect(src).toContain("/community/competitions");
  });

  it("صفحة الورشة: كروت الطلاب + إجراءات (ملف/تحدي/صداقة)", () => {
    const src = readFileSync("app/community/workstation/page.tsx", "utf8");
    expect(src).toContain("كافيه المذاكرة");
    expect(src).toContain("الملف الشخصي");
    expect(src).toContain("تحدي أسئلة");
    expect(src).toContain("إضافة صديق");
    expect(src).toContain("/api/community/friends");
    expect(src).toContain("60_000");
    expect(src).toContain("10_000");
  });

  it("لينك الورشة في تنقل المجتمع", () => {
    const src = readFileSync("app/community/page.tsx", "utf8");
    expect(src).toContain('href="/community/workstation"');
    expect(src).toContain("كافيه المذاكرة");
  });
});
