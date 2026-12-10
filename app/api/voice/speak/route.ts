import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { recordShadowUsage } from "@/lib/ai/shadow-meter";
import { ttsCreditCost } from "@/lib/ai/credit-pricing";
import { cleanTextForSpeech } from "@/lib/voice/clean";
import { magicVoiceElevenId, styleDefaultVoiceElevenId } from "@/lib/magic/magic-styles";

// Phase 3: Text-to-Speech — ElevenLabs الأساسي (صوت بشري طبيعي بينطق المصري)
// وGroq Orpheus مجانًا احتياطيًا.
//
// ✅ متحقق منه فعليًا (2026-11) بمفتاح الخطة المجانية:
//    - يعمل (200): الأصوات الافتراضية Adam / George / Brian / Callum
//    - ممنوع (402 paid_plan_required): أصوات المكتبة (Rachel...)
//    - voice_settings.speed مدعوم على eleven_multilingual_v2
// لو المفتاح فشل أو خلص رصيده → Groq Orpheus تلقائيًا (ومقاطعه بتتدمج WAV واحد).
//
// 💳 Credits (محاسبة مركزية): الحجز **فقط** قبل نداء ElevenLabs المدفوع —
//    1 كريدت لكل 500 حرف (ttsCreditCost، PROPOSED). Cache hit بلا حجز أصلًا،
//    وGroq Orpheus المجاني بلا حجز، والـfallback لـGroq أو فشل الشبكة ⇒
//    استرجاع الحجز (refundAiCreditIfNeeded).

// صوت Adam — رجالي دافئ، أفضل نطاق مجاني متاح للعامية المصرية.
const ELEVEN_DEFAULT_VOICE_ID = "pNInz6obpgDQGcFmaJgB";
// إيقاع أسرع قليلًا من الطبيعي — كلام حيوي مش بطيء
const ELEVEN_DEFAULT_SPEED = 1.1;

/* ── 🧊 كاش TTS في الذاكرة: نفس النص بيرجع فورًا بدون انتظار المزوّد تاني ── */
interface TtsCacheEntry {
  kind: "bytes";
  buf: Buffer;
}
const TTS_CACHE_TTL_MS = 30 * 60 * 1000;
const TTS_CACHE_MAX = 40;
const ttsCache = new Map<string, { entry: TtsCacheEntry; at: number }>();

function ttsCacheKey(provider: string, text: string): string {
  const h = createHash("sha1").update(text).digest("hex").slice(0, 20);
  return `${provider}:${h}`;
}

function ttsCacheGet(key: string): TtsCacheEntry | null {
  const hit = ttsCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > TTS_CACHE_TTL_MS) {
    ttsCache.delete(key);
    return null;
  }
  return hit.entry;
}

function ttsCacheSet(key: string, entry: TtsCacheEntry): void {
  if (ttsCache.size >= TTS_CACHE_MAX) {
    const oldest = ttsCache.keys().next().value;
    if (oldest) ttsCache.delete(oldest);
  }
  ttsCache.set(key, { entry, at: Date.now() });
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  // TTS مكلف على المزوّد (ElevenLabs بيتحاسب بالحرف) — حد 20 طلب/ساعة لكل مستخدم.
  const limited = await checkRateLimit(`voice-speak:${user.id}`, 20, 3_600_000, "message");
  if (limited) return limited;

  let body: { text?: unknown; voiceId?: unknown; style?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "بيانات غير صالحة." } }, { status: 400 });
  }
  const raw = typeof body.text === "string" ? body.text : "";
  const text = cleanTextForSpeech(raw).slice(0, 2400);
  if (!text.trim()) {
    return NextResponse.json({ error: { message: "نص فارغ." } }, { status: 400 });
  }

  // ---- ElevenLabs — الصوت الأساسي (طبيعي وبشري) ----
  const elevenApiKey = process.env.ELEVENLABS_API_KEY;
  if (!elevenApiKey) return speakWithGroq(text, { userId: user.id, operationId: null, idempotencyKey: `tts-groq:${user.id}:${crypto.randomUUID()}` });

  // 🎭 صوت الطالب هو اللي بيتكلم — الأولوية: صوت من الطلب (allowlist) ←
  //    صوت الطالب المحفوظ في profiles ← صوت طباعه المحفوظة ← الافتراضي.
  let elevenVoiceId = magicVoiceElevenId(body.voiceId) || process.env.ELEVENLABS_TTS_VOICE_ID || "";
  if (!elevenVoiceId) {
    try {
      const { data: pref } = await supabase
        .from("profiles")
        .select("magic_voice, magic_style")
        .eq("id", user.id)
        .maybeSingle();
      elevenVoiceId =
        magicVoiceElevenId(pref?.magic_voice) ||
        styleDefaultVoiceElevenId(pref?.magic_style) ||
        ELEVEN_DEFAULT_VOICE_ID;
    } catch { /* بدون تفضيل — الافتراضي */ }
  }
  if (!elevenVoiceId) elevenVoiceId = ELEVEN_DEFAULT_VOICE_ID;
  const modelId = process.env.ELEVENLABS_TTS_MODEL_ID || "eleven_multilingual_v2";
  const speed = Number(process.env.ELEVENLABS_TTS_SPEED) || ELEVEN_DEFAULT_SPEED;

  const cacheKey = ttsCacheKey("eleven", `${elevenVoiceId}|${modelId}|${speed}|${text}`);
  const cached = ttsCacheGet(cacheKey);
  if (cached) {
    return new Response(new Uint8Array(cached.buf), {
      status: 200,
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "X-TTS-Cache": "hit" },
    });
  }

  // 💳 حجز قبل المزود المدفوع فقط — الكاش وGroq مجانيان بلا محاسبة
  // 🧾 نفس المفتاح يخدم المحاسبة (refId) والقياس المظلي (idempotency) —
  //   هوية الطلب المنطقي واحدة، و attemptNo بيميّز المحاولات.
  const meterBase = `tts:${user.id}:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const guard = await guardAiAccessAndReserve(supabase, user.id, "eleven_multilingual_v2", {
    isAnonymous: Boolean(user.is_anonymous),
    cost: ttsCreditCost(text.length),
    refId: meterBase,
  });
  if (!guard.ok) return guard.response;

  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${elevenVoiceId}`, {
      method: "POST",
      headers: {
        "xi-api-key": elevenApiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        voice_settings: { stability: 0.45, similarity_boost: 0.8, speed },
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn("[tts] elevenlabs error", res.status, errText.slice(0, 200));
      // 🧾 Shadow metering: المحاولة الفاشلة تُسجّل (قياس فقط — لا خصم).
      // ⚠️ Phase A.1: الفشل = no-evidence — units=0 (لا دليل على فوترة)،
      //   والحروف المُحاولة تُحفظ كدليل تشخيصي فقط لا كتكلفة.
      void recordShadowUsage({
        ctx: { userId: user.id, operationId: null, idempotencyKey: meterBase },
        feature: "tts",
        unit: "chars",
        units: 0,
        attemptNo: 0,
        provider: "elevenlabs",
        model: modelId,
        status: "error",
        extraMetadata: { http_status: res.status, attempted_chars: text.length },
      });
      // 🔁 429 = حد الدقيقة في الخطة المجانية — إعادة محاولة واحدة سريعة
      //    بتنقذ أغلب الحالات من النزول للـfallback (صوت مختلف عن الطباع).
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          const retry = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${elevenVoiceId}`, {
            method: "POST",
            headers: {
              "xi-api-key": elevenApiKey,
              "Content-Type": "application/json",
              Accept: "audio/mpeg",
            },
            body: JSON.stringify({
              text,
              model_id: modelId,
              voice_settings: { stability: 0.45, similarity_boost: 0.8, speed },
            }),
            signal: AbortSignal.timeout(25000),
          });
          if (retry.ok) {
            const retryBuf = Buffer.from(await retry.arrayBuffer());
            ttsCacheSet(cacheKey, { kind: "bytes", buf: retryBuf });
            console.warn("[tts] elevenlabs 429 → retry succeeded");
            return new Response(new Uint8Array(retryBuf), {
              status: 200,
              headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "X-TTS-Provider": "elevenlabs-retry" },
            });
          }
          console.warn("[tts] elevenlabs retry failed", retry.status);
        } catch (e) {
          console.warn("[tts] elevenlabs retry errored:", (e as Error).message);
        }
      }
      // مفتاح موجود بس فاشل/خلص رصيده — نجرّب Groq بدل ما نكسر الزر.
      // Groq مجاني ⇒ نسترجع حجز Credits قبل الـfallback.
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return speakWithGroq(text, { userId: user.id, operationId: null, idempotencyKey: meterBase });
    }

    const buf = Buffer.from(await res.arrayBuffer());
    // 🧾 Shadow metering: نجاح ElevenLabs — الحروف الفعلية المُحاسَبة.
    void recordShadowUsage({
      ctx: { userId: user.id, operationId: null, idempotencyKey: meterBase },
      feature: "tts",
      unit: "chars",
      units: text.length,
      attemptNo: 0,
      provider: "elevenlabs",
      model: modelId,
      status: "completed",
    });
    ttsCacheSet(cacheKey, { kind: "bytes", buf });
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-TTS-Provider": "elevenlabs",
      },
    });
  } catch (e) {
    console.warn("[tts] fetch failed", e);
    // 🧾 Shadow metering: فشل شبكة — المحاولة تُسجّل (قياس فقط).
    void recordShadowUsage({
      ctx: { userId: user.id, operationId: null, idempotencyKey: meterBase },
      feature: "tts",
      unit: "chars",
      units: 0,
      attemptNo: 0,
      provider: "elevenlabs",
      model: modelId,
      status: "error",
    });
    // فشل المزود ⇒ استرجاع الحجز — لا خصم على عملية لم تحدث
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    return NextResponse.json(
      { error: { message: "تعذر الاتصال بخدمة الصوت.", code: "TTS_NETWORK_ERROR" } },
      { status: 502 }
    );
  }
}

/* ==========================================================================
   Groq Orpheus — TTS مجاني (احتياطي ElevenLabs)
   ==========================================================================
   ⚠️ حد Orpheus الرسمي: 200 حرف لكل طلب — التقسيم على حدود الجُمل إجباري.
   ⚠️ D-REAL-008: الموديلات دي ظاهرة في قائمة حساب Groq (11 موديل) — سكربت
      التحقق scripts/verify-groq-tts.mjs هو اللي يثبت الشكل قبل اعتمادها.
   الرد: JSON {ok, segments:[base64 wav,...]} — الواجهة تشغّل المقاطع بالترتيب.
   ========================================================================== */

const GROQ_TTS_URL = "https://api.groq.com/openai/v1/audio/speech";
const GROQ_TTS_MAX_CHUNK = 190;
const GROQ_TTS_MAX_CHUNKS = 10;

const ARABIC_RE = /[\u0600-\u06FF]/g;

/** تقسيم على حدود الجُمل — كلمة واحدة ما تتنصّلش أبدًا. */
function chunkForOrpheus(text: string): string[] {
  const sentences = text.split(/(?<=[.؟!،؛:,\n])\s+/).filter((s) => s.trim());
  const chunks: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + " " + s).trim().length <= GROQ_TTS_MAX_CHUNK) {
      cur = (cur ? `${cur} ` : "") + s;
    } else {
      if (cur) chunks.push(cur);
      if (s.length <= GROQ_TTS_MAX_CHUNK) {
        cur = s;
      } else {
        // جملة أطول من الحد — نقسمها بالكلمات.
        let part = "";
        for (const w of s.split(/\s+/)) {
          if ((part + " " + w).trim().length <= GROQ_TTS_MAX_CHUNK) part = (part ? `${part} ` : "") + w;
          else { chunks.push(part); part = w; }
        }
        cur = part;
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks.slice(0, GROQ_TTS_MAX_CHUNKS);
}

/**
 * 🎧 دمج مقاطع WAV بنفس الفورمات (نفس الموديل والصوت ⇒ نفس sample rate)
 *    في ملف واحد سلس — التشغيل المتسلسل لمقاطع منفصلة كان بيحشر فجوات
 *    تحميل بين كل مقطع = صوت متقطع «متكسر».
 * بنمسك أول ملف كأساس للهيدر، نلزق كل بيانات الـ data ورا بعض، ونظبط المقاسات.
 */
export function mergeWavSegments(base64Wavs: string[]): string[] {
  if (base64Wavs.length <= 1) return base64Wavs;
  const bufs = base64Wavs.map((b) => Buffer.from(b, "base64"));
  const findDataChunk = (buf: Buffer): { offset: number; size: number } | null => {
    let off = 12; // RIFF....WAVE
    while (off + 8 <= buf.length) {
      const id = buf.toString("ascii", off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (id === "data") return { offset: off + 8, size };
      off += 8 + size + (size % 2);
    }
    return null;
  };
  const first = bufs[0];
  const d0 = findDataChunk(first);
  if (!d0) return base64Wavs; // فورمات غير متوقع — نسيب المقاطع زي ما هي
  const parts: Buffer[] = [];
  for (const buf of bufs) {
    const d = findDataChunk(buf);
    if (d && d.size > 0) parts.push(buf.subarray(d.offset, d.offset + d.size));
  }
  const dataSize = parts.reduce((n, p) => n + p.length, 0);
  const header = Buffer.from(first.subarray(0, d0.offset));
  header.writeUInt32LE(d0.offset + dataSize - 8, 4); // RIFF chunk size = (حجم الملف − 8)
  header.writeUInt32LE(dataSize, d0.offset - 4); // مقاس الـ data chunk الفعلي
  return [Buffer.concat([header, ...parts]).toString("base64")];
}

async function speakWithGroq(
  text: string,
  // 🧾 Shadow metering (Phase A) — سياق اختياري: Groq fallback مُدعّم
  //   (free tier) فتكلفته ظلّية مجهولة، لكن الاستخدام نفسه لازم يتقاس
  //   عشان نعرف حجم الاعتماد على الـfallback فعليًا.
  metering?: { userId: string | null; operationId?: string | null; idempotencyKey: string },
): Promise<Response> {
  const key = process.env.GROQ_API_KEY;
  if (!key) {
    return NextResponse.json(
      { error: { message: "خدمة الصوت غير مهيّأة.", code: "TTS_NOT_CONFIGURED" } },
      { status: 503 }
    );
  }
  const isArabic = (text.match(ARABIC_RE)?.length ?? 0) > text.length / 3;
  const model = isArabic ? "canopylabs/orpheus-arabic-saudi" : "canopylabs/orpheus-v1-english";
  const voice = isArabic ? "fahad" : "hannah";
  const chunks = chunkForOrpheus(text);
  if (chunks.length === 0) {
    return NextResponse.json({ error: { message: "نص فارغ." } }, { status: 400 });
  }

  const cacheKey = ttsCacheKey("groq", `${model}|${voice}|${text}`);
  const cached = ttsCacheGet(cacheKey);
  if (cached) {
    return NextResponse.json(
      { ok: true, segments: [cached.buf.toString("base64")], format: "wav" },
      { headers: { "Cache-Control": "no-store", "X-TTS-Cache": "hit" } }
    );
  }

  try {
    const charsSent = chunks.reduce((sum, c) => sum + c.length, 0);
    const results = await Promise.all(
      chunks.map(async (input) => {
        const res = await fetch(GROQ_TTS_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, voice, input, response_format: "wav" }),
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          throw new Error(`groq-tts ${res.status}: ${detail.slice(0, 200)}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        return buf.toString("base64");
      })
    );
    // 🎧 ملف واحد سلس بدل مقاطع متفرقة بفجوات = بدون تقطيع
    const segments = mergeWavSegments(results);
    const merged = segments[0] ?? "";
    if (segments.length === 1 && merged) ttsCacheSet(cacheKey, { kind: "bytes", buf: Buffer.from(merged, "base64") });
    // 🧾 Shadow metering: نجاح Groq fallback — الحروف المُرسلة فعليًا
    //   (مُدعّم free tier ⇒ cost_usd_est = null مع rate_basis subsidized).
    if (metering) {
      void recordShadowUsage({
        ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey },
        feature: "tts",
        unit: "chars",
        units: charsSent,
        attemptNo: 1,
        provider: "groq",
        model,
        status: "completed",
        extraMetadata: { fallback: true },
      });
    }
    return NextResponse.json(
      { ok: true, segments, format: "wav" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.warn("[tts] groq orpheus error:", (e as Error).message);
    // 🧾 Shadow metering: فشل الـfallback نفسه — يُسجّل (قياس فقط).
    if (metering) {
      void recordShadowUsage({
        ctx: { userId: metering.userId, operationId: metering.operationId ?? null, idempotencyKey: metering.idempotencyKey },
        feature: "tts",
        unit: "chars",
        units: 0,
        attemptNo: 1,
        provider: "groq",
        model: null,
        status: "error",
        extraMetadata: { fallback: true },
      });
    }
    return NextResponse.json(
      { error: { message: "تعذر توليد الصوت.", code: "TTS_PROVIDER_ERROR" } },
      { status: 502 }
    );
  }
}
