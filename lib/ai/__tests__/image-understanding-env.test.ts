import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  extractOcrText: vi.fn(),
  preprocessImage: vi.fn(),
}));

vi.mock("../media/ocr", () => ({
  extractOcrText: h.extractOcrText,
}));

vi.mock("../media/image-preprocessor", () => ({
  preprocessImage: h.preprocessImage,
}));

import { understandImage } from "../media/image-understanding";

describe("OCR environment key boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OCR_SPACE_API_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_OCR_SPACE_API_KEY", "public-key-must-not-be-used");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not use a public browser-exposed OCR key", async () => {
    const result = await understandImage({ file: Buffer.from("image") });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("OCR API key not configured");
    expect(h.preprocessImage).not.toHaveBeenCalled();
    expect(h.extractOcrText).not.toHaveBeenCalled();
  });
});
