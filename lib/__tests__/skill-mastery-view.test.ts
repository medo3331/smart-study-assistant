import { describe, expect, it } from "vitest";

import { skillMasteryViewFromRows, type UserWeaknessRow } from "@/lib/skill-mastery-view";

function row(partial: Partial<UserWeaknessRow> & { topic_name: string }): UserWeaknessRow {
  return {
    subject_id: null,
    mastery_level: null,
    attempts: null,
    correct: null,
    error_count: null,
    ...partial,
  };
}

describe("skillMasteryViewFromRows — Phase 3 dashboard mastery view", () => {
  it("derives percent and band from real correct/attempts counts", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "OSI Model", attempts: 10, correct: 4 }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].percent).toBe(40);
    expect(items[0].band).toBe("basics"); // < 50
    expect(items[0].attempts).toBe(10);
    expect(items[0].correct).toBe(4);
    expect(items[0].stepKind).toBe("lesson");
  });

  it("falls back to the stored mastery_level ratio when counts are missing", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "DNS", mastery_level: 0.8 }),
    ]);
    expect(items[0].percent).toBe(80);
    expect(items[0].band).toBe("challenge");
    expect(items[0].stepKind).toBe("quiz");
    expect(items[0].attempts).toBe(0);
  });

  it("never invents a percentage: no counts and no ratio => unknown band, null percent", () => {
    const items = skillMasteryViewFromRows([row({ topic_name: "Routing" })]);
    expect(items[0].band).toBe("unknown");
    expect(items[0].percent).toBeNull();
    expect(items[0].stepKind).toBeNull();
  });

  it("clamps correct to attempts (DB constraint correct <= attempts)", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "TCP", attempts: 5, correct: 9 }),
    ]);
    expect(items[0].correct).toBe(5);
    expect(items[0].percent).toBe(100);
  });

  it("ignores rows with a blank topic name", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "   " }),
      row({ topic_name: "" }),
    ]);
    expect(items).toHaveLength(0);
  });

  it("sorts weakest first (band order, then mastery, then name) — deterministic", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "Strong", attempts: 10, correct: 10 }), // challenge
      row({ topic_name: "Weak B", attempts: 10, correct: 5 }), // weak 50%
      row({ topic_name: "Weak A", attempts: 10, correct: 2 }), // basics 20%
      row({ topic_name: "No Data" }), // unknown
    ]);
    expect(items.map((i) => i.topic)).toEqual(["Weak A", "Weak B", "Strong", "No Data"]);
  });

  it("maps every band to its training-ladder step kind", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "a", attempts: 4, correct: 0 }), // basics 0%
      row({ topic_name: "b", attempts: 4, correct: 2 }), // weak 50%
      row({ topic_name: "c", attempts: 4, correct: 3 }), // reinforce 75%? 3/4=75 => challenge boundary
      row({ topic_name: "d", attempts: 4, correct: 4 }), // challenge 100%
    ]);
    const byTopic = new Map(items.map((i) => [i.topic, i]));
    expect(byTopic.get("a")?.stepKind).toBe("lesson");
    expect(byTopic.get("b")?.stepKind).toBe("review");
    expect(byTopic.get("d")?.stepKind).toBe("quiz");
  });

  it("handles non-numeric garbage defensively without throwing", () => {
    const items = skillMasteryViewFromRows([
      row({ topic_name: "Garbage", attempts: "10" as unknown as number, correct: NaN, mastery_level: NaN }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].band).toBe("unknown");
    expect(items[0].percent).toBeNull();
  });
});
