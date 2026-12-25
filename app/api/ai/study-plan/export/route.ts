/**
 * /api/ai/study-plan/export — تصدير خطة مذاكرة محفوظة كملف
 *
 *   POST { planData, title?, subject?, format }
 *     → ملف binary (PDF / Word / Excel / PowerPoint)
 *
 * بياخد الخطة المنظمة زي ما اتحفظت في ai_study_plans (من غير أي توليد AI
 * جديد) ويحوّلها لملف منسّق بنفس محرك /api/ai/file/generate. الحد اليومي
 * للملفات (file_<type>) بيتطبق هنا برضه.
 */
import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { generateFile, type FileType } from "@/lib/ai/file-generator";
import {
  peekServiceQuota,
  consumeServiceQuota,
  refundServiceQuota,
  type AiServiceId,
} from "@/lib/ai/service-registry";

const VALID_TYPES: FileType[] = ["pdf", "docx", "xlsx", "pptx"];

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`study-plan-export:${user.id}`, 10, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const format = body?.format as FileType;
    const planData = body?.planData as Record<string, unknown> | null;
    const title = typeof body?.title === "string" ? body.title.slice(0, 120) : "خطة مذاكرة";
    const subject = typeof body?.subject === "string" ? body.subject.slice(0, 120) : undefined;

    if (!planData || typeof planData !== "object" || Array.isArray(planData) || !planData.daily_schedule) {
      return NextResponse.json({ error: { message: "بيانات الخطة غير صالحة للتصدير." } }, { status: 400 });
    }
    if (!VALID_TYPES.includes(format)) {
      return NextResponse.json({ error: { message: `صيغة الملف غير مدعومة: ${String(format)}` } }, { status: 400 });
    }

    const peek = await peekServiceQuota(supabase, user.id, `file_${format}` as AiServiceId);
    if (peek.limit <= 0 || peek.used >= peek.limit) {
      const reasonAr =
        peek.limit <= 0
          ? "صيغة الملف دي غير متاحة في باقتك الحالية."
          : `وصلت للحد اليومي من ملفات ${format} (${peek.limit}). بيتجدد الحد يوميًا بتوقيت UTC.`;
      return NextResponse.json(
        { error: { message: reasonAr, code: "QUOTA_EXCEEDED", tier: peek.tier } },
        { status: 402 }
      );
    }

    const quota = await consumeServiceQuota(supabase, user.id, `file_${format}` as AiServiceId);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: { message: quota.reasonAr, code: "QUOTA_EXCEEDED", tier: quota.tier } },
        { status: 402 }
      );
    }

    let result;
    try {
      result = await generateFile({
        type: format,
        content: "study_plan",
        title,
        subject,
        data: planData,
        language: "ar",
      });
    } catch (e) {
      refundServiceQuota(supabase, user.id, `file_${format}` as AiServiceId);
      throw e;
    }

    const encoded = encodeURIComponent(result.filename);
    return new Response(new Uint8Array(result.buffer), {
      headers: {
        "Content-Type": result.mimeType,
        "Content-Disposition": `attachment; filename="plan.${format}"; filename*=UTF-8''${encoded}`,
        "Content-Length": result.size.toString(),
      },
    });
  } catch (error) {
    console.error("study-plan export error:", error);
    return NextResponse.json({ error: { message: "تعذّر تصدير الخطة. حاول مرة تانية." } }, { status: 500 });
  }
}
