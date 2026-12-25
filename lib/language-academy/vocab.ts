// lib/language-academy/vocab.ts
//
// Phase 5 — Language Academy: بنك المفردات حسب مستوى CEFR.
//
// حالة المراجعة (Leitner) **ليست هنا** — تُعاد استخدام lib/lesson/srs.ts
// كما هي (reviewCard / dueCardKeys / readSrsState) وتُخزَّن في جدول
// language_vocab_cards (srs jsonb، owner-scoped). هذا الملف نقي: بنك الكلمات
// فقط + بناء الكروت الآمنة للعميل + دمج البنك بحالة SRS محفوظة.

import { cardKey, dueCardKeys, readSrsState, type SrsState } from "@/lib/lesson/srs";
import type { CefrLevel } from "./cefr";

export interface VocabWord {
  word: string;
  /** الترجمة العربية — مادة التعلّم. */
  translation: string;
  example: string;
  level: CefrLevel;
}

export const VOCAB_WORDS: readonly VocabWord[] = [
  // A1
  { word: "apple", translation: "تفاحة", example: "I eat an apple.", level: "A1" },
  { word: "book", translation: "كتاب", example: "This is a book.", level: "A1" },
  { word: "water", translation: "ماء", example: "I drink water.", level: "A1" },
  { word: "home", translation: "بيت/منزل", example: "I go home.", level: "A1" },
  // A2
  { word: "yesterday", translation: "أمس", example: "Yesterday I watched a film.", level: "A2" },
  { word: "tomorrow", translation: "غدًا", example: "I will call you tomorrow.", level: "A2" },
  { word: "every", translation: "كلّ", example: "I study every day.", level: "A2" },
  { word: "friend", translation: "صديق", example: "He is my friend.", level: "A2" },
  // B1
  { word: "postpone", translation: "يؤجّل", example: "They postponed the meeting.", level: "B1" },
  { word: "manage", translation: "يدير/يستطيع", example: "She manages the team.", level: "B1" },
  { word: "experience", translation: "خبرة/تجربة", example: "I have five years of experience.", level: "B1" },
  { word: "although", translation: "على الرغم من", example: "Although it rained, we went out.", level: "B1" },
  // B2
  { word: "reliable", translation: "يمكن الاعتماد عليه", example: "He is a reliable partner.", level: "B2" },
  { word: "require", translation: "يتطلّب", example: "The task requires care.", level: "B2" },
  { word: "deliberate", translation: "يتأمّل/متعمّد", example: "They deliberate carefully.", level: "B2" },
  // C1
  { word: "albeit", translation: "على الرغم من كون", example: "The proposal, albeit funded, failed.", level: "C1" },
  { word: "traction", translation: "زخم/قبول", example: "The plan failed to gain traction.", level: "C1" },
  { word: "protracted", translation: "ممتد/مطول", example: "The deliberations were protracted.", level: "C1" },
  // C2
  { word: "ephemeral", translation: "زائل/قصير العمر", example: "Fame can be ephemeral.", level: "C2" },
  { word: "verdict", translation: "حكم/قرار", example: "The committee reached a verdict.", level: "C2" },
  { word: "deliberation", translation: "مداولة/تأمّل", example: "The deliberations lasted long.", level: "C2" },
];

/** الكلمات لمستوى واحد (ومستويات أقل — مراجعة تراكمية). */
export function vocabWordsForLevel(level: CefrLevel, includeLower = true): VocabWord[] {
  const order = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
  const maxIndex = order.indexOf(level);
  return VOCAB_WORDS.filter((w) => {
    const i = order.indexOf(w.level);
    return includeLower ? i <= maxIndex : i === maxIndex;
  });
}

/* -------------------------------------------------------------------------- */
/* الكروت الآمنة للعميل + دمج حالة SRS                                          */
/* -------------------------------------------------------------------------- */

export interface ClientVocabCard {
  /** مفتاح الكارت الثابت — نفس cardKey من lib/lesson/srs. */
  key: string;
  word: string;
  translation: string;
  example: string;
  level: CefrLevel;
  /** حالة SRS المحفوظة (إن وجدت) — لاستحقاق المراجعة. */
  srs: { box: number; due: string; lastResult: "known" | "unknown" } | null;
  /** هل الكارت مستحق النهاردة؟ */
  due: boolean;
}

/**
 * يبني كروت المفردات للعميل: بنك الكلمات + حالة SRS المحفوظة (owner-scoped)،
 * مع حساب الاستحقاق عبر dueCardKeys المنطق نفسه (كارت بلا حالة = مستحق).
 * نقي: `now` يُمرَّر من السيرفر — لا Date.now هنا.
 */
export function buildClientVocabCards(
  level: CefrLevel,
  storedRows: readonly { word: string; srs: unknown }[],
  now: Date,
): ClientVocabCard[] {
  // كل صف يخزّن SrsState كاملًا لكلمته (نموذج language_vocab_cards) — ندمج
  //.cards من كل الصفوف في حالة واحدة عبر readSrsState (يتجاهل التالف آمنًا).
  const state: SrsState = { cards: {}, updatedAt: null };
  for (const row of storedRows) {
    if (typeof row?.word !== "string" || !row.word) continue;
    const parsed = readSrsState(row.srs);
    Object.assign(state.cards, parsed.cards);
  }

  const words = vocabWordsForLevel(level);
  const keys = words.map((w) => cardKey(w.word));
  const dueKeys = new Set(dueCardKeys(keys, state, now, keys.length));

  return words.map((w) => {
    const key = cardKey(w.word);
    const entry = state.cards[key];
    return {
      key,
      word: w.word,
      translation: w.translation,
      example: w.example,
      level: w.level,
      srs: entry ? { box: entry.box, due: entry.due, lastResult: entry.lastResult } : null,
      due: dueKeys.has(key),
    };
  });
}
