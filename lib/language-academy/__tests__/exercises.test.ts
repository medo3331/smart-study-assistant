// lib/language-academy/__tests__/exercises.test.ts
//
// Phase 5 — اختبارات التصحيح الحتمي للتمارين (قواعد/قراءة/استماع).

import { describe, expect, it } from "vitest";
import {
  buildClientExercise,
  checkExerciseAnswer,
  LANGUAGE_EXERCISES,
  listClientExercises,
  normalizeExerciseAnswer,
} from "../exercises";

describe("بنك التمارين", () => {
  it("معرّفات التمارين فريدة وكل التمارين ليها إجابة صحيحة", () => {
    const ids = LANGUAGE_EXERCISES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const ex of LANGUAGE_EXERCISES) {
      if (typeof ex.answer === "number") {
        expect(ex.options && ex.answer >= 0 && ex.answer < ex.options.length).toBe(true);
      } else {
        expect(typeof ex.answer).toBe("string");
        expect(ex.answer.length).toBeGreaterThan(0);
      }
    }
  });

  it("الواجهة العميلية تسقط answer وaccept", () => {
    for (const ex of LANGUAGE_EXERCISES) {
      const client = buildClientExercise(ex);
      expect(client).not.toHaveProperty("answer");
      expect(client).not.toHaveProperty("accept");
    }
  });

  it("الفلترة بالمهارة والمستوى تعمل", () => {
    const grammar = listClientExercises({ skill: "grammar" });
    expect(grammar.length).toBeGreaterThan(0);
    expect(grammar.every((e) => e.skill === "grammar")).toBe(true);
    const a1 = listClientExercises({ level: "A1" });
    expect(a1.every((e) => e.level === "A1")).toBe(true);
  });
});

describe("checkExerciseAnswer — حتمي وسيرفر-سايد", () => {
  it("اختيار من متعدد: الفهرس الصحيح ⇒ correct", () => {
    const ex = LANGUAGE_EXERCISES.find((e) => e.id === "gr-a2-1")!;
    const result = checkExerciseAnswer(ex.id, { choice: ex.answer as number });
    expect(result?.correct).toBe(true);
    // النتيجة فيها correct فقط — بلا أي كشف للمفتاح
    expect(result).not.toHaveProperty("correctAnswer");
    expect(result).not.toHaveProperty("answer");
  });

  it("اختيار من متعدد: فهرس خاطئ ⇒ incorrect", () => {
    const result = checkExerciseAnswer("gr-a2-1", { choice: 0 });
    expect(result?.correct).toBe(false);
  });

  it("إكمال نصي: تطبيع (كبير/مسافات) لا يفسد المقارنة", () => {
    expect(checkExerciseAnswer("gr-a2-2", { text: "  Watched  " })?.correct).toBe(true);
    expect(checkExerciseAnswer("gr-a1-1", { text: "AM" })?.correct).toBe(true);
    expect(checkExerciseAnswer("gr-a2-2", { text: "watch" })?.correct).toBe(false);
  });

  it("تمرين مجهول ⇒ null (سلوك آمن)", () => {
    expect(checkExerciseAnswer("nope", { choice: 0 })).toBeNull();
  });

  it("نفس المدخل ⇒ نفس النتيجة دايمًا", () => {
    const a = checkExerciseAnswer("gr-b1-1", { choice: 1 });
    const b = checkExerciseAnswer("gr-b1-1", { choice: 1 });
    expect(a).toEqual(b);
  });
});

describe("normalizeExerciseAnswer", () => {
  it("يطبع ويحجم المسافات ويوحّد الترميز", () => {
    expect(normalizeExerciseAnswer("  Hello   World ")).toBe("hello world");
    expect(normalizeExerciseAnswer("don’t")).toBe("don't");
  });
});
