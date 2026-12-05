// lib/lesson/retrieval.ts
//
// 🔍 RAG بسيط فعّال (hybrid محلي — المرحلة 2).
//
// المطلب الاقتصادي: لما الطالب يسأل سؤال، ممنوع إرسال المادة كلها —
// بنرتب الوحدات محليًا (تطابق كلمات + trigram + عناوين/مصطلحات bold)
// ونمرر مقتطفات أعلى 2-3 وحدات صلة برقمها/صفحتها في سياق المساعد.
//
// الملف **نقّي** (pure): مافيش fetch ولا process.env — قابل للاختبار مباشرة.

import { normalizeForMatch } from "@/lib/ai/lecture-intensive";

/** شكل الوحدة المتوافق مع SourceMaterialUnit (صفحة/شريحة/فقرة). */
export type RetrievalUnit = {
  number: number;
  label: string;
  text: string;
};

export type RankedUnit = {
  unit: RetrievalUnit;
  /** درجة الصلة 0..1+ — درجة الترتيب النسبية. */
  score: number;
};

/** كلمات وقف عربية/إنجليزية شائعة — بتتشال قبل المطابقة. */
const STOPWORDS = new Set([
  "في", "من", "على", "عن", "الى", "إلى", "ما", "ماذا", "هو", "هي", "هذا", "هذه", "التي", "الذي",
  "كيف", "ليه", "لماذا", "اين", "أين", "متى", "هل", "مع", "او", "أو", "ثم", "كما", "بين", "عند",
  "the", "a", "an", "of", "in", "on", "at", "to", "for", "is", "are", "what", "how", "why", "when",
  "and", "or", "with", "by", "from", "this", "that", "it", "be", "as",
]);

function tokenize(text: string): string[] {
  return normalizeForMatch(text)
    .split(" ")
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** مجموعات حرفية ثلاثية — لقياس التشابه التقريبي (بعد التطبيع). */
function trigrams(text: string): Set<string> {
  const s = normalizeForMatch(text).replace(/ /g, "");
  const out = new Set<string>();
  for (let i = 0; i < s.length - 2; i += 1) out.add(s.slice(i, i + 3));
  return out;
}

function trigramSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const g of a) if (b.has(g)) shared += 1;
  // القسمة على الأكبر — تشابه متحفظ: سؤال قصير بعيد ما يعطيش درجة زائفة.
  return shared / Math.max(a.size, b.size);
}

/** المصطلحات المميزة (bold) في نص الوحدة — **مصطلح** في markdown. */
function boldTerms(text: string): string[] {
  const out: string[] = [];
  const re = /\*\*([^*]{2,60})\*\*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1]);
  return out;
}

export type RankUnitsOptions = {
  /** عدد الوحدات المرجّعة — افتراضي 3 (المطلب: أعلى 2-3 وحدات). */
  topK?: number;
  /** حد أدنى للصلة — أقل منه الوحدة مش بتترجع (بصدق: مفيش نتيجة). */
  minScore?: number;
};

/**
 * rankUnits — ترتيب هجين محلي للوحدات ضد سؤال الطالب:
 *   • تطابق كلمات (بعد التطبيع العربي/الإنجليزي وسقوط كلمات الوقف) — الوزن الأكبر.
 *   • تشابه trigram تقريبي (يلتقط التصريفات والتهئة).
 *   • مكافأة لو السؤال لامس عنوان الوحدة أو مصطلحًا bold داخلها.
 * النتيجة مرتبة تنازليًا بالصلة، والضعيف تحت minScore بيتشال بصدق.
 */
export function rankUnits(
  query: string,
  units: RetrievalUnit[],
  opts?: RankUnitsOptions
): RankedUnit[] {
  const topK = opts?.topK ?? 3;
  const minScore = opts?.minScore ?? 0.12;
  const qTokens = tokenize(query);
  if (qTokens.length === 0 || units.length === 0) return [];
  const qTrigrams = trigrams(query);

  const ranked: RankedUnit[] = [];
  for (const unit of units) {
    if (!unit || typeof unit.text !== "string" || !unit.text.trim()) continue;
    const unitTokens = new Set(tokenize(unit.text));
    // 1) تطابق الكلمات: تغطية كلمات السؤال في الوحدة.
    let hits = 0;
    for (const t of qTokens) if (unitTokens.has(t)) hits += 1;
    let score = hits / qTokens.length;

    // 2) trigram تقريبي — نصف وزن تطابق الكلمات.
    score += 0.4 * trigramSimilarity(qTrigrams, trigrams(unit.text.slice(0, 4000)));

    // 3) مكافأة العنوان/المصطلح bold — إشارة أقوى إن الوحدة «عن» السؤال.
    const heading = normalizeForMatch(unit.label);
    const bolds = boldTerms(unit.text).map(normalizeForMatch);
    for (const t of qTokens) {
      if (heading.includes(t) || bolds.some((b) => b.includes(t))) {
        score += 0.15;
        break;
      }
    }

    if (score >= minScore) ranked.push({ unit, score });
  }

  ranked.sort((a, b) => b.score - a.score || a.unit.number - b.unit.number);
  return ranked.slice(0, topK);
}

/** أقصى حروف للمقتطف المُمرَّر للمساعد لكل وحدة (اقتصادي). */
export const MAX_UNIT_EXCERPT_CHARS = 450;

/**
 * unitExcerpt — مقتطف أصدق جزء من الوحدة ضد السؤال: الجملة اللي فيها
 * أكبر عدد من كلمات السؤال (وما حولها) — وإلا أول الجملة.
 * المرجع (رقم الوحدة/الصفحة) بيتولّد عند الاستخدام — المقتطف نص بس.
 */
export function unitExcerpt(unit: RetrievalUnit, query: string, maxChars = MAX_UNIT_EXCERPT_CHARS): string {
  const text = unit.text.replace(/\s+/g, " ").trim();
  if (text.length <= maxChars) return text;
  const qTokens = tokenize(query);
  const sentences = text.split(/(?<=[.؟!।؛])\s+/);
  let bestStart = 0;
  let bestHits = -1;
  for (let i = 0; i < sentences.length; i += 1) {
    const window = sentences.slice(i, i + 3).join(" ");
    const windowTokens = new Set(tokenize(window));
    let hits = 0;
    for (const t of qTokens) if (windowTokens.has(t)) hits += 1;
    if (hits > bestHits) {
      bestHits = hits;
      bestStart = i;
    }
  }
  return sentences.slice(bestStart, bestStart + 3).join(" ").slice(0, maxChars);
}

/**
 * retrievalContextLine — سطر السياق الجاهز للمساعد: مقتطفات أعلى وحدات
 * صلة برقمها (للاستشهاد) — null لو مفيش صلة كافية (بصدق).
 */
export function retrievalContextLine(
  query: string,
  units: RetrievalUnit[],
  opts?: RankUnitsOptions & { maxChars?: number }
): string | null {
  const ranked = rankUnits(query, units, opts);
  if (ranked.length === 0) return null;
  const items = ranked.map(({ unit }) => {
    const excerpt = unitExcerpt(unit, query, opts?.maxChars ?? MAX_UNIT_EXCERPT_CHARS);
    return `[U${unit.number} — ${unit.label}]\n«${excerpt}»`;
  });
  return (
    "مقتطفات من مادة الطالب (أعلى وحدات صلة بسؤاله — عند استخدامك لها استشهد بصيغة ثابتة «【شريحة N】» بآخر رد):\n" +
    items.join("\n---\n")
  );
}
