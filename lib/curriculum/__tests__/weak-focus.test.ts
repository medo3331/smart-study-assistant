import { describe, expect, it } from "vitest";

import { weakFocusTopicsFromRows } from "@/lib/curriculum/weak-focus";
import { CURRICULUM_MAX_FOCUS_TOPICS } from "@/lib/curriculum/types";

describe("weakFocusTopicsFromRows — Phase 3 curriculum focusTopics wiring", () => {
  it("keeps only topics below the weak threshold (mastery < 0.6)", () => {
    const out = weakFocusTopicsFromRows([
      { topic_name: "Weak Topic", mastery_level: 0.4 },
      { topic_name: "Okay Topic", mastery_level: 0.6 }, // boundary: not weak
      { topic_name: "Strong Topic", mastery_level: 0.9 },
    ]);
    expect(out).toEqual(["Weak Topic"]);
  });

  it("sorts weakest first", () => {
    const out = weakFocusTopicsFromRows([
      { topic_name: "Less Weak", mastery_level: 0.55 },
      { topic_name: "Weakest", mastery_level: 0.1 },
    ]);
    expect(out).toEqual(["Weakest", "Less Weak"]);
  });

  it("accepts legacy 0-100 mastery values via masteryToPercent", () => {
    const out = weakFocusTopicsFromRows([
      { topic_name: "Legacy Weak", mastery_level: 45 },
      { topic_name: "Legacy Strong", mastery_level: 80 },
    ]);
    expect(out).toEqual(["Legacy Weak"]);
  });

  it("skips rows without a usable ratio — no assumption of weakness", () => {
    const out = weakFocusTopicsFromRows([
      { topic_name: "No Ratio", mastery_level: null },
      { topic_name: "NaN Ratio", mastery_level: NaN },
      { topic_name: "", mastery_level: 0.1 },
    ]);
    expect(out).toEqual([]);
  });

  it("dedupes case-insensitively and caps at max", () => {
    const rows = Array.from({ length: CURRICULUM_MAX_FOCUS_TOPICS + 3 }, (_, i) => ({
      topic_name: `Topic ${i}`,
      mastery_level: 0.1 + i * 0.01,
    }));
    rows.push({ topic_name: "topic 0", mastery_level: 0.05 }); // duplicate of Topic 0
    const out = weakFocusTopicsFromRows(rows);
    expect(out).toHaveLength(CURRICULUM_MAX_FOCUS_TOPICS);
    expect(new Set(out.map((t) => t.toLowerCase())).size).toBe(out.length);
  });

  it("trims and slices topic names to the focus-topic char limit", () => {
    const out = weakFocusTopicsFromRows([
      { topic_name: `  ${"x".repeat(200)}  `, mastery_level: 0.2 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].length).toBeLessThanOrEqual(80);
    expect(out[0]).not.toContain(" ");
  });

  it("returns empty for empty input", () => {
    expect(weakFocusTopicsFromRows([])).toEqual([]);
  });
});
