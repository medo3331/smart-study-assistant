import { describe, expect, it } from "vitest";

import {
  formatResetCountdown,
  pickHeadlineModel,
  weeklyQuotaLevel,
  type WeeklyQuotaModelStatus,
} from "../WeeklyQuotaBar";

const row = (modelId: string, percentUsed: number): WeeklyQuotaModelStatus => ({
  modelId,
  usedUnits: 0,
  usedRequests: 0,
  remainingUnits: 0,
  remainingRequests: 500,
  weeklyUnitsLimit: 1_000_000,
  weeklyRequestsLimit: 500,
  percentUsed,
});

describe("weeklyQuotaLevel", () => {
  it("classifies consumption thresholds", () => {
    expect(weeklyQuotaLevel(0)).toBe("normal");
    expect(weeklyQuotaLevel(49.9)).toBe("normal");
    expect(weeklyQuotaLevel(50)).toBe("warning");
    expect(weeklyQuotaLevel(79.9)).toBe("warning");
    expect(weeklyQuotaLevel(80)).toBe("critical");
    expect(weeklyQuotaLevel(99.9)).toBe("critical");
    expect(weeklyQuotaLevel(100)).toBe("exhausted");
  });
});

describe("pickHeadlineModel", () => {
  it("prefers the plan edition's model row over the worst one", () => {
    const models = [row("openai/gpt-oss-120b", 10), row("nvidia/nemotron-x", 90)];
    expect(pickHeadlineModel(models, "openai/gpt-oss-120b")?.modelId).toBe("openai/gpt-oss-120b");
  });

  it("falls back to the most-consumed model without an edition model", () => {
    const models = [row("a", 10), row("b", 90)];
    expect(pickHeadlineModel(models, null)?.modelId).toBe("b");
    expect(pickHeadlineModel(models, "missing")?.modelId).toBe("b");
  });

  it("returns null for an empty list", () => {
    expect(pickHeadlineModel([], "x")).toBeNull();
  });
});

describe("formatResetCountdown", () => {
  const now = new Date("2026-12-30T10:00:00.000Z").getTime();

  it("formats days/hours/minutes remaining", () => {
    expect(formatResetCountdown("2027-01-04T00:00:00.000Z", now)).toBe("بعد 4 أيام و14 س");
    expect(formatResetCountdown("2026-12-30T15:30:00.000Z", now)).toBe("بعد 5 س و30 د");
    expect(formatResetCountdown("2026-12-30T10:45:00.000Z", now)).toBe("بعد 45 د");
  });

  it("handles past/invalid reset times", () => {
    expect(formatResetCountdown("2026-12-29T00:00:00.000Z", now)).toBe("بيتجدد دلوقتي");
    expect(formatResetCountdown("not-a-date", now)).toBeNull();
  });
});
