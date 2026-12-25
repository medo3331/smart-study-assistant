// ===========================================================================
// MAGICLY — Community C38: رفع وسائط غرفة المذاكرة + رقابة AI للصور
// POST /api/community/study-rooms/[id]/upload — multipart { file }
// - الأعضاء بس، على مسار rooms/{room_id} في باكت community
// - الصور بيتفحصوا بـAI (عري/إباحي) قبل الحفظ + تسجيل مخالفة (تحذير/تقييد)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";
import { aiRouter } from "@/lib/ai/router";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = "community";
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_OTHER = 10 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const AUDIO_TYPES = ["audio/webm", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/wav"];
const FILE_TYPES = ["application/pdf", "text/plain", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];

function mediaKindOf(type: string): "image" | "audio" | "file" | null {
  if (IMAGE_TYPES.includes(type)) return "image";
  if (AUDIO_TYPES.includes(type) || type.startsWith("audio/")) return "audio";
  if (FILE_TYPES.includes(type)) return "file";
  return null;
}

const SAFE_PROMPT = [
  "همّتك مراقب أمان لمجتمع طلابي. حلّل الصورة بدقة.",
  "هل تحتوي على عري أو محتوى جنسي أو إباحي أو أي محتوى غير لائق للطلاب؟",
  "أجب بكلمة واحدة فقط: نعم أو لا.",
].join("\n");

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    // الأعضاء بس
    const { data: membership } = await auth.client
      .from("study_room_members")
      .select("user_id")
      .eq("room_id", id)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (!membership) {
      return NextResponse.json({ success: false, error: "انضم للغرفة الأول." }, { status: 403 });
    }

    // لو فيه تقييد شغّال — ممنوع الرفع
    const { data: restriction } = await auth.client.rpc("check_room_restriction", { p_user_id: auth.user.id });
    const r = restriction as { allowed?: boolean; until?: string } | null;
    if (r && r.allowed === false) {
      return NextResponse.json(
        { success: false, code: "restricted", until: r.until, error: "🔒 حسابك مقيد 24 ساعة في الغرف بسبب تكرار المخالفة." },
        { status: 403 },
      );
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ success: false, error: "No file uploaded." }, { status: 400 });
    }
    const kind = mediaKindOf(file.type);
    if (!kind) {
      return NextResponse.json({ success: false, error: "نوع الملف غير مدعوم (صور أو صوت أو PDF/مستندات)." }, { status: 415 });
    }
    const max = kind === "image" ? MAX_IMAGE : MAX_OTHER;
    if (file.size > max) {
      return NextResponse.json({ success: false, error: `الملف كبير — الحد الأقصى ${Math.round(max / 1024 / 1024)} MB.` }, { status: 413 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // 🛡️ فحص الصورة بالـAI قبل الحفظ (fail-open على خطأ المزوّد — زي النص)
    if (kind === "image") {
      try {
        const completion = await aiRouter.analyzeMedia("image_analysis", {
          data: buffer.toString("base64"),
          mimeType: file.type,
          prompt: SAFE_PROMPT,
        });
        const answer = (completion.content ?? "").trim();
        if (answer.startsWith("نعم")) {
          const { data: violation } = await auth.client.rpc("register_room_violation", {
            p_user_id: auth.user.id,
            p_category: "sexual_image",
          });
          const v = violation as { action?: string; until?: string } | null;
          const msg =
            v?.action === "warning"
              ? "⚠️ تحذير: الصورة فيها محتوى غير لائق. لو كررت المخالفة هيتقييد حسابك 24 ساعة في الغرف."
              : "🔒 اتقييدك 24 ساعة في الغرف بسبب تكرار المخالفة.";
          return NextResponse.json({ success: false, code: "unsafe_image", violation: v?.action, until: v?.until, error: msg }, { status: 409 });
        }
      } catch (aiError) {
        console.error("[study-rooms/upload] image scan failed (fail-open):", aiError instanceof Error ? aiError.message : aiError);
      }
    }

    const ext = file.name.includes(".") ? file.name.split(".").pop() : "";
    const safeExt = ext?.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || (kind === "audio" ? "webm" : kind === "image" ? "png" : "bin");
    const path = `${auth.user.id}/rooms/${id}/${crypto.randomUUID()}.${safeExt}`;

    const { error: uploadError } = await auth.client.storage.from(BUCKET).upload(path, buffer, { contentType: file.type, upsert: false });
    if (uploadError) {
      console.error("[study-rooms/upload] storage error:", uploadError);
      return NextResponse.json({ success: false, error: "تعذّر رفع الملف." }, { status: 500 });
    }

    const { data } = auth.client.storage.from(BUCKET).getPublicUrl(path);
    return NextResponse.json({ success: true, url: data.publicUrl, kind, size: file.size, name: file.name.slice(0, 120) });
  } catch (e) {
    console.error("[study-rooms/upload] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
