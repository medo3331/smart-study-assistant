// ===========================================================================
// MAGICLY — C27 — تحدي اليوم بالـ AI
// ---------------------------------------------------------------------------
// GET  /api/daily-challenge — سؤال اليوم (يتولد كسولًا بأول طلب) + حالتي
// POST /api/daily-challenge — { answer } → تحقق + 3 محاولات + 30 XP
//
// التوليد: Magic AI يسأل سؤال مناهج مصري قصير الإجابة. لو الـ AI وقع فيوجد
// بنك احتياطي في الكود — الميزة عمرها ما تختفي. الإجابات بتتطبع (alef/ya/ة/
// تشكيل/مسافات) عشان نقبل الفروق الطبيعية في الكتابة، والمنح عبر award_xp
// من جلسة المستخدم نفسه (سيرفر-أوثوريتاتيف، سقف النظام نفسه).
// ===========================================================================

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";

export const dynamic = "force-dynamic";

const AI_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;
const XP_REWARD = 30;

/** تاريخ اليوم بتوقيت القاهرة (YYYY-MM-DD) — يوم واحد للمنصة كلها. */
function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
}

/** تطبيع الإجابة العربية/الإنجليزية لمقارنة متسامحة. */
function normalizeAnswer(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "") // التشكيل
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, "") // مسافات وترقيم
    .trim();
}

/** بنك احتياطي — لو الـ AI مش متاح الميزة تستمر (10 أسئلة تدور باليوم). */
const FALLBACK_BANK: { subject: string; question: string; answers: string; hint: string }[] = [
  { subject: "علوم", question: "ما هو الغاز الذي تمتصه النباتات في عملية البناء الضوئي؟", answers: "ثاني أكسيد الكربون|CO2", hint: "نفرده كل يوم بتنفسه" },
  { subject: "رياضيات", question: "كم عدد أضلاع المسدس؟", answers: "6|ستة", hint: "أقل من 8" },
  { subject: "كيمياء", question: "ما هو الرمز الكيميائي للذهب؟", answers: "Au|au", hint: "حرفان لاتينيان" },
  { subject: "فيزياء", question: "ما هي وحدة قياس قوة التيار الكهربي؟", answers: "أمبير|امبير|Ampere|A", hint: "اسم عالم فرنسي" },
  { subject: "أحياء", question: "ما هي الخلية المسؤولة عن نقل الأكسجين في الدم؟", answers: "كريات الدم الحمراء|كرية الدم الحمراء|خلايا الدم الحمراء", hint: "لونها أحمر" },
  { subject: "جغرافيا", question: "ما هو أطول نهر في العالم؟", answers: "النيل|نهر النيل", hint: "يمر بمصر" },
  { subject: "لغة عربية", question: "ما جمع كلمة «كتاب»؟", answers: "كتب|كُتب", hint: "جمع تكسير" },
  { subject: "تاريخ", question: "في أي عام فُتحت مصر على يد عمرو بن العاص؟", answers: "641|642", hint: "القرن السابع الميلادي" },
  { subject: "لغة إنجليزية", question: "What is the past tense of «go»?", answers: "went", hint: "irregular verb" },
  { subject: "فلك", question: "ما هو أقرب نجم إلى الأرض؟", answers: "الشمس|شمس", hint: "بنشوفه كل يوم" },
];

type Challenge = { subject: string; question: string; answers: string; hint: string; source: string };

async function generateWithAI(): Promise<Challenge | null> {
  try {
    const { completeChatWithProviderFallback } = await import("@/lib/ai/routing");
    const res = await Promise.race([
      completeChatWithProviderFallback({
        messages: [
          {
            role: "system",
            content:
              "أنت مختبر أسئلة لمنصة Magicly الطلابية (طلاب مصر). ولّد سؤال تحدي اليوم بصيغة JSON فقط بدون أي نص إضافي:\n" +
              '{"subject":"مادة واحدة من: رياضيات/فيزياء/كيمياء/أحياء/علوم/لغة عربية/لغة إنجليزية/تاريخ/جغرافيا/فلك/حاسب",\n' +
              ' "question":"سؤال قصير واضح من منهج المرحلة الثانوية، إجابته كلمة أو رقم أو عبارة قصيرة",\n' +
              ' "answers":"إجابة|بديل1|بديل2 (بدائل صياغة مقبولة، مفصولة بـ |)",\n' +
              ' "hint":"تلميح قصير جداً"}\n' +
              "قواعد: الإجابة قصيرة وقابلة للكتابة بالعربي، مش سؤال اختياري، مش رأي، ومش محتاجة شرح.",
          },
          { role: "user", content: "ولّد سؤال تحدي اليوم." },
        ],
        temperature: 0.8,
        maxTokens: 400,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ai_timeout")), AI_TIMEOUT_MS)),
    ]);
    const raw = (res.content ?? "").replace(/```json|```/g, "").trim();
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]) as { subject?: string; question?: string; answers?: string; hint?: string };
    if (!j.question || !j.answers) return null;
    return {
      subject: (j.subject ?? "عام").slice(0, 40),
      question: j.question.slice(0, 500),
      answers: j.answers.slice(0, 200),
      hint: (j.hint ?? "").slice(0, 120),
      source: "ai",
    };
  } catch {
    return null;
  }
}

/** سؤال اليوم — يتولد مرة واحدة ويتخزن (على الأكثر 3 محاولات توليد ثم fallback). */
async function getOrCreateChallenge(service: ReturnType<typeof import("@/lib/supabase/admin").createServiceClient>): Promise<Challenge> {
  const day = todayKey();
  const { data } = await service.from("daily_ai_challenges").select("subject, question, answers, hint, source").eq("day", day).maybeSingle();
  if (data) return data as Challenge;

  for (let i = 0; i < 3; i++) {
    const ch = await generateWithAI();
    if (ch) {
      const { data: inserted } = await service
        .from("daily_ai_challenges")
        .upsert({ day, subject: ch.subject, question: ch.question, answers: ch.answers, hint: ch.hint, source: ch.source }, { onConflict: "day" })
        .select("subject, question, answers, hint, source")
        .maybeSingle();
      if (inserted) return inserted as Challenge;
    }
  }
  // fallback — دوران باليوم (مش نفس السؤال كل يوم)
  const idx = Math.abs([...day].reduce((a, c) => a * 31 + c.charCodeAt(0), 0)) % FALLBACK_BANK.length;
  return { ...FALLBACK_BANK[idx], source: "fallback" };
}

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("success");
  if (authError) return authError;

  try {
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const challenge = await getOrCreateChallenge(service);
    const { data: attempt } = await supabase
      .from("daily_ai_challenge_attempts")
      .select("solved, attempts")
      .eq("day", todayKey())
      .maybeSingle();
    const attempts = (attempt?.attempts as number) ?? 0;
    return NextResponse.json({
      success: true,
      challenge: { subject: challenge.subject, question: challenge.question, hint: challenge.hint },
      solved: !!attempt?.solved,
      attempts_left: Math.max(0, MAX_ATTEMPTS - attempts),
      xp_reward: XP_REWARD,
    });
  } catch (e) {
    console.error("[daily-challenge] GET:", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: false, error: "تعذّر تحميل التحدي — حاول لاحقًا." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("success");
  if (authError) return authError;

  try {
    const body = await req.json().catch(() => null);
    const answer = typeof body?.answer === "string" ? body.answer.trim() : "";
    if (!answer || answer.length > 200) {
      return NextResponse.json({ success: false, error: "اكتب إجابة قصيرة." }, { status: 400 });
    }
    if (user.is_anonymous) {
      return NextResponse.json({ success: false, error: "التحدي للحسابات المسجلة فقط." }, { status: 403 });
    }

    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const challenge = await getOrCreateChallenge(service);
    const day = todayKey();

    // حالة المحاولة — upsert آمن مع قفل منطقي (فحص ثم كتابة)
    const { data: existing } = await supabase
      .from("daily_ai_challenge_attempts")
      .select("solved, attempts")
      .eq("day", day)
      .maybeSingle();
    const attempts = (existing?.attempts as number) ?? 0;
    if (existing?.solved) {
      return NextResponse.json({ success: false, error: "حليت تحدي اليوم بالفعل — استنى بُكرة 💪" }, { status: 409 });
    }
    if (attempts >= MAX_ATTEMPTS) {
      return NextResponse.json({ success: false, error: "خلصت محاولاتك النهاردة — استنى بُكرة." }, { status: 409 });
    }

    const accepted = challenge.answers.split("|").map((a) => normalizeAnswer(a)).filter(Boolean);
    const correct = accepted.includes(normalizeAnswer(answer));

    const { error: upErr } = await supabase.from("daily_ai_challenge_attempts").upsert({
      user_id: user.id,
      day,
      attempts: attempts + 1,
      solved: correct,
      solved_at: correct ? new Date().toISOString() : null,
    }, { onConflict: "user_id,day" });
    if (upErr) throw upErr;

    if (!correct) {
      const left = MAX_ATTEMPTS - (attempts + 1);
      return NextResponse.json({ success: true, correct: false, attempts_left: Math.max(0, left) });
    }

    // المكافأة — من جلسة المستخدم (award_xp → increment_xp بسقف النظام)
    const { data: xpRes, error: xpErr } = await supabase.rpc("award_xp", { p_delta: XP_REWARD });
    if (xpErr) console.error("[daily-challenge] award_xp:", xpErr.message);
    const newXp = Array.isArray(xpRes) ? (xpRes[0] as { new_xp?: number })?.new_xp : (xpRes as { new_xp?: number })?.new_xp;

    return NextResponse.json({ success: true, correct: true, xp_awarded: xpErr ? 0 : XP_REWARD, new_xp: newXp ?? null });
  } catch (e) {
    console.error("[daily-challenge] POST:", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: false, error: "تعذّر التحقق — حاول مرة أخرى." }, { status: 500 });
  }
}
