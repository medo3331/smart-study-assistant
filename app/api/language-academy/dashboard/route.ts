// app/api/language-academy/dashboard/route.ts
//
// Phase 5 — Language Academy: ملخّص لوحة الطالب.
//
//   GET → {
//     profile: { cefrLevel, goal } | null,
//     plan: LanguagePlanStep[] | null,
//     skillProgress: SkillProgress[],   // من بيانات حقيقية فقط (لا نسب مخترَعة)
//     vocab: { total, due, mastered }
//   }
//
// الأمنية:
//   - requireUser + كل قراءات owner-scoped بعميل المستخدم نفسه + eq صريح على
//     user.id (RLS تضمن ملكية الصفوف) — نفس نمط app/api/academy/roadmap.
//   - لا accepts أي user id من query أو body.
//   - لا نسب تقدم مخترَعة: percent = null عند عدم كفاية البيانات
//     (نفس عقد lib/language-academy/progress.ts).

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { buildLanguagePlan, isCefrLevel, isLanguageGoal, type CefrLevel, type LanguageGoal } from "@/lib/language-academy/cefr";
import { buildClientVocabCards } from "@/lib/language-academy/vocab";
import { buildLanguageSkillProgress, vocabProgressFromCards } from "@/lib/language-academy/progress";

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  // الملف الشخصي — owner-scoped عبر RLS.
  let cefrLevel: CefrLevel | null = null;
  let goal: LanguageGoal = "general";
  try {
    const { data: profile } = await supabase
      .from("language_academy_profiles")
      .select("cefr_level, goal")
      .eq("user_id", user.id)
      .maybeSingle();
    if (profile && isCefrLevel(profile.cefr_level)) {
      cefrLevel = profile.cefr_level;
      if (isLanguageGoal(profile.goal)) goal = profile.goal;
    }
  } catch {
    cefrLevel = null; // فشل القراءة ⇒ حالة "لم يجرِ التحديد" في الواجهة.
  }

  // حالة المفردات المحفوظة — owner-scoped.
  let vocabCards: ReturnType<typeof buildClientVocabCards> = [];
  try {
    const { data: rows } = await supabase
      .from("language_vocab_cards")
      .select("word, srs")
      .eq("user_id", user.id);
    vocabCards = buildClientVocabCards(cefrLevel ?? "A1", (rows ?? []) as { word: string; srs: unknown }[], new Date());
  } catch {
    vocabCards = [];
  }

  // أدلة الإتقان الحقيقية — owner-scoped (تُفلتر البوادئ في الدالة النقية).
  let weaknessRows: { topic_name?: unknown; attempts?: unknown; correct?: unknown }[] = [];
  try {
    const { data } = await supabase
      .from("user_weaknesses")
      .select("topic_name, attempts, correct")
      .eq("user_id", user.id)
      .limit(200);
    weaknessRows = (data ?? []) as typeof weaknessRows;
  } catch {
    weaknessRows = [];
  }

  // محاولات الكتابة (غير مقيسة) — owner-scoped.
  let writingAttempts: { measured?: unknown }[] = [];
  try {
    const { data } = await supabase
      .from("language_academy_attempts")
      .select("measured")
      .eq("user_id", user.id)
      .eq("skill", "writing")
      .limit(200);
    writingAttempts = (data ?? []) as typeof writingAttempts;
  } catch {
    writingAttempts = [];
  }

  // ⚠️ محور واحد للمفردات: نفس مجموعة الكروت الحقيقية (بنك مستوى الطالب)
  // بتغذي قسم المفردات **وتقدم المهارات** — total وpercent متطابقان،
  // بلا denominator مختلف ولا نسبة مخترَعة.
  const vocabRows = vocabCards.map((c) => ({ box: c.srs?.box }));
  const vocabStats = vocabProgressFromCards(vocabRows);
  const skillProgress = buildLanguageSkillProgress({
    weaknessRows,
    vocabCards: vocabRows,
    writingAttempts,
  });

  const dueVocab = vocabCards.filter((c) => c.due).length;

  return NextResponse.json({
    profile: cefrLevel ? { cefrLevel, goal } : null,
    plan: cefrLevel ? buildLanguagePlan(cefrLevel, goal) : null,
    skillProgress,
    vocab: { total: vocabStats.total, due: dueVocab, mastered: vocabStats.mastered },
  });
}
