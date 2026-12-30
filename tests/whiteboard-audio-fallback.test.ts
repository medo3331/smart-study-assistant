/**
 * 🛟 حارس سلسلة صوت السبورة / TTS:
 *  1. Groq العربي لازم يشتغل من غير إعداد خارجي (كان بيموت بـ ARABIC_GROQ_TTS_NOT_CONFIGURED).
 *  2. فشل شبكة ElevenLabs لازم ينزل لـ Groq مش 502 مباشرة للمتصفح.
 *  3. الكاش لازم يسبق حد التوليد في المسارين (إعادة فتح الدرس ما تقفلش الصوت).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const guardMock = vi.hoisted(() => vi.fn());
const refundMock = vi.hoisted(() => vi.fn());
const rateLimitMock = vi.hoisted(() => vi.fn());
const fetchMock = vi.hoisted(() => vi.fn());
const readFileUrlMock = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  lesson: null as Record<string, unknown> | null,
  profile: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: guardMock,
  refundAiCreditIfNeeded: refundMock,
}));

vi.mock("@/lib/ai/shadow-meter", () => ({ recordShadowUsage: vi.fn() }));

vi.mock("@/lib/api-guard", () => ({
  requireUser: vi.fn(async () => ({
    user: { id: "user-1", is_anonymous: false },
    supabase: {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: table === "lesson_content" ? state.lesson : state.profile,
              }),
            }),
          }),
        }),
        update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      }),
    },
    response: null,
  })),
  checkRateLimit: rateLimitMock,
  clampText: (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : ""),
}));

vi.mock("@/lib/files/storage", () => ({
  ensureFileBucket: vi.fn(async () => undefined),
  deleteObject: vi.fn(async () => undefined),
  readFileUrl: readFileUrlMock,
  uploadObject: vi.fn(async () => undefined),
}));

vi.mock("@/lib/magic/magic-styles", () => ({
  magicVoiceElevenId: () => "",
  styleDefaultVoiceElevenId: () => "",
}));

function makeWav(): Buffer {
  const buf = Buffer.alloc(44 + 4);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + 4, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(24000, 24);
  buf.writeUInt32LE(48000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(4, 40);
  return buf;
}

function speakRequest(text: string) {
  return { json: vi.fn().mockResolvedValue({ text }) } as unknown as Request;
}

const whiteboard = {
  version: 1,
  topic: "الخلية",
  lang: "ar",
  chapters: [
    {
      title: "الفصل الأول",
      segments: [{ narration: "الخلية هي وحدة البناء الأساسية", draws: [] }],
      audio: {
        path: "whiteboard/user-1/day-1/ch0.mp3",
        format: "mp3",
        provider: "elevenlabs",
        generatedAt: "2026-12-30T00:00:00.000Z",
      },
    },
  ],
};

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  guardMock.mockReset();
  refundMock.mockReset();
  rateLimitMock.mockReset();
  rateLimitMock.mockResolvedValue(null);
  fetchMock.mockReset();
  readFileUrlMock.mockReset();
  state.lesson = null;
  state.profile = null;
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Groq Arabic fallback — يعمل بلا إعداد خارجي", () => {
  it("يستخدم الموديل المؤكد canopylabs/orpheus-arabic-saudi لما GROQ_TTS_ARABIC_MODEL غير متظبط", async () => {
    vi.stubEnv("GROQ_API_KEY", "groq-test");
    vi.stubEnv("GROQ_TTS_ARABIC_MODEL", "");
    fetchMock.mockResolvedValue(new Response(new Uint8Array(makeWav()), { status: 200 }));

    const { synthesizeGroqSpeech } = await import("@/lib/voice/synthesize");
    const out = await synthesizeGroqSpeech("مرحبا بكم في الدرس");

    expect(out.format).toBe("wav");
    expect(out.provider).toBe("groq");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/audio/speech");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("canopylabs/orpheus-arabic-saudi");
    expect(body.voice).toBe("fahad");
  });
});

describe("/api/voice/speak — سلسلة الفallback", () => {
  it("انقطاع شبكة ElevenLabs ⇒ refund + Groq بدل 502", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "el-test");
    vi.stubEnv("GROQ_API_KEY", "groq-test");
    guardMock.mockResolvedValue({ ok: true, refId: "tts:user-1:r1" });
    fetchMock.mockRejectedValueOnce(new Error("ElevenLabs network down"));
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(makeWav()), { status: 200 }));

    const { POST } = await import("@/app/api/voice/speak/route");
    const res = await POST(speakRequest("نص تجربة"));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const data = (await res.json()) as { ok?: boolean; segments?: string[] };
    expect(data.ok).toBe(true);
    expect(data.segments?.length).toBe(1);
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), "user-1", "tts:user-1:r1");
  });

  it("الكاش يرجع الصوت حتى لو حد 20/ساعة اتستنفد", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "el-test");
    vi.stubEnv("GROQ_API_KEY", "groq-test");
    guardMock.mockResolvedValue({ ok: true, refId: "tts:user-1:r-cache" });
    rateLimitMock.mockResolvedValueOnce(null); // أول طلب توليد يعدّي الحد
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));

    const { POST } = await import("@/app/api/voice/speak/route");
    const first = await POST(speakRequest("جملة متكررة"));
    expect(first.status).toBe(200);
    expect(rateLimitMock).toHaveBeenCalledTimes(1);

    // الحد اتستنفد بعد أول توليد — الكاش لازم يشتغل برجوع للـ rate limit
    rateLimitMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 })
    );
    const second = await POST(speakRequest("جملة متكررة"));
    expect(second.status).toBe(200);
    expect(second.headers.get("X-TTS-Cache")).toBe("hit");
    expect(rateLimitMock).toHaveBeenCalledTimes(1); // الكاش مش بيستهلك الحد
  });
});

describe("/api/lesson/whiteboard/audio — كاش قبل حد التوليد", () => {
  it("فصل مخزّن يرجع رابطه حتى لو حد 12/10د اتستنفد", async () => {
    state.lesson = { whiteboard };
    readFileUrlMock.mockResolvedValue("https://signed.example/ch0.mp3");
    rateLimitMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 })
    );

    const { POST } = await import("@/app/api/lesson/whiteboard/audio/route");
    const req = {
      json: vi.fn().mockResolvedValue({ dayId: "day-1", chapterIndex: 0 }),
    } as unknown as Request;
    const res = await POST(req);

    expect(res.status).toBe(200);
    const data = (await res.json()) as { cached?: boolean; url?: string };
    expect(data.cached).toBe(true);
    expect(data.url).toBe("https://signed.example/ch0.mp3");
    expect(rateLimitMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
