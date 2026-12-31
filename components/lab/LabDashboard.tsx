"use client";

// components/lab/LabDashboard.tsx
//
// صفحة /lab المستقلة — كل تمارين مختبر الكود في مكان واحد:
//   - قائمة تمارين من /api/lab/exercises (client-safe: بلا test_cases/hints).
//   - فلاتر لغة/صعوبة/بحث (نفس allowlists اللي في lib/lab/exercises).
//   - اختيار تمرين يفتح LabPanel الحالي (محرر + تشغيل + نتائج + تلميحات).
//   - زائر (401) ⇒ حالة تسجيل دخول لطيفة برابط رجوع لـ /lab.
//   - غياب مزوّد التنفيذ (مثلاً Piston مش مضبوط) ⇒ تنبيه واضح، والزر
//     نفسه بيرجع برسالة السيرفر اللطيفة (EXECUTION_NOT_CONFIGURED).

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { LabPanel } from "@/components/lab/LabPanel";
import { LabPlayground } from "@/components/lab/LabPlayground";
import { CustomExerciseForm } from "@/components/lab/CustomExerciseForm";
import type { ClientSafeLabExercise } from "@/lib/lab/exercises";

type LoadState = "loading" | "ready" | "error";

const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "كل اللغات" },
  { value: "python", label: "Python" },
  { value: "javascript", label: "JavaScript" },
  { value: "java", label: "Java" },
  { value: "cpp", label: "C++" },
  { value: "c", label: "C" },
];

const DIFFICULTY_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "كل المستويات" },
  { value: "1", label: "١ — سهل جدًا" },
  { value: "2", label: "٢ — سهل" },
  { value: "3", label: "٣ — متوسط" },
  { value: "4", label: "٤ — صعب" },
  { value: "5", label: "٥ — صعب جدًا" },
];

function difficultyLabel(n: number | null): string {
  if (!n) return "بدون مستوى";
  return DIFFICULTY_OPTIONS.find((o) => o.value === String(n))?.label ?? `مستوى ${n}`;
}

export function LabDashboard({ executionConfigured }: { executionConfigured: boolean }) {
  const [exercises, setExercises] = useState<ClientSafeLabExercise[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [authRequired, setAuthRequired] = useState(false);
  const [language, setLanguage] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ClientSafeLabExercise | null>(null);
  const [mode, setMode] = useState<"exercises" | "custom" | "playground">("exercises");

  const load = useCallback(async () => {
    setState("loading");
    setAuthRequired(false);
    try {
      const params = new URLSearchParams();
      if (language) params.set("language", language);
      if (difficulty) params.set("difficulty", difficulty);
      if (query) params.set("q", query);
      const qs = params.toString();
      const res = await fetch(`/api/lab/exercises${qs ? `?${qs}` : ""}`, { cache: "no-store" });
      if (res.status === 401) {
        setAuthRequired(true);
        setExercises([]);
        setState("ready");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { exercises?: ClientSafeLabExercise[] };
      setExercises(Array.isArray(data.exercises) ? data.exercises : []);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [language, difficulty, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    setSelected(null);
    setQuery(searchInput.trim());
  };

  const resetFilters = () => {
    setLanguage("");
    setDifficulty("");
    setSearchInput("");
    setQuery("");
    setSelected(null);
  };

  if (authRequired) {
    return (
      <div
        dir="rtl"
        className="mx-auto max-w-3xl rounded-2xl border p-6 text-center space-y-3"
        style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
      >
        <p className="text-lg font-extrabold" style={{ color: "var(--text)" }}>
          🧪 مختبر الكود للمسجلين
        </p>
        <p className="text-sm leading-6" style={{ color: "var(--muted)" }}>
          سجّل دخولك عشان تفتح تمارين المختبر، تشغّل كودك، وتتحفظ نتايجك في إتقانك.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Link
            href="/login?next=/lab"
            className="inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-sm font-black"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
          >
            تسجيل الدخول
          </Link>
          <Link
            href="/programming"
            className="inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-sm font-bold"
            style={{ background: "var(--card-secondary)", border: "1px solid var(--rule)", color: "var(--text)" }}
          >
            أكاديمية البرمجة
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" className="mx-auto max-w-3xl space-y-5 p-4">
      <header className="space-y-1">
        <h1 className="text-xl font-extrabold" style={{ color: "var(--text)" }}>
          🧪 مختبر الكود
        </h1>
        <p className="text-sm leading-6" style={{ color: "var(--muted)" }}>
          اختار تمرين وحلّه، أو افتح <strong>المختبر الحر</strong> واكتب أي كود بأي لغة
          (Python / JavaScript / Java / C++ / C) وشغّله فورًا مع مدخلات ومخرجات.
          التمارين بتتصحح على السيرفر والاختبارات نفسها مش بتوصل للمتصفح.
        </p>
      </header>

      {!executionConfigured && (
        <div
          className="rounded-xl border p-3 text-xs leading-6"
          style={{
            background: "color-mix(in srgb, var(--warning) 10%, var(--card-primary))",
            borderColor: "color-mix(in srgb, var(--warning) 28%, var(--rule))",
            color: "var(--text)",
          }}
          role="status"
        >
          <p className="font-bold">بيئة تنفيذ الكود معطّلة صريحًا على السيرفر.</p>
          <p style={{ color: "var(--muted)" }}>
            المحرر والتمارين شغالين عادي، بس زر «شغّل الكود» هيرجع برسالة لطيفة.
            للحل: شيل{" "}
            <code className="font-mono" dir="ltr">LAB_EXECUTION_PROVIDER=off</code>{" "}
            (أو اضبطه على{" "}
            <code className="font-mono" dir="ltr">paiza</code>{" "}
            — المزوّد الافتراضي الجاهز بدون مفتاح)، أو{" "}
            <code className="font-mono" dir="ltr">piston</code> مع{" "}
            <code className="font-mono" dir="ltr">PISTON_API_URL</code>{" "}
            (أو <code className="font-mono" dir="ltr">mock</code> للتطوير فقط).
          </p>
        </div>
      )}

      <div
        className="grid grid-cols-3 gap-1 rounded-xl border p-1"
        style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
        role="tablist"
        aria-label="أقسام مختبر الكود"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "exercises"}
          onClick={() => setMode("exercises")}
          className="rounded-lg px-3 py-2 text-xs font-bold transition"
          style={
            mode === "exercises"
              ? { background: "var(--accent)", color: "var(--on-accent)" }
              : { background: "transparent", color: "var(--muted)" }
          }
        >
          🎯 تمارين المختبر
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "custom"}
          onClick={() => setMode("custom")}
          className="rounded-lg px-3 py-2 text-xs font-bold transition"
          style={
            mode === "custom"
              ? { background: "var(--accent)", color: "var(--on-accent)" }
              : { background: "transparent", color: "var(--muted)" }
          }
        >
          ＋ موضوع جديد
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "playground"}
          onClick={() => setMode("playground")}
          className="rounded-lg px-3 py-2 text-xs font-bold transition"
          style={
            mode === "playground"
              ? { background: "var(--accent)", color: "var(--on-accent)" }
              : { background: "transparent", color: "var(--muted)" }
          }
        >
          ⌨️ اكتب وشغّل كودك
        </button>
      </div>

      {mode === "custom" ? (
        <CustomExerciseForm
          onCreated={(exercise) => {
            setSelected(exercise);
            setMode("exercises");
          }}
        />
      ) : mode === "playground" ? (
        <LabPlayground executionConfigured={executionConfigured} />
      ) : selected ? (
        <section
          className="rounded-xl border p-4 space-y-3"
          style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="text-xs font-bold underline"
              style={{ color: "var(--muted)" }}
            >
              ← كل التمارين
            </button>
            <Link href="/programming" className="text-xs font-bold underline" style={{ color: "var(--accent)" }}>
              أكاديمية البرمجة
            </Link>
          </div>
          <LabPanel
            key={selected.id}
            exerciseId={selected.id}
            topic={selected.topic ?? undefined}
            language={selected.language ?? undefined}
            title={selected.title}
            starterCode={selected.starterCode ?? undefined}
            brief={selected.brief ?? undefined}
          />
        </section>
      ) : (
        <>
          <form
            onSubmit={submitSearch}
            className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_auto_auto_auto]"
            style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
          >
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="ابحث بعنوان التمرين…"
              aria-label="بحث في التمارين"
              className="min-h-[38px] rounded-lg border px-3 text-sm"
              style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
            />
            <select
              value={language}
              onChange={(e) => {
                setSelected(null);
                setLanguage(e.target.value);
              }}
              aria-label="فلتر اللغة"
              className="min-h-[38px] rounded-lg border px-2 text-sm"
              style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
            >
              {LANGUAGE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <select
              value={difficulty}
              onChange={(e) => {
                setSelected(null);
                setDifficulty(e.target.value);
              }}
              aria-label="فلتر الصعوبة"
              className="min-h-[38px] rounded-lg border px-2 text-sm"
              style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
            >
              {DIFFICULTY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <button
              type="submit"
              className="min-h-[38px] rounded-full px-4 text-xs font-black"
              style={{ background: "var(--accent)", color: "var(--on-accent)" }}
            >
              بحث
            </button>
          </form>

          {state === "loading" && (
            <div className="space-y-2" aria-busy="true" aria-label="جاري تحميل التمارين">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-20 animate-pulse rounded-xl"
                  style={{ background: "var(--card-primary)", border: "1px solid var(--rule)" }}
                />
              ))}
            </div>
          )}

          {state === "error" && (
            <div
              className="rounded-xl border p-5 text-center space-y-2"
              style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
              role="alert"
            >
              <p className="text-sm font-bold" style={{ color: "var(--text)" }}>
                تعذّر تحميل التمارين.
              </p>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-full px-4 py-1.5 text-xs font-bold"
                style={{ background: "var(--card-secondary)", border: "1px solid var(--rule)", color: "var(--text)" }}
              >
                إعادة المحاولة
              </button>
            </div>
          )}

          {state === "ready" && exercises.length === 0 && (
            <div
              className="rounded-xl border border-dashed p-6 text-center space-y-2"
              style={{ borderColor: "var(--rule)" }}
            >
              <p className="text-sm font-bold" style={{ color: "var(--text)" }}>
                مفيش تمارين مطابقة للفلاتر دي.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-bold underline"
                style={{ color: "var(--accent)" }}
              >
                مسح الفلاتر
              </button>
            </div>
          )}

          {state === "ready" && exercises.length > 0 && (
            <ul className="space-y-2">
              {exercises.map((ex) => (
                <li key={ex.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(ex)}
                    className="w-full rounded-xl border p-3 text-right transition hover:brightness-[1.02]"
                    style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold" style={{ color: "var(--text)" }}>
                        {ex.title}
                      </span>
                      <span
                        className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                        style={{ borderColor: "var(--rule)", color: "var(--muted)" }}
                      >
                        {ex.language || "—"}
                      </span>
                    </div>
                    {ex.brief && (
                      <p className="mt-1 text-xs leading-5" style={{ color: "var(--muted)" }}>
                        {ex.brief}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]" style={{ color: "var(--muted)" }}>
                      <span>{difficultyLabel(ex.difficulty)}</span>
                      <span>• {ex.testsCount} اختبار</span>
                      <span>• {ex.hintsCount} تلميح</span>
                      {ex.topic && <span>• {ex.topic}</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
