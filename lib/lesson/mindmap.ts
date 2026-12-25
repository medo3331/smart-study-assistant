import { outlineSectionId, splitMarkdownSections } from "@/lib/lesson/outline";

/* ═══ 🗺️ Mind Map (P2) — خريطة مفاهيم من البيانات الموجودة بدون AI ═══
   الجذر = موضوع الدرس، الأقسام = عقد على دائرة، الأوراق = ≤3 مصطلحات
   عريضة (bold) من نص كل قسم. حساب نقّي بالكامل — قابل للاختبار. */

export type MindMapLeaf = {
  label: string;
  x: number;
  y: number;
};

export type MindMapSectionNode = {
  /** معرّف القسم — نفس outlineSectionId (للضغط ⇒ قفز للقسم في Learn). */
  id: string;
  /** العنوان الكامل (للـ title/الوصول). */
  heading: string;
  /** النص المعروض — مقتطع لو طويل. */
  label: string;
  x: number;
  y: number;
  leaves: MindMapLeaf[];
};

export type MindMap = {
  root: { label: string; x: number; y: number };
  nodes: MindMapSectionNode[];
  /** أبعاد الـ viewBox المقترحة للرسم. */
  width: number;
  height: number;
};

const MAX_SECTIONS = 12;
const MAX_TERMS = 3;
const LABEL_MAX = 26;

/** مقتطع عرض — بننقّي وبنقطع لو تعدّى الحد. */
function truncateLabel(text: string, max = LABEL_MAX): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** استخراج المصطلحات العريضة (**…**) من نص القسم — dedupe مع الحفاظ على الترتيب. */
export function extractBoldTerms(text: string, max = MAX_TERMS): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const match of text.matchAll(/\*\*([^*\n]+)\*\*/g)) {
    const term = match[1].trim();
    if (!term || term.length > 40 || seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
    if (terms.length >= max) break;
  }
  return terms;
}

function polar(cx: number, cy: number, radius: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
}

/**
 * buildMindMap — يبني الخريطة من موضوع الدرس + نص الشرح (markdown بأقسام `##`).
 * الأقسام موزعة على دائرة حول الجذر (نبدأ من فوق ونلف — أول قسم يظهر يمين الفوق،
 * مناسب للـ RTL)، وكل ورقة في زاوية قريبة من قسمها.
 */
export function buildMindMap(
  topic: string,
  markdown: string | null | undefined,
  options?: { width?: number; height?: number; maxSections?: number }
): MindMap {
  const width = options?.width ?? 800;
  const height = options?.height ?? 600;
  const maxSections = options?.maxSections ?? MAX_SECTIONS;
  const cx = width / 2;
  const cy = height / 2;
  const root = { label: truncateLabel(topic || "الدرس", 32), x: cx, y: cy };

  const chunks = splitMarkdownSections(markdown).filter((part) => part.heading?.trim());
  if (chunks.length === 0) return { root, nodes: [], width, height };

  const sections = chunks.slice(0, maxSections);
  const radius = Math.min(width, height) * 0.32;
  const leafRadius = radius + Math.min(width, height) * 0.15;
  const step = 360 / sections.length;

  const nodes: MindMapSectionNode[] = sections.map((chunk, i) => {
    const heading = chunk.heading!.trim();
    const angle = -90 + i * step;
    const pos = polar(cx, cy, radius, angle);
    const terms = extractBoldTerms(chunk.text);
    // الأوراق: موزعة حول زاوية القسم — الوسطى على امتداد الخط، والطرفية جانبها.
    const leafAngles =
      terms.length === 1 ? [angle] : terms.map((_, k) => angle + (k - (terms.length - 1) / 2) * 16);
    const leaves: MindMapLeaf[] = terms.map((term, k) => {
      const lp = polar(cx, cy, leafRadius, leafAngles[k]);
      return { label: truncateLabel(term, 18), x: Math.round(lp.x), y: Math.round(lp.y) };
    });
    return {
      id: outlineSectionId(heading, chunks.indexOf(chunk)),
      heading,
      label: truncateLabel(heading),
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      leaves,
    };
  });

  return { root, nodes, width, height };
}
