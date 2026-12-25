/* ==========================================================================
   🏷️ Academic Classification — تصنيف أكاديمي هيbrid (استدلالي صفر-تكلفة)
   ==========================================================================
   تصنيف أولي للمستند عند الرفع: اللغة، المجال التدريسي، الموضوع الرئيسي
   والفرعي، نوع المستند، والمطابقة مع مواد الطالب في مساحة العمل.

   ⚠️ **عقد الثقة (قرار المالك)**:
     - التصنيف التلقائي يخزّن دائمًا مع `confidence` و`evidence`.
     - الثقة المنخفضة (`confidence < LOW_CONFIDENCE_THRESHOLD`) ⇒ لا نُلصق
       تصنيفًا مختلقًا: نرجّع `needsConfirmation=true` والواجهة تسأل الطالب.
     - تصحيح الطالب (`class_confirmed = true`) لا يُمسّه إعادة المعالجة أبدًا
       (يُفرَض في pipeline الـ ingestion وليس هنا).
   ========================================================================== */

import { DOMAIN_TEACHING_PROFILES } from "../teaching-domains";
import { normalizeArabic } from "../lecture-chat-context";

/** تحت ده ⇒ مافيش تصنيف مؤكد — نسأل الطالب بدل التخمين. */
export const LOW_CONFIDENCE_THRESHOLD = 0.45;

export type ClassificationLanguage = "ar" | "en" | "mixed";

export type DocumentClassification = {
  /** لغة المحتوى السائدة. */
  language: ClassificationLanguage;
  /** معرف مجال التدريسي من teaching-domains (أو null لو مش واثقين). */
  domain: string | null;
  /** الموضوع الرئيسي (من العناوين أو التكرار). */
  mainTopic: string | null;
  /** مواضيع فرعية (حتى 6). */
  subtopics: string[];
  /** نوع المستند الأكاديمي. */
  docType: DocumentType;
  /** مطابقة مادة من مساحة الطالب (id + name) لو وجدت. */
  subjectId: string | null;
  subjectName: string | null;
  /** 0..1 — درجة الثقة الإجمالية. */
  confidence: number;
  /** أدلة نصية مختصرة (حدّها) — لعرضها للطالب عند التصحيح. */
  evidence: string[];
  /** الثقة تحت العتبة ⇒ اطلب من الطالب تأكيد/تصحيح التصنيف. */
  needsConfirmation: boolean;
};

export type DocumentType =
  | "lecture_notes"
  | "slides"
  | "book_chapter"
  | "summary"
  | "exam"
  | "assignment"
  | "other";

/** مادة من مساحة عمل الطالب — الشكل المطلوب من المتصل. */
export type SubjectCandidate = { id: string; name: string };

/* ─────────────────────────── اللغة ─────────────────────────── */

/** نسبة الحروف العربية مقابل اللاتينية (حروف فقط، بلا أرقام/رموز). */
export function detectLanguage(text: string): ClassificationLanguage {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (letters.length < 20) return "ar"; // نص قصير بلا دليل ⇒ العربي افتراضي
  const arabic = (letters.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (letters.match(/[A-Za-z]/g) ?? []).length;
  const arRatio = arabic / letters.length;
  const enRatio = latin / letters.length;
  // «مختلط» = لغتان معًا بقسمة معقولة (مصطلحات إنجليزية داخل عربي شائعة).
  if (arRatio >= 0.2 && enRatio >= 0.2) return "mixed";
  return enRatio > arRatio ? "en" : "ar";
}

/* ─────────────────────────── المجال ─────────────────────────── */

/**
 * استدلال المجال التدريسي بإشارات `teaching-domains` (نفس السجل المفتوح
 * المستخدم في التدريس — لا سجل موازٍ). نقاط الإشارة: التطابق المفردة = 1
 * والعبارات متعددة الكلمات = 2 (أخفّ وأدق)، والتطبيع بنفس `normalizeArabic`.
 */
export function inferDomain(
  text: string,
): { domain: string | null; confidence: number; matched: string[] } {
  const hay = normalizeArabic(text.slice(0, 20_000));
  const scores = new Map<string, { score: number; matched: string[] }>();

  for (const profile of DOMAIN_TEACHING_PROFILES) {
    let score = 0;
    const matched: string[] = [];
    for (const rawSignal of profile.signals) {
      const signal = normalizeArabic(rawSignal);
      if (!signal) continue;
      const weight = signal.includes(" ") ? 2 : 1;
      if (hay.includes(signal)) {
        score += weight;
        matched.push(rawSignal);
      }
    }
    if (score > 0) scores.set(profile.id, { score, matched });
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1].score - a[1].score);
  if (ranked.length === 0) return { domain: null, confidence: 0, matched: [] };

  const [topId, top] = ranked[0];
  const runnerUp = ranked[1]?.[1].score ?? 0;
  // ثقة نسبية: تفوّق واضح على الثاني + سقف معقول (الإشارات مش برهان قاطع).
  const marginBonus = runnerUp === 0 ? 0.15 : Math.min(0.2, (top.score - runnerUp) / 10);
  const confidence = Math.min(0.9, 0.35 + top.score * 0.06 + marginBonus);
  // تعادل تام ⇒ لا حسم (نفس مبدأ «التعادل ⇒ null» في teaching-domains).
  if (runnerUp > 0 && top.score - runnerUp < 2) {
    return { domain: null, confidence: 0.3, matched: [...top.matched.slice(0, 3)] };
  }
  return { domain: topId, confidence, matched: top.matched.slice(0, 4) };
}

/* ─────────────────────────── الموضوعات ─────────────────────────── */

/** سطر عنوان مرشّح: قصير، غير فارغ، ليس نقطة قائمة. */
function isHeadingLine(line: string): boolean {
  const t = line.trim().replace(/^#\s*/, "");
  if (t.length < 4 || t.length > 90) return false;
  if (/^[-•*–]/.test(t)) return false;
  // جملة كاملة (كثير من الكلمات) ليست عنوانًا — العنوان ≤ 8 كلمات.
  if (t.split(/\s+/).length > 8) return false;
  // ينتهي بترقيم ⇒ جملة مكتملة مش عنوان.
  if (/[.،؛]$/.test(t)) return false;
  // سطر بعلامات ترقيم كثيرة غالبًا جملة مش عنوان.
  const punct = (t.match(/[.,،؛:!?]/g) ?? []).length;
  return punct <= 1;
}

const TOPIC_NOISE = new Set([
  ...normalizeArabic("المحاضرة المحاضره مقدمة خاتمة ملخص مراجع تمارين اسئلة الفهرس الفصل الباب").split(" "),
  "contents", "index", "summary", "introduction", "conclusion", "references",
  "chapter", "section", "lecture", "notes", "page", "slide",
]);

/** استخراج الموضوع الرئيسي والفرعي من العناوين ثم أعلى الكلمات تكرارًا. */
export function extractTopics(text: string): { main: string | null; sub: string[] } {
  const lines = text.split(/\n+/);
  const headings = lines
    .filter(isHeadingLine)
    .map((l) => l.trim().replace(/^#+\s*/, "").slice(0, 120));

  // إزالة التكرار (تطبيع خفيف) مع الحفاظ على ترتيب الظهور.
  const seen = new Set<string>();
  const uniqueHeadings: string[] = [];
  for (const h of headings) {
    const key = normalizeArabic(h);
    if (seen.has(key) || TOPIC_NOISE.has(key)) continue;
    seen.add(key);
    uniqueHeadings.push(h);
  }

  if (uniqueHeadings.length === 0) {
    // لا عناوين ⇒ خُذ أول سطر معنوي قصير (غالبًا عنوان الملف داخل النص).
    const fallback = lines.map((l) => l.trim()).find((l) => l.length >= 8 && l.length <= 90);
    return { main: fallback ?? null, sub: [] };
  }

  return { main: uniqueHeadings[0], sub: uniqueHeadings.slice(1, 7) };
}

/* ─────────────────────────── نوع المستند ─────────────────────────── */

const EXAM_RE = /امتحان|اختبار|أسئلة|اسئله|exam|quiz|final|midterm/i;
const ASSIGNMENT_RE = /واجب|تكليف|assignment|homework|sheet|شيت/i;
const SUMMARY_RE = /ملخص|مراجعة|مراجعه|summary|revision/i;
const BOOK_RE = /كتاب|فصل|book|chapter|chapter\d/i;

export function inferDocumentType(kind: string, title: string, text: string): DocumentType {
  const titleNorm = normalizeArabic(title);
  if (EXAM_RE.test(titleNorm) || EXAM_RE.test(text.slice(0, 800))) return "exam";
  if (ASSIGNMENT_RE.test(titleNorm)) return "assignment";
  if (kind === "pptx") return "slides";
  if (SUMMARY_RE.test(titleNorm)) return "summary";
  if (BOOK_RE.test(titleNorm)) return "book_chapter";
  // كثافة عناوين عالية داخل النص ⇒ ملاحظات محاضرة منظمة.
  const headingish = text.split(/\n+/).filter(isHeadingLine).length;
  if (headingish >= 4) return "lecture_notes";
  return "other";
}

/* ─────────────────────────── مطابقة مادة الطالب ─────────────────────────── */

/**
 * مطابقة عنوان الملف/المحتوى مع مواد مساحة عمل الطالب — token overlap
 * معتّم بالعربي. ترجع أفضل مادة لو التداخل كافٍ، وإلا null (نسأل الطالب).
 */
export function matchWorkspaceSubject(
  title: string,
  content: string,
  subjects: SubjectCandidate[],
): { subject: SubjectCandidate; confidence: number } | null {
  if (subjects.length === 0) return null;
  const titleTokens = new Set(
    normalizeArabic(title).split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3),
  );
  const contentHead = normalizeArabic(content.slice(0, 2000));
  let best: { subject: SubjectCandidate; score: number; hits: number } | null = null;

  for (const subject of subjects) {
    const nameTokens = normalizeArabic(subject.name)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => t.length >= 2);
    if (nameTokens.length === 0) continue;
    let score = 0;
    let hits = 0;
    for (const token of nameTokens) {
      if (titleTokens.has(token)) {
        score += 2;
        hits++;
      } else if (contentHead.includes(token)) {
        score += 1;
        hits++;
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { subject, score, hits };
    }
  }

  if (!best || best.hits === 0) return null;
  // ثقة: كل توكنات الاسم في العنوان ⇒ عالية؛ توكن واحد في المحتوى ⇒ حدّية.
  const confidence = Math.min(0.95, 0.3 + best.score * 0.2);
  return { subject: best.subject, confidence };
}

/* ─────────────────────────── التصنيف الكامل ─────────────────────────── */

export type ClassifyInput = {
  /** نوع الملف من extract-text: pdf | pptx | docx | image | text. */
  fileKind: string;
  title: string;
  text: string;
  /** مواد مساحة عمل الطالب (اختياري — من workspace_subjects للمالك فقط). */
  subjects?: SubjectCandidate[];
};

export function classifyDocument(input: ClassifyInput): DocumentClassification {
  const { fileKind, title, text } = input;
  const evidence: string[] = [];

  const language = detectLanguage(text);
  evidence.push(`اللغة: ${language}`);

  const domainResult = inferDomain(text);
  if (domainResult.domain) {
    evidence.push(`مجال: ${domainResult.domain} (إشارات: ${domainResult.matched.join("، ")})`);
  }

  const topics = extractTopics(text);
  if (topics.main) evidence.push(`عنوان رئيسي: «${topics.main.slice(0, 80)}»`);

  const docType = inferDocumentType(fileKind, title, text);

  const subjectMatch = matchWorkspaceSubject(title, text, input.subjects ?? []);
  if (subjectMatch) evidence.push(`مطابقة مادة: «${subjectMatch.subject.name}»`);

  // الثقة الإجمالية: متوسط مرجّح — المجال واللغة أساس، والمطابقة تقوّي.
  // ⚠️ لا مجال ولا مطابقة ⇒ قاعدة منخفضة عمدًا (0.2) ⇒ النتيجة تحت العتبة
  //    ونسأل الطالب بدل أن نُلصق تصنيفًا من العنوان وحده.
  const parts: number[] = [domainResult.domain ? domainResult.confidence : 0.2];
  if (topics.main) parts.push(0.65);
  if (subjectMatch) parts.push(subjectMatch.confidence);
  const confidence = parts.reduce((a, b) => a + b, 0) / parts.length;

  return {
    language,
    domain: domainResult.domain,
    mainTopic: topics.main,
    subtopics: topics.sub,
    docType,
    subjectId: subjectMatch?.subject.id ?? null,
    subjectName: subjectMatch?.subject.name ?? null,
    confidence: Math.round(confidence * 100) / 100,
    evidence: evidence.slice(0, 6),
    needsConfirmation: confidence < LOW_CONFIDENCE_THRESHOLD,
  };
}
