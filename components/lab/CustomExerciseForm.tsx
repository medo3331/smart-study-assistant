"use client";

import { useState, type FormEvent } from "react";
import type { ClientSafeLabExercise } from "@/lib/lab/exercises";

const LANGUAGES = [
  { value: "python", label: "Python" },
  { value: "javascript", label: "JavaScript" },
  { value: "java", label: "Java" },
  { value: "cpp", label: "C++" },
  { value: "c", label: "C" },
] as const;

export function CustomExerciseForm({
  onCreated,
}: {
  onCreated: (exercise: ClientSafeLabExercise) => void;
}) {
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState<string>("python");
  const [difficulty, setDifficulty] = useState("1");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading || topic.trim().length < 3) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/lab/exercises/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, language, difficulty: Number(difficulty) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.message || data?.error || "تعذّر توليد التمرين — جرب تاني.");
        return;
      }
      if (data?.exercise) onCreated(data.exercise as ClientSafeLabExercise);
    } catch {
      setError("تعذّر الاتصال بالمختبر — جرب تاني.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="rounded-xl border p-4 space-y-3"
      style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
      dir="rtl"
    >
      <div>
        <p className="m-0 text-sm font-bold" style={{ color: "var(--text)" }}>
          ＋ موضوع جديد بالـAI
        </p>
        <p className="m-0 mt-1 text-xs leading-5" style={{ color: "var(--muted)" }}>
          اكتب اسم الموضوع واللغة، وهنولّد لك تمرين مع اختبارات وتلميحات ونحفظه لحسابك.
        </p>
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-bold" style={{ color: "var(--text)" }}>اسم الموضوع</span>
        <input
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          minLength={3}
          maxLength={100}
          required
          placeholder="مثال: الدوال أو قائمة الأرقام"
          className="w-full rounded-lg border px-3 py-2 text-sm"
          style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
        />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1">
          <span className="text-xs font-bold" style={{ color: "var(--text)" }}>اللغة</span>
          <select
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
            className="w-full rounded-lg border px-2 py-2 text-sm"
            style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
          >
            {LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold" style={{ color: "var(--text)" }}>الصعوبة</span>
          <select
            value={difficulty}
            onChange={(event) => setDifficulty(event.target.value)}
            className="w-full rounded-lg border px-2 py-2 text-sm"
            style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
          >
            {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>مستوى {value}</option>)}
          </select>
        </label>
      </div>

      {error && <p className="m-0 text-xs text-rose-600" role="alert">⚠️ {error}</p>}

      <button
        type="submit"
        disabled={loading || topic.trim().length < 3}
        className="rounded-full px-4 py-2 text-xs font-black disabled:opacity-50"
        style={{ background: "var(--accent)", color: "var(--on-accent)" }}
      >
        {loading ? "⏳ جاري توليد التمرين..." : "✨ ولّد التمرين"}
      </button>
      <p className="m-0 text-[11px]" style={{ color: "var(--muted)" }}>
        التوليد بيستهلك 2 كريدت، ولو الموضوع اتولد من قبل هيرجع نفس التمرين بدون خصم.
      </p>
    </form>
  );
}
