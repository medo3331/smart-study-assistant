// lib/lesson/units-done.ts
//
// ✓ «فهمتها» لكل شريحة — localStorage فقط (بدون سيرفر — قرار مقفول).
//
// المفتاح: `lesson-units-done:<dayId>` — مصفوفة أرقام الوحدات المفهومة
// (1-based، مطابقة لأرقام وحدات source_material). شريط التقدم (X/Y) في هيدر
// مستكشف الشرائح وملخص رحلة الدرس في تاب الإنهاء بيقرَوا من هنا.
//
// الدوال متحصّنة (SSR-safe + JSON تالف ⇒ []‎) — نمط قراءة localStorage المعتمد.

/** بادئة مفتاح localStorage لحالة «فهمتها» لكل درس. */
export const UNITS_DONE_KEY_PREFIX = "lesson-units-done:";

/** حد أقصى وقائي لعدد الوحدات المخزَّنة (نفس رتبة MAX_SOURCE_UNITS). */
const MAX_UNITS_DONE = 500;

function unitsDoneKey(dayId: string): string {
  return `${UNITS_DONE_KEY_PREFIX}${dayId}`;
}

function sanitize(list: unknown): number[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<number>();
  for (const value of list) {
    const n = typeof value === "number" ? value : Number(value);
    if (Number.isInteger(n) && n >= 1 && n <= MAX_UNITS_DONE) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** أرقام الوحدات المعلَّمة «فهمتها» لهذا الدرس — []‎ لو مفيش/فشل القراءة. */
export function readUnitsDone(dayId: string): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(unitsDoneKey(dayId));
    if (!raw) return [];
    return sanitize(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** تعليم/إلغاء تعليم وحدة واحدة — بيرجّع القائمة المحدَّثة (للـ state المحلي). */
export function setUnitDone(dayId: string, unitNumber: number, done: boolean): number[] {
  const next = sanitize(readUnitsDone(dayId));
  const filtered = next.filter((n) => n !== unitNumber);
  const updated = done ? [...filtered, unitNumber].sort((a, b) => a - b) : filtered;
  try {
    localStorage.setItem(unitsDoneKey(dayId), JSON.stringify(updated));
  } catch {
    /* التخزين ممتلئ/محظور — الحالة المحلية تكفي الجلسة */
  }
  return updated;
}
