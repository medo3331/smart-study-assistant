"use client";

/* ============================================================================
   🧩 نموذج Blueprint الفاينل — «الفاينل بتاعك شكله إيه؟»
   ----------------------------------------------------------------------------
   3 خانات بس (MCQ · مقالي · مسائل) — الحفظ في exam_plans.journey.exam_blueprint
   عبر POST /api/final-survival/blueprint ثم router.refresh() عشان الخريطة
   تعيد القراءة من المصدر الوحيد. رسايل واضحة: الطالب يعرف إيه اللي هيتحاكي
   وإيه اللي هيتدرب في معمل التدريب.
   ========================================================================== */

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BLUEPRINT_MCQ_MAX, BLUEPRINT_PART_MAX } from "@/lib/journey-game";
import { toArabicNum } from "@/lib/exam-plans";

export function BossBlueprintForm({ planId }: { planId: string }) {
  const router = useRouter();
  const [mcq, setMcq] = useState("");
  const [essay, setEssay] = useState("");
  const [problems, setProblems] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (saving) return;
    setError(null);
    if (!/^\d+$/.test(mcq.trim()) || Number(mcq) < 1 || Number(mcq) > BLUEPRINT_MCQ_MAX) {
      setError(`اكتب عدد الـMCQ (من 1 لـ${toArabicNum(BLUEPRINT_MCQ_MAX)}).`);
      return;
    }
    for (const [label, v] of [["المقالي", essay], ["المسائل", problems]] as const) {
      if (v.trim() && (!/^\d+$/.test(v.trim()) || Number(v) > BLUEPRINT_PART_MAX)) {
        setError(`${label}: من 0 لـ${toArabicNum(BLUEPRINT_PART_MAX)} — أو سيبه فاضي لو مفيش.`);
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch("/api/final-survival/blueprint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId,
          mcq: Number(mcq),
          essay: essay.trim() ? Number(essay) : 0,
          problems: problems.trim() ? Number(problems) : 0,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "تعذر الحفظ — جرّب تاني.");
        return;
      }
      router.refresh(); // الخريطة تعيد القراءة من السيرفر
    } catch {
      setError("تعذر الحفظ — جرّب تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-2 rounded-xl border border-rule bg-paper-2 p-3 text-right" dir="rtl">
      <p className="text-sm font-bold text-ink">الفاينل بتاعك شكله إيه؟ 🧩</p>
      <p className="text-xs text-ink-soft">
        اكتب توزيع امتحان الدكتور — المحاكاة هتبني نفس العدد، والمقالي والمسائل هتتدرب في معمل التدريب جوه الدرس.
      </p>
      <div className="flex items-center gap-2">
        {(
          [
            { label: "MCQ", value: mcq, set: setMcq, placeholder: "15" },
            { label: "مقالي", value: essay, set: setEssay, placeholder: "5" },
            { label: "مسائل", value: problems, set: setProblems, placeholder: "2" },
          ] as const
        ).map((f) => (
          <label key={f.label} className="flex-1 space-y-1">
            <span className="mono block text-[10px] font-bold text-ink-soft">{f.label}</span>
            <input
              type="number"
              inputMode="numeric"
              min={f.label === "MCQ" ? 1 : 0}
              max={f.label === "MCQ" ? BLUEPRINT_MCQ_MAX : BLUEPRINT_PART_MAX}
              value={f.value}
              onChange={(e) => f.set(e.target.value)}
              placeholder={f.placeholder}
              className="w-full rounded-lg border border-rule bg-paper px-2 py-1.5 text-center text-sm font-bold text-ink focus:border-amber-400 focus:outline-none"
              aria-label={`عدد ${f.label}`}
            />
          </label>
        ))}
      </div>
      {error && <p className="text-xs font-bold text-red-600 dark:text-red-400">{error}</p>}
      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="w-full rounded-xl bg-red-600 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-red-500 disabled:opacity-60"
      >
        {saving ? "بيتحفظ…" : "احفظ شكل الفاينل"}
      </button>
    </div>
  );
}
