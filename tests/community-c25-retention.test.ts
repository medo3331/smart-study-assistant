import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C25 — احتفاظ: إصلاح تفعيل Web Push + لوحة متصدرين أسبوعية
// ---------------------------------------------------------------------------

const inbox = read("components/messaging/InboxClient.tsx");
const lbRoute = read("app/api/community/leaderboard/route.ts");
const community = read("app/community/page.tsx");

describe("C25 — push enable fix + weekly leaderboard", () => {
  it("push: SW registered before serviceWorker.ready (the ready-hang fix)", () => {
    expect(inbox).toContain('navigator.serviceWorker.register("/sw.js")');
    // التسجيل قبل جاهزية الـ ready
    const regIdx = inbox.indexOf('navigator.serviceWorker.register("/sw.js")');
    const readyIdx = inbox.indexOf("navigator.serviceWorker.ready");
    expect(regIdx).toBeGreaterThanOrEqual(0);
    expect(readyIdx).toBeGreaterThan(regIdx);
  });

  it("leaderboard API: weekly board from xp_events (7 days) + my weekly rank", () => {
    expect(lbRoute).toContain('from("xp_events")');
    expect(lbRoute).toContain("7 * 86_400_000");
    expect(lbRoute).toContain("myWeeklyRank");
    expect(lbRoute).toContain("weekly:");
  });

  it("community UI: weekly/all-time toggle with per-scope my-rank badge", () => {
    expect(community).toContain('lbScope');
    expect(community).toContain('setLbScope("week")');
    expect(community).toContain('setLbScope("all")');
    expect(community).toContain("myWeeklyRank");
  });
});
