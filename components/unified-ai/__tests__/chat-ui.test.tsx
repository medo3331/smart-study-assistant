import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calculateUsageStatus } from "../UsageStatus";

const read = (relative: string) => readFileSync(join(process.cwd(), relative), "utf8");

describe("حساب عرض الرصيد والكوتا", () => {
  it("حالة طبيعية عند وجود رصيد كافٍ", () => {
    const result = calculateUsageStatus({ remaining: 80, limit: 100 });
    expect(result).toMatchObject({
      hasQuota: true,
      status: "normal",
      ratio: 0.8,
    });
    expect(result.usedPercent).toBeCloseTo(20);
  });

  it("حالة low عند وصول الاستهلاك إلى 80%", () => {
    expect(calculateUsageStatus({ remaining: 20, limit: 100 })).toMatchObject({
      hasQuota: true,
      status: "low",
      usedPercent: 80,
    });
  });

  it("حالة critical فقط عندما يكون المتاح صفرًا", () => {
    expect(calculateUsageStatus({ remaining: 0, limit: 100 })).toMatchObject({
      hasQuota: true,
      status: "critical",
      usedPercent: 100,
    });
  });

  it("بيانات غير متاحة لا تتحول لخطأ أو نافذة خلصت", () => {
    for (const usage of [null, undefined, { remaining: Number.NaN, limit: 100 }, { remaining: 10, limit: 0 }, { remaining: -1, limit: 100 }]) {
      expect(calculateUsageStatus(usage)).toMatchObject({ hasQuota: false, status: "unavailable", usedPercent: 0 });
    }
  });
});

describe("مكونات واجهة الشات", () => {
  it("شريط التقدم بيكشف قيمته لقارئات الشاشة", () => {
    const source = read("components/unified-ai/UsageStatus.tsx");
    expect(source).toContain('role="progressbar"');
    expect(source).toContain("aria-valuemin={0}");
    expect(source).toContain("aria-valuemax={100}");
    expect(source).toContain("aria-valuenow={Math.round(usedPercent)}");
  });

  it("نسخ وإخفاء الردود الطويلة مربوطان بحدود النصوص", () => {
    const source = read("components/unified-ai/MessageContent.tsx");
    expect(source).toContain("content.trim().length > 120");
    expect(source).toContain("content.length > COLLAPSE_AFTER");
    expect(source).toContain("navigator.clipboard.writeText(content)");
    expect(source).toContain("setExpanded((value) => !value)");
  });

  it("زر السايدبار مش بيظهر في الوضع Compact", () => {
    const unified = read("components/unified-ai/UnifiedChat.tsx");
    const header = read("components/unified-ai/ChatHeader.tsx");
    expect(unified).toContain("onToggleSidebar={compact ? undefined :");
    expect(header).toContain("{onToggleSidebar && (");
  });

  it("النافذة العائمة بتستخدم نفس تنسيق رسائل المساعد", () => {
    const source = read("components/FloatingAssistant.tsx");
    expect(source).toContain("<MessageContent content={msg.content}>");
  });

  it("ترتيب hooks في الفقاعة ثابت قبل إخفائها في صفحة الشات", () => {
    const source = read("components/FloatingAssistant.tsx");
    const hideOnChat = source.indexOf('if (pathname === "/chat") return null;');
    const ttsHook = source.indexOf("useTtsConfirm()");
    expect(hideOnChat).toBeGreaterThanOrEqual(0);
    expect(ttsHook).toBeGreaterThanOrEqual(0);
    expect(ttsHook).toBeLessThan(hideOnChat);
  });
});
