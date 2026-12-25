// lib/notes/chat-context.ts
//
// 📓 نوتات الطالب → ماجيك — جسر من مفكرته المحلية (IndexedDB) للشات.
//
// النوتات بتتخزن على جهاز الطالب بس (Phase 1B — IndexedDB، مفيش جدول سيرفر)،
// فالسيرفر مش شايفها. الحل: قبل إرسال رسالة الشات، العميل بيبني مقتطفات من
// نوتاته المطابقة لموضوع الرسالة وبيبعتها كحقل `notesContext` — السيرفر
// بيعاملها كبيانات في Zone 2 (غير موثوقة، مش تعليمات).
//
// Pure بدون React — القص والحدود كلها هنا عشان تكون قابلة للاختبار.

import { searchIndex } from "./global-search";
import type { StorageNotebook, StoragePage } from "./types";

export type NotesChatIndex = Array<{ notebook: StorageNotebook; pages: StoragePage[] }>;

/** أقصى عدد كلمات مفتاحية من الرسالة */
const MAX_KEYWORDS = 6;
/** أقصى طول إجمالي للسياق المُرسل (حرف) */
export const NOTES_CONTEXT_MAX_CHARS = 1500;
/** أقصى طول للمقتطف الواحد */
const SNIPPET_MAX = 180;

/**
 * استخراج كلمات مفتاحية من رسالة الطالب — كلمات ≥ 3 حروف، فريدة، بأول ظهور.
 * بتشيل علامات الترقيم، وبتتجاهل كلمات الشرح الشائعة اللي مالهاش دلالة بحث.
 */
export function extractChatKeywords(prompt: string): string[] {
  const stop = new Set([
    "اللي", "اللي", "عن", "من", "في", "على", "الى", "إلى", "هذا", "هذه", "ده", "دي",
    "ازاي", "إزاي", "إيه", "ايه", "ليه", "لو", "مع", "عند", "بس", "كده", "كدا",
    "شرح", "اشرح", "أشرح", "ملخص", "لخّص", "لخص", "علمني", "ساعدني", "عايز", "عاوز",
    "the", "and", "for", "what", "how", "why", "explain", "about", "with", "from",
  ]);
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const raw of prompt.split(/[\s،,.!؟?;:()[\]{}"'«»\-—_/\\]+/)) {
    const w = raw.trim().toLowerCase();
    if (w.length < 3 || stop.has(w) || seen.has(w)) continue;
    seen.add(w);
    keywords.push(w);
    if (keywords.length >= MAX_KEYWORDS) break;
  }
  return keywords;
}

/** قص مقتطف لحد أقصى مع علامة استفهام للحذف */
function clampSnippet(s: string, max = SNIPPET_MAX): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * بناء سياق النوتات المطابق للرسالة — بيرجّع نص جاهز للحقن أو null.
 * بيدور على الكلمات المفتاحية في أسماء النوتات والصفحات والنصوص المطبوعة،
 * وبيرجّع مقطع واحد لكل صفحة مطابقة (الأحدث تحديثًا الأول).
 */
export function buildNotesChatContext(
  index: NotesChatIndex,
  prompt: string,
  opts: { maxChars?: number } = {}
): string | null {
  const maxChars = opts.maxChars ?? NOTES_CONTEXT_MAX_CHARS;
  const keywords = extractChatKeywords(prompt);
  if (keywords.length === 0) return null;

  // خريطة الصفحات → (نوتة، اسم الصفحة/رقمها) — searchIndex مش بيرجّع الأسماء
  const pageMeta = new Map<string, { notebookTitle: string; pageLabel: string }>();
  for (const { notebook, pages } of index) {
    pages.forEach((page, pageIndex) => {
      const named = notebook.pageNames?.[page.id]?.trim();
      pageMeta.set(page.id, {
        notebookTitle: notebook.title,
        pageLabel: named || `صفحة ${pageIndex + 1}`,
      });
    });
  }

  // البحث بكل كلمة — وبنجمع الإصابات بدون تكرار صفحة
  const seenPages = new Set<string>();
  const lines: string[] = [];
  let used = 0;

  for (const kw of keywords) {
    const results = searchIndex(index, kw);
    for (const r of results) {
      for (const hit of r.hits) {
        const key = `${r.notebookId}:${hit.pageId}`;
        if (seenPages.has(key)) continue;
        seenPages.add(key);
        const meta = pageMeta.get(hit.pageId) ?? { notebookTitle: r.notebookTitle, pageLabel: "صفحة" };
        const where =
          hit.kind === "name" ? meta.pageLabel : `${meta.notebookTitle} — ${meta.pageLabel}`;
        const line = `«${clampSnippet(where, 60)}»: ${clampSnippet(hit.snippet)}`;
        if (used + line.length + 1 > maxChars) return lines.length > 0 ? lines.join("\n") : null;
        lines.push(line);
        used += line.length + 1;
        if (lines.length >= 8) return lines.join("\n");
      }
      if (lines.length >= 8) return lines.join("\n");
    }
  }
  return lines.length > 0 ? lines.join("\n") : null;
}
