/**
 * عميل صوت السبورة — جلب روابط الفصول وقياس مددها الفعلية.
 *
 * المدة الفعلية بيتقاس **في المتصفح** من ملف الصوت نفسه (loadedmetadata)
 * — السيرفر مش محتاج يفك MP3/WAV، والـ timeline بيبني بالمدد الحقيقية.
 */

export type ChapterAudioInfo = { url: string; format: string };

/** توليد/جلب صوت فصل — null على أي فشل (الكلاينت يكمل صامت). */
export async function ensureChapterAudio(
  dayId: string,
  chapterIndex: number
): Promise<ChapterAudioInfo | null> {
  try {
    const res = await fetch("/api/lesson/whiteboard/audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dayId, chapterIndex }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: unknown; audio?: { format?: unknown } };
    if (typeof data.url !== "string" || !data.url.startsWith("http")) return null;
    return {
      url: data.url,
      format: typeof data.audio?.format === "string" ? data.audio.format : "mp3",
    };
  } catch {
    return null;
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
