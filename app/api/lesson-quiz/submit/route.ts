import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { awardCoins } from "@/lib/shop/shop-data";
import { createServiceClient } from "@/lib/supabase/admin";
import { logGrowthEvent } from "@/lib/growth/server";

/**
 * POST /api/lesson-quiz/submit — تصحيح سيرفري لكويز الدرس (D-M-04)
 *
 * الإثبات: الأسئلة (بإجاباتها) محفوظة في `lesson_quiz_attempts` من لحظة
 * التوليد — الكلاينت بيرجّع اختياراته بس، فمفيش طريق يعدّل الدرجة من
 * الواجهة. النجاح (≥٦٠%) بيتسجّل على المحاولة، والمكافأة بتمر من
 * `award_coins('lesson_quiz_passed', attemptId)`:
 *   - المبلغ من `coin_source_rules` (٥ كوينز) — الكلاينت مابيبعتش رقم.
 *   - الفهرس الفريد (user_id, source, ref_id) بيمنع منح نفس المحاولة مرتين.
 *   - إعادة الاختبار على محاولة جديدة مكافأة تانية — السقف اليومي (٥) هو
 *     اللي بيحافظ على التوازن، وبيتعدّل من Economy Balancing (D-M-06).
 */

type SubmitBody = {
  attemptId?: unknown;
  answers?: unknown;
};

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit("lesson-quiz-submit:" + user.id, 12, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as SubmitBody | null;
    const attemptId = typeof body?.attemptId === "string" ? body.attemptId : "";
    const answers = Array.isArray(body?.answers) ? body.answers : null;

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attemptId)) {
      return NextResponse.json({ error: { message: "معرّف المحاولة غير صالح." } }, { status: 400 });
    }
    if (!answers || answers.some((a) => !Number.isInteger(a))) {
      return NextResponse.json({ error: { message: "إجابات غير صالحة." } }, { status: 400 });
    }

    const { data: attempt, error: loadError } = await supabase
      .from("lesson_quiz_attempts")
      .select("id, user_id, day_id, questions, status, expires_at")
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (loadError || !attempt) {
      return NextResponse.json({ error: { message: "المحاولة غير موجودة." } }, { status: 404 });
    }
    if (attempt.status !== "pending") {
      return NextResponse.json({ error: { message: "المحاولة دي اتسجّلت بالفعل." } }, { status: 409 });
    }
    if (attempt.expires_at && new Date(attempt.expires_at as string).getTime() < Date.now()) {
      return NextResponse.json({ error: { message: "الاختبار ده انتهى وقته — ابدأ واحد جديد." } }, { status: 410 });
    }

    const questions = (attempt.questions as Array<{ options?: unknown[]; correctIndex?: unknown }>) ?? [];
    if (questions.length === 0 || answers.length !== questions.length) {
      return NextResponse.json({ error: { message: "عدد الإجابات غير مطابق للاختبار." } }, { status: 400 });
    }

    // التصحيح على السيرفر — الإجابة الصحيحة من المحاولة المحفوظة مش من الكلاينت
    let score = 0;
    for (let i = 0; i < questions.length; i++) {
      const correct = questions[i]?.correctIndex;
      if (typeof correct === "number" && answers[i] === correct) score++;
    }
    const total = questions.length;
    const passed = score >= Math.ceil(total * 0.6);

    const now = new Date().toISOString();
    const { error: updateError } = await supabase
      .from("lesson_quiz_attempts")
      .update({ answers, score, total, passed, status: passed ? "passed" : "failed", completed_at: now })
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .eq("status", "pending");

    if (updateError) {
      console.error("lesson-quiz submit update failed:", updateError.message);
      return NextResponse.json({ error: { message: "تعذّر تسجيل نتيجة الاختبار." } }, { status: 500 });
    }

    // Phase 9 (S3) — دليل مهارة من نتيجة مصححة سيرفر-سايد (score/total
    // محسوبان أعلاه من المحاولة المحفوظة — العميل أرسل اختياراته فقط).
    // الموضوع من `study_days.topic` عبر day_id (بيانات سيرفر) — محاولة
    // موضوع حر بلا day_id لا تولّد دليلًا (لا موضوع موثوق ⇒ لا دليل).
    // ⚠️ best-effort: فشل الدليل مايوقّعش تسليم النتيجة ولا الكوينز —
    // التحديث اللاحق للإتقان (refresh_user_skill_mastery) هو الكاتب الموحد.
    if (attempt.day_id) {
      try {
        const { data: day } = await supabase
          .from("study_days")
          .select("topic")
          .eq("id", attempt.day_id as string)
          .eq("user_id", user.id)
          .maybeSingle();
        const topic = typeof (day as { topic?: unknown } | null)?.topic === "string"
          ? ((day as { topic: string }).topic).trim()
          : "";
        if (topic) {
          // 🔒 M1 — الاستدعاء عبر service client (EXECUTE مسحوب من authenticated
          // في db/166 ضد تزوير الأدلة من العميل). الملكية مثبتة قبلها: المحاولة
          // قُرئت بعميل المستخدم بـ .eq("user_id", user.id)، وday/الدرجة محسوبة
          // سيرفر-سايد من المحاولة المحفوظة.
          const admin = createServiceClient();
          await admin.rpc("record_skill_evidence", {
            p_user: user.id,
            p_evidence_type: "lesson_quiz",
            p_source_id: attemptId,
            p_topic: topic,
            p_attempts: total,
            p_correct: score,
          });
          await admin.rpc("refresh_user_skill_mastery", { p_user: user.id });
        }
      } catch (e) {
        console.warn("[lesson-quiz] skill evidence skipped (متجاهَل):", e);
      }
    }

    // المكافأة — لو نجح. فشلها صامت: الاختبار شغّال من غير كوينز.
    let awarded = 0;
    let balance: number | null = null;
    if (passed) {
      try {
        const res = await awardCoins(supabase, "lesson_quiz_passed", attemptId, { score, total });
        if (res.data) {
          awarded = res.data.awarded;
          balance = res.data.balance;
        }
      } catch (e) {
        console.warn("lesson_quiz_passed award failed (متجاهَل):", e);
      }
    }

    // 📊 تتبع النمو — اختبار اتسلّم (مهما كانت النتيجة): إشارة تفاعل قوية.
    void logGrowthEvent("quiz_completed", { userId: user.id, props: { score, total, passed } });

    return NextResponse.json({ score, total, passed, awarded, balance });
  } catch (error) {
    console.error("lesson-quiz submit error:", error);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع أثناء تسليم الاختبار." } }, { status: 500 });
  }
}
