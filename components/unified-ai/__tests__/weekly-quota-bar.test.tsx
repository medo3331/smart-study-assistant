import { describe, expect, it } from "vitest";

import {
  formatResetCountdown,
  shortModelName,
  weeklyQuotaLevel,
} from "../WeeklyQuotaBar";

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

describe("shortModelName", () => {
  it("strips provider/free suffixes for display", () => {
    expect(shortModelName("openai/gpt-oss-20b")).toBe("gpt-oss-20b");
    expect(shortModelName("nvidia/nemotron-3.5-super-vl:free")).toBe("nemotron-3.5-super-vl");
  });
});
