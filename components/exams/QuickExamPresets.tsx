"use client";

import type { ExamDifficulty, ExamQuestionType } from "@/lib/ai/exam-review";

export type ExamLanguagePref = "auto" | "ar" | "en";

interface QuickExamPresetsProps {
  count: number;
  difficulty: ExamDifficulty;
  language: ExamLanguagePref;
  onSelectSize: (count: number, types: ExamQuestionType[]) => void;
  onSelectDifficulty: (difficulty: ExamDifficulty) => void;
  onSelectLanguage: (language: ExamLanguagePref) => void;
}

const SIZE_PRESETS: Array<{
  id: string;
  label: string;
  hint: string;
  count: number;
  types: ExamQuestionType[];
}> = [
  { id: "quick", label: "⚡ سريع", hint: "5 أسئلة · 5 دقايق", count: 5, types: ["mcq"] },
  { id: "standard", label: "📝 متوسط", hint: "10 أسئلة · 15 دقيقة", count: 10, types: ["mcq", "true_false"] },
  { id: "final", label: "👑 محاكاة فاينل", hint: "20 سؤال · شامل", count: 20, types: ["mcq", "true_false", "essay"] },
];

const LEVEL_PRESETS: Array<{
  id: ExamDifficulty;
  label: string;
  hint: string;
  activeClass: string;
}> = [
  {
    id: "easy",
    label: "🟢 تثبيت",
    hint: "أساسيات وتعريفات",
    activeClass: "border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  {
    id: "medium",
    label: "🟡 فهم وتطبيق",
    hint: "مسائل وربط أفكار",
    activeClass: "border-amber-400 bg-amber-400/15 text-amber-700 dark:text-amber-300",
  },
  {
    id: "hard",
    label: "🔴 أسئلة الدكتور",
    hint: "تركات وسيناريوهات",
    activeClass: "border-red-500 bg-red-500/15 text-red-700 dark:text-red-300",
  },
];

const LANGUAGE_PRESETS: Array<{ id: ExamLanguagePref; label: string }> = [
  { id: "auto", label: "تلقائي حسب الملف" },
  { id: "ar", label: "عربي" },
  { id: "en", label: "English" },
];

export function QuickExamPresets({
  count,
  difficulty,
  language,
  onSelectSize,
  onSelectDifficulty,
  onSelectLanguage,
}: QuickExamPresetsProps) {
  return (
    <div className="space-y-4 rounded-2xl border border-rule bg-paper-2/70 p-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-sm font-extrabold text-ink">اختار شكل الامتحان في ثانية ✨</p>
        <div className="flex items-center gap-1 rounded-full border border-rule bg-paper p-1">
          {LANGUAGE_PRESETS.map((lang) => (
            <button
              key={lang.id}
              type="button"
              onClick={() => onSelectLanguage(lang.id)}
              className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                language === lang.id
                  ? "bg-ink text-paper"
                  : "text-ink-soft hover:text-ink"
              }`}
            >
              {lang.label}
            </button>
          ))}
        </div>
      </div>

      {/* حجم الامتحان */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {SIZE_PRESETS.map((preset) => {
          const active = count === preset.count;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectSize(preset.count, preset.types)}
              className={`rounded-2xl border-2 px-4 py-3 text-right transition ${
                active
                  ? "border-amber-400 bg-amber-400/15 shadow-sm"
                  : "border-rule bg-paper hover:border-amber-400/40"
              }`}
            >
              <p className="text-sm font-extrabold text-ink">{preset.label}</p>
              <p className="mono mt-0.5 text-[10px] text-ink-soft">{preset.hint}</p>
            </button>
          );
        })}
      </div>

      {/* مستوى الأسئلة (شامل وضع أسئلة الدكتور) */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {LEVEL_PRESETS.map((lvl) => {
          const active = difficulty === lvl.id;
          return (
            <button
              key={lvl.id}
              type="button"
              onClick={() => onSelectDifficulty(lvl.id)}
              className={`rounded-2xl border-2 px-4 py-2.5 text-right transition ${
                active ? lvl.activeClass : "border-rule bg-paper hover:border-rule-strong"
              }`}
            >
              <p className="text-xs font-extrabold">{lvl.label}</p>
              <p className="mono mt-0.5 text-[10px] text-ink-soft">{lvl.hint}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
