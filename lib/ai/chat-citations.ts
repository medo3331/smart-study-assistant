/* ==========================================================================
   📎 Chat Citations — توثيق إجابات الشات بمصدرها (المرحلة 2 — نمط NotebookLM)
   ==========================================================================
   الفكرة: لما المساعد يجاوب من مصدر مساحة عمل (ملف/محاضرة)، نستخرج
   الأدلة **حرفيًا** — تطابق معجمي بين جُمل الإجابة ونص المصدر:
     - جملة إجابة معظم كلماتها الجوهرية موجودة في المصدر ⇒ موثّقة.
     - المقطع الداعم من المصدر يُقتطع ويُعرض للطالب (يفتح المصدر منه).
   الادعاء بلا دليل **ما بيظهرش أبدًا** — الصدق قبل الوفرة.
   بلا نداء LLM إضافي: دالة نقية، محسومة، وقابلة للاختبار.
   ========================================================================== */

import { normalizeArabic } from "./ingest/page-quality";

export type ChatCitationSource = {
  family: "lecture" | "material";
  sourceId: string;
  title: string;
};

export type ChatCitation = {
  family: "lecture" | "material";
  sourceId: string;
  title: string;
  /** جملة من إجابة المساعد عندها دليل نصي في المصدر. */
  sentence: string;
  /** المقطع من المصدر اللي بيدعم الجملة. */
  excerpt: string;
};

/** أقل تغطية معجمية لكلمات الجملة في المصدر حتى تُعدّ موثّقة. */
const COVERAGE_THRESHOLD = 0.55;/** أقل طول جملة إجابة تُفحص — الأقصر (تحيات/عبارات عامة) لا توثيق لها. */
const MIN_SENTENCE_CHARS = 30;
/** أقصى عدد اقتباسات لكل إجابة. */
const MAX_CITATIONS = 4;
/** أقصى حروف لمقطع المصدر المعروض. */
const MAX_EXCERPT_CHARS = 280;

/** تقسيم نص لجُمل — عربي/إنجليزي، مع تجاهل ماركداون الزخرفي. */
function splitSentences(text: string): string[] {
  return text
    .replace(/^#{1,6}\s+/gm, "") // عناوين ماركداون
    .replace(/^\s*[-*•]\s+/gm, "") // بنود
    .replace(/\*\*/g, "")
    .split(/(?<=[.!?؟…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** كلمات جوهرية — normalized، بحروف ≥3، بلا stopwords شائعة. */
const STOPWORDS = new Set([
  "the","and","for","with","this","that","from","are","was","were","has","have","had","not","but","you","your","can","will","its","his","her","him","she","they","them","their","there","then","than","when","what","which","who","how","why","all","any","out","about","into","over","after","before","between","also","just","only","very","more","most","some","such","been","being","does","did","done",
  "من","في","على","عن","الى","إلى","هذا","هذه","ذلك","التي","الذي","كما","بين","بعد","قبل","عند","حتى","لكن","ثم","أو","او","و","إن","ان","أن","ما","لا","لم","لن","هو","هي","هم","كان","كانت","يكون","تكون","كل","بعض","غير","سوف","قد","هل","ايضا","أيضا","مع","علي","عليه","عليها","له","لها","لهم","هناك","هنالك","الي","إلي",
]);

function contentTokens(text: string): string[] {
  return normalizeArabic(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/**
 * مطابقة كلمة بجوهرها — تطابق تام أو بادئة مشتركة ≥4 حروف.
 * العربي بيصرف كتير (المذاكرة/ذاكرة، الاسترجاع/استرجاع) — التطابق الحرفي
 * الصارم بيضيّع اقتباسات مشروعة، والبادئة بترفع الاسترجاع بلا التفات عشوائي.
 */
function tokensRelated(a: string, b: string): boolean {
  if (a === b) return true;
  const n = Math.min(4, a.length, b.length);
  return n >= 4 && a.slice(0, n) === b.slice(0, n);
}

function tokenMatches(token: string, set: Set<string>): boolean {
  if (set.has(token)) return true;
  for (const w of set) {
    if (tokensRelated(token, w)) return true;
  }
  return false;
}

/** تقسيم نص المصدر لنوافذ (جُمل متراكبة) — وحدة استخراج المقتطف. */
function contextWindows(contextText: string): string[] {
  const sentences = splitSentences(contextText);
  const windows: string[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const merged = [sentences[i], sentences[i + 1] ?? ""].join(" ").trim();
    if (merged.length > 0) windows.push(merged.slice(0, MAX_EXCERPT_CHARS * 2));
  }
  return windows.length > 0 ? windows : [contextText.slice(0, MAX_EXCERPT_CHARS * 2)];
}

/**
 * 📎 استخراج الاقتباسات الموثّقة من إجابة ضد نص المصدر — دالة نقية.
 * يُستدعى من مسارات الشات بعد اكتمال الرد (unified-ai + chat).
 * يُرجع [] دائمًا لو مفيش مصدر أو مفيش دليل — أبدًا لا يختلق.
 */
export function extractCitations(
  answer: string,
  source: ChatCitationSource | null,
  contextText: string | null,
): ChatCitation[] {
  if (!source || !contextText || contextText.trim().length < 40 || !answer?.trim()) return [];

  const windows = contextWindows(contextText);
  const windowTokens = windows.map((w) => contentTokens(w));
  const windowSets = windowTokens.map((toks) => new Set(toks));

  type Scored = { sentence: string; excerpt: string; coverage: number };
  const scored: Scored[] = [];

  for (const raw of splitSentences(answer)) {
    if (raw.length < MIN_SENTENCE_CHARS) continue;
    const tokens = contentTokens(raw);
    if (tokens.length < 4) continue;
    const unique = [...new Set(tokens)];
    if (unique.length < 4) continue;

    let bestIdx = -1;
    let bestCoverage = 0;
    for (let i = 0; i < windows.length; i++) {
      let matched = 0;
      for (const t of unique) if (tokenMatches(t, windowSets[i])) matched++;
      const coverage = matched / unique.length;
      if (coverage > bestCoverage) {
        bestCoverage = coverage;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestCoverage >= COVERAGE_THRESHOLD) {
      scored.push({
        sentence: raw.slice(0, 300),
        excerpt: windows[bestIdx].slice(0, MAX_EXCERPT_CHARS),
        coverage: bestCoverage,
      });
    }
  }

  // الأقوى تغطيةً أولًا، وبلا تكرار مقاطع.
  scored.sort((a, b) => b.coverage - a.coverage);
  const seen = new Set<string>();
  const out: ChatCitation[] = [];
  for (const s of scored) {
    const key = normalizeArabic(s.excerpt).slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      family: source.family,
      sourceId: source.sourceId,
      title: source.title,
      sentence: s.sentence,
      excerpt: s.excerpt,
    });
    if (out.length >= MAX_CITATIONS) break;
  }
  return out;
}
