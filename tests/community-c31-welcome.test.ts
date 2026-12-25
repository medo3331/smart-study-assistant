import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C31 — الرسائل الترحيبية والتشجيعية
// ---------------------------------------------------------------------------

const migration = read("db/133-welcome-celebrate.sql");
const digestRoute = read("app/api/cron/weekly-digest/route.ts");
const proactiveRoute = read("app/api/cron/magic-proactive/route.ts");

describe("C31 — welcome + encouragement notifications", () => {
  it("welcome: signup trigger inserts one in-app welcome notification (fail-open)", () => {
    expect(migration).toContain("أهلاً بيك في Magicly");
    expect(migration).toContain("into public.notifications");
    expect(migration).toContain("exception when others");
    // الترحيب بعد نقود البونص — والدالة نفسها (trigger على profiles)
    expect(migration).toContain("handle_signup_bonus");
  });

  it("milestones: touch_streak celebrates 3/7/30 streaks (fail-open, in-app)", () => {
    expect(migration).toContain("v_res.streak in (3, 7, 30)");
    expect(migration).toContain("أسبوع كامل بلا انقطاع");
    expect(migration).toContain("into public.notifications");
  });

  it("comeback: morning cron pushes users who signed up yesterday and did not return", () => {
    expect(proactiveRoute).toContain("comeback");
    expect(proactiveRoute).toContain("sendWebPushToUser");
    expect(proactiveRoute).toContain("تحدي النهاردة مستنيك");
    expect(proactiveRoute).toContain("lt(\"last_active_at\", dayStart)");
  });

  it("weekly-digest fix: activity read from social_profiles (not profiles)", () => {
    // الـ gte("last_active_at") لازم يكون على social_profiles — مش profiles
    const socialIdx = digestRoute.indexOf('from("social_profiles")');
    const gteIdx = digestRoute.indexOf('.gte("last_active_at"');
    expect(socialIdx).toBeGreaterThanOrEqual(0);
    expect(gteIdx).toBeGreaterThan(socialIdx);
    expect(digestRoute).not.toContain('from("profiles").select("id, streak, last_study_day")');
    expect(digestRoute).toContain("streakById");
  });
});
