import { describe, expect, it } from "vitest";
import {
  buildStyleDirective,
  isMagicStyleId,
  magicVoiceElevenId,
  normalizeMagicStyleId,
  styleDefaultVoiceElevenId,
  MAGIC_STYLES,
  MAGIC_VOICES,
} from "@/lib/magic/magic-styles";

describe("magic-styles (طباع ماجيك)", () => {
  it("كل الطباعات معرفة وبياناتها كاملة", () => {
    for (const s of Object.values(MAGIC_STYLES)) {
      expect(s.name).toBeTruthy();
      expect(s.toneLines.length).toBeGreaterThan(0);
      expect(MAGIC_VOICES.find((v) => v.id === s.voiceDefault)).toBeTruthy();
      expect(s.colors).toHaveLength(2);
    }
  });

  it("allowlist الصوت: معروف بيرجع elevenVoiceId، غريب بيرجع null", () => {
    expect(magicVoiceElevenId("adam")).toBe("pNInz6obpgDQGcFmaJgB");
    expect(magicVoiceElevenId("nonsense")).toBeNull();
    expect(magicVoiceElevenId(42)).toBeNull();
    // أي voice ID خارجي ممنوع — ده اللي بيمنع تكلفة عشوائية
    expect(magicVoiceElevenId("any-elevenlabs-id-from-client")).toBeNull();
  });

  it("normalize: أي قيمة غريبة ⇒ magic (العقل الموحد)", () => {
    expect(normalizeMagicStyleId("captain")).toBe("captain");
    expect(normalizeMagicStyleId("tutor")).toBe("magic"); // قيمة قديمة
    expect(normalizeMagicStyleId(null)).toBe("magic");
  });

  it("بلوك النبرة: الافتراضي فاضي، والباقي فيه سطور الطباع", () => {
    expect(buildStyleDirective("magic")).toBe("");
    expect(buildStyleDirective("prof")).toContain("أستاذ هادي");
    expect(buildStyleDirective("buddy")).toContain("خفيف الظل");
  });

  it("صوت الطباع الافتراضي دايمًا ID صالح من القائمة", () => {
    for (const id of ["magic", "captain", "prof", "buddy", "whatever"]) {
      const vid = styleDefaultVoiceElevenId(id);
      expect(MAGIC_VOICES.some((v) => v.elevenVoiceId === vid)).toBe(true);
    }
    expect(isMagicStyleId("captain")).toBe(true);
  });
});
