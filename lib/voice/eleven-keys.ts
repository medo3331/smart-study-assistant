/**
 * مفاتيح ElevenLabs المتعددة — توزيع الحمل حتى ما ينخلصش رصيد مفتاح واحد.
 *
 * الأسماء المدعومة (بالترتيب): ELEVEN_LABS1 … ELEVEN_LABS9 للسبورة وTTS،
 * وELEVENLABS_API_KEY مخصص للتحويل الصوتي؛ بيستخدم هنا كاحتياطي
 * فقط لو مفيش أي مفتاح مرقّم للسبورة.
 *
 * التدوير Round-Robin: كل نداء بيبدأ من المفتاح اللي بعده — فالحمل
 * بيتوزّع بالتساوي على كل المفاتيح. ولو مفتاح فشل (401/402/429 —
 * رصيد خلص أو حد معدل) بننتقل تلقائيًا لللي بعده قبل ما نقعّد على Groq.
 */

const ELEVEN_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
/** حالات المفتاح اللي من غير فايدة منها — ندوّر لللي بعده. */
const KEY_EXHAUSTED = new Set([400, 401, 402, 429]);

/** كل المفاتيح المتاحة — بدون تكرار. */
export function elevenKeys(): string[] {
  const keys: string[] = [];
  for (let i = 1; i <= 9; i++) {
    const key = process.env[`ELEVEN_LABS${i}`]?.trim();
    if (key) keys.push(key);
  }
  // مفتاح التحويل الصوتي مش لازم يدخل على تدوير TTS لو فيه مفاتيح
  // مرقّمة مخصصة للسبورة. لو مفيش مرقّمة، نفضل الاحتياطي القديم
  // عشان الحسابات اللي لسه بتستخدمه تكمل شغال.
  if (keys.length > 0) return [...new Set(keys)];
  const legacy = process.env.ELEVENLABS_API_KEY?.trim();
  return legacy ? [legacy] : [];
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
  | { ok: false; status: number; keyIndex: number; error?: string };

/** رسالة مزوّد مقروءة للـ logs فقط — بدون أي مفتاح أو بيانات حساسة. */
async function responseError(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const data = JSON.parse(raw) as { detail?: unknown; error?: unknown };
    const detail = data.detail ?? data.error;
    if (typeof detail === "string") return detail.slice(0, 300);
    if (detail && typeof detail === "object") {
      const item = detail as { code?: unknown; message?: unknown };
      const code = typeof item.code === "string" ? item.code : "";
      const message = typeof item.message === "string" ? item.message : "";
      return `${code}${code && message ? ": " : ""}${message}`.trim().slice(0, 300) || raw.slice(0, 300);
    }
  } catch {
    // الرد مش JSON — نرجّع النص المختصر.
  }
  return raw.replace(/sk_[A-Za-z0-9_-]{8,}/g, "[REDACTED]").slice(0, 300);
}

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
  let lastError = "";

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
    lastError = await responseError(res);

    // 401 = المفتاح مرفوض نهائيًا — ما نضيعش عليه نداء في الطلبات الجاية.
    if (res.status === 401) deadKeys.add(attempts[i]);

    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      const retry = await call();
      if (retry.ok) return { ok: true, res: retry, keyIndex: i };
      lastStatus = retry.status;
      lastError = await responseError(retry);
    }

    if (!KEY_EXHAUSTED.has(lastStatus)) break;
    console.warn(
      `[tts] elevenlabs key#${i + 1}/${attempts.length} فشل (${lastStatus})${lastError ? ` — ${lastError}` : ""} — تدوير للمفتاح التالي`
    );
  }
  return { ok: false, status: lastStatus, keyIndex: lastIndex, error: lastError };
}
