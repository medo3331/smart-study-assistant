"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- TODO: proper typing requires architecture change, tracked separately */
import React, { useState } from "react";
import { studyTutorAgent } from "@/lib/ai/agents/study-tutor";
import { mapChatError } from "@/lib/chat-errors";

export interface StudyTutorWidgetProps {
  userRole?: string;
  field?: string;
  subject?: string;
  studentLevel?: string;
  currentLesson?: string;
  progress?: string;
  language?: string;
  onResult?: (r: any) => void;
}

export function StudyTutorWidget(props: StudyTutorWidgetProps) {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);

  const handleAsk = async () => {
    if (!input.trim()) return;
    setLoading(true);
    try {
      const ctx = {
        role: props.userRole ?? "student",
        language: props.language ?? "ar",
        educationLevel: props.studentLevel,
        preferences: {
          subject: props.subject ?? "unknown",
          field: props.field ?? props.subject ?? "unknown",
          currentLesson: props.currentLesson ?? "current",
          progress: props.progress ?? "unknown",
          learningStyle: "mixed",
        },
      };
      // Execute through AgentRouter / AiRouter via /api/ai/route (tutor task with NVIDIA primary)
      const runAgent = async (opts: any): Promise<any> => {
        const res = await fetch("/api/ai", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            task: "tutor",
            messages: [
              { role: "system", content: `Agent study_tutor (${props.userRole ?? "student"}, language=${props.language ?? "ar"}). Mode: study.` },
              { role: "user", content: input },
            ],
            options: { agent: "study_tutor", mode: "study", ...opts?.options },
          }),
        });
        if (!res.ok) {
          // 🔎 السبب الحقيقي من السيرفر (نقص كريدتس / حد مؤقت / موديل) — لا ترجمة إلى «اشترك».
          const errData = await res.json().catch(() => null);
          const info = mapChatError(res.status, errData);
          throw new Error(info.message);
        }
        const d = await res.json();
        if (!d.success) throw new Error(d.error?.message || "AI route failed");
        const data = d.data ?? d;
        return {
          ok: true,
          agent: "study_tutor",
          provider: data.provider || "router",
          model: data.model || "unknown",
          content: data.content || data.result || String(data),
          retryable: false,
        };
      };
      const r = await studyTutorAgent({ prompt: input, context: ctx }, runAgent);
      setResult(r);
      props.onResult?.(r);
    } catch (e: any) {
      setResult({ ok: false, agent: "study_tutor", code: "WIDGET_ERROR", message: e?.message ?? String(e) });
    } finally {
      setLoading(false);
    }
  };

  const isAr = (props.language ?? "ar").startsWith("ar");

  return (
    <div className="p-4 rounded-xl border border-rule bg-paper-2" dir={isAr ? "rtl" : "ltr"}>
      <h3 className="font-display font-bold text-ink text-base mb-3">{isAr ? "المساعد الشخصي — الدرس" : "Study Tutor — Lesson"}</h3>
      <div className="flex gap-2 mb-3">
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && handleAsk()}
          placeholder={isAr ? "اشرح لي الجزء ده / اختبرني / مش فاهم النقطة دي" : "Explain this / Test me / I don\\'t get this point"}
          className="flex-1 rounded-md px-3 py-2 text-sm bg-paper border border-rule text-ink placeholder:text-ink-soft focus:outline-none focus:border-[var(--accent)]/60 transition-colors"
        />
        <button onClick={handleAsk} disabled={loading} className="rounded-md px-4 py-2 text-sm font-bold bg-[var(--accent)] text-[var(--on-marker)] hover:brightness-110 disabled:opacity-50 transition">
          {loading ? (isAr ? "جارٍ..." : "...") : (isAr ? "اسأل" : "Ask")}
        </button>
      </div>
      {result && (
        <div className="rounded-lg p-3 bg-paper-3 text-sm leading-relaxed text-ink whitespace-pre-line">{result.ok ? (result.content ?? (isAr ? "تم الرد." : "Answered.")) : (result.message ?? (isAr ? "حدث خطأ — جرب مرة أخرى." : "Error — retry."))}</div>
      )}
    </div>
  );
}