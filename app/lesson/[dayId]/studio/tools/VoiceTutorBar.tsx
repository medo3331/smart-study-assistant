"use client";

import React, { useEffect, useRef, useState } from "react";
import { useVoice } from "@/lib/voice/useVoice";
import { useLessonStudio } from "../LessonStudioProvider";

/* ═══ 🎙️ Voice Tutor (P2) — Web Speech API الأصلي، بدون خدمة خارجية أو مفتاح ═══
   الميكروفون: SpeechRecognition (بديل webkit) — الكلام يتحول نص نهائي ⇒ يتبعت
   للـ Tutor بنفس قناة externalPrompt (مثل «اسأل عن ده» — بدون تعديل سيرفر).
   السماعة: قراءة الرد/الشرح عبر useVoice الموجود (TTS السيرفر + fallback المتصفح).
   لو المتصفح مش مدعوم (مثل Safari القديم) ⇒ الميكروفون مخفي + رسالة قصيرة. */

/** أصغر شكل نحتاجه من SpeechRecognition — الأنواع الرسمية مش متوفرة في كل lib. */
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => SpeechRecognitionLike) | undefined;
  return ctor ?? null;
}

export default function VoiceTutorBar() {
  const { explanationSnapshot, askTutorAbout } = useLessonStudio();
  const voice = useVoice();
  // كشف الدعم مرة واحدة (lazy init) — SSR-آمن.
  const [micSupported] = useState(() => getRecognitionCtor() !== null);
  const [listening, setListening] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTextRef = useRef("");

  const stopListening = React.useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
  }, []);

  // تنظيف عند الرحيل: الميكروفون والقراءة يقفوا (cleanup فقط).
  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, []);

  const startListening = () => {
    const Ctor = getRecognitionCtor();
    if (!Ctor || listening) return;
    setError(null);
    setDraft("");
    finalTextRef.current = "";
    try {
      const recognition = new Ctor();
      recognition.lang = "ar-EG";
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? "";
          if (result.isFinal) finalTextRef.current += text;
          else interim += text;
        }
        setDraft(interim);
      };
      recognition.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setError("الصلاحية مرفوضة — اسمح بالمايكروفون من إعدادات المتصفح.");
        } else if (event.error !== "aborted" && event.error !== "no-speech") {
          setError("المايكروفون ما اشتغلش — جرّب تاني.");
        }
      };
      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
        // النص النهائي ⇒ سؤال للـ Tutor (نفس مسار «اسأل عن ده»).
        const finalText = finalTextRef.current.trim();
        finalTextRef.current = "";
        setDraft("");
        if (finalText) askTutorAbout(finalText);
      };
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      setError("المايكروفون ما اشتغلش — جرّب تاني.");
      setListening(false);
    }
  };

  const toggleSpeaker = () => {
    const text = explanationSnapshot?.trim();
    if (!text) return;
    if (voice.speaking) voice.stop();
    else void voice.speak(text, 1);
  };

  const hasSnapshot = Boolean(explanationSnapshot?.trim());

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-[var(--border)] bg-[var(--card-secondary)] shrink-0">
      {micSupported ? (
        <button
          onClick={() => (listening ? stopListening() : startListening())}
          aria-pressed={listening}
          className={`btn text-[11px] px-2.5 py-1.5 ${listening ? "btn-marker" : "btn-quiet"}`}
          title={listening ? "إيقاف التسجيل — السؤال هيتبعت للـ Tutor" : "اتكلم وسؤالك هيتبعت للـ Tutor"}
        >
          {listening ? "🔴 بيسمع… اضغط للإرسال" : "🎤 اسأل بصوتك"}
        </button>
      ) : (
        <span className="tag tag-quiet" title="المتصفح ده مش مدعوم للتعرف على الكلام (Web Speech API)">
          🎤 الإدخال الصوتي غير مدعوم في المتصفح ده
        </span>
      )}
      {listening && draft && <span className="text-[11px] text-ink-soft truncate max-w-[16rem]">{draft}</span>}
      <button
        onClick={toggleSpeaker}
        disabled={!hasSnapshot}
        aria-pressed={voice.speaking}
        className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
        title={hasSnapshot ? "قراءة الشرح الحالي بصوت عالي" : "مفيش شرح معروض للقراءة"}
      >
        {voice.speaking ? "⏹️ إيقاف القراءة" : "🔊 اقرا الشرح"}
      </button>
      {error && <span className="text-[11px] text-redpen">{error}</span>}
    </div>
  );
}
