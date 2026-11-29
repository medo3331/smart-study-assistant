"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { LessonCitedExplanationView } from "@/components/lesson/LessonCitations";
import type { LessonCitedExplanation } from "@/lib/lesson/citations";
import type { LessonSourceMaterial } from "@/lib/lesson/source-material";
import type {
  UnitExplanationStatus,
  UnitStatusMap,
} from "@/lib/lesson/unit-explanations";
import type { ExplanationMode } from "@/lib/lesson/explanations";
import { EXPLANATION_MODE_LABELS } from "@/lib/lesson/explanations";
import { useLessonStudio } from "../LessonStudioProvider";

/* ==========================================================================
   UnitSlideExplorer — مستكشف الـ Slides في تاب Learn (مطلب «يشرح slide slide»).

   • شريط الوحدات (Slide 1..N) بحالة كل واحدة: ⚪ لسه · ⏳ بتتولد · ✅ متولدة
     (+ ⚠️ لو قديمة عن نسخة المادة) — المصدر: `unit_explanations` jsonb.
   • ضغطة على أي وحدة ⇒ شرحها (cited متحقَّق منه بمراجع «صفحة/شريحة» + badge
     المصدر) — التوليد lazy عند الطلب: نداء صغير لكل وحدة (`explain_unit`)،
     والباقي يفضل ⚪ لحد ما الطالب يطلبها أو يضغط «اشرح الكل» (سلسلة نداءات
     صغيرة ورا بعض بprogress — مش نداء واحد ضخم).
   • تنقّل سابق/تالي + حفظ مكان الطالب الأخير (localStorage لكل درس).
   • عنوان الوحدة (label / أول سطر) في الـ tooltip — الطالب يختار بالموضوع.
   ========================================================================== */

/** عنوان تقريبي للوحدة — أول سطر غير فاضي (للـ tooltip). */
function unitTopicHint(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

type UnitPayload = {
  unitNumber: number;
  mode: ExplanationMode;
  kind: "cited" | "text";
  cited: LessonCitedExplanation | null;
  text: string | null;
  summaryLine: string | null;
  stale: boolean;
  cached: boolean;
};

/** عارض نصي بسيط (وضع التلخيصي المشتق) — عريض + نقط + عناوين. */
function renderSimpleText(text: string): React.ReactNode[] {
  const elements: React.ReactNode[] = [];
  let listBuffer: React.ReactNode[] = [];
  const flush = (key: string) => {
    if (listBuffer.length === 0) return;
    elements.push(
      <ul key={key} className="list-disc pr-5 space-y-1 my-1">
        {listBuffer.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    );
    listBuffer = [];
  };
  text.split("\n").forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flush(`l-${idx}`);
      return;
    }
    const inline = (s: string) =>
      s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <strong key={i} className="font-bold text-ink">{part.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      );
    if (line.startsWith("## ")) {
      flush(`l-${idx}`);
      elements.push(<h4 key={idx} className="h3 text-[13px] mt-3 mb-1.5">{inline(line.replace(/^##\s*/, ""))}</h4>);
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      listBuffer.push(inline(line.slice(2)));
    } else {
      flush(`l-${idx}`);
      elements.push(<p key={idx}>{inline(line)}</p>);
    }
  });
  flush("l-end");
  return elements;
}

export default function UnitSlideExplorer({
  dayId,
  material,
  mode,
  onModeChange,
  initialStatuses,
  reloadNonce = 0,
}: {
  dayId: string;
  material: LessonSourceMaterial;
  mode: ExplanationMode;
  onModeChange: (mode: ExplanationMode) => void;
  /** حالات الوحدات من GET (`unitStatuses`) — null = مفيش مخزَّن. */
  initialStatuses: UnitStatusMap | null;
  /** بيزيد لما لغة الشرح تتغير ⇒ إعادة شرح الوحدة الحالية force. */
  reloadNonce?: number;
}) {
  const { setLastUnitNumber } = useLessonStudio();
  const [statuses, setStatuses] = useState<UnitStatusMap>(initialStatuses ?? {});
  // آخر مكان للطالب — localStorage لكل درس (مقفول بعدد الوحدات) — قراءة متزامنة أول مرة.
  const [current, setCurrent] = useState(() => {
    if (typeof window === "undefined") return 1;
    try {
      const raw = localStorage.getItem(`lesson-unit-last:${dayId}`);
      const n = raw ? Number(raw) : 1;
      if (Number.isInteger(n) && n >= 1 && n <= material.units.length) return n;
    } catch { /* تجاهل */ }
    return 1;
  });
  const [payload, setPayload] = useState<UnitPayload | null>(null);
  const [loadingUnit, setLoadingUnit] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // «اشرح الكل» — سلسلة نداءات صغيرة واحدة ورا التانية مع progress.
  const [explainAll, setExplainAll] = useState<{ at: number; total: number } | null>(null);
  const stopAllRef = useRef(false);
  const statusesRef = useRef(statuses);
  const modeRef = useRef(mode);
  const firstNonce = useRef(true);
  // مزامنة المراجع بعد الـ render (مش أثناءه — قاعدة react-hooks/refs).
  useEffect(() => {
    statusesRef.current = statuses;
    modeRef.current = mode;
  });

  const lastKey = `lesson-unit-last:${dayId}`;

  /** تحميل/توليد شرح وحدة — cached من التخزين لو متولدة قبل كده. */
  const loadUnit = useCallback(
    async (unitNumber: number, unitMode: ExplanationMode, opts?: { force?: boolean; silent?: boolean }): Promise<boolean> => {
      if (!opts?.silent) {
        setLoadingUnit(unitNumber);
        setError(null);
      }
      try {
        const response = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, action: "explain_unit", unitNumber, mode: unitMode, force: opts?.force === true }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok) {
          throw new Error(data?.error?.message || "لم نتمكن من شرح الوحدة، حاول تاني.");
        }
        setPayload((prev) => {
          // أثناء «اشرح الكل» (silent) مش بنغيّر المعروض — الاستمرار في الوحدة الحالية.
          if (opts?.silent && prev) return prev;
          return {
            unitNumber,
            mode: unitMode,
            kind: data.kind === "text" ? "text" : "cited",
            cited: (data.cited as LessonCitedExplanation) ?? null,
            text: typeof data.text === "string" ? data.text : null,
            summaryLine: typeof data.summaryLine === "string" ? data.summaryLine : null,
            stale: data.stale === true,
            cached: data.cached === true,
          };
        });
        setStatuses((prev) => ({
          ...prev,
          [String(unitNumber)]: {
            ...(prev[String(unitNumber)] ?? {}),
            [unitMode]: {
              generatedAt: typeof data.generatedAt === "string" ? data.generatedAt : new Date().toISOString(),
              stale: false,
              kind: data.kind === "text" ? "text" : "cited",
            } satisfies UnitExplanationStatus,
          },
        }));
        return true;
      } catch (err) {
        if (!opts?.silent) {
          setError(err instanceof Error ? err.message : "حصل خطأ أثناء شرح الوحدة، حاول تاني.");
        }
        return false;
      } finally {
        if (!opts?.silent) setLoadingUnit((prev) => (prev === unitNumber ? null : prev));
      }
    },
    [dayId]
  );

  const payloadRef = useRef(payload);
  useEffect(() => {
    payloadRef.current = payload;
  });

  const selectUnit = useCallback(
    (unitNumber: number) => {
      const clamped = Math.min(Math.max(1, unitNumber), material.units.length);
      setCurrent(clamped);
      try {
        localStorage.setItem(lastKey, String(clamped));
      } catch { /* تجاهل */ }
      setLastUnitNumber(clamped);
      const shown = payloadRef.current;
      if (shown?.unitNumber !== clamped || shown.mode !== modeRef.current) void loadUnit(clamped, modeRef.current);
    },
    [material.units.length, lastKey, loadUnit, setLastUnitNumber]
  );

  // أول تركيب: لوحدة الحالية مالهاش شرح مخزَّن (أو قديم) → ولّدها فورًا.
  useEffect(() => {
    setLastUnitNumber(current);
    const unit = material.units.find((u) => u.number === current);
    if (!unit) return;
    void loadUnit(unit.number, modeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- أول تركيب/تغيير مادة بس.
  }, [material.uploadedAt]);

  // الوضع اتغير (عام/تلخيصي/تفصيلي) → حمّل الوحدة الحالية بالوضع الجديد.
  useEffect(() => {
    if (firstNonce.current) {
      firstNonce.current = false;
      return;
    }
    void loadUnit(current, mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بالتبديل اليدوي للوضع بس.
  }, [mode]);

  // لغة الشرح اتغيرت → إعادة شرح الوحدة الحالية force (القديمة بلغة تانية).
  useEffect(() => {
    if (reloadNonce === 0) return;
    void loadUnit(current, modeRef.current, { force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بتغير اللغة بس.
  }, [reloadNonce]);

  /** «اشرح الكل» — نداء صغير لكل وحدة ناقصة بالترتيب مع progress + زر إيقاف. */
  const runExplainAll = async () => {
    if (explainAll) return;
    stopAllRef.current = false;
    setError(null);
    setExplainAll({ at: 0, total: material.units.length });
    let failedAt: number | null = null;
    for (const unit of material.units) {
      if (stopAllRef.current) break;
      setExplainAll({ at: unit.number, total: material.units.length });
      const status = statusesRef.current[String(unit.number)]?.[modeRef.current];
      if (status && !status.stale) continue;
      const ok = await loadUnit(unit.number, modeRef.current, { silent: true });
      if (!ok) {
        failedAt = unit.number;
        break;
      }
    }
    setExplainAll(null);
    if (failedAt !== null) {
      setError(`توقّف «اشرح الكل» عند الوحدة ${failedAt} — جرّب تاني وهيكمل من اللي فات.`);
      await loadUnit(failedAt, modeRef.current);
    } else {
      // عرض الوحدة الحالية بالمحتوى اللي اتولّد.
      await loadUnit(current, modeRef.current);
    }
  };

  const stopExplainAll = () => {
    stopAllRef.current = true;
  };

  const generatedCount = material.units.filter(
    (u) => statuses[String(u.number)]?.[mode] && !statuses[String(u.number)]?.[mode]!.stale
  ).length;
  const currentUnit = material.units.find((u) => u.number === current) ?? null;
  const currentStatus = current ? statuses[String(current)]?.[mode] ?? null : null;
  const showStale = Boolean(currentStatus?.stale || payload?.stale);

  return (
    <div className="space-y-3">
      {/* ── شريط الوحدات (Slide 1..N) بحالة كل واحدة ── */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-ink-soft shrink-0">
            Slides المادة ({material.units.length}):
          </span>
          <span className="text-[11px] text-ink-soft">
            ✅ {generatedCount} متولدة · ⚪ {material.units.length - generatedCount} لسه
          </span>
          {explainAll ? (
            <div className="flex items-center gap-2 ms-auto">
              <span className="text-[11px] text-ink-soft">
                بيتولّد {explainAll.at}/{explainAll.total}…
              </span>
              <button onClick={stopExplainAll} className="btn btn-quiet text-[11px] px-2.5 py-1">
                ⏹ إيقاف
              </button>
            </div>
          ) : (
            <button
              onClick={() => void runExplainAll()}
              disabled={loadingUnit !== null}
              className="btn btn-quiet text-[11px] px-2.5 py-1 ms-auto shrink-0"
              title="شرح متسلسل وحدة وحدة — نداء صغير لكل شريحة (مش نداء واحد ضخم)"
            >
              ▶️ اشرح الكل
            </button>
          )}
        </div>
        <div className="flex gap-1 overflow-x-auto pb-1.5" role="listbox" aria-label="وحدات المادة">
          {material.units.map((unit) => {
            const st = statuses[String(unit.number)]?.[mode] ?? null;
            const isCurrent = unit.number === current;
            const isLoading = loadingUnit === unit.number || (explainAll !== null && explainAll.at === unit.number);
            const stateIcon = isLoading ? "⏳" : st ? (st.stale ? "⚠️" : "✅") : "⚪";
            return (
              <button
                key={unit.number}
                onClick={() => selectUnit(unit.number)}
                aria-current={isCurrent}
                role="option"
                aria-selected={isCurrent}
                title={`${unit.label}${unitTopicHint(unit.text) ? ` — ${unitTopicHint(unit.text)}` : ""}${st?.stale ? " (شرح قديم عن نسخة المادة)" : ""}`}
                className={`shrink-0 px-2 py-1 rounded-[6px] border text-[11px] font-bold transition ${
                  isCurrent
                    ? "bg-ink text-paper-2 border-ink"
                    : st
                      ? "bg-paper border-rule text-ink hover:bg-paper-3"
                      : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
                }`}
              >
                <span aria-hidden className="me-1">{stateIcon}</span>
                {unit.number}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── شريط التنقّل: سابق/تالي + وسم الوحدة الحالية + الأوضاع الثلاثة ── */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => selectUnit(current - 1)}
          disabled={current <= 1}
          className="btn btn-quiet text-[11px] px-2.5 py-1.5"
          aria-label="الوحدة السابقة"
        >
          ← السابقة
        </button>
        <span className="text-[11.5px] font-bold text-ink px-1">
          {currentUnit ? currentUnit.label : `وحدة ${current}`}
        </span>
        <button
          onClick={() => selectUnit(current + 1)}
          disabled={current >= material.units.length}
          className="btn btn-quiet text-[11px] px-2.5 py-1.5"
          aria-label="الوحدة التالية"
        >
          التالية →
        </button>
        <span className="text-[11px] font-bold text-ink-soft ms-2 shrink-0">طريقة الشرح:</span>
        {( ["general", "summary", "detailed"] as ExplanationMode[]).map((m) => (
          <button
            key={m}
            onClick={() => onModeChange(m)}
            aria-pressed={mode === m}
            className={`text-[11px] font-bold px-2.5 py-1 rounded-[6px] border transition ${
              mode === m ? "bg-ink text-paper-2 border-ink" : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {EXPLANATION_MODE_LABELS[m]}
          </button>
        ))}
      </div>

      {/* ── محتوى الوحدة الحالية ── */}
      {error && (
        <div className="py-4 text-center space-y-2">
          <p className="text-[12.5px] text-ink-soft">{error}</p>
          <button onClick={() => void loadUnit(current, mode)} className="btn btn-quiet text-xs px-3.5 py-2">
            جرّب تاني
          </button>
        </div>
      )}
      {loadingUnit === current && !payload ? (
        <div className="py-8 text-center flex flex-col items-center gap-2.5">
          <span className="w-4 h-4 border-2 border-rule border-t-redpen rounded-full animate-spin" />
          <p className="tag justify-center">بيجهّز شرح {currentUnit?.label ?? "الوحدة"}…</p>
        </div>
      ) : (
        payload &&
        payload.unitNumber === current &&
        payload.mode === mode && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tag tag-quiet">المصدر: من مادة الطالب — {currentUnit?.label}</span>
              {payload.cached && <span className="tag tag-quiet">الشرح المخزَّن</span>}
              {showStale && (
                <span className="text-[11px] text-ink-soft">
                  ⚠️ الشرح من نسخة قديمة من المادة — أعد شرح الوحدة عشان يلتزم بالنسخة الجديدة.
                </span>
              )}
              <button
                onClick={() => void loadUnit(current, mode, { force: true })}
                disabled={loadingUnit !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1 ms-auto shrink-0"
                title="توليد صياغة جديدة لهذه الوحدة بس"
              >
                ♻️ أعد شرح الوحدة
              </button>
            </div>
            {payload.kind === "cited" && payload.cited ? (
              <LessonCitedExplanationView
                cited={payload.cited}
                lectureId={null}
                summary={payload.summaryLine}
              />
            ) : payload.text ? (
              <div className="text-[12.5px] text-ink leading-relaxed">{renderSimpleText(payload.text)}</div>
            ) : (
              <p className="text-[12.5px] text-ink-soft">الشرح فاضي — أعد شرح الوحدة.</p>
            )}
          </div>
        )
      )}
    </div>
  );
}
