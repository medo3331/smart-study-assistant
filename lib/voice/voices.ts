/**
 * 🎙️ أصوات ElevenLabs — دعم **أكتر من صوت مصري** مع التدوير.
 *
 * الإعداد:
 *   ELEVENLABS_TTS_VOICE_ID=oOge1k8044i7H9hCreX6          (صوت واحد)
 *   ELEVENLABS_TTS_VOICE_IDS=voiceA,voiceB,voiceC          (أكتر من صوت — بيتمدوا)
 *
 * التدوير بيقسم الفصول/النداءات على الأصوات بالتساوي، فالشروح متبقاش
 * بصوت واحد طول الوقت. لو مفيش أي صوت متظبط ⇒ بيرجع null والراوت
 * بيطلع لوج تحذير ويستخدم الصوت الافتراضي.
 */

let voiceCursor = 0;

/** كل الأصوات المتظبطة — ELEVENLABS_TTS_VOICE_IDS الأول (مفصولة بفواصل)،
 *  وبعدين الاسم المفرد كاحتياطي. */
export function elevenVoiceIds(): string[] {
  const list = (process.env.ELEVENLABS_TTS_VOICE_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const single = process.env.ELEVENLABS_TTS_VOICE_ID?.trim();
  if (single && !list.includes(single)) list.push(single);
  return [...new Set(list)];
}

/** الصوت التالي في التدوير — null لو مفيش صوت متظبط. */
export function nextElevenVoiceId(): string | null {
  const ids = elevenVoiceIds();
  if (ids.length === 0) return null;
  const id = ids[voiceCursor % ids.length];
  voiceCursor += 1;
  return id;
}
