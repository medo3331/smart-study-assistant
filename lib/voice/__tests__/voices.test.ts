import { describe, expect, it, vi, beforeEach } from "vitest";
import { elevenVoiceIds, nextElevenVoiceId } from "../voices";
import { NARRATION_STYLES, nextNarrationStyle, narrationStyleDirective } from "../../lesson/whiteboard/tutor-persona";

describe("voices.ts — تدوير الأصوات المصرية", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("مفيش أصوات متظبطة ⇒ قايمة فاضية وnext بيرجع null", () => {
    expect(elevenVoiceIds()).toEqual([]);
    expect(nextElevenVoiceId()).toBeNull();
  });

  it("الصوت المفرد بيتقرا كاحتياطي", () => {
    vi.stubEnv("ELEVENLABS_TTS_VOICE_ID", "egy-voice");
    expect(elevenVoiceIds()).toEqual(["egy-voice"]);
  });

  it("القايمة المفصولة بفواصل + المفرد من غير تكرار", () => {
    vi.stubEnv("ELEVENLABS_TTS_VOICE_IDS", " v1, v2 ,v1 ");
    vi.stubEnv("ELEVENLABS_TTS_VOICE_ID", "v3");
    expect(elevenVoiceIds()).toEqual(["v1", "v2", "v3"]);
  });

  it("التدوير بيعدّي على كل الأصوات بالتناوب", () => {
    vi.stubEnv("ELEVENLABS_TTS_VOICE_IDS", "v1,v2");
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) seen.add(nextElevenVoiceId() ?? "");
    expect(seen).toEqual(new Set(["v1", "v2"]));
  });
});

describe("tutor-persona — تنويع أسلوب الشرح", () => {
  it("ست أساليب افتتاحية مختلفة موجودة", () => {
    expect(NARRATION_STYLES.length).toBeGreaterThanOrEqual(6);
    const ids = NARRATION_STYLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("التدوير بيعدّي على الأساليب بالتناوب", () => {
    const seen = new Set<string>();
    for (let i = 0; i < NARRATION_STYLES.length; i++) seen.add(nextNarrationStyle().id);
    expect(seen.size).toBe(NARRATION_STYLES.length);
  });

  it("التعليمات بتمنع تكرار «لاحظ إن»", () => {
    expect(narrationStyleDirective()).toContain("لاحظ إن");
  });
});
