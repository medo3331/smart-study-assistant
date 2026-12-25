/* ==========================================================================
   📖 Chapter Detection — اكتشاف الفصول والأقسام وتقسيم المستند هرميًا
   بأرقام الصفحات. **نقية** (تُحسب من نص الصفحات عند الطلب — بلا تخزين).
   ==========================================================================
   قاعدة صارمة: **لا اختراع فصول**. مستند بلا عناوين واضحة ⇒ نتيجة فارغة
   `[]` صريحة — أفضل من فصول مُختلَقة. الدليل المقبول:
     - سطر `#` (عناوين DOCX الحقيقية من أنماط Word).
     - أنماط عربية/إنجليزية معروفة لافتتاحية الفصول (الفصل/الباب/الوحدة/
       المحاضرة/Chapter/Unit/Lecture…).
     - ترقيم مستقل في بداية سطر قصير (١.، 1.2، أ-) — مستوى ثانٍ فقط.
   ========================================================================== */

import { normalizeArabic } from "./page-quality";

export type DocumentChapter = {
  /** عنوان الفصل كما ورد — بلا إعادة صياغة. */
  title: string;
  /** رقم أول صفحة (1-based). */
  startPage: number;
  /** رقم آخر صفحة (شامل) — حتى بداية الفصل التالي أو نهاية المستند. */
  endPage: number;
  /** 1 = فصل رئيسي، 2 = قسم فرعي. */
  level: 1 | 2;
  /** مصدر الدليل — للشفافية (هل العنوان صريح أم مستنتج من نمط). */
  evidence: "heading-mark" | "chapter-pattern" | "numbered-heading";
};

/** أنماط افتتاحية الفصول الرئيسية — العربي منمّق مسبقًا عند المقارنة.
 *  ⚠️ `\b` لا يعمل مع الحروف العربية في JS (ليست \w) — نستخدم (\s|$). */
const LEVEL1_PATTERNS: RegExp[] = [
  /^(الفصل|الباب|الوحدة|المحاضرة|الجزء|المبحث|الموضوع)(\s|$)/,
  /^(chapter|unit|lecture|part|section)\b/i,
];

/** ترقيم بداية سطر — قسم فرعي (٢. / 1.2 / أ- / أ)). */
const LEVEL2_PATTERNS: RegExp[] = [
  /^\d+(\.\d+)+[\).\s]/, // 1.2
  /^[\u0660-\u0669]+(\.[\u0660-\u0669]+)+[\).\s]/, // ١.٢
  /^[\u0621-\u0624\u0627][\).\-\s]/, // أ- ب) ج.
  /^\d+[\).]/, // 1) 2.
];

const MAX_HEADING_CHARS = 90;

/** هل السطر يبدو عنوانًا؟ (قصير، بلا نهاية جملة، بلا نقط) */
function looksLikeHeading(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_HEADING_CHARS) return false;
  if (/[.،؛]$/.test(trimmed) && !/\d$/.test(trimmed)) return false;
  // سطر من كلمتين فقط بنقط غالبة = إحصاءات لا عنوان.
  const words = trimmed.split(/\s+/);
  if (words.length > 12) return false;
  return true;
}

/** تصنيف سطر مرشح كعنوان — يرجّع المستوى والدليل أو null. */
function classifyHeadingLine(line: string): { level: 1 | 2; evidence: DocumentChapter["evidence"] } | null {
  const trimmed = line.trim();
  if (trimmed === "") return null;

  // 1) علامة العنوان الصريحة من DOCX (`#` من أنماط Word الحقيقية).
  if (/^#{1,6}\s+/.test(trimmed)) {
    return { level: 1, evidence: "heading-mark" };
  }

  if (!looksLikeHeading(trimmed)) return null;
  const normalized = normalizeArabic(trimmed);

  // 2) أنماط الفصول المعروفة.
  if (LEVEL1_PATTERNS.some((re) => re.test(normalized))) {
    return { level: 1, evidence: "chapter-pattern" };
  }

  // 3) ترقيم مستقل — قسم فرعي.
  if (LEVEL2_PATTERNS.some((re) => re.test(normalized))) {
    return { level: 2, evidence: "numbered-heading" };
  }

  return null;
}

/**
 * يكتشف فصول المستند من نصوص صفحاته — بالترتيب وبأرقام صفحات حقيقية.
 *
 * ⚠️ **مستند بلا عناوين واضحة ⇒ `[]`** — لا تخمين ولا اختراع. المستهلك
 * (الواجهة/التلخيص) يتعامل مع الفراغ كـ«مستند متصل بلا فصول مكتشفة».
 */
export function detectChapters(
  pages: Array<{ number: number; text: string }>,
): DocumentChapter[] {
  const chapters: DocumentChapter[] = [];

  for (const page of pages) {
    if (!page.text) continue;
    for (const rawLine of page.text.split(/\n+/)) {
      const classified = classifyHeadingLine(rawLine);
      if (!classified) continue;
      const title = rawLine.trim().replace(/^#{1,6}\s+/, "").trim();
      if (title === "") continue;

      // دمج العناوين المكررة المتتالية في نفس الصفحة (عنوان طويل ملفوف).
      const last = chapters[chapters.length - 1];
      if (last && last.startPage === page.number && last.title === title) continue;

      chapters.push({
        title,
        startPage: page.number,
        endPage: page.number, // يتسع بعد جمع كل العناوين
        level: classified.level,
        evidence: classified.evidence,
      });
    }
  }

  // نطاقات الصفحات: كل فصل يمتد حتى الفصل التالي (أو آخر صفحة).
  const lastPage = pages.length > 0 ? pages[pages.length - 1].number : 0;
  for (let i = 0; i < chapters.length; i++) {
    chapters[i].endPage =
      i + 1 < chapters.length ? Math.max(chapters[i + 1].startPage - 1, chapters[i].startPage) : lastPage;
  }

  // فصول المستوى الثاني لا تمتد عبر فصل رئيسي لاحق — تقليص نطاقها.
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].level !== 2) continue;
    for (let j = i + 1; j < chapters.length; j++) {
      if (chapters[j].level === 1) {
        chapters[i].endPage = Math.min(chapters[i].endPage, chapters[j].startPage - 1);
        break;
      }
    }
  }

  return chapters.filter((c) => c.endPage >= c.startPage);
}
