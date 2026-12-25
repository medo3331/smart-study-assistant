import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { callGroqWithModel } from "@/lib/unified-ai/unified-ai";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { getDocumentUnits } from "@/lib/ai/ingest/retrieval";
import {
  buildDocumentExamPrompt,
  examScopeHash,
  parseDocumentExam,
} from "@/lib/ai/ingest/exam-from-document";

/* ==========================================================================
   📝 /api/documents/[id]/exam — امتحان ذاتي من المستند بأدلة صفحات
   ============================================================================
   POST { "count"?: number (5..20), "page"?: number (اختياري — نطاق صفحة) }

   - أسئلة من نص الصفحات المفهرسة فقط، كل سؤال يحمل sourcePage صالحًا
     — سؤال بمصدر غير صالح يُسقط (parseDocumentExam)، لا نسبة كاذبة.
   - 💳 كريدت واحد (CREDIT_COSTS.quiz — سعر قائم) يُحجز قبل المزوّد
     ويُسترجع عند الفشل أو عند صفر أسئلة صالحة — نفس عقد Credits الموحد.
   - refId = (طالب × مستند × نطاق) ⇒ نفس الطلب مرة أخرى لا يخصم مرتين.
   - التصحيح نقي بلا AI ولا Credits (تمرين ذاتي) — gradeExamAnswers.
   ============================================================================ */

/** موديل الأسئلة — الاقتصادي (نفس افتراضي المنصة). */
const EXAM_MODEL = "openai/gpt-oss-20b";

const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = 20;

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `doc-exam:${user.id}`,
    8,
    60_000,
    "message",
  );
  if (limited) return limited;

  const { id } = await ctx.params;

  const body = (await request.json().catch(() => null)) as {
    count?: unknown;
    page?: unknown;
  } | null;
  const requested = Number(body?.count);
  const page = Number(body?.page);
  const count = Number.isInteger(requested)
    ? Math.min(MAX_QUESTIONS, Math.max(MIN_QUESTIONS, requested))
    : 10;
  const scopePage =
    Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : undefined;

  // الملكية + الوحدات — استعلامات مقيدة بالمالك دائمًا.
  const allUnits = await getDocumentUnits(supabase, user.id, id);
  if (allUnits.length === 0) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "المستند غير موجود أو لم يُفهرس بعد." } },
      { status: 404 },
    );
  }
  const { data: docRow } = await supabase
    .from("documents")
    .select("title")
    .eq("user_id", user.id)
    .eq("id", id)
    .maybeSingle();
  const docTitle =
    (docRow as { title?: string | null } | null)?.title ?? "المستند";

  // نطاق الاختبار: صفحة واحدة أو المستند كله (الصفحات غير الفارغة فقط).
  const units = scopePage
    ? allUnits.filter((u) => u.page === scopePage && !u.empty)
    : allUnits.filter((u) => !u.empty);
  if (units.length === 0) {
    // رفض صادق **قبل** الحجز — لا كريدت على محتوى غير مقروء.
    return NextResponse.json(
      {
        error: {
          code: "NO_READABLE_CONTENT",
          message: scopePage
            ? `الصفحة ${scopePage} غير مقروءة — لم ينجح استخراج نصها.`
            : "لا توجد صفحات قابلة للقراءة في هذا المستند بعد.",
        },
      },
      { status: 422 },
    );
  }
  const validPages = new Set(units.map((u) => u.page));

  // ── 💳 حجز الكريدت قبل أي تنفيذ مدفوع — نفس آلية Credits المشتركة ──
  const refId = `doc-exam:${user.id}:${id}:${examScopeHash({ count, page: scopePage })}`;
  const guard = await guardAiAccessAndReserve(supabase, user.id, EXAM_MODEL, {
    cost: getCreditCost("quiz"),
    refId,
  });
  if (!guard.ok) return guard.response;

  const { system, prompt } = buildDocumentExamPrompt({
    title: docTitle,
    units,
    count,
  });

  try {
    const res = await callGroqWithModel(
      prompt,
      EXAM_MODEL,
      "ar",
      system,
      undefined,
      undefined,
      60_000,
    );
    if (!res.ok) throw new Error(res.error || "provider failed");
    if (!res.content?.trim()) throw new Error("empty reply");
    const questions = parseDocumentExam(
      res.content,
      validPages,
      count,
      new Map(units.map((u) => [u.page, u.text])),
    );
    if (questions.length === 0) {
      // لا أسئلة موثوقة ⇒ استرجاع الحجز — لا خصم على نتيجة فاشلة.
      await refundAiCreditIfNeeded(supabase, user.id, refId);
      return NextResponse.json(
        { error: { message: "تعذّر توليد أسئلة موثوقة من هذا المحتوى. جرّب تاني." } },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      questions,
      citation: { documentId: id, title: docTitle },
    });
  } catch (providerError) {
    // ❌ فشل المزوّد ⇒ استرجاع الحجز (لا خصم على فشل).
    await refundAiCreditIfNeeded(supabase, user.id, refId);
    console.error("doc-exam: provider failed — reservation refunded", providerError);
    return NextResponse.json(
      { error: { message: "تعذّر توليد الامتحان حاليًا. جرّب تاني بعد شوية." } },
      { status: 502 },
    );
  }
}
