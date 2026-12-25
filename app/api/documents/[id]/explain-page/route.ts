import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { callGroqWithModel } from "@/lib/unified-ai/unified-ai";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { getDocumentUnits } from "@/lib/ai/ingest/retrieval";
import { verifyClaims } from "@/lib/ai/ingest/summarize";
import {
  buildPageExplainPrompt,
  explainRefId,
  preparePageForExplain,
} from "@/lib/ai/page-explain";

/* ==========================================================================
   📄 /api/documents/[id]/explain-page — شرح صفحة واحدة بأدلة موثّقة
   ============================================================================
   POST { "page": number, "question"?: string }

   - الشرح من نص الصفحة المفهرسة فقط — لا اختراع، ولا إرسال المستند كله.
   - صفحة غير مقروءة/خارج النطاق ⇒ رفض صادق **قبل** حجز أي Credits.
   - 💳 كريدت واحد (CREDIT_COSTS.explain — سعر قائم) يُحجز قبل المزوّد
     ويُسترجع عند الفشل — نفس عقد Credits الموحد (نمط summary).
   - refId = (طالب × مستند × صفحة × سؤال) ⇒ إعادة المحاولة بنفس السؤال
     لا تخصم مرتين، وسؤال مختلف عملية مستقلة.
   ============================================================================ */

/** موديل الشرح — الاقتصادي (نفس افتراضي المنصة). */
const EXPLAIN_MODEL = "openai/gpt-oss-20b";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `doc-explain:${user.id}`,
    12,
    60_000,
    "message",
  );
  if (limited) return limited;

  const { id } = await ctx.params;

  const body = (await request.json().catch(() => null)) as {
    page?: unknown;
    question?: unknown;
  } | null;
  const page = Number(body?.page);
  const question = typeof body?.question === "string" ? body.question : "";
  if (!Number.isInteger(page) || page < 1 || page > 10_000) {
    return NextResponse.json(
      { error: { code: "BAD_PAGE", message: "رقم الصفحة غير صالح." } },
      { status: 400 },
    );
  }

  // الملكية + الوحدات — استعلامات مقيدة بالمالك دائمًا.
  const units = await getDocumentUnits(supabase, user.id, id);
  if (units.length === 0) {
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

  const prep = preparePageForExplain(units, page);
  if (!prep.ok) {
    // رفض صادق **قبل** الحجز — لا كريدت على محتوى غير موجود.
    return NextResponse.json(
      {
        error: {
          code: prep.reason,
          message:
            prep.reason === "PAGE_OUT_OF_RANGE"
              ? `الصفحة ${page} خارج نطاق المستند (${units.length} صفحة).`
              : `الصفحة ${page} غير مقروءة — لم ينجح استخراج نصها. جرّب رفع نسخة أوضح.`,
        },
      },
      { status: 422 },
    );
  }

  // ── 💳 حجز الكريدت قبل أي تنفيذ مدفوع — نفس آلية Credits المشتركة ──
  const refId = explainRefId(user.id, id, page, question);
  const guard = await guardAiAccessAndReserve(supabase, user.id, EXPLAIN_MODEL, {
    cost: getCreditCost("explain"),
    refId,
  });
  if (!guard.ok) return guard.response;

  const { system, prompt } = buildPageExplainPrompt({
    title: docTitle,
    page,
    pageText: prep.pageText,
    question,
  });

  try {
    const res = await callGroqWithModel(
      prompt,
      EXPLAIN_MODEL,
      "ar",
      system,
      undefined,
      undefined,
      60_000,
    );
    if (!res.ok) throw new Error(res.error || "provider failed");
    if (!res.content?.trim()) throw new Error("empty reply");
    // 🔍 تحقق لفظي لكل جملة في الشرح ضد نص الصفحة (نفس محرك P2) —
    //    الاستشهاد مش مجرد رقم صفحة، كل ادعاء له دليل نصي أو يُعلَم.
    const claims = verifyClaims(res.content, [{ page, text: prep.pageText }]);
    return NextResponse.json({
      ok: true,
      page,
      explanation: res.content,
      citation: { documentId: id, title: docTitle, page },
      question: question.trim() || null,
      // حقول إضافية اختيارية — الواجهات القديمة تتجاهلها بسلام.
      verifiedClaims: claims.filter((c) => c.verified).length,
      totalClaims: claims.length,
      claims,
    });
  } catch (providerError) {
    // ❌ فشل المزوّد ⇒ استرجاع الحجز (لا خصم على فشل).
    await refundAiCreditIfNeeded(supabase, user.id, refId);
    console.error("explain-page: provider failed — reservation refunded", providerError);
    return NextResponse.json(
      { error: { message: "تعذّر توليد الشرح حاليًا. جرّب تاني بعد شوية." } },
      { status: 502 },
    );
  }
}
