import { describe, expect, it } from "vitest";
import { sanitizeKnowledgeSourceInput } from "../kb-extraction";

describe("knowledge source identifier validation", () => {
  it("accepts Unicode and URL-safe abstract identifiers", () => {
    const unicode = sanitizeKnowledgeSourceInput({
      kind: "document",
      refType: "document",
      refId: "محاضرة-١٢٣?part=1&lang=ar",
    });
    const url = sanitizeKnowledgeSourceInput({
      kind: "web",
      refType: "web_result",
      refId: "https://example.com/lecture?id=42&lang=ar",
    });

    expect(unicode?.refId).toBe("محاضرة-١٢٣?part=1&lang=ar");
    expect(url?.refId).toBe("https://example.com/lecture?id=42&lang=ar");
  });

  it("rejects whitespace, control characters, and HTML-like identifiers", () => {
    for (const refId of ["student message", "line\nbreak", "<script>alert(1)</script>"]) {
      expect(
        sanitizeKnowledgeSourceInput({ kind: "document", refType: "document", refId }),
      ).toBeNull();
    }
  });
});
