import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";

/* ==========================================================================
   🔄 تقييم ردود ماجيك — حلقة تحسين البرومبت.
   POST { rating: "up" | "down", note?, messageId? }
     - من غير messageId: بيتقيّم آخر رد (assistant) للطالب — أسهل للواجهة.
     - ملكية الرسالة بتتحقق من chat_messages (مش أي message id).
   ========================================================================== */

const NOTE_MAX = 500;

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  let body: { rating?: unknown; note?: unknown; messageId?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "بيانات غير صالحة." } }, { status: 400 });
  }

  if (body.rating !== "up" && body.rating !== "down") {
    return NextResponse.json({ error: { message: "قيمة التقييم غير معروفة." } }, { status: 400 });
  }

  const rawNote = typeof body.note === "string" ? body.note.trim() : "";
  if (rawNote.length > NOTE_MAX) {
    return NextResponse.json({ error: { message: "الملاحظة طويلة أوي (الحد 500 حرف)." } }, { status: 400 });
  }

  // تحديد الرسالة: معرّف مطلوب ⇒ لازم تكون رسالته هو، غير كده آخر رد له.
  let messageId: string | null = null;
  if (typeof body.messageId === "string" && body.messageId) {
    const { data: owned } = await supabase
      .from("chat_messages")
      .select("id")
      .eq("id", body.messageId)
      .eq("user_id", user.id)
      .eq("role", "assistant")
      .maybeSingle();
    if (!owned) {
      return NextResponse.json({ error: { message: "الرسالة مش موجودة." } }, { status: 404 });
    }
    messageId = owned.id;
  } else {
    const { data: latest } = await supabase
      .from("chat_messages")
      .select("id")
      .eq("user_id", user.id)
      .eq("role", "assistant")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    messageId = latest?.id ?? null;
  }

  if (!messageId) {
    // مفيش رسايل محفوظة (مثلًا رد الفقاعة السريع قبل أول حفظ) — التقييم بيتسجل
    // من غير ربط برسالة، وبيفضل مفيد للملخّص الاتجاهي.
    messageId = null;
  }

  const { error } = await supabase.from("magic_message_feedback").insert({
    user_id: user.id,
    message_id: messageId,
    rating: body.rating,
    note: rawNote || null,
  });
  if (error) {
    console.warn("[magic-feedback] save failed:", error.message);
    return NextResponse.json({ error: { message: "معرفتش أسجل التقييم — جرب تاني." } }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
