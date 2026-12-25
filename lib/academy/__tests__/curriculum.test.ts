// lib/academy/__tests__/curriculum.test.ts
//
// Phase 4 — اختبارات المنهج الحتمي واشتقاق الـ roadmap من أدلة الإتقان الحقيقية.

import { describe, it, expect } from "vitest";
import {
  ACADEMY_LESSONS,
  buildAcademyRoadmap,
  getAcademyLesson,
  lessonMatchesMastery,
  lessonsWithoutSeedMatch,
  listAcademyLessons,
  listAcademyProjects,
  startingLessonIdForLevel,
} from "../curriculum";

describe("المنهج المتسلسل — حتمي ومكتمل", () => {
  it("الدروس مرتبة بالتسلسل وبدون معرّفات مكررة", () => {
    const lessons = listAcademyLessons();
    expect(lessons.length).toBeGreaterThanOrEqual(8);
    const seqs = lessons.map((l) => l.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(lessons.map((l) => l.id)).size).toBe(lessons.length);
  });

  it("يغطي المواضيع المطلوبة بالترتيب قبل المشاريع", () => {
    const ids = listAcademyLessons().map((l) => l.id);
    const order = [
      "variables-types",
      "input-output",
      "conditions",
      "loops",
      "functions",
      "lists-dicts",
    ];
    let lastIndex = -1;
    for (const id of order) {
      const index = ids.indexOf(id);
      expect(index).toBeGreaterThan(lastIndex);
      lastIndex = index;
    }
    // المشاريع بعد كل الدروس الأساسية.
    const firstProject = ids.findIndex((id) => id.startsWith("project-"));
    expect(firstProject).toBeGreaterThan(ids.indexOf("lists-dicts"));
  });

  it("كل الدروس Python وترتبط بموضوع مختبر", () => {
    for (const lesson of ACADEMY_LESSONS) {
      expect(lesson.language).toBe("python");
      expect(lesson.labTopic.trim().length).toBeGreaterThan(0);
    }
  });

  it("لا يحوي المحتوى أي test cases أو تلميحات مخفية", () => {
    const json = JSON.stringify(ACADEMY_LESSONS);
    expect(json).not.toContain("expectedStdout");
    expect(json).not.toContain("test_cases");
    expect(json).not.toContain("hints");
  });

  it("getAcademyLesson / listAcademyProjects", () => {
    expect(getAcademyLesson("loops")?.seq).toBe(4);
    expect(getAcademyLesson("nope")).toBeNull();
    expect(listAcademyProjects().every((p) => p.kind === "project")).toBe(true);
  });
});

describe("نقطة البداية حسب مستوى التحديد", () => {
  it("خريطة Levels ⇒ أول درس", () => {
    expect(startingLessonIdForLevel("beginner")).toBe("variables-types");
    expect(startingLessonIdForLevel("elementary")).toBe("conditions");
    expect(startingLessonIdForLevel("intermediate")).toBe("functions");
  });
});

describe("مطابقة موضوعات الإتقان للدروس", () => {
  const loops = getAcademyLesson("loops")!;
  it("مطابقة دقيقة صريحة ضد aliases البذور", () => {
    expect(lessonMatchesMastery(loops, "loops-basics")).toBe(true);
    expect(lessonMatchesMastery(loops, " Loops-Sum ")).toBe(true); // تطبيع case/مسافات
    expect(lessonMatchesMastery(loops, "functions-double")).toBe(false);
    expect(lessonMatchesMastery(loops, "")).toBe(false);
  });

  it("لا False matches: موضوعات غير مترابطة والنصوص القصيرة لا تطابق", () => {
    expect(lessonMatchesMastery(loops, "math-algebra")).toBe(false);
    expect(lessonMatchesMastery(loops, "lo")).toBe(false); // قصيرة — كان includes فضفاض
    expect(lessonMatchesMastery(loops, "in")).toBe(false);
    expect(lessonMatchesMastery(loops, "loops-basics-extra")).toBe(false); // ليس alias صريح
    expect(lessonMatchesMastery(loops, "loops")).toBe(false); // topicKey وحده ليس دليلًا
  });
});

describe("lessonsWithoutSeedMatch — كل درس قابل للاكتمال من أدلة المختبر", () => {
  it("قائمة بذور مكتملة ⇒ لا دروس متروكة", () => {
    const seedTopics = [
      "variables-sum",
      "input-greeting",
      "conditions-even-odd",
      "loops-basics",
      "functions-double",
      "lists-max",
      "project-calculator-basic",
      "project-todo-basic",
    ];
    expect(lessonsWithoutSeedMatch(seedTopics)).toEqual([]);
  });

  it("موضوع مفقود ⇒ الدرس المطابق يظهر في القائمة", () => {
    // بدون أي موضوع loops ⇒ درس loops متروك.
    const withoutLoops = [
      "variables-sum",
      "input-greeting",
      "conditions-even-odd",
      "functions-double",
      "lists-max",
      "project-calculator-basic",
      "project-todo-basic",
    ];
    const missing = lessonsWithoutSeedMatch(withoutLoops);
    expect(missing.map((l) => l.id)).toContain("loops");
  });

  it("كل درس في المنهج له topicKey غير فارغ (شرط المطابقة)", () => {
    for (const lesson of listAcademyLessons()) {
      expect(lesson.topicKey.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("buildAcademyRoadmap — بلا نسب مخترَعة", () => {
  it("بلا أدلة: الدرس الحالي = بداية المستوى، والباقي قادم وبلا نسب", () => {
    const roadmap = buildAcademyRoadmap([], "elementary");
    expect(roadmap.currentLessonId).toBe("conditions");
    const current = roadmap.lessons.find((l) => l.id === "conditions");
    expect(current?.status).toBe("current");
    expect(roadmap.lessons.find((l) => l.id === "variables-types")?.status).toBe("upcoming");
    expect(roadmap.lessons.every((l) => l.masteryPercent === null)).toBe(true);
  });

  it("دليل reinforce ⇒ الدرس مكتمل ولا يظهر كنسبة مخترَعة", () => {
    const roadmap = buildAcademyRoadmap([
      { topic: "variables-sum", band: "reinforce", percent: 80 },
    ]);
    const variables = roadmap.lessons.find((l) => l.id === "variables-types");
    expect(variables?.status).toBe("completed");
    expect(variables?.masteryPercent).toBe(80);
    // الحالي = أول غير مكتمل (input-output).
    expect(roadmap.currentLessonId).toBe("input-output");
  });

  it("دليل basics/weak لا يكمل درسًا", () => {
    const roadmap = buildAcademyRoadmap([
      { topic: "loops-basics", band: "weak", percent: 55 },
    ]);
    const loops = roadmap.lessons.find((l) => l.id === "loops");
    expect(loops?.status).not.toBe("completed");
    expect(loops?.masteryPercent).toBe(55); // النسبة الحقيقية تظهر لكن الدرس غير مكتمل
  });

  it("ارتداد (regression): ANY مطابقة متقنة تكفي — مطابقة متقنة + مطابقة weak معًا ⇒ مكتمل", () => {
    const roadmap = buildAcademyRoadmap([
      { topic: "loops-basics", band: "weak", percent: 40 },
      { topic: "loops-sum", band: "challenge", percent: 90 },
    ]);
    const loops = roadmap.lessons.find((l) => l.id === "loops");
    expect(loops?.status).toBe("completed");
    expect(loops?.masteryPercent).toBe(90); // من الدليل المتقن
  });

  it("تصفية cross-domain: دليل.domain != programming لا يكمل درسًا", () => {
    const roadmap = buildAcademyRoadmap([
      { topic: "loops-sum", band: "challenge", percent: 95, domain: "mathematics" },
    ]);
    const loops = roadmap.lessons.find((l) => l.id === "loops");
    expect(loops?.status).not.toBe("completed");
    expect(loops?.masteryPercent).toBeNull(); // الدليل المستبعد لا يعطي نسبة

    const programmingDomain = buildAcademyRoadmap([
      { topic: "loops-sum", band: "challenge", percent: 95, domain: "programming" },
    ]);
    expect(programmingDomain.lessons.find((l) => l.id === "loops")?.status).toBe("completed");
  });

  it("كل الدروس مكتملة ⇒ لا يتم إلغاء حالة completed", () => {
    const allMastered = listAcademyLessons().flatMap((l) =>
      l.evidenceTopics.map((topic) => ({
        topic,
        band: "challenge",
        percent: 90,
      })),
    );
    const roadmap = buildAcademyRoadmap(allMastered);
    expect(roadmap.lessons.every((l) => l.status === "completed")).toBe(true);
  });
});
