/**
 * 🔁 اختبار توافق الخطط مع نظام المحفظة الموحدة (Phase 3 — plan alignment)
 *
 * يثبت (قراءة مصادر فقط — بلا تنفيذ):
 *   1) /api/me/plan-quota لم يعد يعرض عدّاد الشات القديم (subscription_quotas
 *      .messages_24h) — الشات فوترته من المحفظة وحدّه النافذة المنزلقة 100/5h.
 *      البطاقة تعرض الاستخدام الحقيقي (chat_usage_daily + chat_message_events).
 *   2) الاستجابة تتضمن كائن chat (messagesToday/creditsToday/rolling) للواجهات.
 *   3) UnifiedChat لا يعرض «رصيد اليوم» من /api/usage (عدّاد قديم) — بل من
 *      /api/chat/usage (المصدر الموثوق).
 *   4) بطاقة الاشتراك موسومة كأدوات غير محادثية — الكوتة القديمة لمسارها الصحيح فقط.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("توافق الخطط — العدادات المعروضة = العدادات الحقيقية", () => {
  const planQuota = readFileSync(path.resolve("app/api/me/plan-quota/route.ts"), "utf8");

  it("plan-quota يقرأ الاستخدام الحقيقي للشات (chat_usage_daily + chat_message_events)", () => {
    expect(planQuota).toContain('"chat_usage_daily"');
    expect(planQuota).toContain('"chat_message_events"');
    expect(planQuota).toContain("chat:");
    expect(planQuota).toContain("rolling");
  });

  it("plan-quota لم يعد يعرض رسائل الكوتة القديمة كرسائل شات", () => {
    expect(planQuota).not.toContain("messages_24h");
    expect(planQuota).not.toContain("messages_per_2h");
  });

  it("plan-quota ما زال يعرض رصيد المحفظة الحقيقي (ai_credit_ledger) والباقة", () => {
    expect(planQuota).toContain('"ai_credit_ledger"');
    expect(planQuota).toContain("resolveServiceTier");
  });

  it("UnifiedChat يعرض استخدام الشات من /api/chat/usage — لا من /api/usage القديم", () => {
    const chat = readFileSync(path.resolve("components/unified-ai/UnifiedChat.tsx"), "utf8");
    expect(chat).toContain('"/api/chat/usage"');
    expect(chat).not.toContain('"/api/usage"');
    expect(chat).not.toContain("رصيد اليوم");
    expect(chat).toContain("كريدتس النهارده");
  });

  it("بطاقة الاشتراك موسومة كأدوات غير محادثية (الكوتة القديمة لمسارها الصحيح)", () => {
    const card = readFileSync(path.resolve("app/dashboard/components/SubscriptionQuotaCard.tsx"), "utf8");
    expect(card).toContain("AI Tools Quota");
    expect(card).toContain("غير المحادثية");
  });

  it("بطاقة الباقة تعرض رسائل الشات النهارده + المتبقي في النافذة", () => {
    const card = readFileSync(path.resolve("components/PlanQuotaCard.tsx"), "utf8");
    expect(card).toContain("رسائل الشات (اليوم)");
    expect(card).toContain("data.chat?.messagesToday");
    expect(card).toContain("data.chat.rolling.remaining");
  });
});
