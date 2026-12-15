import { type Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { DiagnosticHub, type HubSubject } from "@/components/diagnostic/DiagnosticHub";
import { DiagnosticSubjectChooser } from "@/components/diagnostic/DiagnosticSubjectChooser";
import { AIDiagnosticFlow } from "@/components/diagnostic/AIDiagnosticFlow";
import { ProfessorStyleFlow } from "@/components/diagnostic/ProfessorStyleFlow";
import {
  fetchSurvivalPlans,
  fetchActiveExamPlan,
  toExamDataError,
  todayISO,
} from "@/lib/exam-plans";
import {
  survivalOverview,
  diagnosticSignals,
  lessonQuizSignal,
  normalizeSubjectKey,
} from "@/lib/final-survival";

export const metadata: Metadata = {
  title: "مركز التشخيص — Magicly",
  description:
    "كل مادة من موادك لوحدها: تقدم خطتك، آخر تشخيصاتك، اختبارات دروسك — وأدوات القياس والتدريب كلها في مكان واحد.",
};

/* ============================================================================
   🧭 مركز التشخيص الموحد
   ----------------------------------------------------------------------------
   الترتيب بروفايل الطالب: مواد خططه النشطة ككروت كبيرة، وكل كارت فيه
   نتايجها الحقيقية (تقدم الخطة / آخر تشخيص AI / التشخيص الرسمي / اختبارات
   الدروس) وأدواتها الثلاثة (تشخيص AI · محاكاة بوقت حقيقي · تدريب نمط
   الدكتور) جواها. الأرقام كلها صادقة: القياسات المكتملة فقط، ونقص القياس
   بيتقال له بصراحة — مش صفر ولا درجة مخترعة.
   ========================================================================== */

interface SubjectRow {
  id: string;
  name: string;
  count: number;
}

async function resolveBankSubjects(): Promise<SubjectRow[]> {
  // نفس مسار التأهيل في /api/diagnostic/start — مادة تظهر فقط لو التشخيص
  // الرسمي ينفع يشتغل عليها فعلًا.
  const admin = createServiceClient();
  const { data: exams } = await admin
    .from("past_exams")
    .select("id, subject_id, subjects(id, name)");
  const examIds = (exams ?? []).map((e) => e.id);
  if (examIds.length === 0) return [];

  const { data: eligible } = await admin
    .from("past_exam_questions")
    .select("id, exam_id")
    .eq("question_type", "mcq")
    .eq("verification_status", "verified")
    .not("topic_id", "is", null)
    .not("correct_option_index", "is", null)
    .in("exam_id", examIds)
    .limit(1000);

  const subjectByExam = new Map<string, { id: string; name: string }>();
  for (const row of (exams ?? []) as Array<{
    id: string;
    subject_id: string | null;
    subjects: { id: string; name: string } | { id: string; name: string }[] | null;
  }>) {
    const rel = row.subjects;
    const s = Array.isArray(rel) ? rel[0] : rel;
    if (!row.subject_id || !s?.id) continue;
    subjectByExam.set(row.id, { id: s.id, name: s.name });
  }

  const byId = new Map<string, { name: string; count: number }>();
  for (const row of (eligible ?? []) as Array<{ id: string; exam_id: string }>) {
    const s = subjectByExam.get(row.exam_id);
    if (!s) continue;
    const entry = byId.get(s.id) ?? { name: s.name, count: 0 };
    entry.count += 1;
    byId.set(s.id, entry);
  }

  return [...byId.entries()]
    .map(([id, v]) => ({ id, name: v.name, count: v.count }))
    .sort((a, b) => b.count - a.count);
}

export default async function DiagnosticPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // ?mode=sim من وضع ليلة الامتحان — بيفتح المحاكاة في القسم العام تحت.
  const params = await searchParams;
  const simMode = params["mode"] === "sim";

  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();

  if (!user) {
    return (
      <main dir="rtl" className="max-w-2xl mx-auto p-6 text-center space-y-3">
        <h1 className="text-2xl font-bold">مركز التشخيص</h1>
        <p className="text-[var(--muted-foreground)]">لازم تسجّل دخول الأول.</p>
        <Link href="/login" className="inline-block text-sm underline underline-offset-4">
          سجّل دخول
        </Link>
      </main>
    );
  }

  const today = todayISO();
  const plansResult = await fetchSurvivalPlans(sb, user.id, today);
  // جداول الخطط ناقصة (migrations مش متطبقة)؟ منعطلش الصفحة كلها —
  // نظهر تنبيه والأدوات العامة (تشخيص AI / نمط الدكتور) تفضل شغالة.
  const plansError = plansResult.error ? toExamDataError(plansResult.error) : null;
  const overview = plansResult.error ? null : survivalOverview(plansResult.data, today);
  const hasPlans = overview !== null && overview.subjects.length > 0;
  const { data: activePlan } = await fetchActiveExamPlan(sb, user.id);
  const planId = activePlan?.id ?? null;

  /* ── إشارات كل مادة — ٣ استعلامات فقط مهما كان عدد المواد ── */
  let hubSubjects: HubSubject[] = [];

  if (hasPlans && overview) {
    const planSubjects = overview.subjects.map((s) => s.plan.subject);
    const [aiRows, officialRows, quizRows] = await Promise.all([
      sb
        .from("ai_diagnostic_sessions")
        .select("subject_name, score_percentage")
        .eq("user_id", user.id)
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(200),
      sb
        .from("diagnostic_sessions")
        .select("score_percentage, subjects(name)")
        .eq("user_id", user.id)
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(200),
      sb
        .from("lesson_quiz_attempts")
        .select("passed, day_id")
        .eq("user_id", user.id)
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);

    // آخر تشخيص AI لكل مادة (أحدث أولاً).
    const aiSignals = diagnosticSignals(
      ((aiRows.data ?? []) as Array<{ subject_name: string; score_percentage: number | null }>).map(
        (r) => ({ subjectName: r.subject_name, scorePercentage: r.score_percentage })
      ),
      planSubjects
    );
    const aiBySubject = new Map(aiSignals.map((s) => [normalizeSubjectKey(s.subject), s]));

    // آخر تشخيص رسمي — بالمطابقة الاسمية بين taxonomy subjects واسم الخطة.
    const officialBySubject = new Map<string, number>();
    for (const row of (officialRows.data ?? []) as Array<{
      score_percentage: number | null;
      subjects: { name: string } | { name: string }[] | null;
    }>) {
      const rel = row.subjects;
      const s = Array.isArray(rel) ? rel[0] : rel;
      if (!s?.name) continue;
      const key = normalizeSubjectKey(s.name);
      if (!officialBySubject.has(key) && typeof row.score_percentage === "number") {
        officialBySubject.set(key, Math.round(row.score_percentage));
      }
    }

    // اختبارات الدروس — مربوطة بأيام الخطة فبتترجع لمادتها.
    const quizRowList = ((quizRows.data ?? []) as Array<{
      passed: boolean | null;
      day_id: string | null;
    }>).map((r) => ({ passed: r.passed, dayId: r.day_id }));

    hubSubjects = overview.subjects.map((s) => {
      const key = normalizeSubjectKey(s.plan.subject);
      const ai = aiBySubject.get(key);
      const quiz = lessonQuizSignal(
        quizRowList,
        new Set(s.plan.days.map((d) => d.id))
      );
      return {
        name: s.plan.subject,
        daysLeft: s.daysLeft,
        risk: s.risk,
        progress: s.progress,
        doneDays: s.doneDays,
        totalDays: s.totalDays,
        latestDiagnostic: ai?.latest ?? null,
        diagnosticSessions: ai?.sessions ?? 0,
        officialDiagnostic: officialBySubject.get(key) ?? null,
        quizzesPassed: quiz.passed,
        quizAttempts: quiz.attempts,
      };
    });
  }

  const bankSubjects = await resolveBankSubjects();

  return (
    <main dir="rtl" className="mx-auto max-w-3xl space-y-10 py-8">
      {plansError && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-sm leading-relaxed text-amber-900"
        >
          ⚠️ {plansError.message}
        </div>
      )}
      {/* ── مواد الطالب — التجربة الموحدة ── */}
      {hubSubjects.length > 0 && (
        <section>
          <header className="mb-5">
            <h2 className="font-display font-extrabold text-2xl text-ink">موادك — كل مادة لوحدها</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              نتايجك الحقيقية جنب أدوات القياس والتدريب — اختار الأداة من كارت المادة.
            </p>
          </header>
          <DiagnosticHub subjects={hubSubjects} />
        </section>
      )}

      {/* ── البنك الرسمي — للمواد اللي مش في الخطط ── */}
      <section className={hubSubjects.length > 0 ? "border-t pt-8" : ""}>
        <header className="mb-4">
          <h2 className="font-display font-extrabold text-xl text-ink">
            🏛️ التشخيص الرسمي — أسئلة متحقق منها من البنك
          </h2>
        </header>
        {bankSubjects.length > 0 ? (
          <DiagnosticSubjectChooser subjects={bankSubjects} planId={planId ?? undefined} planHref={planId ? "/dashboard" : undefined} />
        ) : (
          <p className="rounded-2xl border border-rule bg-paper-2 px-5 py-4 text-sm leading-relaxed text-ink-soft">
            البنك الرسمي لسه مفيهوش أسئلة متحقق منها — استخدم تشخيص AI أو تدريب نمط الدكتور تحت.
          </p>
        )}
      </section>

      {/* ── أدوات عامة (لما مفيش خطط أو من وضع ليلة الامتحان) ── */}
      <section className="border-t pt-8">
        <header className="mb-4">
          <h2 className="font-display font-extrabold text-xl text-ink">
            🤖 تشخيص AI من محاضراتك — لأي مادة
          </h2>
        </header>
        <AIDiagnosticFlow
          mode={simMode ? "final_sim" : "diagnostic"}
          defaultSubject={typeof params["subject"] === "string" ? params["subject"].slice(0, 120) : undefined}
          defaultQuestionCount={
            typeof params["count"] === "string" && /^\d+$/.test(params["count"])
              ? Number(params["count"])
              : undefined
          }
        />
      </section>

      <section className="border-t pt-8">
        <header className="mb-4">
          <h2 className="font-display font-extrabold text-xl text-ink">
            🎓 تدريب على نمط دكتورك — من امتحاناته السابقة
          </h2>
        </header>
        <ProfessorStyleFlow />
      </section>
    </main>
  );
}
