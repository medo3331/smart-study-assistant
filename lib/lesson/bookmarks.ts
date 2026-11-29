// lib/lesson/bookmarks.ts
//
// 🔖 Bookmarks — حفظ أي قسم/نقطة فيديو كماركر (P2-x).
//
// التخزين: `lesson_content.bookmarks` jsonb (عمود من db/121 — additive):
//   { items: [...], updatedAt }
// كل ماركر: { id, kind: "section" | "video", sectionId, heading, videoT,
//             createdAt } — kind: "section" = ماركر قسم في الشرح،
// "video" = ماركر نقطة فيديو (عبر محاذاة القسم بالتفريغ — بدون enablejsapi).
//
// الملف نقّي (pure) — قابل للاختبار مباشرة بـ vitest.

/** أقصى ماركرات محفوظة لكل درس. */
export const MAX_BOOKMARKS = 30;

export type LessonBookmark = {
  id: string;
  kind: "section" | "video";
  /** معرّف القسم من extractOutline (anchor الـ scroll). */
  sectionId: string;
  /** عنوان القسم — نص الماركر المعروض. */
  heading: string;
  /** توقيت الفيديو (ثوانٍ) لو القسم متحاذى مع تفريغ — null = قسم بدون توقيت. */
  videoT: number | null;
  createdAt: string;
};

/** قراءة الماركرات المخزّنة — best-effort: أي شكل تالف ⇒ []. */
export function readBookmarks(raw: unknown): LessonBookmark[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const list = (raw as { items?: unknown }).items;
  if (!Array.isArray(list)) return [];
  const out: LessonBookmark[] = [];
  for (const item of list.slice(0, MAX_BOOKMARKS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" && record.id.trim() ? record.id.trim().slice(0, 64) : "";
    const sectionId = typeof record.sectionId === "string" && record.sectionId.trim() ? record.sectionId.trim().slice(0, 120) : "";
    const heading = typeof record.heading === "string" && record.heading.trim() ? record.heading.trim().slice(0, 200) : "";
    if (!id || !sectionId || !heading) continue;
    const kind = record.kind === "video" ? "video" : "section";
    const videoT =
      typeof record.videoT === "number" && Number.isFinite(record.videoT) && record.videoT >= 0
        ? Math.floor(record.videoT)
        : null;
    out.push({
      id,
      kind,
      sectionId,
      heading,
      videoT,
      createdAt: typeof record.createdAt === "string" ? record.createdAt.slice(0, 40) : "",
    });
  }
  return out;
}

/** مفتاح القسم — لمعرفة إن القسم متعلّم بنفسه (toggle). */
export function bookmarkKeyForSection(sectionId: string): string {
  return `section|${sectionId}`;
}

/** هل القسم متعلّم؟ */
export function isSectionBookmarked(bookmarks: LessonBookmark[], sectionId: string): boolean {
  const key = bookmarkKeyForSection(sectionId);
  return bookmarks.some((bookmark) => bookmarkKeyForSection(bookmark.sectionId) === key);
}

/** إضافة ماركر — بدون تكرار (نفس القسم يتعوّض) وبحد أقصى. */
export function addBookmark(
  bookmarks: LessonBookmark[],
  input: { kind: LessonBookmark["kind"]; sectionId: string; heading: string; videoT: number | null }
): { items: LessonBookmark[]; item: LessonBookmark | null } {
  if (isSectionBookmarked(bookmarks, input.sectionId)) return { items: bookmarks, item: null };
  if (bookmarks.length >= MAX_BOOKMARKS) return { items: bookmarks, item: null };
  const item: LessonBookmark = {
    id: `bm-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    kind: input.videoT != null ? "video" : input.kind,
    sectionId: input.sectionId,
    heading: input.heading,
    videoT: input.videoT,
    createdAt: new Date().toISOString(),
  };
  return { items: [...bookmarks, item], item };
}

/** حذف ماركر بمعرّفه. */
export function removeBookmark(bookmarks: LessonBookmark[], id: string): LessonBookmark[] {
  return bookmarks.filter((bookmark) => bookmark.id !== id);
}
