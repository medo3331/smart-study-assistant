"use client";

// C27 — تحدي اليوم بالـ AI: سؤال مناهج جديد كل يوم، 3 محاولات، +30 XP
// لو الـ AI مش متاح السيرفر بيرجع سؤال من البنك الاحتياطي — الكارت عمره ما يختفي.

import { useState, useEffect, useCallback } from "react";
import { Brain, CheckCircle2, Loader2 } from "lucide-react";

type ChallengeData = {
  challenge: { subject: string; question: string; hint: string };
  solved: boolean;
  attempts_left: number;
  xp_reward: number;
};

export function DailyAIChallenge() {
  const [data, setData] = useState<ChallengeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/daily-challenge");
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success) setData(d as ChallengeData);
      else setMsg(d?.error ?? "التحدي مش متاح حاليًا.");
    } catch {
      setMsg("مشكلة شبكة — حاول لاحقًا.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async () => {
    if (!answer.trim() || busy) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/daily-challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success && d.correct) {
        setData((prev) => (prev ? { ...prev, solved: true } : prev));
        setMsg(`صحيح! 🎉 +${d.xp_awarded ?? 30} XP`);
        setAnswer("");
      } else if (res.ok && d?.success) {
        setMsg(`إجابة غير دقيقة — باقي ${d.attempts_left} محاولة.`);
        setAnswer("");
      } else {
        setMsg(d?.error ?? "تعذّر التحقق — حاول تاني.");
      }
    } catch {
      setMsg("مشكلة شبكة — حاول تاني.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <section className="rounded-[24px] border backdrop-blur-xl p-5" style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 30px var(--shade)" }} aria-label="تحدي اليوم — جارٍ التحميل">
        <div className="flex items-center gap-2 text-xs" style={{ color: "var(--muted)" }}>
          <Loader2 size={14} className="animate-spin" aria-hidden /> <span>بيجهّز سؤال النهاردة…</span>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="rounded-[24px] border backdrop-blur-xl p-5" style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 30px var(--shade)" }} aria-label="تحدي اليوم — غير متوفر">
        <h3 className="font-bold" style={{ color: "var(--text)" }}>🧠 تحدي اليوم</h3>
        <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>{msg || "التحدي غير متوفر الآن — حاول لاحقًا."}</p>
      </section>
    );
  }

  return (
    <section
      aria-label={data.solved ? "تحدي اليوم — مكتمل" : "تحدي اليوم بالذكاء الاصطناعي"}
      className="relative overflow-hidden rounded-[24px] border backdrop-blur-xl p-5 sm:p-6"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 30px var(--shade)" }}
    >
      <div aria-hidden className="absolute inset-x-0 top-0 h-px" style={{ background: "linear-gradient(to left, transparent, var(--accent), transparent)", opacity: 0.6 }} />
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="font-bold text-base flex items-center gap-1.5" style={{ color: "var(--text)" }} dir="rtl">
          <Brain size={18} aria-hidden /> 🧠 تحدي اليوم
        </h3>
        <span className="rounded-full px-2.5 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "var(--accent-highlight)" }} aria-label="مكافأة التحدي">
          +٣٠ XP
        </span>
      </div>

      <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
        سؤال AI من مادة <strong style={{ color: "var(--accent-highlight)" }}>{data.challenge.subject}</strong> — 3 محاولات
      </p>

      {!data.solved ? (
        <>
          <div className="rounded-xl px-3 py-3 mb-3" style={{ backgroundColor: "var(--card-secondary)", border: "1px solid var(--rule)" }}>
            <p className="font-semibold text-sm leading-7 mb-1" style={{ color: "var(--text)" }}>{data.challenge.question}</p>
            {data.challenge.hint ? <p className="text-xs" style={{ color: "var(--muted)" }}>💡 {data.challenge.hint}</p> : null}
          </div>
          <div className="flex flex-col sm:flex-row gap-2 items-stretch">
            <input
              type="text"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
              placeholder="أجب هنا…"
              aria-label="إجابة تحدي اليوم"
              className="flex-1 rounded-xl px-3 py-2.5 text-sm outline-none focus:outline-2 focus:outline-offset-2"
              style={{ backgroundColor: "var(--card-secondary)", border: "1px solid var(--rule)", color: "var(--text)", outlineColor: "var(--accent)" }}
            />
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !answer.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors hover:brightness-110 disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)", color: "var(--on-marker)" }}
              aria-label="تحقق من الإجابة"
            >
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Brain size={16} aria-hidden />} تحقق
            </button>
          </div>
        </>
      ) : (
        <div className="rounded-xl px-3 py-3 flex items-center gap-3" style={{ backgroundColor: "color-mix(in srgb, var(--success) 10%, transparent)", border: "1px solid var(--success)" }} aria-label="التحدي مكتمل">
          <CheckCircle2 size={22} style={{ color: "var(--success-ink)" }} aria-hidden />
          <div>
            <p className="font-semibold text-sm" style={{ color: "var(--success-ink)" }}>حليت تحدي النهاردة — ممتاز! 💙</p>
            <p className="text-xs" style={{ color: "var(--muted)" }}>استنى سؤال جديد بُكرة</p>
          </div>
        </div>
      )}

      {msg && !data.solved ? (
        <p className="mt-2 text-xs" style={{ color: msg.includes("صحيح") || msg.includes("🎉") ? "var(--success-ink)" : "var(--warning-ink)" }} aria-live="polite">{msg}</p>
      ) : null}
    </section>
  );
}
