import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { callGroqWithModel } from "@/lib/unified-ai/unified-ai";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { getDocumentUnits } from "@/lib/ai/ingest/retrieval";
import { detectChapters } from "@/lib/ai/ingest/chapters";
import { summarizeDocument } from "@/lib/ai/ingest/summarize";

/* ==========================================================================
   📚 /api/documents/[id]/summary — ملخص مستند كامل بتغطية صفحات مُوثّقة
   ============================================================================
   POST — تلخيص هرمي (دفعات صفحات ⇒ ملخصات جزئية ⇒ دمج) بلا قصّ أعمى.
   GET  — آخر ملخص مخزّن (لو موجود).
   💳 كريدت واحد (CREDIT_COSTS.summarize) يُحجز قبل التنفيذ ويُسترجع عند الفشل.

   ⚠️ الهجرة 168 تضيف عمود `documents.summary` — قبل تطبيقها، الملخص
      يُعاد حسابه عند كل POST وGET يرجّع 200 بدون تخزين (سقوط رقيق).
   ⚠️ المحاضرة الاسمية: نفس نمط slides — maxDuration 300.
   ============================================================================
 */

export const maxDuration = 300;

/** موديل الملخص — الاقتصادي (نفس افتراضي المنصة). */
const SUMMARY_MODEL = "openai/gpt-oss-20b";

export async function POST(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`doc-summary:${user.id}`, 6, 60_000, "message");
  if (limited) return limited;

  const { id } = await ctx.params;

  // الملكية + الوحدات — استعلامات مقيدة بالمالك دائمًا.
  const units = await getDocumentUnits(supabase, user.id, id);
  const usable = units.filter((u) => !u.empty && u.text.trim().length > 0);
  if (units.length === 0 || usable.length === 0) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "المستند غير موجود أو مفيش محتوى مقروء فيه." } },
      { status: 404 },
    );
  }

  // ── 💳 حجز الكريدت قبل أي تنفيذ مدفوع — نفس آلية Credits المشتركة ──
  //    (نمط /api/ai/diagram: reserve قبل المزوّد + refund عند الفشل).
  //    السعر من CREDIT_COSTS.summarize في pricing المشترك — لا تسعير موازٍ.
  //    🔑 refId ثابت لعملية (ملخص هذا المستند لهذا الطالب) ⇒
  //    reserve_ai_credit idempotent على المرجع: إعادة المحاولة/الضغط المتكرر
  //    على نفس المستند لا يخصم مرتين (نفس عقد «الشرح المكثف»).
  const guard = await guardAiAccessAndReserve(supabase, user.id, SUMMARY_MODEL, {
    cost: getCreditCost("summarize"),
    refId: `doc-summary:${user.id}:${id}`,
  });
  if (!guard.ok) return guard.response;

  const result = await summarizeDocument(units, {
    complete: async (prompt) => {
      const res = await callGroqWithModel(
        prompt,
        SUMMARY_MODEL,
        "ar",
        "أنت مساعد أكاديمي دقيق: تُلخّص فقط المحتوى المُعطى ولا تخترع أبدًا.",
        undefined,
        undefined,
        90_000,
      );
      if (!res.ok) throw new Error(res.error);
      return res.content;
    },
  }).catch(async (providerError) => {
    // ❌ فشل المزوّد/المعالجة ⇒ استرجاع الحجز (لا خصم على فشل).
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    console.error("summary: provider failed — reservation refunded", providerError);
    return null;
  });

  if (!result) {
    return NextResponse.json(
      { error: { message: "تعذّر توليد الملخص حاليًا. جرّب تاني بعد شوية." } },
      { status: 502 },
    );
  }

  // تخزين best-effort (عمود summary من هجرة 168 — سقوط رقيق بدونه).
  let stored = false;
  try {
    const { error } = await supabase
      .from("documents")
      .update({ summary: result.summary.slice(0, 20_000) })
      .eq("user_id", user.id)
      .eq("id", id);
    stored = !error;
  } catch {
    stored = false;
  }

  return NextResponse.json({
    ok: true,
    summary: result.summary,
    sectionSummaries: result.sectionSummaries,
    coverage: result.coverage,
    complete: result.complete,
    // 🔖 P2 (حقول إضافية اختيارية — لا تكسر العقد الحالي):
    //    ادعاءات بأدلة نصية + فصول مكتشفة بأرقام الصفحات (دوال نقية —
    //    لا تخزين ولا هجرة). الواجهات القديمة تتجاهلها بسلام.
    unverifiedClaims: result.unverifiedClaims,
    verifiedClaims: result.sectionSummaries.reduce(
      (n, s) => n + s.claims.filter((c) => c.verified).length,
      0,
    ),
    chapters: detectChapters(
      units.map((u) => ({ number: u.page, text: u.text })),
    ),
    stored,
  });
}

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const { id } = await ctx.params;
  try {
    const { data, error } = await supabase
      .from("documents")
      .select("summary")
      .eq("user_id", user.id)
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "المستند غير موجود." } },
        { status: 404 },
      );
    }
    const summary = (data as { summary?: string | null }).summary ?? null;
    return NextResponse.json({ ok: true, summary, hasSummary: Boolean(summary) });
  } catch {
    // عمود summary غير موجود (الهجرة 168 غير مطبقة) — سلوك رقيق.
    return NextResponse.json({ ok: true, summary: null, hasSummary: false });
  }
}
