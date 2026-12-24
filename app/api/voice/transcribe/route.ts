import { NextResponse } from "next/server";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { DEFAULT_STT_LANGUAGE, normalizeSttLanguage, whisperLanguageCode } from "@/lib/language-academy/stt";

// 🎙️ Speech-to-Text — Whisper large-v3 عبر Groq (مجاني).
//
// ⚠️ **ليه مش Web Speech API في المتصفح؟** التعرف المدمج بيعتمد على الجهاز
//    والمتصفح — بالعامية المصرية بيفهم نصًا ويغلط كتير، وعلى بعض المتصفحات
//    مش موجود أصلًا. Whisper بيفهم اللهجات المصرية بجدية أكبر.
//
// الطلب: multipart/form-data { audio: File, language?: "ar" | "en" } (webm/ogg من MediaRecorder).
//    `language` اختياري بـ whitelist (ar/en) — الافتراضي "ar" (السلوك السابق).
//    أي قيمة أخرى ⇒ 400 (رفض آمن، مش تخمين).
// الرد: { ok: true, text }.

const GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15MB — دقايق تسجيل كفاية لسؤال صوتي

export async function POST(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError) return authError;

  // Whisper عبر Groq — حد 10 طلبات/دقيقة لكل مستخدم لمنع استنزاف حصة الحساب.
  const limited = await checkRateLimit(`voice-transcribe:${user.id}`, 10, 60_000, "message");
  if (limited) return limited;

  const key = process.env.GROQ_API_KEY || "";
  if (!key) {
    return NextResponse.json(
      { error: { message: "خدمة التعرف على الصوت غير مهيّأة.", code: "STT_NOT_CONFIGURED" } },
      { status: 503 }
    );
  }

  let audio: File | null = null;
  let language = DEFAULT_STT_LANGUAGE;
  try {
    const form = await req.formData();
    const f = form.get("audio");
    if (f instanceof File && f.size > 0) audio = f;
    // لغة التعرف — whitelist ar/en فقط؛ غيابها ⇒ الافتراضي ar (السلوك القديم).
    const rawLang = form.get("language");
    if (rawLang !== null) {
      const normalized = normalizeSttLanguage(rawLang);
      if (!normalized) {
        return NextResponse.json(
          { error: { message: "لغة التعرف غير مدعومة — المتاح: ar أو en.", code: "STT_INVALID_LANGUAGE" } },
          { status: 400 },
        );
      }
      language = normalized;
    }
  } catch {
    return NextResponse.json({ error: { message: "بيانات غير صالحة." } }, { status: 400 });
  }
  if (!audio) {
    return NextResponse.json({ error: { message: "مفيش تسجيل صوتي." } }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: { message: "التسجيل طويل أوي — قول السؤال في أقل من دقيقة." } }, { status: 413 });
  }

  try {
    const upstream = new FormData();
    upstream.append("file", audio, audio.name || "speech.webm");
    upstream.append("model", "whisper-large-v3");
    upstream.append("language", whisperLanguageCode(language));
    upstream.append("response_format", "json");

    const res = await fetch(GROQ_STT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: upstream,
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn("[stt] groq error", res.status, detail.slice(0, 200));
      return NextResponse.json(
        { error: { message: "تعذّر فهم التسجيل — جرب تاني.", code: "STT_PROVIDER_ERROR" } },
        { status: 502 }
      );
    }
    const data = (await res.json().catch(() => null)) as { text?: string } | null;
    const text = (data?.text ?? "").trim();
    if (!text) {
      return NextResponse.json({ ok: true, text: "" });
    }
    return NextResponse.json({ ok: true, text });
  } catch (e) {
    console.warn("[stt] fetch failed:", (e as Error).message);
    return NextResponse.json(
      { error: { message: "تعذر الاتصال بخدمة التعرف على الصوت.", code: "STT_NETWORK_ERROR" } },
      { status: 502 }
    );
  }
}
