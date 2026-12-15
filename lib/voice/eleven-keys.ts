/**
 * مفاتيح ElevenLabs المتعددة — توزيع الحمل حتى ما ينخلصش رصيد مفتاح واحد.
 *
 * الأسماء المدعومة (بالترتيب): ELEVEN_LABS1 … ELEVEN_LABS9،
 * وبعدين ELEVENLABS_API_KEY (الاسم القديم) كاحتياطي لو موجود.
 *
 * التدوير Round-Robin: كل نداء بيبدأ من المفتاح اللي بعده — فالحمل
 * بيتوزّع بالتساوي على كل المفاتيح. ولو مفتاح فشل (401/402/429 —
 * رصيد خلص أو حد معدل) بننتقل تلقائيًا لللي بعده قبل ما نقعّد على Groq.
 */

const ELEVEN_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
/** حالات المفتاح اللي من غير فايدة منها — ندوّر لللي بعده. */
const KEY_EXHAUSTED = new Set([401, 402, 429]);

/** كل المفاتيح المتاحة — بدون تكرار. */
export function elevenKeys(): string[] {
  const keys: string[] = [];
  for (let i = 1; i <= 9; i++) {
    const key = process.env[`ELEVEN_LABS${i}`]?.trim();
    if (key) keys.push(key);
  }
  const legacy = process.env.ELEVENLABS_API_KEY?.trim();
  if (legacy) keys.push(legacy);
  return [...new Set(keys)];
}

/** مؤشر التدوير — على مستوى الموديول فبيكمل بين الطلبات. */
let rotationCursor = 0;

/** مفاتيح ماتت نهائيًا (401 — مرفوضة) — ما نضيعش عليها نداء في كل طلب. */
const deadKeys = new Set<string>();

/** قائمة محاولات مرتّبة من المفتاح التالي — Round-Robin (المفاتيح الميتة مستبعدة). */
export function elevenKeyAttempts(): string[] {
  const keys = elevenKeys().filter((k) => !deadKeys.has(k));
  if (keys.length <= 1) return keys;
  const start = rotationCursor++ % keys.length;
  return [...keys.slice(start), ...keys.slice(0, start)];
}

export type ElevenTTSResult =
  | { ok: true; res: Response; keyIndex: number }
  | { ok: false; status: number; keyIndex: number };

/**
 * نداء TTS على ElevenLabs بتدوير المفاتيح.
 * 429 (حد الدقيقة) بيتعاد مرة على نفس المفتاح قبل التدوير —
 * بتنقذ أغلب الحالات من النزول للـ fallback.
 */
export async function postElevenTTS(
  voiceId: string,
  body: unknown
): Promise<ElevenTTSResult> {
  const attempts = elevenKeyAttempts();
  let lastStatus = 0;
  let lastIndex = -1;

  for (let i = 0; i < attempts.length; i++) {
    const call = () =>
      fetch(`${ELEVEN_TTS_URL}/${voiceId}`, {
        method: "POST",
        headers: {
          "xi-api-key": attempts[i],
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25_000),
      });

    const res = await call();
    if (res.ok) return { ok: true, res, keyIndex: i };
    lastStatus = res.status;
    lastIndex = i;

    // 401 = المفتاح مرفوض نهائيًا — ما نضيعش عليه نداء في الطلبات الجاية.
    if (res.status === 401) deadKeys.add(attempts[i]);

    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      const retry = await call();
      if (retry.ok) return { ok: true, res: retry, keyIndex: i };
      lastStatus = retry.status;
    }

    if (!KEY_EXHAUSTED.has(lastStatus)) break;
    console.warn(
      `[tts] elevenlabs key#${i + 1}/${attempts.length} فشل (${lastStatus}) — تدوير للمفتاح التالي`
    );
  }
  return { ok: false, status: lastStatus, keyIndex: lastIndex };
}
