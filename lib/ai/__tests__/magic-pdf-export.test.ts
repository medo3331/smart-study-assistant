import { describe, expect, it } from "vitest";

import { extractText, getDocumentProxy } from "unpdf";

import { generateFile } from "../file-generator";

describe("Magic chat PDF export", () => {
  it("ينسّق جدول Markdown في ملف تقرير عربي صالح", async () => {
    const result = await generateFile({
      type: "pdf",
      content: "report",
      title: "خطة تعلم JavaScript - مستوى متوسط",
      data: {
        sections: [{
          heading: "الأسبوع 1 – أساسيات ES6+",
          body: [
            "| اليوم | الموضوع | الفكرة الأساسية | التمرين |",
            "| --- | --- | --- | --- |",
            "| **الأحد** | `let` و`const` | فهم الفرق | اكتب دالة add(a,b) |",
            "| الاثنين | Template literals | نصوص ديناميكية | أنشئ user object |",
          ].join("\n"),
        }],
      },
    });

    expect(result.mimeType).toBe("application/pdf");
    expect(result.buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(result.buffer.length).toBeGreaterThan(5000);
    expect(result.buffer.toString("latin1")).toContain("%%EOF");
    expect((result.buffer.toString("latin1").match(/\/FontFile2/g) ?? []).length).toBeGreaterThanOrEqual(2);

    const pdf = await getDocumentProxy(new Uint8Array(result.buffer));
    const extracted = await extractText(pdf, { mergePages: false });
    const text = (Array.isArray(extracted.text) ? extracted.text : [extracted.text]).join("\n");
    expect(text).toContain("JavaScript");
    expect(text).not.toContain("**");
    expect(text).not.toContain("| ---");
    expect(text).not.toContain("`");
  }, 60000);
});
