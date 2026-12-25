// lib/lesson/parts-done.ts
//
// ✓ «فهمت الجزء ده» لأقسام الشرح المولّد بالذكاء الاصطناعي — localStorage فقط
//   (بدون سيرفر — نفس فلسفة units-done للشرائح).
//
// المفتاح: `lesson-parts-done:<dayId>` — مصفوفة معرّفات الأقسام (sec-<i>-<slug>).
// الدوال متحصّنة (SSR-safe + JSON تالف ⇒ []‎) — نفس نمط units-done المعتمد.

/** بادئة مفتاح localStorage لحالة «فهمت الجزء» لكل درس. */
export const PARTS_DONE_KEY_PREFIX = "lesson-parts-done:";

/** حد أقصى وقائي لعدد الأقسام المخزَّنة وعدد حروف المعرف. */
const MAX_PARTS_DONE = 200;
const MAX_PART_ID_CHARS = 120;

function partsDoneKey(dayId: string): string {
  return `${PARTS_DONE_KEY_PREFIX}${dayId}`;
}

function sanitize(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const value of list) {
    if (typeof value === "string" && value.length > 0 && value.length <= MAX_PART_ID_CHARS) {
      out.add(value);
    }
  }
  return [...out];
}

/** معرّفات الأقسام المعلَّمة «فهمتها» لهذا الدرس — []‎ لو مفيش/فشل القراءة. */
export function readPartsDone(dayId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(partsDoneKey(dayId));
    if (!raw) return [];
    return sanitize(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** تعليم/إلغاء تعليم قسم — بيرجّع القائمة المحدَّثة (للـ state المحلي). */
export function setPartDone(dayId: string, sectionId: string, done: boolean): string[] {
  const next = sanitize(readPartsDone(dayId)).filter((id) => id !== sectionId);
  const updated = done && sectionId.length <= MAX_PART_ID_CHARS ? [...next, sectionId] : next;
  if (updated.length > MAX_PARTS_DONE) return readPartsDone(dayId);
  try {
    localStorage.setItem(partsDoneKey(dayId), JSON.stringify(updated));
  } catch {
    /* التخزين ممتلئ/محظور — الحالة المحلية تكفي الجلسة */
  }
  return updated;
}
