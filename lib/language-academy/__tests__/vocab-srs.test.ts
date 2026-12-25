// lib/language-academy/__tests__/vocab-srs.test.ts
//
// Phase 5 — اختبارات المفردات مع نظام Leitner الحقيقي (إعادة استخدام
// lib/lesson/srs.ts كما هو — بلا نسخة موازية).

import { describe, expect, it } from "vitest";
import { cardKey, reviewCard, type SrsState } from "@/lib/lesson/srs";
import { buildClientVocabCards, VOCAB_WORDS, vocabWordsForLevel } from "../vocab";

const NOW = new Date("2026-11-16T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();

describe("بنك المفردات", () => {
  it("كلمات البنك فريدة (بلا تعارض cardKey)", () => {
    const keys = VOCAB_WORDS.map((w) => cardKey(w.word));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("vocabWordsForLevel يشمل المستويات الأقل بشكل تراكمي", () => {
    const b1 = vocabWordsForLevel("B1");
    expect(b1.some((w) => w.level === "A1")).toBe(true);
    expect(b1.some((w) => w.level === "B1")).toBe(true);
    expect(b1.some((w) => w.level === "C2")).toBe(false);
  });
});

describe("buildClientVocabCards — دمج البنك بحالة SRS", () => {
  it("كارت بلا حالة محفوظة ⇒ مستحق (due) وبلا صندوق", () => {
    const cards = buildClientVocabCards("A1", [], NOW);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => c.due && c.srs === null)).toBe(true);
  });

  it("كارت مُراجَع «عرفتها» ⇒ بسبب أبعد ومش مستحق النهاردة", () => {
    const word = VOCAB_WORDS[0].word;
    const key = cardKey(word);
    let state: SrsState = { cards: {}, updatedAt: null };
    state = reviewCard(state, key, true, NOW_ISO);
    const stored = [{ word, srs: state }];

    const cards = buildClientVocabCards("A1", stored, NOW);
    const card = cards.find((c) => c.key === key)!;
    expect(card.srs?.box).toBe(1);
    expect(card.due).toBe(false); // due = بعد يوم واحد

    // وبعد يوم ⇒ مستحق تاني
    const later = new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000);
    const cardsLater = buildClientVocabCards("A1", stored, later);
    expect(cardsLater.find((c) => c.key === key)?.due).toBe(true);
  });

  it("حالة SRS تالفة ⇒ تُعامل كأن الكارت جديد (سلوك آمن)", () => {
    const word = VOCAB_WORDS[0].word;
    const cards = buildClientVocabCards("A1", [{ word, srs: { garbage: true } }], NOW);
    expect(cards.find((c) => c.word === word)?.due).toBe(true);
  });

  it("العميل لا يرى أي حقل سيرفر-فقط", () => {
    const cards = buildClientVocabCards("A1", [], NOW);
    for (const c of cards) {
      expect(Object.keys(c).sort()).toEqual(["due", "example", "key", "level", "srs", "translation", "word"].sort());
    }
  });
});
