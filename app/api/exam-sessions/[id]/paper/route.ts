import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  readExcludedKeys,
  stripExamQuestionForClient,
  type SafeExamQuestion,
} from "@/lib/ai/exam-quality";
import type { ExamQuestion } from "@/lib/ai/exam-review";

/* ============================================================================
   GET /api/exam-sessions/[id]/paper — ورقة الامتحان (مُسقَطة على السيرفر)
   ============================================================================
   بديل القراءة المباشرة لـ`exam_session_items.result_json` من العميل —
   إصلاح تسريب مفتاح الإجابة (P0 في وثيقة المعمارية §7-س1).

   فلسفة بنك الامتحانات الرسمي (`app/api/exam-bank/questions/route.ts`):
   **المفتاح لا يُسحب أصلاً** — الإسقاط يُبنى هنا على السيرفر:
     • جلسة قيد الحل (غير مكتملة) ⇒ أسئلة **بلا** correctAnswer/explanation
       (مقالي: modelAnswer/rubric تبقى — شرط التصحيح الذاتي المعتمد).
     • جلسة مكتملة ⇒ أسئلة كاملة (المراجعة بعد التسليم — مسار التصحيح).

   ⚠️ **الملكية أولاً**: الجلسة تُقرا بعميل الطالب (RLS)، والبنود تُقرا
      بـservice-role **بعد** إثبات الملكية فقط — الـservice client هنا
      لا يرى إلا بند جلسة مملوكة، و`result_json` لا يغادر هذا المسار
      إلا بعد الإسقاط (أو اكتمال الجلسة).
   ========================================================================== */

export const dynamic = "force-dynamic";

type PaperItem = {
  ordinal: number;
  questions: (SafeExamQuestion | ExamQuestion)[];
};

function fail(error: string, status: number, detail?: string) {
  const body = detail ? { error, detail } : { error };
  if (status >= 500) console.warn("[exam-sessions] paper", error, detail ?? "");
  else console.info("[exam-sessions] paper", error, detail ?? "");
  return NextResponse.json(body, { status });
}

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await requireUser();
  if (!user) return fail("UNAUTHORIZED", 401);

  const { id: sessionId } = await ctx.params;

  // ── ① الجلسة (ملكية صريحة عبر RLS بعميل الطالب) ──
  const { data: session, error: sessionError } = await supabase
    .from("exam_sessions")
    .select("id, status, metadata")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (sessionError) return fail("INTERNAL", 500, sessionError.message);
  if (!session) return fail("NOT_FOUND", 404);

  const status = String(session.status);
  // المراجعة (بمفاتيح الإجابة) بعد التسليم فقط — أثناء الحل ممنوع.
  const reviewMode = status === "completed";
  if (status !== "completed" && status !== "ready") {
    return fail("NOT_READY", 409, `status=${status}`);
  }

  // ── ② البنود (service-role بعد إثبات الملكية) ──
  let admin;
  try {
    admin = createServiceClient();
  } catch (error) {
    console.warn("[exam-sessions] paper service unavailable:", error);
    return fail("INTERNAL", 500);
  }

  const { data: items, error: itemsError } = await admin
    .from("exam_session_items")
    .select("ordinal, result_json")
    .eq("session_id", sessionId)
    .order("ordinal", { ascending: true });
  if (itemsError) return fail("INTERNAL", 500, itemsError.message);

  const paperItems: PaperItem[] = [];
  for (const item of (items ?? []) as Array<{
    ordinal: number;
    result_json: { questions?: unknown } | null;
  }>) {
    const list = Array.isArray(item.result_json?.questions) ? item.result_json!.questions : [];
    const questions: (SafeExamQuestion | ExamQuestion)[] = [];
    list.forEach((question, index) => {
      if (!question || typeof question !== "object") return;
      // 🔒 نقطة القفل الوحيدة: أثناء الحل السؤال يُمرَّر على الإسقاط الآمن
      //    (الحقول الحساسة لا تُنسخ أصلاً — never projected, not filtered).
      questions.push(
        reviewMode
          ? (question as ExamQuestion)
          : stripExamQuestionForClient(question as ExamQuestion)
      );
    });
    if (questions.length > 0) paperItems.push({ ordinal: item.ordinal, questions });
  }

  if (paperItems.length === 0) {
    return fail("NO_QUESTIONS", 409);
  }

  const metadata =
    session.metadata && typeof session.metadata === "object" && !Array.isArray(session.metadata)
      ? (session.metadata as Record<string, unknown>)
      : {};

  return NextResponse.json({
    status,
    review_mode: reviewMode,
    title: typeof metadata.title === "string" ? metadata.title : "امتحان",
    subject_name: typeof metadata.subject_name === "string" ? metadata.subject_name : "",
    excluded_keys: [...readExcludedKeys(metadata)],
    items: paperItems,
  });
}
