import { describe, it, expect } from "vitest";
import { modelSupports, selectModelForTask, taskRequiresImage } from "../../ai/capabilities";

describe("Phase 3D capabilities", () => {
  it("groq text model does not support images", () => {
    expect(modelSupports("openai/gpt-oss-20b", "text")).toBe(true);
    expect(modelSupports("openai/gpt-oss-20b", "image")).toBe(false);
  });
  it("gemini supports images", () => {
    expect(modelSupports("gemini-3.1-flash-lite", "image")).toBe(true);
  });
  it("selects gemini for image only when key exists", () => {
    expect(selectModelForTask("image_understanding", { GEMINI_API_KEY: "k", GROQ_API_KEY: "g" })).toBe("gemini-3.1-flash-lite");
    // llama-3.2-11b-vision-preview اتشالت من Groq — Groq لوحده مبقاش بيرجّع موديل رؤية.
    expect(selectModelForTask("image_understanding", { GROQ_API_KEY: "g" })).toBeNull();
    expect(selectModelForTask("image_understanding", { OPENROUTER_API_KEY: "o" })).toBe("nvidia/nemotron-3.5-super-vl:free");
    expect(selectModelForTask("image_understanding", {})).toBeNull();
  });
  it("text tasks use groq", () => {
    expect(selectModelForTask("text_chat", { GROQ_API_KEY: "g" })).toBe("openai/gpt-oss-20b");
  });
  it("taskRequiresImage", () => {
    expect(taskRequiresImage("image_understanding")).toBe(true);
    expect(taskRequiresImage("text_chat")).toBe(false);
  });
});