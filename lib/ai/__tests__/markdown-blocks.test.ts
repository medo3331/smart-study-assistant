import { describe, expect, it } from "vitest";

import { cleanMarkdownInline, parseMarkdownBlocks } from "../markdown-blocks";

describe("Markdown blocks for Magic PDF exports", () => {
  it("يزيل رموز التنسيق من النص العربي واللاتيني", () => {
    expect(cleanMarkdownInline("**الأساسية** مع `let` و[الرابط](https://example.com)")).toBe(
      "الأساسية مع let والرابط",
    );
  });

  it("يحوّل جدول خطة المذاكرة إلى headers وصفوف بدون رموز", () => {
    const blocks = parseMarkdownBlocks([
      "| اليوم | الموضوع | الفكرة الأساسية | التمرين |",
      "| --- | --- | --- | --- |",
      "| **الأحد** | `let` و`const` | فهم الفرق | اكتب دالة add(a,b) |",
      "| الاثنين | Template literals | نصوص ديناميكية | أنشئ user object |",
    ].join("\n"));

    expect(blocks).toHaveLength(1);
    const table = blocks[0];
    expect(table.type).toBe("table");
    if (table.type !== "table") return;
    expect(table.headers).toEqual(["اليوم", "الموضوع", "الفكرة الأساسية", "التمرين"]);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]).toEqual(["الأحد", "let وconst", "فهم الفرق", "اكتب دالة add(a,b)"]);
    expect(JSON.stringify(table)).not.toContain("**");
    expect(JSON.stringify(table)).not.toContain("```");
  });

  it("يفصل العناوين والقوائم والنصوص عن الجداول", () => {
    const blocks = parseMarkdownBlocks([
      "## الأسبوع 1",
      "",
      "- فهم المتغيرات",
      "1. اكتب تمرين",
      "",
      "نص توضيحي",
    ].join("\n"));

    expect(blocks.map((block) => block.type)).toEqual(["heading", "bullet", "bullet", "paragraph"]);
    expect(blocks[1]).toMatchObject({ text: "فهم المتغيرات", ordered: false });
    expect(blocks[2]).toMatchObject({ text: "اكتب تمرين", ordered: true, number: 1 });
  });

  it("يدعم Pipe داخل خلية دون كسر الجدول", () => {
    const blocks = parseMarkdownBlocks("| اليوم | الموضوع |\n| --- | --- |\n| الأحد | a \\| b |");
    const table = blocks[0];
    expect(table.type).toBe("table");
    if (table.type === "table") expect(table.rows[0][1]).toBe("a | b");
  });
});
