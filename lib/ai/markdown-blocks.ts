/**
 * تنظيف وتفسير Markdown البسيط قبل تحويله إلى PDF.
 *
 * مولّد أدوات الشات بيبعت الأقسام كنص Markdown، خصوصًا جداول خطط المذاكرة.
 * هنا نفكّ الرموز ونحوّل الجداول لبيانات ساختارها واضحة بدل ما تتطبع حرفيًا.
 */

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "bullet"; text: string; ordered: boolean; number?: number }
  | { type: "table"; headers: string[]; rows: string[][] };

/** إزالة تنسيق Markdown الداخلي مع الحفاظ على النص العربي واللاتيني. */
export function cleanMarkdownInline(value: unknown): string {
  return String(value ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/~~([^\n]*?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, "$1$2")
    .trim();
}

/** تقسيم صف جدول مع دعم `\|` داخل الخلية. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cell = "";

  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === "\\" && trimmed[i + 1] === "|") {
      cell += "|";
      i += 1;
      continue;
    }
    if (char === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  if (!line.includes("|")) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function isTableStart(lines: string[], index: number): boolean {
  return Boolean(
    lines[index]?.includes("|") &&
      lines[index + 1] &&
      isTableSeparator(lines[index + 1]),
  );
}

/**
 * تحويل Markdown إلى كتل PDF: عناوين، فقرات، قوائم، وجداول حقيقية.
 * أي Markdown معقّد غير مدعوم يفضل نصًا نظيفًا بدل ما يظهر كرموز.
 */
export function parseMarkdownBlocks(markdown: unknown): MarkdownBlock[] {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let index = 0;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = cleanMarkdownInline(paragraph.join("\n"));
    if (text) blocks.push({ type: "paragraph", text });
    paragraph = [];
  };

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      flushParagraph();
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      flushParagraph();
      const headers = splitTableRow(line).map(cleanMarkdownInline);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(splitTableRow(lines[index]).map(cleanMarkdownInline));
        index += 1;
      }
      if (headers.length > 0) blocks.push({ type: "table", headers, rows });
      continue;
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      const text = cleanMarkdownInline(heading[2]);
      if (text) blocks.push({ type: "heading", level: heading[1].length, text });
      index += 1;
      continue;
    }

    const bullet = line.match(/^\s*(?:([-*+•])|(\d+)[.)])\s+(.+)$/);
    if (bullet) {
      flushParagraph();
      const text = cleanMarkdownInline(bullet[3]);
      if (text) {
        blocks.push({
          type: "bullet",
          text,
          ordered: Boolean(bullet[2]),
          ...(bullet[2] ? { number: Number(bullet[2]) } : {}),
        });
      }
      index += 1;
      continue;
    }

    paragraph.push(line.replace(/^\s*>\s?/, ""));
    index += 1;
  }

  flushParagraph();
  return blocks;
}
