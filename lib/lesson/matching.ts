// lib/lesson/matching.ts
//
// 🔗 Matching Cards — اربط المصطلح بالتعريف (المرحلة 3 — Magic Teaching Methods).
//
// الأزواج بتتولد من الشرح المخزّن (cited الأول — المصدر الأساسي) في نداء AI
// واحد مجمّع (action: "matching_cards" جوه /api/lesson-content — بنفس نمط
// flashcards)، وتتخزن في `lesson_content.questions` jsonb (عمود جاهز من
// db/46 — بدون migration): { matching: { pairs: [{ term, definition }], generatedAt } }.
// «ولّد مرة وخزّن» — إعادة التوليد بديل صريح (force).
//
// الملف **نقّي** (pure) — العقود واللوحة (خلط + مفتاح الحل) قابلة للاختبار.

/** أقصى عدد أزواج في التوليد الواحد. */
export const MAX_MATCHING_PAIRS = 8;
/** أقل عدد أزواج يقبله التوليد (أقل من كده اللعبة مش مفيدة). */
export const MIN_MATCHING_PAIRS = 3;

export type MatchingPair = { term: string; definition: string };

/** الشكل المخزَّن جوه questions jsonb. */
export type StoredMatching = {
  pairs: MatchingPair[];
  generatedAt: string;
};

function cleanPair(raw: unknown): MatchingPair | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const term = typeof (raw as { term?: unknown }).term === "string" ? ((raw as { term: string }).term).trim() : "";
  const definition =
    typeof (raw as { definition?: unknown }).definition === "string"
      ? ((raw as { definition: string }).definition).trim()
      : "";
  if (!term || !definition || term === definition) return null;
  return { term: term.slice(0, 120), definition: definition.slice(0, 400) };
}

/** قراءة الأزواج المخزّنة — best-effort: أي شكل تالف ⇒ []. */
export function readMatchingPairs(raw: unknown): MatchingPair[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const stored = (raw as { matching?: unknown }).matching;
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return [];
  const list = (stored as { pairs?: unknown }).pairs;
  if (!Array.isArray(list)) return [];
  const out: MatchingPair[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_MATCHING_PAIRS) break;
    const pair = cleanPair(item);
    if (!pair) continue;
    const key = pair.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pair);
  }
  return out;
}

/** تنقية رد الموديل — بترفض الرد القليل/التالف (نفس عقود parseFlashcards). */
export function parseMatchingPairs(raw: string): MatchingPair[] | null {
  let parsed: unknown;
  try {
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return null;
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const pairs: MatchingPair[] = [];
  for (const item of parsed.slice(0, MAX_MATCHING_PAIRS)) {
    const pair = cleanPair(item);
    if (pair) pairs.push(pair);
  }
  return pairs.length >= MIN_MATCHING_PAIRS ? pairs : null;
}

/** الشكل الجاهز للعرض: عمودان مخلوطان + مفتاح الحل (فهارس). */
export type MatchingBoard = {
  left: { id: number; text: string }[];
  right: { id: number; text: string }[];
  /** حل اللوحة: فهرس العنصر الأيمن الصحيح لكل عنصر أيسر (بفهرسه). */
  solution: number[];
};

/**
 * buildMatchingBoard — لوحة لعب من الأزواج: الأزواج بترتيبها في العمود الأيسر،
 * والتعريفات مخلوطة في العمود الأيمن (دوران ثابت — derangement لكل n≥2:
 * كل تعريف مزاح عن موقعه المباشر، بدون عشوائية عشان الاختبار والحتمية).
 */
export function buildMatchingBoard(pairs: MatchingPair[]): MatchingBoard {
  const left = pairs.map((pair, i) => ({ id: i, text: pair.term }));
  const right = pairs.map((pair, i) => ({ id: i, text: pair.definition }));
  const shuffled = right.length > 1 ? [...right.slice(1), ...right.slice(0, 1)] : right;
  // مفتاح الحل: لكل عنصر أيسر (المصطلح i) — **موضع** التعريف الصحيح في العمود المخلوط.
  const solution = left.map((item) => shuffled.findIndex((r) => r.id === item.id));
  return { left, right: shuffled, solution };
}

/** هل الاختيار صحيح؟ (فهرس أيسر + فهرس أيمن مختار). */
export function isMatchCorrect(board: MatchingBoard, leftIndex: number, rightIndex: number): boolean {
  return board.solution[leftIndex] === rightIndex;
}
