// lib/language-academy/__tests__/stt.test.ts
//
// Phase 5 — اختبارات whitelist لغة STT (عربي/إنجليزي) Used بواسطة
// /api/voice/transcribe و useMic/useSpeak.

import { describe, expect, it } from "vitest";
import {
  browserRecognitionLang,
  DEFAULT_STT_LANGUAGE,
  normalizeSttLanguage,
  whisperLanguageCode,
} from "../stt";

describe("normalizeSttLanguage — whitelist صارم", () => {
  it("يقبل ar و en (وحالات الأحرف المختلفة)", () => {
    expect(normalizeSttLanguage("ar")).toBe("ar");
    expect(normalizeSttLanguage("en")).toBe("en");
    expect(normalizeSttLanguage(" EN ")).toBe("en");
    expect(normalizeSttLanguage("Ar")).toBe("ar");
  });

  it("يرفض أي قيمة خارج الـ whitelist ⇒ null", () => {
    expect(normalizeSttLanguage("fr")).toBeNull();
    expect(normalizeSttLanguage("ar-EG")).toBeNull();
    expect(normalizeSttLanguage("")).toBeNull();
    expect(normalizeSttLanguage(null)).toBeNull();
    expect(normalizeSttLanguage(1)).toBeNull();
    expect(normalizeSttLanguage("ar; DROP TABLE")).toBeNull();
  });

  it("الافتراضي arabic — نفس السلوك السابق قبل Phase 5", () => {
    expect(DEFAULT_STT_LANGUAGE).toBe("ar");
  });
});

describe("خرائط اللغات للمزودات", () => {
  it("whisperLanguageCode يطابق ar/en", () => {
    expect(whisperLanguageCode("ar")).toBe("ar");
    expect(whisperLanguageCode("en")).toBe("en");
  });

  it("browserRecognitionLang: ar ⇒ ar-EG (السلوك القديم) و en ⇒ en-US", () => {
    expect(browserRecognitionLang("ar")).toBe("ar-EG");
    expect(browserRecognitionLang("en")).toBe("en-US");
  });
});
