import { describe, expect, it } from "vitest";

import {
  ALL_PLAN_FEATURES,
  CHAT_WINDOW_HOURS,
  CHAT_WINDOW_LIMITS,
  chatWindowLimitForTier,
  getPlanFeatures,
} from "../plan-features";
import { SERVICE_REGISTRY, IMAGE_MODELS_BY_TIER } from "@/lib/ai/service-registry";
import { magicEditionForPlan } from "@/lib/ai/magic-editions";
import { chatRollingLimitForTier, CHAT_ROLLING_LIMIT } from "@/lib/ai/chat-usage";

describe("PLAN_FEATURES — السجل الموحّد للباقات", () => {
  it("chat window limits are the approved 50/100/200/350", () => {
    expect(CHAT_WINDOW_LIMITS).toEqual({ free: 50, basic: 100, pro: 200, ultra: 350 });
    expect(CHAT_WINDOW_HOURS).toBe(5);
    expect(chatWindowLimitForTier("free")).toBe(50);
    expect(chatWindowLimitForTier("premium")).toBe(200);
    expect(chatWindowLimitForTier("unknown")).toBe(50);
    expect(chatWindowLimitForTier(null)).toBe(50);
  });

  it("chat-usage stays in sync with the unified registry (single source)", () => {
    for (const tier of ["free", "basic", "pro", "ultra"] as const) {
      expect(chatRollingLimitForTier(tier)).toBe(CHAT_WINDOW_LIMITS[tier]);
    }
    expect(CHAT_ROLLING_LIMIT).toBe(CHAT_WINDOW_LIMITS.free);
  });

  it("edition per tier matches magic-editions (v1 free/basic, v2 pro/ultra)", () => {
    expect(getPlanFeatures("free").edition?.id).toBe("v1");
    expect(getPlanFeatures("basic").edition?.id).toBe("v1");
    expect(getPlanFeatures("pro").edition?.id).toBe("v2");
    expect(getPlanFeatures("ultra").edition?.id).toBe("v2");
    expect(getPlanFeatures("premium").edition?.id).toBe("v2");
    for (const f of ALL_PLAN_FEATURES) {
      expect(f.edition?.id).toBe(magicEditionForPlan(f.tier)?.id);
    }
  });

  it("services mirror SERVICE_REGISTRY limits exactly (no copied numbers)", () => {
    for (const f of ALL_PLAN_FEATURES) {
      for (const svc of f.services) {
        expect(svc.dailyLimit).toBe(SERVICE_REGISTRY[svc.id].dailyLimits[f.tier]);
      }
      expect(f.imageModels).toEqual(IMAGE_MODELS_BY_TIER[f.tier]);
      expect(f.chatWindowLimit).toBe(CHAT_WINDOW_LIMITS[f.tier]);
    }
  });

  it("limits are monotonic across tiers for every service", () => {
    const tiers = ["free", "basic", "pro", "ultra"] as const;
    for (const id of Object.keys(SERVICE_REGISTRY) as Array<keyof typeof SERVICE_REGISTRY>) {
      const limits = tiers.map((t) => SERVICE_REGISTRY[id].dailyLimits[t]);
      for (let i = 1; i < limits.length; i++) {
        expect(limits[i]).toBeGreaterThanOrEqual(limits[i - 1]);
      }
      expect(limits[3]).toBeGreaterThan(limits[2]); // ultra > pro always
    }
  });

  it("upgrade hints never claim a service is Pro-only when basic already has it", () => {
    // التناقض القديم: file_docx حد basic=8 لكن النص كان «Pro وUltra فقط».
    for (const svc of Object.values(SERVICE_REGISTRY)) {
      if (svc.dailyLimits.basic > 0 && svc.upgradeHintAr) {
        expect(svc.upgradeHintAr).not.toMatch(/Pro وباقة Ultra فقط|في باقة Pro وباقة Ultra\./);
      }
    }
    expect(SERVICE_REGISTRY.file_docx.upgradeHintAr).toContain("Basic");
    expect(SERVICE_REGISTRY.file_xlsx.upgradeHintAr).toContain("Basic");
    expect(SERVICE_REGISTRY.file_pptx.upgradeHintAr).toContain("Basic");
    expect(SERVICE_REGISTRY.documents_slides.upgradeHintAr).toContain("Basic");
  });
});
