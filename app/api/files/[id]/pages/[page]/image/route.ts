import { renderPageAsImage, getDocumentProxy } from "unpdf";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { FILE_BUCKET } from "@/lib/files/storage";
import { renderCanvasImport } from "@/lib/extract-text";
import { NextResponse } from "next/server";

/* ==========================================================================
   🖼️ /api/files/[id]/pages/[page]/image — صورة صفحة من ملف الطالب (السبورة)
   ============================================================================
   GET — صفحة من ملف مكتبة الطالب (جدول files) كصورة PNG.
        - ملكية صارمة: الملف يُقرأ بـ profile_id (وRLS فوقها).
        - بيخدم عناصر kind:"image" على السبورة — الموديل بيختار صفحة
          من كتالوج الصور، والعارض بيعرضها بالتزامن مع الـ cue.
        - Cache-Control خاص بالمستخدم — الصفحة مستقرة بمرور الجلسة.
   ============================================================================ */

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string; page: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `file-page-image:${user.id}`,
    60,
    60_000,
    "message",
  );
  if (limited) return limited;

  const { id, page: pageParam } = await ctx.params;
  const page = Number(pageParam);
  if (!Number.isInteger(page) || page < 1 || page > 10_000) {
    return NextResponse.json(
      { error: { code: "BAD_PAGE", message: "رقم الصفحة غير صالح." } },
      { status: 400 },
    );
  }

  // الملكية + نوع الملف + رابط التخزين — استعلام مقيد بالمالك.
  let storagePath: string | null = null;
  try {
    const { data, error } = await supabase
      .from("files")
      .select("storage_path, file_type")
      .eq("id", id)
      .eq("profile_id", user.id)
      .maybeSingle();
    if (error || !data) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "الملف غير موجود." } },
        { status: 404 },
      );
    }
    // الصفحات بترندر من PDF بس — صور/فيديو/صوت ملهاش صفحات.
    const fileType = (data as { file_type?: string | null }).file_type ?? "";
    if (fileType !== "pdf") {
      return NextResponse.json(
        { error: { code: "NOT_A_PDF", message: "رندرة الصفحات متاحة لملفات PDF بس." } },
        { status: 422 },
      );
    }
    storagePath = (data as { storage_path?: string | null }).storage_path ?? null;
  } catch {
    return NextResponse.json(
      { error: { code: "IMAGE_UNAVAILABLE", message: "الصورة مش متاحة للملف ده." } },
      { status: 404 },
    );
  }
  if (!storagePath) {
    return NextResponse.json(
      { error: { code: "IMAGE_UNAVAILABLE", message: "الملف الأصلي مش موجود في التخزين." } },
      { status: 404 },
    );
  }

  // تنزيل الملف الأصلي + الرندرة — service client (التخزين، مش الجداول).
  try {
    const privileged = createServiceClient();
    const { data: blobData } = await privileged.storage
      .from(FILE_BUCKET)
      .download(storagePath);
    if (!blobData) {
      return NextResponse.json(
        { error: { code: "IMAGE_UNAVAILABLE", message: "الملف الأصلي مش موجود في التخزين." } },
        { status: 404 },
      );
    }
    const bytes = new Uint8Array(await blobData.arrayBuffer());
    const pdf = await getDocumentProxy(bytes);
    const pageCount = pdf.numPages;
    if (page > pageCount) {
      return NextResponse.json(
        { error: { code: "PAGE_OUT_OF_RANGE", message: `الصفحة خارج النطاق (${pageCount} صفحة).` } },
        { status: 422 },
      );
    }
    const rendered = await renderPageAsImage(pdf, page, {
      scale: 1.5,
      toDataURL: false,
      canvasImport: renderCanvasImport,
    });
    return new Response(rendered as ArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        // خاص بالمستخدم — الصفحة مستقرة، فكاش اليوم كافٍ.
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch (err) {
    console.error(`file-page-image: فشل رندرة صفحة ${page} من ${id}:`, err);
    return NextResponse.json(
      { error: { code: "RENDER_FAILED", message: "تعذّر توليد صورة الصفحة. جرّب تاني." } },
      { status: 502 },
    );
  }
}
