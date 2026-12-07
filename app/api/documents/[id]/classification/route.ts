import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { parseStoredClassification } from "@/lib/ai/ingest/document-pipeline";
import type { DocumentClassification } from "@/lib/ai/ingest/classification";

/* ==========================================================================
   🏷️ /api/documents/[id]/classification — تصحيح الطالب للتصنيف
   ============================================================================
   GET  — التصنيف الحالي (تلقائي أو مؤكَّد) + أدلته وثقته.
   PATCH — الطالب يصحّح المادة/الموضوع/النوع ⇒ يُخزَّن source='student'
           و class_confirmed=true. إعادة المعالجة اللاحقة لا تلمسه أبدًا
           (يُفرَض في pipeline: عمود class_confirmed).

   ⚠️ **الملكية**: المستند يُجلب بـ user_id = الجلسة — أي id غريب ⇒ 404.
   ========================================================================== */

/** الحقول التي يملك الطالب حق تصحيحها. */
type StudentCorrection = {
  subjectId?: string | null;
  subjectName?: string | null;
  mainTopic?: string | null;
  subtopics?: string[];
  docType?: string;
};

const DOC_TYPES = new Set([
  "lecture_notes", "slides", "book_chapter", "summary", "exam", "assignment", "other",
]);

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const { id } = await ctx.params;
  const { data, error } = await supabase
    .from("documents")
    .select("id, classification, class_confirmed")
    .eq("user_id", user.id)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    console.error("classification GET: فشل الجلب", error.message);
    return NextResponse.json(
      { error: { message: "مقدرناش نقرأ التصنيف." } },
      { status: 500 },
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "المستند غير موجود." } },
      { status: 404 },
    );
  }

  const stored = parseStoredClassification(data.classification);
  return NextResponse.json({
    ok: true,
    classification: stored,
    confirmed: Boolean(data.class_confirmed),
  });
}

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(
      `doc-classify:${user.id}`,
      20,
      60_000,
      "message",
    );
    if (limited) return limited;

    const { id } = await ctx.params;
    const body = (await request.json().catch(() => null)) as StudentCorrection | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: { message: "مفيش تصحيحات اتبعتت." } },
        { status: 400 },
      );
    }

    // ── الملكية + التصنيف الحالي (نعدّل فوقه، مش نستبدل كل حاجة) ──
    const { data: doc, error: fetchError } = await supabase
      .from("documents")
      .select("id, classification")
      .eq("user_id", user.id)
      .eq("id", id)
      .maybeSingle();
    if (fetchError || !doc) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "المستند غير موجود." } },
        { status: 404 },
      );
    }

    const current = parseStoredClassification(doc.classification);
    const merged: DocumentClassification = {
      language: current?.language ?? "ar",
      domain: current?.domain ?? null,
      mainTopic: typeof body.mainTopic === "string" ? body.mainTopic.trim().slice(0, 160) : (current?.mainTopic ?? null),
      subtopics: Array.isArray(body.subtopics)
        ? body.subtopics.filter((s): s is string => typeof s === "string").map((s) => s.slice(0, 120)).slice(0, 10)
        : (current?.subtopics ?? []),
      docType:
        typeof body.docType === "string" && DOC_TYPES.has(body.docType)
          ? (body.docType as DocumentClassification["docType"])
          : (current?.docType ?? "other"),
      subjectId: body.subjectId !== undefined ? body.subjectId : (current?.subjectId ?? null),
      subjectName:
        typeof body.subjectName === "string"
          ? body.subjectName.trim().slice(0, 120) || null
          : (current?.subjectName ?? null),
      // تصحيح الطالب = ثقة كاملة بمصدر بشري.
      confidence: 1,
      evidence: [
        ...(current?.evidence ?? []),
        `صحّحه الطالب${new Date().toISOString().slice(0, 10)}`,
      ].slice(-4),
      needsConfirmation: false,
    };

    const stored = {
      ...merged,
      source: "student" as const,
      classifiedAt: new Date().toISOString(),
    };

    const { error: updateError } = await supabase
      .from("documents")
      .update({ classification: stored, class_confirmed: true })
      .eq("user_id", user.id)
      .eq("id", id);

    if (updateError) {
      // أعمدة الهجرة 168 غير مطبّقة بعد ⇒ تصحيح غير متاح (رسالة واضحة).
      console.error("classification PATCH: فشل التحديث", updateError.message);
      return NextResponse.json(
        { error: { message: "مقدرناش نحفظ التصحيح — تأكد إن هجرة 168 مطبّقة." } },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true, classification: stored, confirmed: true });
  } catch (error) {
    console.error("classification PATCH: خطأ", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ. حاول تاني." } },
      { status: 500 },
    );
  }
}
