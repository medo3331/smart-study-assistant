import { describe, expect, it } from "vitest";
import {
  MAX_ASK_ANSWER_CHARS,
  MAX_ASK_QUESTION_CHARS,
  buildAskMessages,
  parseAskResponse,
  readAskQuestion,
  readChapterTitles,
} from "../ask";

const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFCSQAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("readAskQuestion", () => {
  it("بيقلّم السؤال ويقصّه عند السقف", () => {
    expect(readAskQuestion("  ده إيه؟  ")).toBe("ده إيه؟");
    expect(readAskQuestion("س".repeat(MAX_ASK_QUESTION_CHARS + 50))).toHaveLength(MAX_ASK_QUESTION_CHARS);
  });

  it("بيرجع فاضي لغير strings أو السؤال الفاضي", () => {
    expect(readAskQuestion(null)).toBe("");
    expect(readAskQuestion(42)).toBe("");
    expect(readAskQuestion("   ")).toBe("");
  });
});

describe("readChapterTitles", () => {
  it("بيفلتر غير Strings ويقلّم ويحدّ من 12 عنوان", () => {
    const titles = readChapterTitles([" القلب ", 5, "", "الأوردة", "x".repeat(200)]);
    expect(titles).toEqual(["القلب", "الأوردة", "x".repeat(120)]);

    const many = readChapterTitles(Array.from({ length: 20 }, (_, i) => `فصل ${i}`));
    expect(many).toHaveLength(12);
  });

  it("بيرجع فاضي لو المدخل مش array", () => {
    expect(readChapterTitles(null)).toEqual([]);
    expect(readChapterTitles("فصل")).toEqual([]);
  });
});

describe("buildAskMessages", () => {
  it("من غير صورة: رسالتين نصيتين — نظام بشخصية مدرّس ماجيك + سؤال وسياق الدرس", () => {
    const msgs = buildAskMessages({ question: "ده إيه؟", topic: "دورة الدم" });
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("مدرّس ماجيك");
    expect(msgs[1].role).toBe("user");
    expect(typeof msgs[1].content).toBe("string");
    expect(msgs[1].content).toContain("ده إيه؟");
    expect(msgs[1].content).toContain("دورة الدم");
    expect(msgs[1].content).toContain("المصري المنطوق");
  });

  it("مع صورة: user content parts (نص + image_url) والموديل بيعتمد على الرسم", () => {
    const msgs = buildAskMessages({
      question: "ليه السهم ده طالع لفوق؟",
      topic: "القلب",
      chapterTitles: ["الغرف", "الصمامات"],
      boardImage: PNG_DATA_URL,
    });
    expect(msgs).toHaveLength(2);
    const parts = msgs[1].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(Array.isArray(msgs[1].content)).toBe(true);
    expect(parts).toHaveLength(2);
    expect(parts[0].type).toBe("text");
    expect(parts[0].text).toContain("ليه السهم ده طالع لفوق؟");
    expect(parts[0].text).toContain("معتمداً على الرسم نفسه");
    expect(parts[0].text).toContain("الصمامات");
    expect(parts[1].type).toBe("image_url");
    expect(parts[1].image_url?.url).toBe(PNG_DATA_URL);
  });

  it("boardImage فاضي (null) ⇒ مسار نصي عادي", () => {
    const msgs = buildAskMessages({ question: "ده إيه؟", boardImage: null });
    expect(typeof msgs[1].content).toBe("string");
  });
});

describe("parseAskResponse", () => {
  it("بيقلّم الرد ويقصّه عند السقف", () => {
    expect(parseAskResponse("  ده القلب.  ")).toBe("ده القلب.");
    expect(parseAskResponse("ا".repeat(MAX_ASK_ANSWER_CHARS + 100))).toHaveLength(MAX_ASK_ANSWER_CHARS);
  });

  it("يرمي على الرد الفاضي", () => {
    expect(() => parseAskResponse("   ")).toThrow();
    expect(() => parseAskResponse("")).toThrow();
  });
});
