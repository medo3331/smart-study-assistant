import { describe, expect, it } from "vitest";
import {
  buildCustomExerciseMessages,
  isCustomLabLanguage,
  normalizeCustomTopic,
  parseCustomExercise,
} from "../custom-exercise";

const input = { topic: "الدوال", language: "python" as const, difficulty: 2 };

const validPayload = {
  title: "دالة الجمع",
  brief: "اكتب دالة تجمع رقمين وترجع الناتج.",
  starterCode: "def add(a, b):\n    return __",
  testCases: [
    { name: "add-2-3", stdin: "", expectedStdout: "5" },
    { name: "hidden-add", stdin: "", expectedStdout: "12", hidden: true },
  ],
  hints: ["استخدم return.", "اجمع a و b."],
};

describe("توليد تمرين Coding Lab مخصص", () => {
  it("يقبل JSON صالحًا ويتحقق من الاختبارات والتلميحات", () => {
    const result = parseCustomExercise(JSON.stringify(validPayload), input);
    expect(result?.title).toBe("دالة الجمع");
    expect(result?.testCases).toHaveLength(2);
    expect(result?.testCases.some((tc) => tc.hidden)).toBe(true);
    expect(result?.hints).toHaveLength(2);
  });

  it("يقبل JSON داخل code fence", () => {
    const result = parseCustomExercise(`\`\`\`json\n${JSON.stringify(validPayload)}\n\`\`\``, input);
    expect(result?.brief).toBe(validPayload.brief);
  });

  it("يرفض خروجه بلا اختبار مخفي أو JSON غير صالح", () => {
    const noHidden = { ...validPayload, testCases: [validPayload.testCases[0]] };
    expect(parseCustomExercise(JSON.stringify(noHidden), input)).toBeNull();
    expect(parseCustomExercise("not json", input)).toBeNull();
  });

  it("ينظّم اسم الموضوع ويتحقق من اللغات", () => {
    expect(normalizeCustomTopic("  الدوال   والمتغيرات  ")).toBe("الدوال والمتغيرات");
    expect(isCustomLabLanguage("javascript")).toBe(true);
    expect(isCustomLabLanguage("ruby")).toBe(false);
  });

  it("يبني برومبت يقيّد المخرج بـJSON", () => {
    const messages = buildCustomExerciseMessages(input);
    expect(messages[0].content).toContain("JSON صالح فقط");
    expect(messages[1].content).toContain("الدوال");
  });
});
