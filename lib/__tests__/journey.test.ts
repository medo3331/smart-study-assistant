import { describe, expect, it } from "vitest";

import { buildJourneyPhases } from "../journey";
import type { ExamPlan } from "../exam-plans";

function plan(partial: {
  days: Array<{
    id?: string;
    kind: "content" | "review" | "quiz";
    studyDate: string;
    isDone: boolean;
    lectureIds?: string[];
    title?: string;
  }>;
}): ExamPlan {
  return {
    id: "plan-1",
    subject: "Cryptography",
    examDate: "2026-01-23",
    sourceText: null,
    isArchived: false,
    createdAt: "2026-01-01T00:00:00Z",
    days: partial.days.map((d, i) => ({
      id: d.id ?? `day-${i}`,
      dayNumber: i + 1,
      studyDate: d.studyDate,
      kind: d.kind,
      title: d.title ?? `يوم ${i + 1}`,
      description: "",
      isDone: d.isDone,
      lectureIds: d.lectureIds ?? [],
      documentIds: [],
    })),
  };
}

const today = "2026-01-15";
const titles = { lec1: "Lecture 1 — AES Basics", lec2: "Lecture 2 — RSA", lec3: "Lecture 3 — Hashing" };

describe("buildJourneyPhases — مراحل مستخلصة من الخطة الفعلية", () => {
  it("الرحلة الكاملة: تشخيص + محاضرات + مراجعة + محاكاة", () => {
    const phases = buildJourneyPhases({
      plan: plan({
        days: [
          { kind: "content", studyDate: "2026-01-13", isDone: true, lectureIds: ["lec1"] },
          { kind: "content", studyDate: "2026-01-15", isDone: false, lectureIds: ["lec2"] },
          { kind: "content", studyDate: "2026-01-17", isDone: false, lectureIds: ["lec3"] },
          { kind: "review", studyDate: "2026-01-20", isDone: false, title: "مراجعة شاملة" },
          { kind: "quiz", studyDate: "2026-01-23", isDone: false, title: "امتحان المحاكاة" },
        ],
      }),
      today,
      titles,
      hasDiagnostic: true,
    });

    expect(phases.map((p) => p.key)).toEqual(["diagnostic", "lectures", "practice", "final"]);
    expect(phases[0].status).toBe("done");
    expect(phases[1].status).toBe("current");
    expect(phases[1].lectures.map((n) => n.status)).toEqual(["done", "current", "pending"]);
    expect(phases[1].lectures[1].title).toBe("Lecture 2 — RSA");
    expect(phases[2].days.length).toBe(1);
    expect(phases[3].days.length).toBe(1);
  });

  it("مفيش تشخيص ⇒ المرحلة معلّقة — الصدق قبل الترتيب", () => {
    const phases = buildJourneyPhases({
      plan: plan({ days: [{ kind: "content", studyDate: "2026-01-15", isDone: false, lectureIds: ["lec1"] }] }),
      today,
      titles,
      hasDiagnostic: false,
    });
    expect(phases[0].status).toBe("pending");
  });

  it("مفيش أيام مراجعة ⇒ مرحلة المراجعة تتشال (مش هيكل فارغ)", () => {
    const phases = buildJourneyPhases({
      plan: plan({ days: [{ kind: "content", studyDate: "2026-01-15", isDone: false, lectureIds: ["lec1"] }] }),
      today,
      titles,
      hasDiagnostic: true,
    });
    expect(phases.map((p) => p.key)).toEqual(["diagnostic", "lectures"]);
  });

  it("محاضرة مغطية بأيام متعددة: نجاح أي يوم ⇒ مكتملة", () => {
    const phases = buildJourneyPhases({
      plan: plan({
        days: [
          { kind: "content", studyDate: "2026-01-14", isDone: false, lectureIds: ["lec1"] },
          { kind: "content", studyDate: "2026-01-15", isDone: true, lectureIds: ["lec1", "lec2"] },
        ],
      }),
      today,
      titles,
      hasDiagnostic: true,
    });
    const lectures = phases[1].lectures;
    expect(lectures.find((n) => n.lectureId === "lec1")?.status).toBe("done");
    expect(lectures.find((n) => n.lectureId === "lec2")?.status).toBe("done");
  });

  it("عنوان محاضرة ناقص ⇒ null (مش اسم مصطنع)", () => {
    const phases = buildJourneyPhases({
      plan: plan({ days: [{ kind: "content", studyDate: "2026-01-15", isDone: false, lectureIds: ["unknown-id"] }] }),
      today,
      titles,
      hasDiagnostic: true,
    });
    expect(phases[1].lectures[0].title).toBeNull();
  });

  it("يوم فات وما اتعملش ⇒ current (متأخر) مش pending", () => {
    const phases = buildJourneyPhases({
      plan: plan({ days: [{ kind: "content", studyDate: "2026-01-10", isDone: false, lectureIds: ["lec1"] }] }),
      today,
      titles,
      hasDiagnostic: true,
    });
    expect(phases[1].status).toBe("current");
    expect(phases[1].lectures[0].status).toBe("current");
    expect(phases[1].lectures[0].studyDate).toBe("2026-01-10");
  });
});
