import { renderPageAsImage, getDocumentProxy } from "unpdf";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { FILE_BUCKET } from "@/lib/files/storage";
import { renderCanvasImport } from "@/lib/extract-text";
import { NextResponse } from "next/server";

/* ==========================================================================
   🖼️ /api/documents/[id]/pages/[page]/image — رندرة بصرية لصفحة (P4b)
   ============================================================================
   GET — صفحة المستند كصورة PNG (من الملف الأصلي في التخزين).
        - ملكية صارمة: المستند يُقرأ بـ user_id (وRLS فوقها).
        - المستندات بلا رابط تخزين (قديمة/نصية/هجرة 169 غير مطبقة) ⇒ 404
          صادق — الواجهة تعرض الحالة بدل ما تكسر.
        - Cache-Control خاص بالمستخدم — الصفحة مستقرة بمرور الجلسة.
   ============================================================================ */

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string; page: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `doc-page-image:${user.id}`,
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

  // الملكية + رابط التخزين — استعلام مقيد بالمالك.
  // ⚠️ لو عمود storage_path غير موجود (هجرة 169 غير مطبقة) ⇒ خطأ select
  //    نتعامل معه كـ«غير متاح» — سلوك رقيق، لا 500.
  let storagePath: string | null = null;
  try {
    const { data, error } = await supabase
      .from("documents")
      .select("storage_path")
      .eq("user_id", user.id)
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "المستند غير موجود." } },
        { status: 404 },
      );
    }
    storagePath = (data as { storage_path?: string | null }).storage_path ?? null;
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "IMAGE_UNAVAILABLE",
          message: "الصورة مش متاحة للمستند ده.",
        },
      },
      { status: 404 },
    );
  }
  if (!storagePath) {
    return NextResponse.json(
      {
        error: {
          code: "IMAGE_UNAVAILABLE",
          message: "الصورة مش متاحة — الملف الأصلي مش مرتبط بالمستند (مستند قديم أو نصي).",
        },
      },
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
    console.error(`page-image: فشل رندرة صفحة ${page} من ${id}:`, err);
    return NextResponse.json(
      { error: { code: "RENDER_FAILED", message: "تعذّر توليد صورة الصفحة. جرّب تاني." } },
      { status: 502 },
    );
  }
}
