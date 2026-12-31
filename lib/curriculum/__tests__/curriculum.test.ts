import { describe, expect, it } from "vitest";
import { curriculumCreditCost } from "../../ai/credit-pricing";
import {
  buildCurriculumDays,
  buildEducationalContext,
  buildEnrichmentMessages,
  buildManualOutline,
  buildOutlineMessages,
  chunkOutline,
  parseEnrichment,
  parseOutline,
} from "../prompts";
import {
  CURRICULUM_MAX_LESSONS,
  CurriculumGenerationError,
  type CurriculumGenerationInput,
} from "../types";

function input(lessonCount: number): CurriculumGenerationInput {
  return {
    subject: "Computer Networks",
    category: "دراسة أكاديمية",
    level: "intermediate",
    lessonCount,
    focusTopics: ["OSI Model"],
    personaContext: "طالب جامعي",
  };
}

function outlineJson(count: number, topics?: string[]): string {
  return JSON.stringify({
    isValid: true,
    outline: Array.from({ length: count }, (_, index) => ({
      day: index + 1,
      title: `عنوان ${index + 1}`,
      topic: topics?.[index] ?? `موضوع ${index + 1}`,
      kind: "content",
    })),
  });
}

describe("curriculum pricing", () => {
  it("charges 1 credit per 10 lessons", () => {
    expect(curriculumCreditCost(3)).toBe(1);
    expect(curriculumCreditCost(10)).toBe(1);
    expect(curriculumCreditCost(11)).toBe(2);
    expect(curriculumCreditCost(30)).toBe(3);
    expect(curriculumCreditCost(CURRICULUM_MAX_LESSONS)).toBe(5);
  });
});

describe("curriculum outline validation", () => {
  it("returns exactly the requested count", () => {
    const parsed = parseOutline(outlineJson(3), input(3));
    expect(parsed).toHaveLength(3);
    expect(parsed.map((lesson) => lesson.day)).toEqual([1, 2, 3]);
  });

  it("slices an over-long outline instead of accepting extra lessons", () => {
    const parsed = parseOutline(outlineJson(5), input(3));
    expect(parsed).toHaveLength(3);
  });

  it("forces the last lesson to be a review", () => {
    const parsed = parseOutline(outlineJson(3), input(3));
    expect(parsed[2].kind).toBe("review");
    expect(parsed[2].topic).toContain("مراجعة");
  });

  it("rejects a short outline with a retryable error", () => {
    try {
      parseOutline(outlineJson(2), input(3));
      throw new Error("expected parseOutline to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CurriculumGenerationError);
      expect((error as CurriculumGenerationError).retryable).toBe(true);
      expect((error as CurriculumGenerationError).code).toBe("COUNT_MISMATCH");
    }
  });

  it("rejects duplicate topics", () => {
    expect(() =>
      parseOutline(outlineJson(3, ["TCP", "TCP", "Routing"]), input(3))
    ).toThrow(CurriculumGenerationError);
  });

  it("does not retry when the model says the subject is invalid", () => {
    try {
      parseOutline(JSON.stringify({ isValid: false, reason: "اسم المادة غير واضح." }), input(3));
      throw new Error("expected parseOutline to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CurriculumGenerationError);
      expect((error as CurriculumGenerationError).retryable).toBe(false);
      expect((error as CurriculumGenerationError).status).toBe(422);
    }
  });
});

describe("curriculum expansion", () => {
  it("starts new lessons at the requested day and keeps the final review", () => {
    const parsed = parseOutline(outlineJson(3), {
      ...input(3),
      startDay: 4,
      existingTopics: ["OSI Model", "Routing"],
    });
    expect(parsed.map((lesson) => lesson.day)).toEqual([4, 5, 6]);
    expect(parsed[2].kind).toBe("review");
    expect(parsed[2].topic).toContain("مراجعة");
  });

  it("rejects a topic that already exists in the previous curriculum", () => {
    expect(() =>
      parseOutline(outlineJson(3, ["Routing", "TCP", "DNS"]), {
        ...input(3),
        startDay: 4,
        existingTopics: ["OSI Model", "Routing"],
      })
    ).toThrow(CurriculumGenerationError);
  });
});

describe("manual lesson names from the student", () => {
  it("keeps the student's topics exactly and does not force a review lesson", () => {
    const parsed = buildManualOutline({
      ...input(3),
      manualTopics: ["الموصّلات", "العوامل المؤثرة على المناخ", "التغير المناخي"],
    });
    expect(parsed.map((lesson) => lesson.topic)).toEqual([
      "الموصّلات",
      "العوامل المؤثرة على المناخ",
      "التغير المناخي",
    ]);
    expect(parsed.map((lesson) => lesson.day)).toEqual([1, 2, 3]);
    expect(parsed.every((lesson) => lesson.kind === "content")).toBe(true);
  });

  it("rejects duplicate student topics", () => {
    expect(() =>
      buildManualOutline({ ...input(2), manualTopics: ["الديناميكا", "الديناميكا"] })
    ).toThrow(CurriculumGenerationError);
  });

  it("rejects a count that does not match the requested lessons", () => {
    expect(() =>
      buildManualOutline({ ...input(3), manualTopics: ["درس واحد", "درس اتنين"] })
    ).toThrow(CurriculumGenerationError);
  });
});

describe("curriculum enrichment validation", () => {
  it("maps descriptions by day and requires every day", () => {
    const outline = parseOutline(outlineJson(2), { ...input(2) });
    const batch = chunkOutline(outline)[0];
    const raw = JSON.stringify({
      isValid: true,
      days: [
        { day: 1, description: "وصف أول" },
        { day: 2, description: "وصف تاني" },
      ],
    });
    const descriptions = parseEnrichment(raw, batch);
    expect(descriptions.get(1)).toBe("وصف أول");
    expect(descriptions.get(2)).toBe("وصف تاني");
  });

  it("rejects a batch with a missing description", () => {
    const outline = parseOutline(outlineJson(2), { ...input(2) });
    const batch = chunkOutline(outline)[0];
    const raw = JSON.stringify({ isValid: true, days: [{ day: 1, description: "وصف" }] });
    expect(() => parseEnrichment(raw, batch)).toThrow(CurriculumGenerationError);
  });

  it("refuses to build days with a missing description", () => {
    const outline = parseOutline(outlineJson(2), { ...input(2) });
    const descriptions = new Map<number, string>([[1, "وصف"]]);
    expect(() => buildCurriculumDays(outline, descriptions)).toThrow(
      CurriculumGenerationError
    );
  });
});

describe("educational context injection (B4.0.2g-f)", () => {
  it("buildEducationalContext handles nulls (empty → no injection)", () => {
    expect(buildEducationalContext({})).toBe("");
    expect(buildEducationalContext({ stage: null, grade: null, track: null })).toBe("");
  });

  it("buildEducationalContext includes only the available parts", () => {
    const onlyTrack = buildEducationalContext({ track: "الفنون" });
    expect(onlyTrack).toContain("المسار: الفنون");
    expect(onlyTrack).not.toContain("المرحلة");

    const full = buildEducationalContext({ stage: "ثانوية عامة", grade: "أولى ثانوي", track: "الفنون" });
    expect(full).toContain("المرحلة: ثانوية عامة");
    expect(full).toContain("الصف: أولى ثانوي");
    expect(full).toContain("المسار: الفنون");
  });

  it("outline system prompt carries the strict subject constraint + learner context", () => {
    const messages = buildOutlineMessages(input(3));
    const system = messages[0].content as string;
    expect(system).toContain('مادة "Computer Networks"');
    expect(system).toContain("ممنوع تماماً دروس برمجة");
    expect(system).toContain("سياق المتعلم: طالب جامعي");
  });

  it("enrichment prompt carries the subject-bound guarantee", () => {
    const outline = parseOutline(outlineJson(2), input(2));
    const messages = buildEnrichmentMessages(input(2), outline);
    const system = messages[0].content as string;
    expect(system).toContain("ممنوع إدخال مفاهيم خارج المادة");
  });
});

describe("curriculum batching", () => {
  it("splits into batches of 10", () => {
    const outline = parseOutline(outlineJson(25), input(25));
    const batches = chunkOutline(outline);
    expect(batches).toHaveLength(3);
    expect(batches[0]).toHaveLength(10);
    expect(batches[1]).toHaveLength(10);
    expect(batches[2]).toHaveLength(5);
  });
});
