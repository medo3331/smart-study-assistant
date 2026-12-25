// ===========================================================================
// MAGICLY — C22 — ترجمة رسالة بالذكاء الاصطناعي
// ---------------------------------------------------------------------------
// POST /api/conversations/[id]/translate — { message_id, target?: "ar"|"en" }
// ترجمة نص رسالة في محادثة أشارك فيها (عربي ⇄ إنجليزي افتراضيًا حسب لغة
// الرسالة). rate limit 30 طلب/ساعة لكل مستخدم. fail-closed.
// ===========================================================================

import { NextResponse } from "next/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AI_TIMEOUT_MS = 12_000;
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60 * 60 * 1000;

function rateLimit(userId: string): boolean {
  const store =
    ((globalThis as unknown as { msgTranslateRate?: Record<string, { count: number; ts: number }> })
      .msgTranslateRate) ?? {};
  const now = Date.now();
  const entry = store[userId];
  if (!entry || now - entry.ts > RATE_WINDOW_MS) {
    store[userId] = { count: 1, ts: now };
  } else {
    entry.count += 1;
    if (entry.count > RATE_LIMIT) return false;
  }
  (globalThis as unknown as { msgTranslateRate?: Record<string, { count: number; ts: number }> }).msgTranslateRate = store;
  return true;
}

const AR_RE = /[\u0600-\u06FF]/;

export async function POST(req: Request, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    if (!rateLimit(user.id)) {
      return NextResponse.json({ success: false, error: "استخدمت الترجمة كتير — حاول بعد شوية." }, { status: 429 });
    }
    if (!UUID_RE.test(params.id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const messageId = typeof body?.message_id === "string" ? body.message_id : "";
    const target = body?.target === "en" || body?.target === "ar" ? body.target : null;
    if (!UUID_RE.test(messageId)) {
      return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
    }

    // عضوية المحادثة + الرسالة داخلها
    const { data: participant } = await serverClient
      .from("conversation_participants")
      .select("participant_id")
      .eq("conversation_id", params.id)
      .eq("participant_id", user.id)
      .maybeSingle();
    if (!participant) {
      return NextResponse.json({ success: false, error: "You are not a participant of this conversation." }, { status: 403 });
    }

    const { data: msg } = await serverClient
      .from("messages")
      .select("id, body, is_deleted")
      .eq("id", messageId)
      .eq("conversation_id", params.id)
      .maybeSingle();
    if (!msg || msg.is_deleted) {
      return NextResponse.json({ success: false, error: "الرسالة مش موجودة." }, { status: 404 });
    }
    const text = (msg.body ?? "").trim();
    if (!text || text === " ") {
      return NextResponse.json({ success: false, error: "مفيش نص للترجمة." }, { status: 400 });
    }

    // الهدف: لو محدد نستخدمه، ولو لأ نترجم لعكس لغة الرسالة (عربي→إنجليزي والعكس)
    const targetLang = target ?? (AR_RE.test(text) ? "en" : "ar");
    const system =
      targetLang === "ar"
        ? "أنت مترجم محترف. ترجم النص التالي إلى العربية البسيطة الواضحة. أرجع الترجمة فقط بدون أي شرح أو أسوار كود."
        : "You are a professional translator. Translate the following text to clear simple English. Return only the translation, no explanation, no code fences.";
    const userPrompt = text.slice(0, 3000);

    const { completeChatWithProviderFallback } = await import("@/lib/ai/routing");
    const response = await Promise.race([
      completeChatWithProviderFallback({
        messages: [
          { role: "system", content: system },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 800,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("translate_timeout")), AI_TIMEOUT_MS),
      ),
    ]);

    let translated = (response.content ?? "").replace(/```(?:text|markdown)?/g, "").trim();
    if (!translated) {
      return NextResponse.json({ success: false, error: "الترجمة مارجعتش — حاول تاني." }, { status: 502 });
    }
    if (translated.length > 4000) translated = translated.slice(0, 4000);

    return NextResponse.json({ success: true, translated, target: targetLang });
  } catch (e) {
    const msg = e instanceof Error && e.message === "translate_timeout"
      ? "الترجمة بطّأت — حاول تاني."
      : "الترجمة مش متاحة حاليًا — جرب تاني بعد شوية.";
    console.error("[translate]", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: false, error: msg }, { status: 502 });
  }
}
