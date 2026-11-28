// lib/lesson/srs.ts
//
// 🔁 المراجعة المتباعدة (SRS) لكروت الدرس — Leitner بسيط: ٥ صناديق + due date.
//
// الحالة بتتخزن لكل طالب+درس في `lesson_content.srs` jsonb (db/120):
//   { cards: { [frontKey]: { box, due, lastAt, lastResult } }, updatedAt }
// مفتاح الكارت = `normalizeForMatch(front)` — ثابت عبر إعادة توليد الكروت.
// التقييم: «عرفتها» ⇒ صندوق أعلى (due أبعد) · «معرفتهاش» ⇒ صندوق ١ (due قريب).
//
// الملف **نقي** (pure) — قابل للاختبار مباشرة بـ vitest.

import { normalizeForMatch } from "@/lib/ai/lecture-intensive";

/** عدد صناديق Leitner. */
export const SRS_BOXES = 5;

/** فترات المراجعة بالأيام لكل صندوق (1-based) — نمط Leitner المتسع. */
export const SRS_INTERVAL_DAYS: readonly number[] = [1, 3, 7, 16, 35];

/** حالة كارت واحد. */
export type SrsCardEntry = {
  /** 1..SRS_BOXES. */
  box: number;
  /** تاريخ الاستحقاق (ISO). */
  due: string;
  lastAt: string;
  lastResult: "known" | "unknown";
};

/** الشكل المخزَّن في `lesson_content.srs`. */
export type SrsState = {
  cards: Record<string, SrsCardEntry>;
  updatedAt: string | null;
};

/** مفتاح الكارت — ثابت عبر إعادة التوليد. */
export function cardKey(front: string): string {
  return normalizeForMatch(front).slice(0, 200);
}

/** قراءة الحالة المخزّنة — best-effort: أي شكل تالف ⇒ حالة فاضية. */
export function readSrsState(raw: unknown): SrsState {
  const empty: SrsState = { cards: {}, updatedAt: null };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const record = raw as Record<string, unknown>;
  if (!record.cards || typeof record.cards !== "object" || Array.isArray(record.cards)) return empty;

  const cards: Record<string, SrsCardEntry> = {};
  for (const [key, value] of Object.entries(record.cards as Record<string, unknown>)) {
    if (!key || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    const box = typeof entry.box === "number" && Number.isInteger(entry.box) ? entry.box : 0;
    if (box < 1 || box > SRS_BOXES) continue;
    if (typeof entry.due !== "string" || !entry.due) continue;
    cards[key.slice(0, 200)] = {
      box,
      due: entry.due,
      lastAt: typeof entry.lastAt === "string" ? entry.lastAt : "",
      lastResult: entry.lastResult === "known" ? "known" : "unknown",
    };
  }
  return { cards, updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null };
}

/** هل الكارت مستحق النهاردة؟ (due ≤ الآن). */
export function isDue(entry: SrsCardEntry, now: Date): boolean {
  const due = new Date(entry.due);
  if (Number.isNaN(due.getTime())) return true;
  return due.getTime() <= now.getTime();
}

/**
 * مفاتيح الكروت المستحقة — بترتيب: المستحق الأقدم الأول (الأكثر استحقاقًا).
 * `cardKeys` بترتيب عرض الكروت — الناتج بيرجع بنفس ترتيب العرض للثبات.
 */
export function dueCardKeys(
  cardKeys: string[],
  state: SrsState,
  now: Date,
  limit = 20
): string[] {
  const due = cardKeys.filter((key) => {
    const entry = state.cards[key];
    return !entry || isDue(entry, now); // كارت من غير حالة = مستحق أول مرة.
  });
  // المستحق الأقدم (due أصغر) الأول — الكروت الجديدة (مفيش entry) بعد المستحقات.
  return due
    .slice()
    .sort((a, b) => {
      const dueA = state.cards[a] ? new Date(state.cards[a].due).getTime() : Infinity;
      const dueB = state.cards[b] ? new Date(state.cards[b].due).getTime() : Infinity;
      return dueA - dueB;
    })
    .slice(0, limit);
}

/** عدد الكروت المستحقة النهاردة — لعداد الـ Navigator. */
export function dueCount(cardKeys: string[], state: SrsState, now: Date): number {
  return dueCardKeys(cardKeys, state, now, cardKeys.length).length;
}

/**
 * تقييم كارت — Leitner:
 *   عرفتها ⇒ صندوق +1 (حد أقصى ٥) و due = الآن + فترة الصندوق الجديد.
 *   معرفتهاش ⇒ صندوق ١ و due = الآن + فترة الصندوق الأول (غدًا).
 */
export function reviewCard(state: SrsState, key: string, known: boolean, nowIso: string): SrsState {
  const now = new Date(nowIso);
  const current = state.cards[key];
  const currentBox = current && current.box >= 1 && current.box <= SRS_BOXES ? current.box : 0;
  const nextBox = known ? Math.min(SRS_BOXES, currentBox + 1) : 1;
  const intervalDays = SRS_INTERVAL_DAYS[nextBox - 1] ?? 1;
  const due = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000).toISOString();

  return {
    cards: {
      ...state.cards,
      [key]: { box: nextBox, due, lastAt: nowIso, lastResult: known ? "known" : "unknown" },
    },
    updatedAt: nowIso,
  };
}
