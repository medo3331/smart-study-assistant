// app/api/language-academy/vocab/route.ts
//
// Phase 5 — Language Academy: مفردات بنظام Leitner الحقيقي.
//
//   GET  → كروت المفردات لمستوى الطالب + حالة SRS المحفوظة + الاستحقاق
//          (owner-scoped قراءة عبر RLS).
//   POST → { word, known } → تحديث صندوق Leitner عبر reviewCard من
//          lib/lesson/srs.ts وتخزين الحالة في language_vocab_cards عبر
//          service role فقط (RLS: لا كتابة للعملاء).
//
// الأمنية:
//   - requireUser + owner-scoped reads بـ eq صريح على user.id.
//   - كلمة المراجعة يجب أن exist في بنك VOCAB_WORDS (لا كلمات مزوَّرة).
//   - لا user id من body العميل إطلاقًا.
//   - المراجعة الذاتية (known/unknown) **لا تُسجَّل كدليل إتقان** — ليست
//     server-scored؛ حالة الصناديق نفسها هي سجل المراجعة الحقيقي.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { cardKey, readSrsState, reviewCard, type SrsState } from "@/lib/lesson/srs";
import { isCefrLevel, type CefrLevel } from "@/lib/language-academy/cefr";
import { buildClientVocabCards, VOCAB_WORDS } from "@/lib/language-academy/vocab";
import { LANGUAGE_VOCAB_BURST_LIMIT, LANGUAGE_BURST_WINDOW_MS } from "@/lib/language-academy/limits";

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export async function GET(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const url = new URL(req.url);
  const rawLevel = url.searchParams.get("level");
  let level: CefrLevel = "A1";
  if (rawLevel && isCefrLevel(rawLevel)) {
    level = rawLevel;
  } else {
    // افتراضي: مستوى الملف المحفوظ.
    try {
      const { data: profile } = await supabase
        .from("language_academy_profiles")
        .select("cefr_level")
        .eq("user_id", user.id)
        .maybeSingle();
      if (profile && isCefrLevel(profile.cefr_level)) level = profile.cefr_level;
    } catch {
      level = "A1";
    }
  }

  let storedRows: { word: string; srs: unknown }[] = [];
  try {
    const { data } = await supabase
      .from("language_vocab_cards")
      .select("word, srs")
      .eq("user_id", user.id);
    storedRows = (data ?? []) as typeof storedRows;
  } catch {
    storedRows = [];
  }

  const cards = buildClientVocabCards(level, storedRows, new Date());
  return NextResponse.json({
    level,
    cards,
    dueCount: cards.filter((c) => c.due).length,
  });
}

type VocabReviewBody = {
  word?: unknown;
  known?: unknown;
};

export async function POST(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `language-vocab:${user.id}`,
    LANGUAGE_VOCAB_BURST_LIMIT,
    LANGUAGE_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as VocabReviewBody | null;
  const word = typeof body?.word === "string" ? body.word.trim().slice(0, 100) : "";
  if (!word) return errorJson("كلمة غير صالحة.", "INVALID_WORD", 400);
  if (typeof body?.known !== "boolean") return errorJson("نتيجة المراجعة غير صالحة.", "INVALID_RESULT", 400);
  const known = body.known;

  // الكلمة يجب أن exist في البنك — لا حالة لمفردات مزوَّرة.
  const entry = VOCAB_WORDS.find((w) => w.word === word);
  if (!entry) return errorJson("الكلمة غير موجودة في البنك.", "UNKNOWN_WORD", 404);

  const nowIso = new Date().toISOString();
  const key = cardKey(word);

  try {
    const admin = createServiceClient();
    const { data: existing } = await admin
      .from("language_vocab_cards")
      .select("srs")
      .eq("user_id", user.id)
      .eq("word", word)
      .maybeSingle();

    const state: SrsState = readSrsState(existing?.srs);
    const next = reviewCard(state, key, known, nowIso);

    const { error } = await admin.from("language_vocab_cards").upsert(
      { user_id: user.id, word, srs: next, updated_at: nowIso },
      { onConflict: "user_id,word" },
    );
    if (error) {
      console.warn("[language-academy/vocab] save failed:", error.message);
      return errorJson("تعذّر حفظ المراجعة — جرب تاني.", "VOCAB_SAVE_FAILED", 500);
    }

    const saved = next.cards[key];
    return NextResponse.json({
      ok: true,
      card: { key, word, box: saved.box, due: saved.due, lastResult: saved.lastResult },
    });
  } catch (e) {
    console.warn("[language-academy/vocab] error:", (e as Error).message);
    return errorJson("تعذّر حفظ المراجعة — جرب تاني.", "VOCAB_SAVE_FAILED", 500);
  }
}
