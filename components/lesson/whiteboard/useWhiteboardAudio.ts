/**
 * عميل صوت السبورة — جلب روابط الفصول وقياس مددها الفعلية.
 *
 * المدة الفعلية بيتقاس **في المتصفح** من ملف الصوت نفسه (loadedmetadata)
 * — السيرفر مش محتاج يفك MP3/WAV، والـ timeline بيبني بالمدد الحقيقية.
 */

export type ChapterAudioInfo = { url: string; format: string };
export type ChapterAudioResult =
  | { ok: true; url: string; format: string; cost: number; provider: string }
  | { ok: false; error: string };

/** قراءة رسالة الخطأ من رد السيرفر ({ error: { message, code } }). */
async function serverErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { message?: unknown } };
    const message = data.error?.message;
    if (typeof message === "string" && message.trim()) return message;
  } catch {
    /* رد غير JSON — نرجع الرسالة الافتراضية */
  }
  return fallback;
}

/** توليد/جلب صوت فصل — بيرجع سبب الفشل صريحًا عشان الكلاينت يعرضه. */
export async function ensureChapterAudio(
  dayId: string,
  chapterIndex: number
): Promise<ChapterAudioResult> {
  try {
    const res = await fetch("/api/lesson/whiteboard/audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dayId, chapterIndex }),
    });
    if (!res.ok) {
      return { ok: false, error: await serverErrorMessage(res, "تعذر توليد صوت الفصل.") };
    }
    const data = (await res.json()) as { url?: unknown; cost?: unknown; provider?: unknown; audio?: { format?: unknown } };
    if (typeof data.url !== "string" || !data.url.startsWith("http")) {
      return { ok: false, error: "رابط الصوت غير صالح." };
    }
    return {
      ok: true,
      url: data.url,
      format: typeof data.audio?.format === "string" ? data.audio.format : "mp3",
      cost: typeof data.cost === "number" ? data.cost : 0,
      provider: typeof data.provider === "string" ? data.provider : "cached",
    };
  } catch {
    return { ok: false, error: "تعذر الاتصال بالسيرفر." };
  }
}

/** قياس مدة ملف صوتي من الـ metadata — null على الفشل/التخمة. */
export function measureAudioDuration(url: string, timeoutMs = 15_000): Promise<number | null> {
  return new Promise((resolve) => {
    const el = new Audio();
    let settled = false;
    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute("src");
      resolve(value);
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const d = el.duration;
      done(Number.isFinite(d) && d > 0.2 ? d : null);
    };
    el.onerror = () => done(null);
    window.setTimeout(() => done(null), timeoutMs);
    el.src = url;
  });
}
