"use client";

// components/MagicPersonaPicker.tsx
//
// 🎭 اختيار طباع ماجيك وصوته — مكوّن واحد مشترك:
//    - صفحة الإعدادات (/dashboard/settings) كقسم كامل
//    - فقاعة ماجيك العائمة (زر ⚙️ — نسخة compact)
// الاختيار بيتحفظ في profiles عبر /api/magic/persona — بيمشي مع الطالب
// على أي جهاز، والشات كله بيغير نبرته تلقائيًا.

import { useEffect, useRef, useState } from "react";
import { useTtsConfirm } from "@/hooks/useTtsConfirm";
import {
  MAGIC_STYLES,
  MAGIC_VOICES,
  magicVoiceElevenId,
  normalizeMagicStyleId,
  type MagicStyleId,
} from "@/lib/magic/magic-styles";

interface MagicPersonaPickerProps {
  /** نسخة مصغرة للفقاعة العائمة */
  compact?: boolean;
  /** اختيار جاي من الأب (عشان مش نيجيبه مرتين) */
  initialStyle?: MagicStyleId;
  initialVoice?: string | null;
  /** بيندعى بعد كل حفظ ناجح — عشان الهيدر/الترحيب يتحديثوا فورًا */
  onSaved?: (style: MagicStyleId, voice: string | null) => void;
}

/** 🚻 جنس الطالب — بيظبط صيغ الترحيب («نورت/نورتي»). */
type StudentGender = "male" | "female" | null;

export default function MagicPersonaPicker({
  compact = false,
  initialStyle,
  initialVoice,
  onSaved,
}: MagicPersonaPickerProps) {
  const [style, setStyle] = useState<MagicStyleId>(initialStyle ?? "magic");
  const [voice, setVoice] = useState<string | null>(initialVoice ?? null);
  const [gender, setGender] = useState<StudentGender>(null);
  const [loaded, setLoaded] = useState(initialStyle !== undefined);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const sampleRef = useRef<HTMLAudioElement | null>(null);

  // لو الأب مبعتش اختيار جاهز، نجيبه من السيرفر مرة واحدة
  useEffect(() => {
    if (loaded) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/magic/persona");
        const data = await res.json();
        if (alive && data?.ok) {
          setStyle(normalizeMagicStyleId(data.style));
          setVoice(magicVoiceElevenId(data.voice) ? (data.voice as string) : null);
          setGender(data.gender === "male" || data.gender === "female" ? data.gender : null);
        }
      } catch { /* الافتراضي */ } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => { alive = false; };
  }, [loaded]);

  const save = (patch: { style?: MagicStyleId; voice?: string; gender?: StudentGender }) => {
    const nextStyle = patch.style ?? style;
    const nextVoice = patch.voice !== undefined ? patch.voice || null : voice;
    const nextGender = patch.gender !== undefined ? patch.gender : gender;
    setStyle(nextStyle);
    setVoice(nextVoice);
    setGender(nextGender);
    onSaved?.(nextStyle, nextVoice);
    void fetch("/api/magic/persona", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => undefined);
  };

  const playSampleInner = async (voiceId: string) => {
    sampleRef.current?.pause();
    setPlayingId(voiceId);
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `أهلاً بيك! أنا ${MAGIC_STYLES[style].name}، وده صوتي. عايز أساعدك تذاكر بقى؟`,
          voiceId,
        }),
      });
      if (!res.ok) return;
      const ct = res.headers.get("content-type") || "";
      let blob: Blob;
      if (ct.includes("application/json")) {
        const data = (await res.json()) as { segments?: string[] };
        const seg = data.segments?.[0] ?? "";
        blob = new Blob([Uint8Array.from(atob(seg), (c) => c.charCodeAt(0))], { type: "audio/wav" });
      } else {
        blob = await res.blob();
      }
      const audio = new Audio(URL.createObjectURL(blob));
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      sampleRef.current = audio;
      void audio.play().catch(() => setPlayingId(null));
    } catch {
      setPlayingId(null);
    }
  };

  /* 🔊 معاينة الصوت بتعدّي على تأكيد التكلفة لو النص طلع طويل */
  const { request: requestTts, confirmElement: ttsConfirmElement } = useTtsConfirm();
  const playSample = (voiceId: string) => {
    const sampleText = `أهلاً بيك! أنا ${MAGIC_STYLES[style].name}، وده صوتي. عايز أساعدك تذاكر بقى؟`;
    requestTts(sampleText, () => playSampleInner(voiceId));
  };

  return (
    <div>
      {ttsConfirmElement}
      <p className={`${compact ? "text-[11px]" : "text-sm"} font-black text-ink`}>
        🎭 طباع ماجيك — مين اللي بيساعدك؟
      </p>
      <div className={`mt-2 grid gap-1.5 ${compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"}`}>
        {Object.values(MAGIC_STYLES).map((s) => {
          const selected = style === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => save({ style: s.id })}
              aria-pressed={selected}
              className={`rounded-xl border p-2 text-start transition ${
                selected
                  ? "border-transparent text-[var(--on-accent)] shadow"
                  : "border-rule bg-paper text-ink hover:border-[var(--accent)]/40"
              }`}
              style={
                selected
                  ? { background: `linear-gradient(135deg, ${s.colors[0]}, ${s.colors[1]})` }
                  : undefined
              }
            >
              <span className={`${compact ? "text-xs" : "text-sm"} font-black`}>
                {s.emoji} {s.name}
              </span>
              <p className={`mt-0.5 text-[9px] leading-snug ${selected ? "text-[var(--on-accent)]/85" : "text-ink-soft"}`}>
                {s.tagline}
              </p>
            </button>
          );
        })}
      </div>

      <p className={`mt-3 ${compact ? "text-[11px]" : "text-sm"} font-black text-ink`}>🚻 عشان يتكلم معاك صح — إنت؟</p>
      <div className={`mt-1 flex gap-1.5`}>
        {([
          { id: "male" as const, label: "ولد 👦" },
          { id: "female" as const, label: "بنت 👧" },
          { id: null, label: "مش محدد" },
        ]).map((opt) => {
          const selected = gender === opt.id;
          return (
            <button
              key={opt.label}
              type="button"
              onClick={() => save({ gender: opt.id })}
              aria-pressed={selected}
              className={`rounded-lg border px-2 py-1 ${compact ? "text-[10px]" : "text-xs"} font-bold transition ${
                selected
                  ? "border-[var(--accent)] bg-[var(--panel-tint)] text-ink"
                  : "border-rule bg-paper text-ink-soft hover:text-ink"
              }`}
            >
              {opt.label}
              {selected && <span className="ms-1 text-[var(--accent)]">✓</span>}
            </button>
          );
        })}
      </div>
      <p className={`mt-1 ${compact ? "text-[9px]" : "text-[11px]"} leading-snug text-ink-soft`}>
        بيظبط صيغ الكلام («نورت / نورتي») — وبيتحفظ على حسابك.
      </p>

      <p className={`mt-3 ${compact ? "text-[11px]" : "text-sm"} font-black text-ink`}>🗣️ صوته</p>      <div className={`mt-1 ${compact ? "space-y-1" : "grid grid-cols-1 gap-1 sm:grid-cols-2"}`}>
        {MAGIC_VOICES.map((v) => {
          const selected = voice === v.id;
          return (
            <div key={v.id} className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => save({ voice: v.id })}
                aria-pressed={selected}
                className={`flex-1 rounded-lg border px-2 py-1 text-start ${
                  compact ? "text-[10px]" : "text-xs"
                } font-bold transition ${
                  selected
                    ? "border-[var(--accent)] bg-[var(--panel-tint)] text-ink"
                    : "border-rule bg-paper text-ink-soft hover:text-ink"
                }`}
              >
                {v.label} <span className="font-normal">— {v.desc}</span>
                {selected && <span className="ms-1 text-[var(--accent)]">✓</span>}
              </button>
              <button
                type="button"
                onClick={() => void playSample(v.id)}
                className={`grid ${compact ? "h-6 w-6" : "h-7 w-7"} shrink-0 place-items-center rounded-full border border-rule bg-paper text-[10px] text-ink-soft transition hover:text-ink`}
                aria-label={`اسمع عينة صوت ${v.label}`}
              >
                {playingId === v.id ? "⏸" : "🔊"}
              </button>
            </div>
          );
        })}
      </div>
      <p className={`mt-1 ${compact ? "text-[9px]" : "text-[11px]"} leading-snug text-ink-soft`}>
        لو مختارش صوت بنفسك، كل طباع ليها صوتها المناسب تلقائيًا. بيتحفظ على حسابك فيمشي معاك على أي جهاز.
      </p>
    </div>
  );
}
