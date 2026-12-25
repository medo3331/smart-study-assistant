import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";

/* ==========================================================================
   🧵 جلسة ماجيك المستمرة — نظام سيشن بنمط ChatGPT.
   GET  → جلب/إنشاء الجلسة الحالية: آخر محادثة اتحدثت خلال 24 ساعة (مع آخر
          8 رسايل منها عشان الفقاعة تعرض الكلام السابق)، أو محادثة جديدة.
   POST { action: "new" } → بدء جلسة جديدة صريحة (زر «محادثة جديدة»).
   ========================================================================== */

const SESSION_WINDOW_HOURS = 24;
const HISTORY_LIMIT = 8;

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  try {
    const { data: latest } = await supabase
      .from("chat_conversations")
      .select("id, updated_at")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const updatedAt = latest?.updated_at ? new Date(String(latest.updated_at)).getTime() : 0;
    const withinWindow = updatedAt > Date.now() - SESSION_WINDOW_HOURS * 60 * 60 * 1000;

    if (latest?.id && withinWindow) {
      const { data: rows } = await supabase
        .from("chat_messages")
        .select("role, content, created_at")
        .eq("conversation_id", latest.id)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(HISTORY_LIMIT);
      const history = ((rows ?? []) as Array<{ role: string; content: string }>)
        .reverse()
        .map((r) => ({ role: r.role === "assistant" ? "assistant" : "user", content: r.content }));
      return NextResponse.json({ ok: true, conversationId: latest.id, messages: history });
    }

    // مفيش جلسة حية ⇒ نبدأ واحدة جديدة
    const { data: created, error } = await supabase
      .from("chat_conversations")
      .insert({ user_id: user.id, title: "جلسة ماجيك" })
      .select("id")
      .single();
    if (error || !created) {
      return NextResponse.json({ error: { message: "معرفتش أبدأ جلسة — جرب تاني." } }, { status: 500 });
    }
    return NextResponse.json({ ok: true, conversationId: created.id, messages: [] });
  } catch (e) {
    console.warn("[magic-session] load failed:", e);
    return NextResponse.json({ error: { message: "مشكلة مؤقتة في الجلسة." } }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  let body: { action?: unknown } = {};
  try {
    body = await req.json();
  } catch { /* ignore */ }

  if (body.action !== "new") {
    return NextResponse.json({ error: { message: "طلب غير معروف." } }, { status: 400 });
  }

  const { data: created, error } = await supabase
    .from("chat_conversations")
    .insert({ user_id: user.id, title: "جلسة ماجيك" })
    .select("id")
    .single();
  if (error || !created) {
    return NextResponse.json({ error: { message: "معرفتش أبدأ جلسة — جرب تاني." } }, { status: 500 });
  }
  return NextResponse.json({ ok: true, conversationId: created.id });
}
