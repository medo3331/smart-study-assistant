// lib/language-academy/__tests__/speaking.test.ts
//
// Phase 5 — اختبارات تصحيح التحدث الحتمي (مطابقة نصية للتفريغ).

import { describe, expect, it } from "vitest";
import {
  listClientSpeakingPhrases,
  normalizeSpeech,
  SPEAKING_PHRASES,
  scoreSpeakingTranscript,
  SPEAKING_PASS_RATIO,
} from "../speaking";

describe("بنك جمل التحدث", () => {
  it("معرّفات الجمل فريدة وتغطي مستويات متعددة", () => {
    const ids = SPEAKING_PHRASES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(SPEAKING_PHRASES.map((p) => p.level)).size).toBeGreaterThan(1);
  });

  it("listClientSpeakingPhrases يفلتر بالمستوى", () => {
    const a1 = listClientSpeakingPhrases("A1");
    expect(a1.length).toBeGreaterThan(0);
    expect(a1.every((p) => p.level === "A1")).toBe(true);
  });
});

describe("scoreSpeakingTranscript — حتمي", () => {
  const phrase = SPEAKING_PHRASES[0]; // "Hello, my name is Ahmed."

  it("التفريغ المطابق تمامًا ⇒ score 1 و passed", () => {
    const result = scoreSpeakingTranscript(phrase.id, "Hello my name is Ahmed");
    expect(result?.score).toBe(1);
    expect(result?.passed).toBe(true);
  });

  it("التطبيع (نقطة، كبير، مسافات) لا يفسد المقارنة", () => {
    const result = scoreSpeakingTranscript(phrase.id, "  HELLO, My Name Is Ahmed. ");
    expect(result?.passed).toBe(true);
  });

  it("تفريغ جزئي ⇒ نسبة حقيقية أقل من الحد", () => {
    const result = scoreSpeakingTranscript(phrase.id, "hello");
    expect(result?.score).toBeGreaterThan(0);
    expect(result?.score).toBeLessThan(SPEAKING_PASS_RATIO);
    expect(result?.passed).toBe(false);
  });

  it("تفريغ فارغ ⇒ score 0", () => {
    expect(scoreSpeakingTranscript(phrase.id, "")?.score).toBe(0);
  });

  it("جملة مجهولة ⇒ null (سلوك آمن)", () => {
    expect(scoreSpeakingTranscript("nope", "hello")).toBeNull();
  });

  it("نفس المدخلات ⇒ نفس النتيجة دايمًا", () => {
    expect(scoreSpeakingTranscript(phrase.id, "hello my name is ahmed")).toEqual(
      scoreSpeakingTranscript(phrase.id, "hello my name is ahmed"),
    );
  });
});

describe("normalizeSpeech", () => {
  it("يطبع ويزيل الترميز", () => {
    expect(normalizeSpeech("Hello, World!")).toBe("hello world");
  });
});
