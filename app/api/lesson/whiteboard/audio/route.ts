/**
 * /api/lesson/whiteboard/audio — صوت السبورة (قطعة لكل فصل).
 *
 * القاعدة الاقتصادية: **توليد مرة واحدة** — صوت كل فصل بيتخزَّن في
 * study-files ومساره بيتحفظ جوه whiteboard JSON — إعادة التشغيل
 * (وفتح الدرس تاني بعد سنة) بترجع الرابط الموقَّع بلا أي تكلفة.
 *
 * المزودون (نفس تسلسل /api/voice/speak):
 *   • ElevenLabs (مدفوع — حجز كريدت بالحرف) → فشله ⇒
 *   • Groq Orpheus (مجاني — shadow metering) مقاطع WAV بتتدمج في ملف واحد.
 *
 * حد الـ 20/ساعة بتاع voice-speak مش هيتقفّل: فصل = طلب واحد، والدرس
 * ٤–٨ فصول مرة واحدة في حياته (بعد كده كاش) — وده حد مستقل خاص بالمسار.
 */
import { NextResponse } from "next/server";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { recordAiUsageTelemetry, scheduleTelemetryRecording } from "@/lib/ai/usage-telemetry";
import { recordShadowUsage } from "@/lib/ai/shadow-meter";
import { ttsCreditCost } from "@/lib/ai/credit-pricing";
import { cleanTextForSpeech } from "@/lib/voice/clean";
import { postElevenTTS, elevenKeyAttempts } from "@/lib/voice/eleven-keys";
import { elevenVoiceIds, nextElevenVoiceId } from "@/lib/voice/voices";
import { synthesizeGroqSpeech } from "@/lib/voice/synthesize";
import {
  ensureFileBucket,
  deleteObject,
  readFileUrl,
  uploadObject,
} from "@/lib/files/storage";
import { readWhiteboardLesson } from "@/lib/lesson/whiteboard/types";

export const maxDuration = 300;

/* ───────────── Groq Orpheus — نفس قيود voice/speak (190 حرف/طلب) ───────────── */

const GROQ_TTS_URL = "https://api.groq.com/openai/v1/audio/speech";
const GROQ_TTS_MAX_CHUNK = 190;
const GROQ_TTS_MAX_CHUNKS = 20; // فصل كامل أطول من دردشة — نص الفصل ≤ 2400 حرف
const ARABIC_RE = /[\u0600-\u06FF]/g;
/** سقف نص الفصل — نفس سقف voice/speak. */
const MAX_NARRATION_CHARS = 2400;
/** صوت Adam الافتراضي — متاح على الخطة المجانية واتجرب بنجاح. */
const DEFAULT_WHITEBOARD_VOICE_ID = "pNInz6obpgDQGcFmaJgB";

/** تقسيم على حدود الجُمل — نفس منطق voice/speak. */
function chunkForOrpheus(text: string): string[] {
  const sentences = text.split(/(?<=[.؟!،؛:\n])\s+/).filter((s) => s.trim());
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
        let part = "";
        for (const w of s.split(/\s+/)) {
          if ((part + " " + w).trim().length <= GROQ_TTS_MAX_CHUNK) part = (part ? `${part} ` : "") + w;
          else {
            chunks.push(part);
            part = w;
          }
        }
        cur = part;
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks.slice(0, GROQ_TTS_MAX_CHUNKS);
}

/** دمج مقاطع WAV بنفس الفورمات في ملف واحد — نفس منطق voice/speak. */
function mergeWavSegments(base64Wavs: string[]): string {
  if (base64Wavs.length <= 1) return base64Wavs[0] ?? "";
  const bufs = base64Wavs.map((b) => Buffer.from(b, "base64"));
  const findDataChunk = (buf: Buffer): { offset: number; size: number } | null => {
    let off = 12;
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
  if (!d0) return base64Wavs[0] ?? "";
  const parts: Buffer[] = [];
  for (const buf of bufs) {
    const d = findDataChunk(buf);
    if (d && d.size > 0) parts.push(buf.subarray(d.offset, d.offset + d.size));
  }
  const dataSize = parts.reduce((n, p) => n + p.length, 0);
  const header = Buffer.from(first.subarray(0, d0.offset));
  header.writeUInt32LE(d0.offset + dataSize - 8, 4);
  header.writeUInt32LE(dataSize, d0.offset - 4);
  return Buffer.concat([header, ...parts]).toString("base64");
}

/* ───────────── الراوت ───────────── */

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const dayId = typeof body?.dayId === "string" ? clampText(body.dayId, 64).trim() : "";
    const chapterIndex =
      typeof body?.chapterIndex === "number" && Number.isInteger(body.chapterIndex) && body.chapterIndex >= 0
        ? body.chapterIndex
        : -1;
    const force = body?.force === true;
    if (!dayId || chapterIndex < 0) {
      return NextResponse.json({ error: { message: "بيانات ناقصة.", code: "BAD_REQUEST" } }, { status: 400 });
    }

    // الدرس المرئي لازم يكون موجود — الصوت ملحقه مش مستقل.
    const { data: row } = await supabase
      .from("lesson_content")
      .select("whiteboard")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .maybeSingle();
    const lesson = readWhiteboardLesson(row?.whiteboard);
    if (!lesson) {
      return NextResponse.json(
        { error: { message: "ولّد الشرح المرئي الأول.", code: "NO_WHITEBOARD" } },
        { status: 404 }
      );
    }
    const chapter = lesson.chapters[chapterIndex];
    if (!chapter) {
      return NextResponse.json({ error: { message: "الفصل غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    // كاش دائم: صوت الفصل متخزَّن من قبل ⇒ رابط موقَّع فورًا بلا أي تكلفة
    // وبلا ما يستهلك من حد التوليد (12/10د) — الفحص قبل الـ rate limit عشان
    // إعادة فتح الدرس ما تقفلش الصوت فجأة بعد عدة فصول.
    if (chapter.audio && !force) {
      try {
        const url = await readFileUrl(chapter.audio.path);
        return NextResponse.json({ ok: true, cached: true, audio: chapter.audio, url, cost: 0 });
      } catch {
        // الرابط فشل (الكائن اتمسح؟) — نكمل لإعادة التوليد.
        console.warn("lesson-whiteboard-audio: صوت مخزَّن مش مقروء — إعادة توليد:", chapter.audio.path);
      }
    }

    // حد التوليد بيُطبّق على طلبات التوليد الفعلية فقط (كاش + zero-cost ميعدّوش).
    const limited = await checkRateLimit(`lesson-whiteboard-audio:${user.id}`, 12, 600_000, "message");
    if (limited) return limited;

    const narration = cleanTextForSpeech(
      chapter.segments.map((s) => s.narration).join(" ")
    ).slice(0, MAX_NARRATION_CHARS);
    if (!narration.trim()) {
      return NextResponse.json({ error: { message: "الفصل مالوش نص للقراءة.", code: "EMPTY_TEXT" } }, { status: 400 });
    }

    await ensureFileBucket();
    const objectPath = `whiteboard/${user.id}/${dayId}/ch${chapterIndex}`;
    let audioBuffer: Buffer;
    let format: "mp3" | "wav";
    let provider: string;

    /* ── ElevenLabs — الأساسي (مدفوع، حجز قبل النداء) — تدوير على كل المفاتيح ── */
    const elevenAttempts = elevenKeyAttempts();
    if (elevenAttempts.length > 0) {
      const meterBase = `wb-tts:${user.id}:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const guard = await guardAiAccessAndReserve(supabase, user.id, "eleven_multilingual_v2", {
        isAnonymous: Boolean(user.is_anonymous),
        cost: ttsCreditCost(narration.length),
        refId: meterBase,
      });
      if (!guard.ok) return guard.response;

      try {
        /* 🎙️ الصوت المصري: جودة اللكنة في ElevenLabs بتتحدد بالصوت المختار
           مش بالموديل — eleven_multilingual_v2 بيميل للفصحى لو الصوت مش
           tagged Egyptian. عشان كده بنستخدم الأصوات المصرية المتظبطة
           (ELEVENLABS_TTS_VOICE_IDS) بالتناوب — لو مفيش أي صوت متظبط
           بيطلع لوج تحذير واضح ويستخدم الصوت الافتراضي. */
        const configuredVoices = elevenVoiceIds();
        if (configuredVoices.length === 0) {
          console.warn(
            "lesson-whiteboard-audio: ⚠️ ELEVENLABS_TTS_VOICE_ID(S) مش موجود على السيرفر — بنستخدم الصوت الافتراضي. ضيفه على Vercel عشان الصوت المصري يشتغل."
          );
        }
        const voiceId = nextElevenVoiceId() ?? DEFAULT_WHITEBOARD_VOICE_ID;
        const modelId = process.env.ELEVENLABS_TTS_MODEL_ID || "eleven_multilingual_v2";
        const ttsBody = {
          text: narration,
          model_id: modelId,
          voice_settings: { stability: 0.45, similarity_boost: 0.8, speed: 1.1 },
        };
        let result = await postElevenTTS(voiceId, ttsBody);
        // 🔒 Free tier: أصوات المكتبة (منها المصري) محجوبة — لو الخطأ من
        // نوع الصلاحية ⇒ متجربش الصوت الافتراضي الأمريكي (Adam)، ونزل
        // مباشرة لصوت Groq العربي المجاني في الـ fallback الموجود تحت.
        const resultError = result.ok ? "" : (result.error ?? "");
        const tierBlocked =
          !result.ok && /free_users_not_allowed|payment_required|creator tier|paid_plan/i.test(resultError);
        if (tierBlocked) {
          console.warn(
            "lesson-whiteboard-audio: ElevenLabs free tier blocked the Egyptian voice — falling back to Groq Arabic:",
            resultError
          );
        }
        // صوت المكتبة أو صوت غير متاح للمفتاح بيرجّع 400/402/404.
        // نجرب الصوت الافتراضي الحر قبل ما نضطر لفallback Groq.
        if (!result.ok && !tierBlocked && voiceId !== DEFAULT_WHITEBOARD_VOICE_ID && [400, 402, 404].includes(result.status)) {
          console.warn("lesson-whiteboard-audio: retrying with default voice", result.status, result.error ?? "");
          result = await postElevenTTS(DEFAULT_WHITEBOARD_VOICE_ID, ttsBody);
        }
        if (result.ok) {
          audioBuffer = Buffer.from(await result.res.arrayBuffer());
          format = "mp3";
          provider = "elevenlabs";
          void recordShadowUsage({
            ctx: { userId: user.id, operationId: null, idempotencyKey: meterBase },
            feature: "tts",
            unit: "chars",
            units: narration.length,
            attemptNo: 0,
            provider: "elevenlabs",
            model: modelId,
            status: "completed",
          });
        } else {
          console.warn("lesson-whiteboard-audio: elevenlabs error", result.status, result.error ? `(${result.error})` : "", "— fallback لـGroq");
          void recordShadowUsage({
            ctx: { userId: user.id, operationId: null, idempotencyKey: meterBase },
            feature: "tts",
            unit: "chars",
            units: 0,
            attemptNo: 0,
            provider: "elevenlabs",
            model: modelId,
            status: "error",
            extraMetadata: { http_status: result.status, attempted_chars: narration.length },
          });
          await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
          audioBuffer = await groqNarration(narration, {
            userId: user.id,
            idempotencyKey: meterBase,
          });
          format = "wav";
          provider = "groq";
        }
      } catch (e) {
        console.warn("lesson-whiteboard-audio: elevenlabs fetch failed — fallback لـGroq:", e);
        void recordShadowUsage({
          ctx: { userId: user.id, operationId: null, idempotencyKey: meterBase },
          feature: "tts",
          unit: "chars",
          units: 0,
          attemptNo: 0,
          provider: "elevenlabs",
          model: null,
          status: "error",
        });
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        audioBuffer = await groqNarration(narration, { userId: user.id, idempotencyKey: meterBase });
        format = "wav";
        provider = "groq";
      }
    } else {
      /* ── مفيش مفتاح ElevenLabs — Groq Orpheus مباشرة (مجاني) ── */
      audioBuffer = await groqNarration(narration, {
        userId: user.id,
        idempotencyKey: `wb-tts-groq:${user.id}:${Date.now()}`,
      });
      format = "wav";
      provider = "groq";
    }

    /* ── التخزين الدائم ── */
    const finalPath = `${objectPath}.${format}`;
    // upsert مش متاح في uploadObject — نمسح القديم best-effort قبل الرفع.
    await deleteObject(finalPath);
    await uploadObject(finalPath, new Blob([new Uint8Array(audioBuffer)]));

    /* ── حفظ metadata الصوت جوه الدرس — best-effort ── */
    const audioMeta = {
      path: finalPath,
      format,
      provider,
      generatedAt: new Date().toISOString(),
    };
    const updated = {
      ...lesson,
      chapters: lesson.chapters.map((ch, i) => (i === chapterIndex ? { ...ch, audio: audioMeta } : ch)),
    };
    const { error: saveError } = await supabase
      .from("lesson_content")
      .update({ whiteboard: updated, updated_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .eq("day_id", dayId);
    if (saveError) {
      // الصوت نفسه متخزَّن — الفشل ده بس معناه إن الجلسة الجاية هتعيد التوليد.
      console.warn("lesson-whiteboard-audio: حفظ metadata فشل (migration؟):", saveError.message);
    }

    const url = await readFileUrl(finalPath);
    // recording telemetry (fire-and-forget, no response latency)
    // generate operationId based on the actual provider used
    // meterBase is defined inside the ElevenLabs block; fall back to a new UUID-based id
    const telemetryOpId = `wb-tts:${user.id}:${Date.now()}`;
    await scheduleTelemetryRecording(() => recordAiUsageTelemetry({
      userId: user.id,
      feature: "whiteboard_audio",
      operationId: telemetryOpId,
      attemptNo: 0,
      route: "/api/lesson/whiteboard/audio",
      stageIndex: chapterIndex,
      // lesson type (WhiteboardLesson) does not have 'id' field in schema; 
      // telemetry field is nullable, so we store null for now (can be enhanced later).
      lessonId: null,
      creditsReserved: ttsCreditCost(narration.length),
      ttsChars: narration.length,
      sttSeconds: 0,
      imageMode: null,
      cacheHit: false,
      estimatedCostUsd: 0,
      refund: false,
      status: "completed",
    }));
    // التفاصيل للكلاينت — بيتعرض للمستخدم جوه رسالة عملية الصوت.
    return NextResponse.json({
      ok: true,
      cached: false,
      audio: audioMeta,
      url,
      cost: ttsCreditCost(narration.length),
      chars: narration.length,
      provider,
    });
  } catch (error) {
    console.error("lesson-whiteboard-audio error:", error);
    return NextResponse.json(
      { error: { message: "تعذر توليد صوت الفصل. جرّب تاني.", code: "AUDIO_ERROR" } },
      { status: 502 }
    );
  }
}

/** Groq fallback مشترك — نفس حماية Arabic model configuration في التTS الموحد. */
async function groqNarration(
  text: string,
  metering: { userId: string; idempotencyKey: string }
): Promise<Buffer> {
  try {
    const result = await synthesizeGroqSpeech(text);
    void recordShadowUsage({
      ctx: { userId: metering.userId, operationId: null, idempotencyKey: metering.idempotencyKey },
      feature: "tts",
      unit: "chars",
      units: text.length,
      attemptNo: 1,
      provider: "groq",
      model: null,
      status: "completed",
      extraMetadata: { fallback: true, feature_source: "whiteboard" },
    });
    return Buffer.from(result.bytes);
  } catch (error) {
    void recordShadowUsage({
      ctx: { userId: metering.userId, operationId: null, idempotencyKey: metering.idempotencyKey },
      feature: "tts",
      unit: "chars",
      units: 0,
      attemptNo: 1,
      provider: "groq",
      model: null,
      status: "error",
      extraMetadata: { fallback: true, feature_source: "whiteboard" },
    });
    throw error;
  }
}
