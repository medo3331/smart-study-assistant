import { describe, it, expect } from "vitest";
import { extractWeaknesses, orderByWeakness } from "@/lib/smart-flashcards";

const lecturesByDay = new Map([
  ["day-aes", [{ id: "lec-aes", title: "AES" }]],
  ["day-rsa", [{ id: "lec-rsa", title: "RSA" }]],
]);

const attempt = (dayId: string | null, questions: unknown, answers: unknown) => ({ dayId, questions, answers });

const q = (question: string, options: string[], correctIndex: number) => ({ question, options, correctIndex });

describe("extractWeaknesses", () => {
  it("أسئلة الطالب الغلط فيها بتطلع بجوابها الصحيح والمحاضرة الضعيفة بتتحدد", () => {
    const r = extractWeaknesses(
      [
        attempt(
          "day-aes",
          [q("ما هو AES؟", ["شيفرة", "معيار تشفير", "هاش", "توقيع"], 1), q("AES متماثل؟", ["نعم", "لا"], 0)],
          [0, 0] // غلط في الأول، صح في التاني
        ),
      ],
      lecturesByDay
    );
    expect(r.weakLectureIds).toEqual(["lec-aes"]);
    expect(r.wrongQuestions).toHaveLength(1);
    expect(r.wrongQuestions[0]).toEqual({
      lectureId: "lec-aes",
      lectureTitle: "AES",
      question: "ما هو AES؟",
      correctAnswer: "معيار تشفير",
    });
  });

  it("محاولة كلها صح ⇒ مفيش ضعف", () => {
    const r = extractWeaknesses(
      [attempt("day-rsa", [q("RSA غير متماثل؟", ["نعم", "لا"], 0)], [0])],
      lecturesByDay
    );
    expect(r.weakLectureIds).toEqual([]);
    expect(r.wrongQuestions).toEqual([]);
  });

  it("أسئلة ناقصة البيانات بتتتجاهل — مفيش جواب مخترع", () => {
    const r = extractWeaknesses(
      [
        attempt("day-aes", [null, { question: "سؤال" }, q("سليم", ["أ", "ب"], 5), q("تاني سليم", ["صح", "غلط"], 0)], [1, 1, 0, 1]),
      ],
      lecturesByDay
    );
    // الأولين مش صالحين، التالت correctIndex خارج النطاق، الرابع غلط صالح
    expect(r.wrongQuestions).toHaveLength(1);
    expect(r.wrongQuestions[0].question).toBe("تاني سليم");
  });

  it("يوم مش مربوط بمحاضرات أو answers ناقصة ⇒ تجاهل آمن", () => {
    const r = extractWeaknesses(
      [
        attempt("day-unknown", [q("س", ["أ", "ب"], 0)], [1]),
        attempt(null, [q("س", ["أ", "ب"], 0)], [1]),
        attempt("day-rsa", "مش مصفوفة", [1]),
      ],
      lecturesByDay
    );
    expect(r.weakLectureIds).toEqual([]);
    expect(r.wrongQuestions).toEqual([]);
  });

  it("ترتيب الأحدث بيتحفظ — أخطاء أحدث محاولة الأول", () => {
    const r = extractWeaknesses(
      [
        attempt("day-aes", [q("قديم", ["أ", "ب"], 0)], [1]),
        attempt("day-rsa", [q("جديد", ["أ", "ب"], 0)], [1]),
      ],
      lecturesByDay
    );
    expect(r.wrongQuestions[0].question).toBe("قديم");
    expect(r.wrongQuestions[1].question).toBe("جديد");
  });
});

describe("orderByWeakness", () => {
  it("بطاقات المحاضرات الضعيفة الأول", () => {
    const cards = [
      { lectureId: "lec-rsa", label: "rsa1" },
      { lectureId: "lec-aes", label: "aes1" },
      { lectureId: "lec-rsa", label: "rsa2" },
    ];
    const ordered = orderByWeakness(cards, ["lec-aes"]);
    expect(ordered[0].label).toBe("aes1");
    expect(ordered).toHaveLength(3);
  });

  it("مفيش ضعف ⇒ نفس الترتيب", () => {
    const cards = [{ lectureId: "a", label: "x" }];
    expect(orderByWeakness(cards, [])).toBe(cards);
  });
});
