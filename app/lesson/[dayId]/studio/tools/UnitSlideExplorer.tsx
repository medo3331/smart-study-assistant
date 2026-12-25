"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { LessonCitedExplanationView } from "@/components/lesson/LessonCitations";
import type { LessonCitedExplanation } from "@/lib/lesson/citations";
import type { LessonSourceMaterial } from "@/lib/lesson/source-material";
import type {
  UnitExplanationStatus,
  UnitStatusMap,
  UnitExplanationStyle,
} from "@/lib/lesson/unit-explanations";
import {
  UNIT_BILINGUAL_SUFFIX,
  UNIT_EXPLANATION_STYLES,
  UNIT_EXPLANATION_STYLE_LABELS,
  unitExplanationStoreKey,
} from "@/lib/lesson/unit-explanations";
import type { ExplanationMode } from "@/lib/lesson/explanations";
import { EXPLANATION_MODE_LABELS } from "@/lib/lesson/explanations";
import { readUnitsDone, setUnitDone } from "@/lib/lesson/units-done";
import { useLessonStudio } from "../LessonStudioProvider";

/* ==========================================================================
   UnitSlideExplorer — مستكشف الـ Slides في تاب Learn (مطلب «يشرح slide slide»).

   • شريط الوحدات (Slide 1..N) بحالة كل واحدة: ⚪ لسه · ⏳ بتتولد · ✅ متولدة
     (+ ⚠️ لو قديمة عن نسخة المادة) — المصدر: `unit_explanations` jsonb.
   • ضغطة على أي وحدة ⇒ شرحها (cited متحقَّق منه بمراجع «صفحة/شريحة» + badge
     المصدر) — التوليد lazy عند الطلب: نداء صغير لكل وحدة (`explain_unit`)،
     والباقي يفضل ⚪ لحد ما الطالب يطلبها أو يضغط «اشرح الكل» (سلسلة نداءات
     صغيرة ورا بعض بprogress — مش نداء واحد ضخم). «اشرح الكل» مايقفش على أول
     فشل: إعادة محاولة واحدة لكل وحدة فاشلة، واللي فشلت بعد كده بتتسجّل في
     قائمة فشل مع زر «أعد الفاشل» — والباقي بيكمل.
   • تنقّل سابق/تالي + حفظ مكان الطالب الأخير (localStorage لكل درس).
   • طرق شرح (أساليب): عادي/مبسّط/أكاديمي/بأمثلة/سؤال وجواب + toggle «عربي+EN»
     — التخزين بمفتاح مركّب `mode__style__langSuffix` (موثَّق في unit-explanations).
   • 📄 عارض المحاضرة الفعلية (split): صفحة الـ PDF الأصلية جنب الشرح — رابط
     قراءة موقّع من /api/files بنفس نمط openWorkspaceFile، و`#page=N` بيتحدث
     مع اختيار الوحدة (remount بـ key لضمان تطبيق الـ hash).
   • عنوان الوحدة (label / أول سطر) في الـ tooltip — الطالب يختار بالموضوع.
   • 🏁 رحلة الدرس: زر «اشرح» منفصل جنب كل شريحة (ولمشرورة: ♻ إعادة) +
     «فهمتها ✓» لكل شريحة (localStorage `lesson-units-done:<dayId>` — بدون
     سيرفر) + شريط تقدم (X/Y) — وبعد إكمال الفهم ⇒ CTA «أنهي الدرس» يفتح
     تاب الإنهاء (جسر الإنهاء).
   ========================================================================== */

/** عنوان تقريبي للوحدة — أول سطر غير فاضي (للـ tooltip). */
function unitTopicHint(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

type UnitPayload = {
  unitNumber: number;
  /** المفتاح المركّب اللي اتولّد/اتقرأ بيه (mode__style__langSuffix). */
  storeKey: string;
  mode: ExplanationMode;
  kind: "cited" | "text";
  cited: LessonCitedExplanation | null;
  text: string | null;
  summaryLine: string | null;
  /** شرح نصي احتياطي (فشل تحقق المراجع مرتين على السيرفر). */
  fallback: boolean;
  stale: boolean;
  cached: boolean;
};

/** عرض اللوحة: شرح بس / مقسوم (شرح + صفحة) / الصفحة بس — زر واحد بيبدّل (وبيغطي الموبايل). */
type PageView = "text" | "split" | "page";

/** عارض نصي بسيط (وضع التلخيصي المشتق + الـ fallback) — عريض + نقط + عناوين. */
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
  fileId = null,
}: {
  dayId: string;
  material: LessonSourceMaterial;
  mode: ExplanationMode;
  onModeChange: (mode: ExplanationMode) => void;
  /** حالات الوحدات من GET (`unitStatuses`) — null = مفيش مخزَّن. */
  initialStatuses: UnitStatusMap | null;
  /** بيزيد لما لغة الشرح تتغير ⇒ إعادة شرح الوحدة الحالية force. */
  reloadNonce?: number;
  /** 📄 معرّف ملف المادة في مكتبة الطالب (source_material.fileId أو مطابقة الاسم) — لو موجود: عارض الصفحات split. */
  fileId?: string | null;
}) {
  const { setLastUnitNumber, setActiveTab, setUnitsDoneCount, notifySaved, sendTutorPrompt, openSlideUnit, consumeOpenSlide } = useLessonStudio();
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
  // الوحدات اللي فشلت في آخر «اشرح الكل» — زر «أعد الفاشل» بيشغّلهم بس.
  const [explainAllResult, setExplainAllResult] = useState<{ attempted: number; failed: number[] } | null>(null);
  // أسلوب الشرح + «عربي+EN» — اختيارات المستكشف بس (مش selector لغة الدرس).
  const [style, setStyle] = useState<UnitExplanationStyle>("plain");
  const [bilingual, setBilingual] = useState(false);
  // 🏁 رحلة الدرس: علامات «فهمتها» لكل شريحة — localStorage فقط (بدون سيرفر).
  const [unitsDone, setUnitsDone] = useState<number[]>(() => readUnitsDone(dayId));
  // 📄 عارض المحاضرة: رابط موقّع + عرض (شرح/مقسوم/صفحة) + تكبير.
  // الرابط متخزَّن مع fileId بتاعه — لو الملف اتغير قبل وصول الرابط القديم بيتشال (اشتقاق آمن).
  const [pageUrlByFile, setPageUrlByFile] = useState<{ fileId: string; url: string } | null>(null);
  const [pageView, setPageView] = useState<PageView>("split");
  const [pageZoom, setPageZoom] = useState(100);
  const stopAllRef = useRef(false);
  const statusesRef = useRef(statuses);
  const modeRef = useRef(mode);
  const styleRef = useRef(style);
  const bilingualRef = useRef(bilingual);
  const firstNonce = useRef(true);
  // 📄 «شريحة N» من ردود المساعد — آخر nonce اتعالج (منع إعادة التفعيل عند إعادة التركيب).
  const handledSlideNonce = useRef<number>(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // مزامنة المراجع بعد الـ render (مش أثناءه — قاعدة react-hooks/refs).
  useEffect(() => {
    statusesRef.current = statuses;
    modeRef.current = mode;
    styleRef.current = style;
    bilingualRef.current = bilingual;
  });

  const lastKey = `lesson-unit-last:${dayId}`;
  /** المفتاح المركّب الحالي — مصدر قراءة/كتابة الحالات والـ payload. */
  const currentStoreKey = unitExplanationStoreKey(mode, style, bilingual);

  // 📄 رابط قراءة موقّع لملف المادة — POST /api/files بنفس عقد openWorkspaceFile.
  // الفشل صامت: اللوحة بتختفي بدون أخطاء (الميزة إضافية). مفيش setState متزامن —
  // النتيجة بتنزل مع fileId بتاعها، والاشتقاق تحت بيتجاهل الرابط لملف تاني.
  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileId }),
        });
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && typeof data?.url === "string") {
          setPageUrlByFile({ fileId, url: data.url });
        }
      } catch { /* اللوحة تختفي بصمت */ }
    })();
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  /** رابط الصفحة المفعّل — null لو مفيش ملف أو الرابط لملف قديم (اللوحة تختفي). */
  const pageUrl = pageUrlByFile?.fileId === fileId && fileId ? pageUrlByFile.url : null;

  /** تحميل/توليد شرح وحدة — cached من التخزين لو متولدة قبل كده (بنفس المفتاح المركّب). */
  const loadUnit = useCallback(
    async (
      unitNumber: number,
      unitMode: ExplanationMode,
      opts?: { force?: boolean; silent?: boolean; style?: UnitExplanationStyle; bilingual?: boolean }
    ): Promise<boolean> => {
      const unitStyle = opts?.style ?? styleRef.current;
      const unitBilingual = opts?.bilingual ?? bilingualRef.current;
      const storeKey = unitExplanationStoreKey(unitMode, unitStyle, unitBilingual);
      if (!opts?.silent) {
        setLoadingUnit(unitNumber);
        setError(null);
      }
      try {
        const response = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dayId,
            action: "explain_unit",
            unitNumber,
            mode: unitMode,
            force: opts?.force === true,
            style: unitStyle,
            ...(unitBilingual ? { langOverride: UNIT_BILINGUAL_SUFFIX } : {}),
          }),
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
            storeKey,
            mode: unitMode,
            kind: data.kind === "text" ? "text" : "cited",
            cited: (data.cited as LessonCitedExplanation) ?? null,
            text: typeof data.text === "string" ? data.text : null,
            summaryLine: typeof data.summaryLine === "string" ? data.summaryLine : null,
            fallback: data.fallback === true,
            stale: data.stale === true,
            cached: data.cached === true,
          };
        });
        setStatuses((prev) => ({
          ...prev,
          [String(unitNumber)]: {
            ...(prev[String(unitNumber)] ?? {}),
            [storeKey]: {
              generatedAt: typeof data.generatedAt === "string" ? data.generatedAt : new Date().toISOString(),
              stale: false,
              kind: data.kind === "text" ? "text" : "cited",
              ...(data.fallback === true ? { fallback: true } : {}),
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
    (unitNumber: number, opts?: { force?: boolean }) => {
      const clamped = Math.min(Math.max(1, unitNumber), material.units.length);
      setCurrent(clamped);
      try {
        localStorage.setItem(lastKey, String(clamped));
      } catch { /* تجاهل */ }
      setLastUnitNumber(clamped);
      const shown = payloadRef.current;
      const shownKey = shown ? unitExplanationStoreKey(shown.mode, styleRef.current, bilingualRef.current) : null;
      // force = «إعادة شرح» صريحة — غير كده بنحمّل لو المعروض مش نفس الوحدة/المفتاح.
      if (opts?.force || shown?.unitNumber !== clamped || shownKey !== unitExplanationStoreKey(modeRef.current, styleRef.current, bilingualRef.current)) {
        void loadUnit(clamped, modeRef.current, opts?.force ? { force: true } : undefined);
      }
    },
    [material.units.length, lastKey, loadUnit, setLastUnitNumber]
  );

  /** 🏁 زر «اشرح» المنفصل جنب كل شريحة — مشرحّة ⇒ ♻ إعادة، غير مشرحّة ⇒ شرح. */
  const explainUnit = useCallback(
    (unitNumber: number, explainedAlready: boolean) => {
      if (explainedAlready) {
        selectUnit(unitNumber, { force: true });
      } else if (unitNumber === current) {
        // الوحدة الحالية اللي فشل تحميلها — نداء صريح (selectUnit مش بيحمّلها).
        void loadUnit(unitNumber, modeRef.current);
      } else {
        selectUnit(unitNumber); // بتحمّلها لأن المعروض مختلف.
      }
    },
    [current, selectUnit, loadUnit]
  );

  // 📄 طلب فتح شريحة من ردود المساعد (شيب «شريحة N») — الانتقال + تمرير للمستكشف.
  // يعمل كذلك عند التركيب الأول بطلب معلّق (التاب اتفتح للتو عبر requestOpenSlide).
  useEffect(() => {
    if (!openSlideUnit || openSlideUnit.nonce === handledSlideNonce.current) return;
    handledSlideNonce.current = openSlideUnit.nonce;
    selectUnit(openSlideUnit.number);
    rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    consumeOpenSlide();
  }, [openSlideUnit, selectUnit, consumeOpenSlide]);

  /** 🏁 «فهمت الجزء ده ✓» — تعليم/إلغاء للشريحة الحالية (localStorage فقط) + مزامنة العدّاد للهيدر. */
  const toggleUnitDone = useCallback(
    (unitNumber: number) => {
      // setUnitDone بيكتب التخزين ويرجّع القائمة المحدَّثة — مزامنة معًا.
      const updated = setUnitDone(dayId, unitNumber, !unitsDone.includes(unitNumber));
      setUnitsDone(updated);
      setUnitsDoneCount(updated.filter((n) => n >= 1 && n <= material.units.length).length);
      notifySaved();
    },
    [dayId, unitsDone, material.units.length, setUnitsDoneCount, notifySaved]
  );

  // أول تركيب: مزامنة عدّاد «فهمتها» المخزَّن مع الـ provider (نسبة التقدم في الهيدر).
  useEffect(() => {
    setUnitsDoneCount(unitsDone.filter((n) => n >= 1 && n <= material.units.length).length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- أول تركيب/تغيير مادة بس.
  }, [material.uploadedAt]);

  // أول تركيب: لوحدة الحالية مالهاش شرح مخزَّن (أو قديم) → ولّدها فورًا.
  useEffect(() => {
    setLastUnitNumber(current);
    const unit = material.units.find((u) => u.number === current);
    if (!unit) return;
    void loadUnit(unit.number, modeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- أول تركيب/تغيير مادة بس.
  }, [material.uploadedAt]);

  // الوضع اتغير (عام/تلخيصي/تفصيلي) → حمّل الوحدة الحالية بالمفتاح الجديد (cached لو متولدة).
  useEffect(() => {
    if (firstNonce.current) {
      firstNonce.current = false;
      return;
    }
    void loadUnit(current, mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بالتبديل اليدوي للوضع بس.
  }, [mode]);

  // الأسلوب اتغير (عادي/مبسّط/…) → حمّل الوحدة الحالية بالمفتاح الجديد (cached لو متولدة).
  useEffect(() => {
    void loadUnit(current, modeRef.current, { style });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بالتبديل اليدوي للأسلوب بس.
  }, [style]);

  // «عربي+EN» اتغير → نفس الشيء.
  useEffect(() => {
    void loadUnit(current, modeRef.current, { bilingual });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بالتبديل اليدوي للـ bilingual بس.
  }, [bilingual]);

  // لغة الشرح اتغيرت → إعادة شرح الوحدة الحالية force (القديمة بلغة تانية).
  useEffect(() => {
    if (reloadNonce === 0) return;
    void loadUnit(current, modeRef.current, { force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بتغير اللغة بس.
  }, [reloadNonce]);

  /**
   * «اشرح الكل» — نداء صغير لكل وحدة ناقصة بالترتيب مع progress + زر إيقاف.
   * الفشل مايوقفش السلسلة: إعادة محاولة واحدة لكل وحدة فاشلة، واللي فضلت فاشلة
   * بتتسجّل في قائمة `failed` مع زر «أعد الفاشل» (يشغّل نفس اللوب عليها بس).
   * `only` = إعادة الوحدات الفاشلة بس (زر «أعد الفاشل»).
   */
  const runExplainAll = async (only?: number[]) => {
    if (explainAll) return;
    stopAllRef.current = false;
    setError(null);
    const units = only ? material.units.filter((u) => only.includes(u.number)) : material.units;
    setExplainAll({ at: 0, total: units.length });
    setExplainAllResult(null);
    const storeKey = unitExplanationStoreKey(modeRef.current, styleRef.current, bilingualRef.current);
    const failed: number[] = [];
    for (const unit of units) {
      if (stopAllRef.current) break;
      setExplainAll({ at: unit.number, total: units.length });
      const status = statusesRef.current[String(unit.number)]?.[storeKey];
      if (status && !status.stale) continue;
      let ok = await loadUnit(unit.number, modeRef.current, { silent: true });
      if (!ok) {
        // إعادة محاولة واحدة بعد مهلة قصيرة — وبعدها نكمل مهما حصل (ممنوع break).
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        if (!stopAllRef.current) ok = await loadUnit(unit.number, modeRef.current, { silent: true });
      }
      if (!ok) failed.push(unit.number);
    }
    setExplainAll(null);
    if (stopAllRef.current) return; // إيقاف يدوي — من غير رسالة فشل.
    if (failed.length > 0) {
      setExplainAllResult({ attempted: units.length, failed });
      setError(`اتشرح ${units.length - failed.length} من ${units.length} — فشل: ${failed.join("، ")}`);
    } else {
      setExplainAllResult(null);
      // عرض الوحدة الحالية بالمحتوى اللي اتولّد.
      await loadUnit(current, modeRef.current);
    }
  };

  const stopExplainAll = () => {
    stopAllRef.current = true;
  };

  const generatedCount = material.units.filter(
    (u) => statuses[String(u.number)]?.[currentStoreKey] && !statuses[String(u.number)]?.[currentStoreKey]!.stale
  ).length;
  // 🏁 تقدم «فهمتها» (X/Y) + جسر الإنهاء: كل الشرائح مفهومة (أو آخر شريحة مفهومة).
  const doneCount = unitsDone.filter((n) => n >= 1 && n <= material.units.length).length;
  const allDone = material.units.length > 0 && doneCount >= material.units.length;
  const currentDone = unitsDone.includes(current);
  const finishBridgeVisible = allDone || (current === material.units.length && currentDone);
  const currentUnit = material.units.find((u) => u.number === current) ?? null;
  // 📄 لوحة الصفحة بتظهر بس لما نعرف ملف الـ PDF (مفيش fileId ⇒ تختفي بدون أخطاء).
  const showPagePanel = Boolean(fileId && material.kind === "pdf" && pageUrl);

  const explanationNode =
    payload &&
    payload.unitNumber === current &&
    payload.storeKey === currentStoreKey ? (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tag tag-quiet">المصدر: من مادة الطالب — {currentUnit?.label}</span>
          {payload.cached && <span className="tag tag-quiet">الشرح المخزَّن</span>}
          {payload.fallback && (
            <span className="tag tag-quiet" title="فشل التحقق من المراجع مرتين — الشرح نصي بدون مراجع">
              ⚠️ شرح نصي احتياطي
            </span>
          )}
          {payload.stale && (
            <span className="text-[11px] text-ink-soft">
              ⚠️ الشرح من نسخة قديمة من المادة — أعد شرح الوحدة عشان يلتزم بالنسخة الجديدة.
            </span>
          )}
          {/* 🏁 «فهمت الجزء ده ✓» للجزء الحالي — localStorage بدون سيرفر + تلميح الجزء الجاي */}
          <button
            onClick={() => toggleUnitDone(current)}
            aria-pressed={currentDone}
            title={currentDone ? "إلغاء علامة الفهم لهذا الجزء" : "علّم الجزء ده كأنك فهمته"}
            className={`text-[11px] font-bold px-3 py-1.5 min-h-[32px] rounded-[6px] border transition shrink-0 ${
              currentDone
                ? "bg-emerald-600 text-paper-2 border-emerald-600"
                : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {currentDone ? "✓ فهمت الجزء ده" : "فهمت الجزء ده ✓"}
          </button>
          {currentDone && (
            <span className="text-[11px] font-bold text-emerald-700" aria-hidden>
              ⇐ جاهز للجزء الجاي
            </span>
          )}
          {/* 🤔 مساعدة سريعة — برومبت جاهز لـ Magic بنفس قناة الـ Tutor */}
          <button
            onClick={() =>
              sendTutorPrompt(`مش فاهم، اشرحلي بطريقة أبسط: ${currentUnit?.label ?? `وحدة ${current}`} — «${unitTopicHint(currentUnit?.text ?? "")}»`)
            }
            className="btn btn-quiet text-[11px] px-2.5 py-1.5 min-h-[32px] shrink-0"
            title="افتح Magic بشرح أبسط للجزء ده"
          >
            🤔 مش فاهم، اشرحلي بطريقة أبسط
          </button>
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
    ) : null;

  /** 📄 لوحة صفحة المحاضرة الأصلية — iframe موقّع + `#page=N` (remount بـ key يضمن تطبيق الـ hash). */
  const pagePanelNode = fileId && material.kind === "pdf" && pageUrl && pageView !== "text" ? (
    <div className="space-y-1.5 min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold text-ink-soft">📄 المحاضرة الأصلية — {currentUnit?.label}</span>
        <div className="flex items-center gap-1 ms-auto">
          <button
            onClick={() => setPageZoom((z) => Math.max(75, z - 25))}
            disabled={pageZoom <= 75}
            className="btn btn-quiet text-[11px] px-2 py-0.5"
            aria-label="تصغير الصفحة"
          >
            −
          </button>
          <span className="text-[11px] text-ink-soft w-9 text-center">{pageZoom}%</span>
          <button
            onClick={() => setPageZoom((z) => Math.min(200, z + 25))}
            disabled={pageZoom >= 200}
            className="btn btn-quiet text-[11px] px-2 py-0.5"
            aria-label="تكبير الصفحة"
          >
            +
          </button>
          <a
            href={pageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-quiet text-[11px] px-2 py-0.5"
            title="فتح الملف في تاب جديد"
          >
            ↗
          </a>
        </div>
      </div>
      <div className="overflow-auto rounded-[var(--r-sm)] border border-rule bg-paper h-[420px]">
        {/* key={current}: تغيير الـ hash على iframe قائم مش بيتطبق دايمًا — الـ remount بيضمن #page=N. */}
        <iframe
          key={current}
          src={`${pageUrl}#page=${current}`}
          title={`صفحة المحاضرة ${current}`}
          className="border-0 h-full"
          style={{ width: `${pageZoom}%`, minWidth: "100%" }}
        />
      </div>
    </div>
  ) : null;

  return (
    <div className="space-y-3" ref={rootRef}>
      {/* ── شريط الوحدات (Slide 1..N) بحالة كل واحدة ── */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-ink-soft shrink-0">
            Slides المادة ({material.units.length}):
          </span>
          <span className="text-[11px] text-ink-soft">
            ✅ {generatedCount} متولدة · ⚪ {material.units.length - generatedCount} لسه
          </span>
          {/* 🏁 تقدم «فهمتها» — localStorage بدون سيرفر */}
          <span className="flex items-center gap-1.5" title="الشرائح المعلَّمة «فهمتها»">
            <span className="text-[11px] text-ink-soft ltr-num">
              فهمت {doneCount}/{material.units.length} جزء
            </span>
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-paper-3" aria-hidden>
              <span
                className="block h-full bg-emerald-500 transition-all"
                style={{ width: `${material.units.length > 0 ? Math.round((doneCount / material.units.length) * 100) : 0}%` }}
              />
            </span>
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
            const st = statuses[String(unit.number)]?.[currentStoreKey] ?? null;
            const isCurrent = unit.number === current;
            const isLoading = loadingUnit === unit.number || (explainAll !== null && explainAll.at === unit.number);
            const stateIcon = isLoading ? "⏳" : st ? (st.stale ? "⚠️" : "✅") : "⚪";
            const unitDone = unitsDone.includes(unit.number);
            return (
              <div key={unit.number} className="flex items-center gap-0.5 shrink-0">
                <button
                  onClick={() => selectUnit(unit.number)}
                  aria-current={isCurrent}
                  role="option"
                  aria-selected={isCurrent}
                  title={`${unit.label}${unitTopicHint(unit.text) ? ` — ${unitTopicHint(unit.text)}` : ""}${st?.stale ? " (شرح قديم عن نسخة المادة)" : ""}${unitDone ? " — فهمتها ✓" : ""}`}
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
                  {unitDone && <span aria-hidden className="ms-1 text-emerald-600" title="فهمتها ✓">✓</span>}
                </button>
                {/* 🏁 زر «اشرح» المنفصل — للشريحة غير المشرورة بوضوح، ولمشرورة: ♻ إعادة */}
                <button
                  onClick={() => explainUnit(unit.number, Boolean(st && !st.stale))}
                  disabled={loadingUnit !== null || explainAll !== null}
                  title={st && !st.stale ? `إعادة شرح الوحدة ${unit.number}` : `اشرح ${unit.label}`}
                  aria-label={st && !st.stale ? `إعادة شرح الوحدة ${unit.number}` : `اشرح الوحدة ${unit.number}`}
                  className="shrink-0 px-1.5 py-1 rounded-[6px] border border-rule bg-paper text-[10px] font-bold text-ink-soft hover:text-ink hover:bg-paper-3 transition disabled:opacity-40"
                >
                  {st && !st.stale ? "♻️" : <span className="ltr-num">اشرح</span>}
                </button>
              </div>
            );
          })}
        </div>
        {/* 🏁 جسر الإنهاء: كل الشرائح مفهومة (أو وصلت لآخر شريحة وفهمتها) */}
        {finishBridgeVisible && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveTab("finish")}
              className="btn btn-marker text-xs px-4 py-2"
              title="افتح تاب إنهاء الدرس — ملخص الرحلة + الاختبار والجوائز"
            >
              خلصت؟ أنهي الدرس ✅
            </button>
          </div>
        )}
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

      {/* ── أساليب الشرح + «عربي+EN» + لوحة الصفحة (اختيارات المستكشف) ── */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold text-ink-soft shrink-0">أسلوب الشرح:</span>
        {UNIT_EXPLANATION_STYLES.map((s) => (
          <button
            key={s}
            onClick={() => setStyle(s)}
            aria-pressed={style === s}
            className={`text-[11px] font-bold px-2.5 py-1 rounded-[6px] border transition ${
              style === s ? "bg-ink text-paper-2 border-ink" : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {UNIT_EXPLANATION_STYLE_LABELS[s]}
          </button>
        ))}
        <button
          onClick={() => setBilingual((b) => !b)}
          aria-pressed={bilingual}
          title="الشرح بالعربية مع إبقاء المصطلحات العلمية والتعريفات الأساسية بالإنجليزية"
          className={`text-[11px] font-bold px-2.5 py-1 rounded-[6px] border transition ms-1 ${
            bilingual ? "bg-ink text-paper-2 border-ink" : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
          }`}
        >
          عربي + EN
        </button>
        {showPagePanel && (
          <div className="flex items-center gap-1 ms-auto" role="group" aria-label="عرض المحاضرة والشرح">
            {(["text", "split", "page"] as PageView[]).map((v) => (
              <button
                key={v}
                onClick={() => setPageView(v)}
                aria-pressed={pageView === v}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-[6px] border transition ${
                  pageView === v ? "bg-ink text-paper-2 border-ink" : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
                }`}
              >
                {v === "text" ? "الشرح بس" : v === "split" ? "مقسوم" : "الصفحة بس"}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── نتيجة «اشرح الكل» — فشل جزئي مع زر «أعد الفاشل» ── */}
      {error && (
        <div className="py-4 text-center space-y-2">
          <p className="text-[12.5px] text-ink-soft">{error}</p>
          <div className="flex items-center justify-center gap-2">
            {explainAllResult && explainAllResult.failed.length > 0 ? (
              <button
                onClick={() => void runExplainAll(explainAllResult.failed)}
                disabled={loadingUnit !== null}
                className="btn btn-quiet text-xs px-3.5 py-2"
              >
                أعد الفاشل
              </button>
            ) : (
              <button onClick={() => void loadUnit(current, mode)} className="btn btn-quiet text-xs px-3.5 py-2">
                جرّب تاني
              </button>
            )}
          </div>
        </div>
      )}
      {loadingUnit === current && !payload ? (
        <div className="py-8 text-center flex flex-col items-center gap-2.5">
          <span className="w-4 h-4 border-2 border-rule border-t-redpen rounded-full animate-spin" />
          <p className="tag justify-center">بيجهّز شرح {currentUnit?.label ?? "الوحدة"}…</p>
        </div>
      ) : showPagePanel && pageView === "split" ? (
        /* ── مقسوم: الشرح جنب صفحة المحاضرة (يتكدّس فوق بعضه على الموبايل) ── */
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="min-w-0">{explanationNode}</div>
          {pagePanelNode}
        </div>
      ) : (
        <>
          {explanationNode}
          {pagePanelNode}
        </>
      )}
    </div>
  );
}
