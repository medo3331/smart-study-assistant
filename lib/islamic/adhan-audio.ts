/* ==========================================================================
   الأذان الصوتي — مشغّل singleton على مستوى التطبيق.
   WorshipReminders (على مستوى root layout) بينادي playAdhan() عند دخول
   وقت الصلاة، وزرار الكتم بينادي stopAdhan().
   مصدر الصوت: islamcan.com (mp3 عام، 200 OK) — لو اتشال أو autoplay
   اترفض بنسمح بالفشل بهدوء: التذكير النصي يفضّل شغال.
   ========================================================================== */

const ADHAN_URL = "https://www.islamcan.com/audio/adhan/azan1.mp3";

let current: HTMLAudioElement | null = null;

/** تشغيل الأذان — بيوقّف أي تشغيل سابق أولًا. بيرجع العنصر لو اتنشأ. */
export function playAdhan(): HTMLAudioElement | null {
  stopAdhan();
  try {
    const audio = new Audio(ADHAN_URL);
    audio.preload = "auto";
    // سياسات autoplay: لو المستخدم متفاعلش مع الصفحة، play() بترفض —
    // منسمح بالفشل بهدوء والتنبيه النصي (toast/إشعار) يكمّل دوره.
    void audio.play().catch(() => {});
    audio.onended = () => {
      if (current === audio) current = null;
    };
    current = audio;
    return audio;
  } catch {
    return null;
  }
}

/** إيقاف الأذان فورًا (زرار الإيقاف/الكتم أو تنقّل). */
export function stopAdhan(): void {
  if (!current) return;
  try {
    current.pause();
    current.currentTime = 0;
  } catch {
    /* عنصر اتشال من الـ DOM — تجاهل */
  }
  current = null;
}
