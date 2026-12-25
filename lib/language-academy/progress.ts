// lib/language-academy/progress.ts
//
// Phase 5 — Language Academy: تقدم المهارات CEFR من بيانات حقيقية فقط.
//
// قاعدة «لا أرقام مخترَعة» (نفس عقد lib/skill-mastery-view.ts):
//   - grammar/reading/listening/speaking: تُجمَّع من صفوف user_weaknesses
//     الحقيقية (أدلة سيرفر-سcored عبر record_skill_evidence — topic_name
//     يبدأ بـ `${skill}:`، domain = language_academy).
//   - vocabulary: من **نفس مجموعة الكروت الحقيقية** اللي بتعرضها لواجهة
//     المفردات (بنك مستوى الطالب) + حالة Leitner المحفوظة — total وpercent
//     متطابقان مع dashboard.vocab (نفس Denominator). المراجعة الذاتية
//     (known/unknown) لا تُسجَّل كدليل إتقان — ليست server-scored.
//   - writing: تصحيح AI بلا درجة حتمية ⇒ يُعرض **عدد التصحيحات الحقيقي فقط**
//     ونسبة = null (غير مقيس) — لا نسبة مخترَعة أبدًا.
//
// نقي 100%: بلا DB، بلا I/O، بلا Date.now.

import { classifyMasteryBand, masteryToPercent, type SkillBand } from "@/lib/ai/skill-mastery";
import { SRS_BOXES } from "@/lib/lesson/srs";

export type LanguageSkill = "grammar" | "reading" | "listening" | "speaking" | "writing" | "vocabulary";

/** المهارات اللي ليها أدلة حتمية سيرفر-سcored (user_weaknesses). */
export const EVIDENCED_SKILLS = ["grammar", "reading", "listening", "speaking"] as const;
export type EvidencedSkill = (typeof EVIDENCED_SKILLS)[number];

export interface SkillProgress {
  skill: LanguageSkill;
  attempts: number;
  /** null للكتابة (بلا درجة حتمية) أو عند عدم كفاية البيانات. */
  correct: number | null;
  /** 0..100 من بيانات حقيقية — null عند عدم كفاية البيانات (لا نسبة مخترَعة). */
  percent: number | null;
  band: SkillBand;
}

/** الصف كما يقرأه السيرفر من user_weaknesses (RLS: المالك يقرأ صفوفه فقط). */
export interface LanguageWeaknessRow {
  topic_name?: unknown;
  attempts?: unknown;
  correct?: unknown;
}

function finiteInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function progressFromCounts(skill: LanguageSkill, attempts: number, correct: number | null): SkillProgress {
  if (correct === null || attempts <= 0) {
    return { skill, attempts, correct: null, percent: null, band: "unknown" };
  }
  const c = Math.min(correct, attempts);
  const mastery = c / attempts;
  return {
    skill,
    attempts,
    correct: c,
    percent: Math.round(masteryToPercent(mastery)),
    band: classifyMasteryBand(mastery),
  };
}

/**
 * يجمّع تقدم المهارات المُقاسة (grammar/reading/listening/speaking) من صفوف
 * user_weaknesses. موضوع الدليل = `${skill}:${topic}` — التجميع على البادئة.
 * مهارات بلا صفوف ⇒ attempts=0 ونسبة=null (حالة empty صادقة).
 */
export function aggregateEvidencedSkillProgress(rows: readonly LanguageWeaknessRow[]): SkillProgress[] {
  return EVIDENCED_SKILLS.map((skill) => {
    let attempts = 0;
    let correct = 0;
    for (const row of rows) {
      const topic = typeof row?.topic_name === "string" ? row.topic_name.trim().toLowerCase() : "";
      if (topic !== skill && !topic.startsWith(`${skill}:`)) continue;
      attempts += finiteInt(row.attempts) ?? 0;
      correct += finiteInt(row.correct) ?? 0;
    }
    return progressFromCounts(skill, attempts, attempts > 0 ? correct : null);
  });
}

export interface VocabCardStateRow {
  box?: unknown;
}

/**
 * تقدم المفردات من **نفس مجموعة الكروت الحقيقية** اللي بتعرضها لواجهة
 * المفردات (بنك مستوى الطالب + مستوياته الأقل). كل صف = كارت حقيقي من
 * المجموعة ⇒ total = عدد الكروت نفسها، ومطابق لـ dashboard.vocab.total.
 * mastered = صندوق ≥ 4، learning = صناديق 1..3، fresh = كارت جديد بلا حالة
 * محفوظة (أو حالة تالف). النسبة = mastered/total فقط عند total > 0 — بلا
 * نسبة مخترَعة.
 */
export function vocabProgressFromCards(rows: readonly VocabCardStateRow[]): {
  total: number;
  mastered: number;
  learning: number;
  fresh: number;
  percent: number | null;
  band: SkillBand;
} {
  let total = 0;
  let mastered = 0;
  let learning = 0;
  let fresh = 0;
  for (const row of rows) {
    total += 1; // كل صف = كارت حقيقي من مجموعة المستوى
    const box = finiteInt(row?.box);
    // صندوق Leitner صالح = 1..SRS_BOXES فقط (نفس قاعدة readSrsState).
    if (box !== null && box >= 1 && box <= SRS_BOXES) {
      if (box >= 4) mastered += 1;
      else learning += 1;
    } else {
      fresh += 1; // كارت جديد (بلا حالة) أو حالة تالف ⇒ مش متقن
    }
  }
  const percent = total > 0 ? Math.round((mastered / total) * 100) : null;
  return {
    total,
    mastered,
    learning,
    fresh,
    percent,
    band: percent === null ? "unknown" : classifyMasteryBand(percent / 100),
  };
}

export interface WritingAttemptRow {
  measured?: unknown;
}

/**
 * تقدم الكتابة: **عدد تصحيحات حقيقية فقط** (صفوف attempts غير مقيسة).
 * لا يوجد تقييم حتمي للتصحيح AI ⇒ correct/percent = null دائمًا.
 */
export function writingProgressFromAttempts(rows: readonly WritingAttemptRow[]): SkillProgress {
  const attempts = rows.filter((r) => r?.measured === false).length;
  return { skill: "writing", attempts, correct: null, percent: null, band: "unknown" };
}

/** يجمع كل مهارات اللغة في قائمة عرض واحدة (ترتيب ثابت). */
export function buildLanguageSkillProgress(input: {
  weaknessRows: readonly LanguageWeaknessRow[];
  vocabCards: readonly VocabCardStateRow[];
  writingAttempts: readonly WritingAttemptRow[];
}): SkillProgress[] {
  const evidenced = aggregateEvidencedSkillProgress(input.weaknessRows);
  const vocab = vocabProgressFromCards(input.vocabCards);
  const writing = writingProgressFromAttempts(input.writingAttempts);
  return [
    ...evidenced,
    {
      skill: "vocabulary" as const,
      attempts: vocab.total,
      correct: vocab.mastered,
      percent: vocab.percent,
      band: vocab.band,
    },
    writing,
  ];
}
