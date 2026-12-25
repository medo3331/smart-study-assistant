"use client";

import { useState } from "react";

import { DiagnosticFlow } from "./DiagnosticFlow";

/* ============================================================================
   اختيار مادة التشخيص
   ----------------------------------------------------------------------------
   التشخيص كان بيتقفل صامتًا على المادة اللي في بنكها أسئلة (الرياضيات اليوم).
   هنا الطالب يشوف كل المواد اللي عندها أسئلة متحقق منها، ويفضّل مادة خطته
   النشطة لو متاحة — ولو مش متاحة بيتقال له الصدق بدل قفل صامت.
   ========================================================================== */

interface SubjectOption {
  id: string;
  name: string;
  count: number;
}

interface DiagnosticSubjectChooserProps {
  subjects: SubjectOption[];
  planId?: string;
  planHref?: string;
  /** مادة خطة الطالب النشطة لو موجودة في القائمة. */
  preferredSubjectId?: string;
  /** مادة الخطة لما مش متاحة في البنك — عشان نوصّل الصدق بدل ما نخفيها. */
  unavailablePlanSubjectName?: string;
}

function normalizeArabic(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function DiagnosticSubjectChooser({
  subjects,
  planId,
  planHref,
  preferredSubjectId,
  unavailablePlanSubjectName,
}: DiagnosticSubjectChooserProps) {
  const preferred = preferredSubjectId ?? subjects[0]?.id ?? "";
  const [selectedId, setSelectedId] = useState(preferred);
  const selected = subjects.find((s) => s.id === selectedId) ?? subjects[0];

  if (!selected) return null;

  return (
    <div className="space-y-5">
      {subjects.length > 1 && (
        <div>
          <p className="mb-3 text-base font-bold opacity-70">اختار المادة:</p>
          <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="مادة التشخيص">
            {subjects.map((s) => (
              <button
                key={s.id}
                role="radio"
                aria-checked={s.id === selectedId}
                onClick={() => setSelectedId(s.id)}
                className={`rounded-2xl border-2 px-5 py-3 text-base font-bold transition ${
                  s.id === selectedId
                    ? "border-emerald-500 bg-emerald-500/10 shadow-sm"
                    : "opacity-80 hover:border-emerald-500/50 hover:bg-black/5 dark:hover:bg-white/10"
                }`}
              >
                {s.name}
                <span className="ms-1.5 text-sm font-semibold opacity-50">({s.count} سؤال)</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {unavailablePlanSubjectName && (
        <p className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm leading-relaxed text-amber-700 dark:text-amber-400">
          مادة خطتك «{unavailablePlanSubjectName}» لسه مفيهاش أسئلة متحقق منها في البنك — التشخيص
          متاح دلوقتي في: {subjects.map((s) => s.name).join("، ")}.
        </p>
      )}

      <DiagnosticFlow
        key={selected.id}
        subjectId={selected.id}
        subjectName={normalizeArabic(selected.name)}
        planId={planId}
        planHref={planHref}
      />
    </div>
  );
}
