// ===========================================================================
// MAGICLY — C40: إصلاح «المزيد» للموبيل + كارت الإحالات في الداشبورد
// ===========================================================================
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C40 — إصلاح قائمة المزيد (موبيل)", () => {
  const src = readFileSync("app/community/page.tsx", "utf8");

  it("القائمة بقت full-width تحت الـnav مش dropdown مقصوص", () => {
    expect(src).toContain('className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4"');
    expect(src).toContain('role="menu"');
    expect(src).not.toContain("absolute end-0 top-full");
    expect(src).not.toContain("fixed inset-0 z-10");
  });

  it("كل بنود المزيد موجودة مع عدّاد الطلبات", () => {
    expect(src).toContain("MORE_TABS.map");
    expect(src).toContain("pendingCount");
  });
});

describe("C40 — كارت الإحالات في الداشبورد", () => {
  it("كومبوننت الكارت موجود وبيبني لينك الدعوة ويبعته", () => {
    const p = "app/dashboard/components/ReferralInviteCard.tsx";
    expect(existsSync(p)).toBe(true);
    const src = readFileSync(p, "utf8");
    expect(src).toContain("/api/referrals/mine");
    expect(src).toContain("/register?ref=");
    expect(src).toContain("واكسب كريديت");
    expect(src).toContain("navigator.share");
    expect(src).toContain("نسخ لينك الدعوة");
    expect(src).toContain("/dashboard/referrals");
  });

  it("الصفحة الرئيسية للداشبورد بتعرض الكارت للاعضاء المسجلين", () => {
    const src = readFileSync("app/dashboard/page.tsx", "utf8");
    expect(src).toContain("ReferralInviteCard");
    expect(src).toContain("!isGuestUser && <ReferralInviteCard />");
  });
});

describe("C40 — مكافأة الإحالات قابلة للتعديل من الأدمن (25 كريديت)", () => {
  it("مايجريشن 140: 25 كريديت + تفعيل القاعدة", () => {
    const sql = readFileSync("db/140-referral-reward.sql", "utf8");
    expect(sql).toContain("'referral_reward', 25, 10, true, false");
    expect(sql).toContain("on conflict (id) do update");
  });

  it("لوحة الأدمن /admin/economy بتعرض كل القواعد وتعدّل المبلغ والتفعيل", () => {
    const client = readFileSync("app/admin/economy/EconomyBalancingClient.tsx", "utf8");
    expect(client).toContain("coin_source_rules");
    expect(client).toContain("rules.map");
    expect(client).toContain("onSave");
    const lib = readFileSync("lib/admin/economy-balancing.ts", "utf8");
    expect(lib).toContain("FROM coin_source_rules");
  });
});

describe("C40 fix — مشاركة الشاشة في المكالمة", () => {
  it("الـstreams في ستيت + effects تربطها بالـvideo بعد الـrender", () => {
    const src = readFileSync("components/community/RoomVoiceCall.tsx", "utf8");
    expect(src).toContain("remoteShareStream");
    expect(src).toContain("localShareStream");
    expect(src).toContain("el.srcObject = localShareStream");
    expect(src).toContain("el.srcObject = remoteShareStream");
    expect(src).toContain("remoteShareFromRef");
    // ممنوع الربط المباشر وقت وصول الـtrack (كان سبب العطل)
    expect(src).not.toContain("remoteVideoRef.current.srcObject");
    expect(src).not.toContain("localVideoRef.current.srcObject");
  });
});
