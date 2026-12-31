"use client";

// components/lab/LabPlayground.tsx
//
// المختبر الحر — اكتب أي كود بأي لغة من لغات المختبر وشغّله وشوف المخرجات:
//   - اختيار اللغة (Python / JavaScript / Java / C++ / C) مع قالب جاهز لكل لغة.
//   - محرر كود + مدخلات قياسية (stdin) اختيارية.
//   - تشغيل عبر /api/lab/playground (مزوّد تنفيذ خارجي معزول — بلا تنفيذ على السيرفر).
//   - عرض stdout و stderr وكود الخروج وزمن التنفيذ.
//   - المسودة بتتحفظ محليًا لكل لغة (localStorage) — مش بترفع للسيرفر إلا وقت التشغيل.
//   - Ctrl/Cmd+Enter = تشغيل سريع.

import { useCallback, useEffect, useState } from "react";
import { CodeEditor } from "./CodeEditor";
import type { ClientRunSummary } from "@/lib/lab/grade";

const STORAGE_KEY = "magicly.lab.playground.v1";

const PLAYGROUND_LANGUAGES = [
  {
    value: "python",
    label: "Python",
    template: 'print("Hello, World!")',
  },
  {
    value: "javascript",
    label: "JavaScript",
    template: 'console.log("Hello, World!");',
  },
  {
    value: "java",
    label: "Java",
    template:
      'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}',
  },
  {
    value: "cpp",
    label: "C++",
    template:
      '#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello, World!" << endl;\n    return 0;\n}',
  },
  {
    value: "c",
    label: "C",
    template:
      '#include <stdio.h>\n\nint main() {\n    printf("Hello, World!\\n");\n    return 0;\n}',
  },
] as const;

const RUN_STATUS_LABELS: Record<string, string> = {
  ok: "التشغيل نجح ✅",
  compile_error: "فشل الترجمة — اقرأ رسالة الخطأ وحدد السطر",
  runtime_error: "خطأ أثناء التشغيل — راجع رسالة الخطأ",
  timeout: "انتهى وقت التشغيل — راجع الحلقات (ممكن حلقة لا تنتهي؟)",
  provider_error: "بيئة التنفيذ غير متاحة حاليًا",
};

function templateFor(language: string): string {
  return (
    PLAYGROUND_LANGUAGES.find((l) => l.value === language)?.template ??
    PLAYGROUND_LANGUAGES[0].template
  );
}

export function LabPlayground({ executionConfigured }: { executionConfigured: boolean }) {
  const [language, setLanguage] = useState<string>("python");
  const [code, setCode] = useState<string>(templateFor("python"));
  const [stdin, setStdin] = useState<string>("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<ClientRunSummary | null>(null);
  const [copied, setCopied] = useState(false);

  // تحميل المسودة المحفوظة (بعد mount فقط — لتفادي اختلاف الـ hydration).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        language?: unknown;
        stdin?: unknown;
        drafts?: unknown;
      };
      if (typeof saved.stdin === "string") setStdin(saved.stdin);
      if (saved.drafts && typeof saved.drafts === "object" && !Array.isArray(saved.drafts)) {
        const loaded: Record<string, string> = {};
        for (const item of PLAYGROUND_LANGUAGES) {
          const value = (saved.drafts as Record<string, unknown>)[item.value];
          if (typeof value === "string") loaded[item.value] = value;
        }
        setDrafts(loaded);
        if (typeof saved.language === "string" && loaded[saved.language] !== undefined) {
          setLanguage(saved.language);
          setCode(loaded[saved.language]);
        }
      } else if (
        typeof saved.language === "string" &&
        PLAYGROUND_LANGUAGES.some((l) => l.value === saved.language)
      ) {
        setLanguage(saved.language);
        setCode(templateFor(saved.language));
      }
    } catch {
      // مسودة تالفة؟ نتجاهلها ونبدأ بالقالب الافتراضي.
    }
  }, []);

  // حفظ المسودة محليًا مع كل تعديل.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ language, stdin, drafts: { ...drafts, [language]: code } }),
      );
    } catch {
      // localStorage ممتلئ/متاح محظور؟ المسودة تفشل بصمت — المحرر شغال.
    }
  }, [code, drafts, language, stdin]);

  const changeLanguage = useCallback(
    (next: string) => {
      if (next === language) return;
      setDrafts((prev) => ({ ...prev, [language]: code }));
      setLanguage(next);
      setCode(drafts[next] ?? templateFor(next));
      setResult(null);
      setRunError(null);
    },
    [code, drafts, language],
  );

  const resetToTemplate = useCallback(() => {
    setCode(templateFor(language));
    setResult(null);
    setRunError(null);
  }, [language]);

  const run = useCallback(async () => {
    if (running || !code.trim()) return;
    setRunning(true);
    setRunError(null);
    setResult(null);
    setCopied(false);
    try {
      const res = await fetch("/api/lab/playground", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, code, stdin }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setRunError(data?.error?.message || data?.error || "تعذّر التشغيل — جرب تاني.");
        return;
      }
      if (data?.result) setResult(data.result as ClientRunSummary);
    } catch {
      setRunError("تعذّر الاتصال بالمختبر — جرب تاني.");
    } finally {
      setRunning(false);
    }
  }, [code, language, running, stdin]);

  const copyOutput = useCallback(async () => {
    if (!result) return;
    const text = [result.stdout, result.stderr].filter((s) => s.trim()).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // نسخ غير متاح? نتجاهل.
    }
  }, [result]);

  return (
    <section
      className="rounded-xl border p-4 space-y-3"
      style={{ background: "var(--card-primary)", borderColor: "var(--rule)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="m-0 text-sm font-bold" style={{ color: "var(--text)" }}>
            ⌨️ مختبر حر — اكتب كودك وشغّله
          </p>
          <p className="m-0 text-xs leading-5" style={{ color: "var(--muted)" }}>
            أي كود بأي لغة من الخمسة، مع مدخلات اختيارية ومخرجات فورية.
          </p>
        </div>
        <span className="rounded-full border px-2 py-0.5 text-[10px] font-bold" style={{ borderColor: "var(--rule)", color: "var(--muted)" }}>
          Ctrl+Enter للتشغيل
        </span>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="اختيار لغة المختبر الحر">
        {PLAYGROUND_LANGUAGES.map((item) => {
          const active = item.value === language;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => changeLanguage(item.value)}
              className="rounded-full border px-3 py-1 text-xs font-bold transition"
              style={
                active
                  ? { background: "var(--accent)", color: "var(--on-accent)", borderColor: "var(--accent)" }
                  : { background: "var(--card-secondary)", color: "var(--text)", borderColor: "var(--rule)" }
              }
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <CodeEditor
        value={code}
        onChange={(next) => {
          setCode(next);
          setDrafts((prev) => ({ ...prev, [language]: next }));
        }}
        language={language}
        minLines={14}
        maxLines={30}
        ariaLabel={`محرر كود ${language}`}
        onRun={() => void run()}
      />

      <div className="space-y-1">
        <label
          htmlFor="lab-playground-stdin"
          className="block text-xs font-bold"
          style={{ color: "var(--text)" }}
        >
          المدخلات (stdin) — اختياري
        </label>
        <textarea
          id="lab-playground-stdin"
          value={stdin}
          onChange={(e) => setStdin(e.target.value)}
          dir="ltr"
          rows={3}
          spellCheck={false}
          placeholder="مثال: 5&#10;10"
          className="w-full rounded-lg border px-3 py-2 text-xs leading-5 font-mono resize-y"
          style={{ background: "var(--card-secondary)", borderColor: "var(--rule)", color: "var(--text)" }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void run()}
          disabled={running || !code.trim()}
          className="text-xs font-bold px-4 py-2 rounded-full text-[var(--on-accent)] disabled:opacity-50"
          style={{ background: "linear-gradient(90deg, var(--accent), var(--accent-highlight))" }}
        >
          {running ? "⏳ بيتشغّل..." : "▶️ شغّل الكود"}
        </button>
        {result && (
          <button
            type="button"
            onClick={() => void copyOutput()}
            className="text-xs font-bold px-3 py-1.5 rounded-full border border-rule bg-paper text-ink-soft hover:bg-paper-3 transition"
          >
            {copied ? "✅ اتنسخ" : "📋 انسخ المخرجات"}
          </button>
        )}
        <button
          type="button"
          onClick={resetToTemplate}
          disabled={running}
          className="text-xs font-bold px-3 py-1.5 rounded-full border border-rule bg-paper text-ink-soft hover:bg-paper-3 transition disabled:opacity-50"
        >
          ↺ القالب
        </button>
      </div>

      {!executionConfigured && (
        <p className="m-0 text-xs text-amber-600" role="status">
          ⚠️ مزوّد التنفيذ متعطّل صريحًا على السيرفر — شيل{" "}
          <code className="font-mono" dir="ltr">LAB_EXECUTION_PROVIDER=off</code> أو اضبطه على{" "}
          <code className="font-mono" dir="ltr">paiza</code>.
        </p>
      )}

      {runError && (
        <p className="m-0 text-xs text-rose-600" role="alert">
          ⚠️ {runError}
        </p>
      )}

      {result && (
        <div className="rounded-lg border border-rule p-3 space-y-2" dir="rtl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-xs font-bold" style={{ color: "var(--text)" }}>
              {RUN_STATUS_LABELS[result.runStatus] || result.runStatus}
              {typeof result.execMs === "number" ? ` • ${result.execMs}ms` : ""}
              {typeof result.exitCode === "number" ? ` • exit ${result.exitCode}` : ""}
            </p>
          </div>

          {result.failureSummary && (
            <p className="m-0 text-[11px]" style={{ color: "var(--muted)" }}>
              {result.failureSummary}
            </p>
          )}

          <div className="space-y-1">
            <p className="m-0 text-[11px] font-bold" style={{ color: "var(--muted)" }}>
              المخرجات (stdout)
            </p>
            <pre
              className="m-0 min-h-[3rem] p-2 rounded bg-black/85 text-[11px] leading-5 font-mono text-slate-200 whitespace-pre-wrap break-words overflow-x-auto"
              dir="ltr"
            >
              {result.stdout.trim() ? result.stdout : "(مفيش مخرجات)"}
            </pre>
          </div>

          {result.stderr.trim() && (
            <div className="space-y-1">
              <p className="m-0 text-[11px] font-bold text-rose-500">الأخطاء (stderr)</p>
              <pre
                className="m-0 p-2 rounded bg-black/85 text-[11px] leading-5 font-mono text-rose-300 whitespace-pre-wrap break-words overflow-x-auto"
                dir="ltr"
              >
                {result.stderr}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
