import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C27 — تحدي اليوم بالـ AI: توليد كسول + بنك احتياطي + 3 محاولات + 30 XP
// ---------------------------------------------------------------------------

const migration = read("db/131-daily-ai-challenge.sql");
const route = read("app/api/daily-challenge/route.ts");
const component = read("components/DailyAIChallenge.tsx");
const dashboard = read("app/dashboard/page.tsx");

describe("C27 — AI daily challenge", () => {
  it("migration: one challenge per day + per-user attempts with RLS", () => {
    expect(migration).toContain("create table if not exists public.daily_ai_challenges");
    expect(migration).toContain("day date unique not null");
    expect(migration).toContain("create table if not exists public.daily_ai_challenge_attempts");
    expect(migration).toContain("primary key (user_id, day)");
    expect(migration).toContain("enable row level security");
    expect(migration).toContain("user_id = auth.uid()");
  });

  it("route: auth guard, lazy AI generation, fallback bank, tolerant normalization", () => {
    expect(route).toContain("requireUser");
    expect(route).toContain("generateWithAI");
    expect(route).toContain("FALLBACK_BANK");
    expect(route).toContain("normalizeAnswer"); // تطبيع العربي
    expect(route).toContain('"award_xp"');
    expect(route).toContain("MAX_ATTEMPTS");
    expect(route).toContain("Africa/Cairo");
    expect(route).toContain("onConflict");
  });

  it("limits: 3 attempts, reward fixed server-side, anonymous blocked", () => {
    expect(route).toContain("const MAX_ATTEMPTS = 3");
    expect(route).toContain("const XP_REWARD = 30");
    expect(route).toContain("is_anonymous");
  });

  it("UI: wired in dashboard above the riddle card, same card language", () => {
    expect(component).toContain("/api/daily-challenge");
    expect(component).toContain("تحدي اليوم");
    const aiIdx = dashboard.indexOf("<DailyAIChallenge />");
    const riddleIdx = dashboard.indexOf("<DailyMicroChallenge />");
    expect(aiIdx).toBeGreaterThanOrEqual(0);
    expect(riddleIdx).toBeGreaterThan(aiIdx);
  });
});
