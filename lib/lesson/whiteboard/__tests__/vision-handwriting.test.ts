import { describe, expect, it } from "vitest";
import {
  MAX_BOARD_IMAGE_DATA_URL_CHARS,
  buildVisionFeedbackMessages,
  readBoardImage,
} from "../vision-handwriting";
import { parseFeedbackResponse } from "../feedback";

const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFCSQAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("readBoardImage", () => {
  it("بيقبل data URL PNG صالح", () => {
    expect(readBoardImage(PNG_DATA_URL)).toBe(PNG_DATA_URL);
  });

  it("بيرفض أنواع صور تانية (jpeg/webp) — PNG بس", () => {
    expect(readBoardImage("data:image/jpeg;base64,iVBORw0KGgo=")).toBeNull();
    expect(readBoardImage("data:image/webp;base64,iVBORw0KGgo=")).toBeNull();
  });

  it("بيرفض قيم مش strings", () => {
    expect(readBoardImage(null)).toBeNull();
    expect(readBoardImage(undefined)).toBeNull();
    expect(readBoardImage(123)).toBeNull();
    expect(readBoardImage({})).toBeNull();
  });

  it("بيرفض حمولة base64 فاضية أو فيها حروف ممنوعة", () => {
    expect(readBoardImage("data:image/png;base64,")).toBeNull();
    expect(readBoardImage("data:image/png;base64,!!!not-base64!!!")).toBeNull();
  });

  it("بيرفض الصور الأكبر من السقف (~2MB)", () => {
    const huge = "data:image/png;base64," + "A".repeat(MAX_BOARD_IMAGE_DATA_URL_CHARS);
    expect(readBoardImage(huge)).toBeNull();
    // واللي على الحد بالظبط (prefix + payload ضمن السقف) يتقبل
    const atLimit = "data:image/png;base64," + "A".repeat(MAX_BOARD_IMAGE_DATA_URL_CHARS - 22);
    expect(readBoardImage(atLimit)).toBe(atLimit);
  });
});

describe("buildVisionFeedbackMessages", () => {
  const base = {
    mode: "check" as const,
    topic: "دورة الدم",
    boardImage: PNG_DATA_URL,
  };

  it("رسالتين: نظام بشخصية مدرّس ماجيك + قاعدة JSON، ومستخدم ب parts نص+cورة", () => {
    const msgs = buildVisionFeedbackMessages(base);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("مدرّس ماجيك");
    expect(msgs[0].content).toContain("JSON فقط");

    expect(msgs[1].role).toBe("user");
    expect(Array.isArray(msgs[1].content)).toBe(true);
    const parts = msgs[1].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(parts).toHaveLength(2);
    expect(parts[0].type).toBe("text");
    expect(parts[1].type).toBe("image_url");
    expect(parts[1].image_url?.url).toBe(PNG_DATA_URL);
  });

  it("البرومبت بيطلب قراءة الخط من الصورة وبنفس مخطط JSON", () => {
    const msgs = buildVisionFeedbackMessages(base);
    const parts = msgs[1].content as Array<{ type: string; text?: string }>;
    const text = parts[0].text ?? "";
    expect(text).toContain("دورة الدم");
    expect(text).toContain("صورة السبورة");
    expect(text).toContain("خط يده");
    expect(text).toContain('"commentary"');
    expect(text).toContain('"marks"');
    expect(text).toContain('"overlays"');
  });

  it("وضع الفهم مش بيطلب score — والامتحاني بيطلبها", () => {
    const understand = buildVisionFeedbackMessages({ ...base, mode: "understand" });
    const uText = (understand[1].content as Array<{ text?: string }>)[0].text ?? "";
    expect(uText).toContain("مفيش score");

    const exam = buildVisionFeedbackMessages({ ...base, mode: "exam_check" });
    const eText = (exam[1].content as Array<{ text?: string }>)[0].text ?? "";
    expect(eText).toContain("score");
    expect(eText).toContain("امتحان");
  });

  it("السؤال وعناوين الفصول ونقاط الضعف السابقة بيدخلوا البرومبت", () => {
    const msgs = buildVisionFeedbackMessages({
      ...base,
      question: "حل مسألة التفريغ",
      chapterTitles: ["القلب", "الأوردة"],
      previousWeakSpots: ["بيخلط بين الأوردة والشرايين"],
    });
    const text = (msgs[1].content as Array<{ text?: string }>)[0].text ?? "";
    expect(text).toContain("حل مسألة التفريغ");
    expect(text).toContain("القلب");
    expect(text).toContain("الأوردة");
    expect(text).toContain("بيخلط بين الأوردة والشرايين");
  });
});

describe("parseFeedbackResponse (نفس بوابة الرؤية)", () => {
  it("بيتحقق رد الرؤية بنفس schema المسار النصي", () => {
    const parsed = parseFeedbackResponse(
      JSON.stringify({
        commentary: "كتبك واضح والصح كده",
        marks: [{ index: 0, verdict: "correct", note: "المعادلة صح" }],
        overlays: [{ kind: "text", x: 600, y: 420, text: "✓", color: "green" }],
        strengths: ["الخط واضح"],
        weakSpots: ["نسيان خطوة"],
        score: 85,
      }),
    );
    expect(parsed.commentary).toBe("كتبك واضح والصح كده");
    expect(parsed.marks).toHaveLength(1);
    expect(parsed.marks[0].verdict).toBe("correct");
    expect(parsed.overlays).toHaveLength(1);
    expect(parsed.feedback.score).toBe(85);
    expect(parsed.feedback.weakSpots).toEqual(["نسيان خطوة"]);
  });

  it("يرمي على JSON مكسور أو commentary فاضي", () => {
    expect(() => parseFeedbackResponse("مش json")).toThrow();
    expect(() => parseFeedbackResponse(JSON.stringify({ commentary: "  " }))).toThrow();
  });
});
