import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C29 — تجميد السلسلة + Push اجتماعي + ملخص أسبوعي
// ---------------------------------------------------------------------------

const freezeMigration = read("db/132-streak-freeze.sql");
const freezeRoute = read("app/api/shop/streak-freeze/route.ts");
// كارت التجميد اتنقل من ShopModal إلى XpSpendPanel (refactor المتجر)
const shopCard = read("components/shop/XpSpendPanel.tsx");
const handlers = read("lib/community/handlers.ts");
const messageRoute = read("app/api/conversations/[id]/message/route.ts");
const digestRoute = read("app/api/cron/weekly-digest/route.ts");
const vercelJson = read("vercel.json");

describe("C29 — streak freeze + social push + weekly digest", () => {
  it("freeze: DB column + buy RPC (fail-closed) + _streak_apply consumes on 1-day gap", () => {
    expect(freezeMigration).toContain("streak_freezes int not null default 0");
    expect(freezeMigration).toContain("_streak_freeze_buy");
    expect(freezeMigration).toContain("raise exception '_streak_freeze_buy: anonymous not allowed'");
    expect(freezeMigration).toContain("need 200 xp");
    expect(freezeMigration).toContain("cap reached");
    // الاحترام: غياب يوم واحد + تجميد = السلسلة مستمرة والتجميد يتصرف
    expect(freezeMigration).toContain("v_last = v_today - 2 and v_freezes > 0");
    expect(freezeMigration).toContain("streak_freezes = streak_freezes - 1");
  });

  it("freeze: buy endpoint guarded + shop card wired with real count and cap", () => {
    expect(freezeRoute).toContain("requireUser");
    expect(freezeRoute).toContain('"_streak_freeze_buy"');
    expect(freezeRoute).toContain("cap reached");
    expect(shopCard).toContain("/api/shop/streak-freeze");
    expect(shopCard).toContain("تجميد السلسلة");
  });

  it("social push: default push in socialNotify, message route opts out (own mute+dedupe rules)", () => {
    expect(handlers).toContain("sendWebPushToUser");
    expect(handlers).toContain("opts?: { push?: boolean }");
    expect(handlers).toContain("push === false");
    expect(messageRoute).toContain("{ push: false }");
    // رسايل المحادثات لسه بتبعت push بقواعدها الخاصة (كتم)
    expect(messageRoute).toContain("sendWebPushToUsers");
  });

  it("weekly digest: cron fail-closed + unread counters + push tag + registered in vercel.json", () => {
    expect(digestRoute).toContain("CRON_SECRET");
    expect(digestRoute).toContain("sendWebPushToUser");
    expect(digestRoute).toContain("weekly-digest");
    expect(digestRoute).toContain("is(\"read_at\", null)");
    expect(vercelJson).toContain("/api/cron/weekly-digest");
    expect(vercelJson).toContain("0 16 * * 5");
  });
});
