import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { FILE_BUCKET } from "@/lib/files/storage";

/**
 * 🔗 Phase 0.5e — رابط تحميل موقّع مؤقت لمرفق محادثة
 *
 * GET /api/chat/attachments/<id>/download
 *   · جلسة المستخدم إلزامية، وملكية المرفق مفروضة عبر RLS (owner-only)
 *     + فلتر صريح user_id — لا وصول لمرفقات آخرين حتى بمعرفة المعرّف.
 *   · الرابط موقّع من Supabase Storage بصلاحية 5 دقائق — لا روابط دائمة،
 *     والكائن نفسه يخضع لـTTL ملفات الشات (يُحذف بالـsweep).
 *   · مرفق بلا file_id (فشل رفع مبكر) ⇒ 409 — لا رابط مزيّف.
 */

export const dynamic = "force-dynamic";

/** عمر الرابط الموقّع بالثواني — قصير عمدًا (تحميل فوري من الواجهة). */
const SIGNED_URL_EXPIRES_SECONDS = 300;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user || user.is_anonymous) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "لازم تسجّل دخول الأول." } },
      { status: 401 },
    );
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "مفيش معرّف مرفق." } },
      { status: 400 },
    );
  }

  // الملكية: RLS owner-only + فلتر صريح — الفشل ⇒ 404 (لا كشف وجود).
  const { data: attachment, error: attachError } = await supabase
    .from("conversation_attachments")
    .select("id, file_id, original_name")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (attachError || !attachment) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "المرفق غير موجود." } },
      { status: 404 },
    );
  }

  const fileId = (attachment as { file_id?: string | null }).file_id;
  if (!fileId) {
    return NextResponse.json(
      { error: { code: "NO_FILE", message: "المرفق ده ملوش ملف أصلي محفوظ." } },
      { status: 409 },
    );
  }

  const service = createServiceClient();
  const { data: fileRow, error: fileError } = await service
    .from("files")
    .select("storage_path")
    .eq("id", fileId)
    .maybeSingle();
  const storagePath = (fileRow as { storage_path?: string | null } | null)?.storage_path;
  if (fileError || !storagePath) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "الملف الأصلي مش موجود (انتهت صلاحيته؟)." } },
      { status: 404 },
    );
  }

  const { data: signed, error: signedError } = await service.storage
    .from(FILE_BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_EXPIRES_SECONDS);
  if (signedError || !signed?.signedUrl) {
    console.warn("attachments/download: signed url failed:", signedError?.message);
    return NextResponse.json(
      { error: { code: "SIGN_FAILED", message: "تعذر توليد رابط التحميل. حاول تاني." } },
      { status: 502 },
    );
  }

  return NextResponse.json({
    ok: true,
    url: signed.signedUrl,
    expiresIn: SIGNED_URL_EXPIRES_SECONDS,
    name: (attachment as { original_name?: string | null }).original_name ?? null,
  });
}
