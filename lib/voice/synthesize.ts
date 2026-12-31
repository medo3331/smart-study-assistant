import { cleanTextForSpeech } from "./clean";
import { elevenKeyAttempts, postElevenTTS } from "./eleven-keys";

export const DEFAULT_TTS_VOICE_ID = "pNInz6obpgDQGcFmaJgB";
export const DEFAULT_TTS_FALLBACK_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";

const GROQ_TTS_URL = "https://api.groq.com/openai/v1/audio/speech";
const GROQ_TTS_MAX_CHUNK = 190;
const GROQ_TTS_MAX_CHUNKS = 20;
const ARABIC_RE = /[\u0600-\u06FF]/g;

export interface SpeechSynthesisOptions {
  voiceId?: string;
  fallbackVoiceId?: string;
  modelId?: string;
  speed?: number;
  /** يسمح بـGroq fallback (الافتراضي: مسموح). */
  allowGroq?: boolean;
}

/** موديل Groq العربي المؤكد (نفس /api/voice/speak) — GROQ_TTS_ARABIC_MODEL يقدر يستبدله. */
export const DEFAULT_GROQ_ARABIC_MODEL = "canopylabs/orpheus-arabic-saudi";

export interface SpeechSynthesisResult {
  bytes: Uint8Array;
  format: "mp3" | "wav";
  provider: "elevenlabs" | "groq";
}

/** تقسيم على حدود الجمل والكلمات، بدون قطع كلمة. */
export function chunkForSpeech(text: string, maxChunk = GROQ_TTS_MAX_CHUNK, maxChunks = GROQ_TTS_MAX_CHUNKS): string[] {
  const sentences = text.split(/(?<=[.?!،؛:\n])\s+/).filter((part) => part.trim());
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (const sentence of sentences) {
    if ((current ? `${current} ${sentence}` : sentence).length <= maxChunk) {
      current = current ? `${current} ${sentence}` : sentence;
      continue;
    }
    flush();
    if (sentence.length <= maxChunk) {
      current = sentence;
      continue;
    }
    let part = "";
    for (const word of sentence.split(/\s+/)) {
      if ((part ? `${part} ${word}` : word).length <= maxChunk) {
        part = part ? `${part} ${word}` : word;
      } else {
        if (part) chunks.push(part);
        part = word;
      }
    }
    current = part;
  }
  flush();
  return chunks.slice(0, maxChunks);
}

function findDataChunk(buffer: Buffer): { offset: number; size: number } | null {
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "data") return { offset: offset + 8, size };
    offset += 8 + size + (size % 2);
  }
  return null;
}

/** دمج WAV segments في ملف واحد لمنع الفجوات بين جمل Groq. */
export function mergeWavSegments(base64Wavs: string[]): string {
  if (base64Wavs.length <= 1) return base64Wavs[0] ?? "";
  const buffers = base64Wavs.map((value) => Buffer.from(value, "base64"));
  const firstData = findDataChunk(buffers[0]);
  if (!firstData) return base64Wavs[0] ?? "";
  const parts: Buffer[] = [];
  for (const buffer of buffers) {
    const data = findDataChunk(buffer);
    if (data && data.size > 0) parts.push(buffer.subarray(data.offset, data.offset + data.size));
  }
  const dataSize = parts.reduce((sum, part) => sum + part.length, 0);
  const header = Buffer.from(buffers[0].subarray(0, firstData.offset));
  header.writeUInt32LE(firstData.offset + dataSize - 8, 4);
  header.writeUInt32LE(dataSize, firstData.offset - 4);
  return Buffer.concat([header, ...parts]).toString("base64");
}

export async function synthesizeGroqSpeech(text: string): Promise<SpeechSynthesisResult> {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) throw new Error("GROQ_TTS_NOT_CONFIGURED");
  const isArabic = (text.match(ARABIC_RE)?.length ?? 0) > text.length / 3;
  // العربية ليها موديل مؤكد ومختبر في /api/voice/speak — مش مطلوب إعداد
  // خارجي عشان الـ fallback ما يموتش بصمت لما المفتاح/البيئة ناقصة.
  const model = isArabic
    ? process.env.GROQ_TTS_ARABIC_MODEL?.trim() || DEFAULT_GROQ_ARABIC_MODEL
    : "canopylabs/orpheus-v1-english";
  const voice = isArabic
    ? process.env.GROQ_TTS_ARABIC_VOICE?.trim() || "fahad"
    : "hannah";
  const chunks = chunkForSpeech(text);
  if (chunks.length === 0) throw new Error("TTS_EMPTY_TEXT");
  const segments: string[] = [];
  // متتابع وليس Promise.all: avoids bursting the org TPM and isolates a bad chunk.
  for (const input of chunks) {
    const response = await fetch(GROQ_TTS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, voice, input, response_format: "wav" }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`groq-tts ${response.status}: ${detail.slice(0, 180)}`);
    }
    segments.push(Buffer.from(await response.arrayBuffer()).toString("base64"));
  }
  const merged = mergeWavSegments(segments);
  return { bytes: new Uint8Array(Buffer.from(merged, "base64")), format: "wav", provider: "groq" };
}

/**
 * TTS مشترك للسيرفر. لا يحجز كريدت هنا؛ الراوت هو صاحب المحاسبة والـrefund.
 * ElevenLabs هو الأساسي، وGroq fallback اختياري ومهيأ بشكل آمن.
 */
export async function synthesizeSpeech(
  rawText: string,
  options: SpeechSynthesisOptions = {},
): Promise<SpeechSynthesisResult> {
  const text = cleanTextForSpeech(rawText).slice(0, 2_400);
  if (!text.trim()) throw new Error("TTS_EMPTY_TEXT");
  const voiceId = options.voiceId || process.env.ELEVENLABS_TTS_VOICE_ID?.trim() || DEFAULT_TTS_VOICE_ID;
  const fallbackVoiceId = options.fallbackVoiceId || DEFAULT_TTS_FALLBACK_VOICE_ID;
  const modelId = options.modelId || process.env.ELEVENLABS_TTS_MODEL_ID?.trim() || "eleven_multilingual_v2";
  const speed = options.speed ?? (Number(process.env.ELEVENLABS_TTS_SPEED) || 1.1);
  const attempts = elevenKeyAttempts();
  if (attempts.length > 0) {
    try {
      const body = {
        text,
        model_id: modelId,
        voice_settings: { stability: 0.45, similarity_boost: 0.8, speed },
      };
      let result = await postElevenTTS(voiceId, body);
      if (!result.ok && fallbackVoiceId !== voiceId && [400, 402, 404].includes(result.status)) {
        result = await postElevenTTS(fallbackVoiceId, body);
      }
      if (result.ok) {
        return {
          bytes: new Uint8Array(await result.res.arrayBuffer()),
          format: "mp3",
          provider: "elevenlabs",
        };
      }
      if (options.allowGroq === false) throw new Error("TTS_PROVIDER_UNAVAILABLE");
    } catch (error) {
      if (options.allowGroq === false) throw error;
      // انقطاع شبكة ElevenLabs ما يمنعش الـfallback المهيأ.
    }
  }
  if (options.allowGroq === false) throw new Error("TTS_PROVIDER_UNAVAILABLE");
  return synthesizeGroqSpeech(text);
}
