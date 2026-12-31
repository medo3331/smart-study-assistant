"use client";

import React, { useCallback, useEffect, useRef } from "react";
import { UnifiedChat } from "@/components/unified-ai/UnifiedChat";
import { parseExplainSlideIntent } from "@/lib/lesson/unit-explanations";
import { matchNotebookCommand, matchWhiteboardCommand } from "@/lib/lesson/whiteboard/commands";
import { retrievalContextLine } from "@/lib/lesson/retrieval";
import { SOURCE_MODE_LABELS, SOURCE_MODES, type SourceMode } from "@/lib/lesson/source-mode";
import { useLessonStudio, useSourceMode, useTutorContext } from "../LessonStudioProvider";
import VoiceTutorBar from "./VoiceTutorBar";
import DockPanel from "../DockPanel";

/* ==========================================================================
   TutorPanel — UnifiedChat واحد بحجمين (لوحة مقسومة — بديل النافذة العائمة):
   **لوحة Dock ثابتة** (المحتوى بيتقلص 60/40 — مش overlay) + ملء الشاشة.
   **المحادثة واحدة**: UnifiedChat بيتعمله mount مرة واحدة جوه TutorChatHost،
   والـ DOM node بتاعه بيتنقّل بين سلوتة اللوحة وسلوتة أي سطح تاني — صفر فقدان state.
   خانة الكتابة ظاهرة دايمًا: ارتفاع اللوحة = كامل منطقة المحتوى.
   ========================================================================== */

/** حاوية الـ UnifiedChat الواحدة — بتتنقل بين سلوتة اللوحة وأي سطح تاني. */
export function TutorChatHost() {
  const {
    dockId,
    dockFull,
    setActiveTab,
    tutorAsk,
    tutorSelection,
    clearTutorSelection,
    tutorEcho,
    clearTutorEcho,
    requestWhiteboardLesson,
    sendTutorPrompt,
    studioSourceMaterial,
    tutorQuizMode,
    setTutorQuizMode,
    requestOpenSlide,
  } = useLessonStudio();
  const { sourceMode, setSourceMode } = useSourceMode();
  const tutorContext = useTutorContext();
  const holderRef = useRef<HTMLDivElement | null>(null);
  const inDock = dockId === "tutor";

  /* 🎨⚡ أوامر محلية قبل الإرسال (كتابة في الشات أو برومبت خارجي/صوت):
     «اشرحلي الجزئية دي على السبورة» ⇒ توليد على السبورة — والرسالة متتبعتش للـ AI.
     ملاحظة: أوامر النوتة بتتفحص في sendTutorPrompt (المسار الخارجي) — ده يغطي
     الكتابة المباشرة في الشات نفسه. */
  const beforeSend = useCallback(
    (text: string): boolean => {
      const wb = matchWhiteboardCommand(text);
      if (wb) {
        const selection = tutorSelection?.trim() ?? "";
        requestWhiteboardLesson(wb.deictic ? selection : wb.focus);
        clearTutorSelection();
        return true;
      }
      // 📝 أوامر النوتة المكتوبة مباشرة في الشات («احفظ الشرح في النوتة») —
      // نفس مسار sendTutorPrompt الخارجي: بتتظبط محليًا من غير نداء AI.
      if (matchNotebookCommand(text)) {
        sendTutorPrompt(text);
        return true;
      }
      return false;
    },
    [tutorSelection, requestWhiteboardLesson, clearTutorSelection, sendTutorPrompt]
  );

  // 🧩 كشف «اشرح slide N» على رسالة الطالب (client-side قبل الإرسال):
  // بيجيب نص الوحدة المطلوبة ويحطه في سياق الـ Tutor — توجيه مباشر للوحدة.
  const augmentContext = useCallback(
    (prompt: string, ctx: Record<string, unknown>): Record<string, unknown> => {
      const extras: string[] = [];
      const material = studioSourceMaterial;
      if (material) {
        // 🧩 «اشرح slide N» — توجيه مباشر للوحدة.
        const unitNumber = parseExplainSlideIntent(prompt, material.units.length);
        if (unitNumber) {
          const unit = material.units.find((u) => u.number === unitNumber);
          if (unit) {
            extras.push(
              [
                `🎯 الطالب طلب شرح ${unit.label} (وحدة ${unit.number} من ${material.units.length}) من مادة الدرس "${material.fileName}" — توجّه للوحدة دي مباشرة واشرحها.`,
                `نص الوحدة:\n«${unit.text.slice(0, 2500)}»`,
                "التزم بمحتوى الوحدة دي — لو محتاج سياق أوسع اذكر إنها جزء من محاضرة أكبر.",
              ].join("\n")
            );
          }
        }
        // 🔍 RAG بسيط فعّال (المرحلة 2): سؤال الطالب ⇒ مقتطفات أعلى 2-3 وحدات
        // صلة برقمها — **بدون إرسال المادة كلها** (المطلب الاقتصادي).
        const trimmed = prompt.trim();
        let retrievalHit = false;
        if (trimmed.length >= 8) {
          const retrieval = retrievalContextLine(trimmed, material.units, { topK: 3 });
          if (retrieval) {
            extras.push(retrieval);
            retrievalHit = true;
          }
        }
        // 🛟 المادة موجودة بس الـ RAG ملقاش تطابق — من غير السطر ده الموديل
        // بيظن إن مفيش مصدر خالص ويرد «مش لاقي المصدر». بنقول له إن المادة
        // موجودة وفين الوحدات، يبحث فيها بالمعنى مش بالكلمة الحرفية.
        if (!retrievalHit && material.units.length > 0) {
          const labels = material.units
            .slice(0, 12)
            .map((u) => u.label)
            .join("، ");
          extras.push(
            `📚 مادة الدرس "${material.fileName}" متاحة ومعاها ${material.units.length} وحدة (${labels}). ` +
              "المقتطفات أعلاه أقرب الأجزاء صلة — لو السؤال مش مغطى فيها، دوّر في معنى المادة (مرادفات ومفاهيم قريبة) قبل ما تقول إن المعلومة مش موجودة."
          );
        }
      } else {
        // 🛟 مفيش مادة مرفوعة للدرس — الشرح المخزّن في السياق هو المصدر.
        // من غير السطر ده الموديل بيرد «مش لاقي المصدر في مساحة العمل» غلط.
        extras.push(
          "📚 مفيش مادة مرفوعة للدرس ده — مصدرك هو الشرح المخزّن في السياق (مقتطف الشرح + وصف الدرس). " +
            "جاوب من الشرح المخزّن أولًا. لو المعلومة مش موجودة فيه أصلًا، جاوب من معرفتك العامة وابدأ الجملة بـ: «دي معلومة إضافية من خارج درسك» — من غير ما ترفض الإجابة بإن المصدر غير موجود."
        );
      }
      if (extras.length === 0) return ctx;
      return {
        ...ctx,
        studioContext: [typeof ctx.studioContext === "string" && ctx.studioContext ? ctx.studioContext : "", ...extras]
          .filter(Boolean)
          .join("\n\n"),
      };
    },
    [studioSourceMaterial]
  );

  // ⚡ 4 اقتراحات واضحة فوق الشات (Magic المبسّط) — «اختبر فهمي» بينقّل لخطوة الاختبار بس.
  const tcNow = tutorContext();
  const lessonTitle = tcNow.lesson.title;
  const quickPrompts: { label: string; prompt?: string; onClick?: () => void }[] = [
    { label: "💡 اشرحلي ببساطة", prompt: `اشرحلي درس «${lessonTitle}» بطريقة بسيطة وسهلة.` },
    { label: "🌰 اديني مثال", prompt: `اديني مثال عملي من الحياة يوضح درس «${lessonTitle}».` },
    { label: "🔁 عيد الشرح بطريقة تانية", prompt: `عيد شرح درس «${lessonTitle}» بطريقة تانية مختلفة.` },
    { label: "🎯 اختبر فهمي", onClick: () => setActiveTab("practice") },
  ];

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const target = document.getElementById("studio-tutor-dock-slot");
    // نقل الـ DOM node من غير لمس React — الـ state بتاع الشات بيفضل زي ما هو.
    if (target && holder.parentElement !== target) target.appendChild(holder);
    // dockId/dockFull: اللوحة اتفتحت/اتقلبت ملء شاشة ⇒ أعِد المحاولة (السلوتة بتتركيب).
  }, [inDock, dockFull]);

  const tc = tutorContext();

  return (
    /* الغلاف الأصلي مخفي — الـ holder بيتنقل لسلوتة اللوحة في أول effect (قبل الرسم البصري عمليًا). */
    <div style={{ display: "none" }}>
      <div ref={holderRef} className="h-full">
        {/* 📄🌐🔗 وضع مصدر الإجابة (المرحلة 2 — قرار المستخدم): الحالة في الـ provider + localStorage للدرس. */}
        <div className="flex items-center gap-1 px-3 py-1.5 border-b border-white/10 text-[11px]" dir="rtl">
          <span className="text-white/50 shrink-0">مصدر الإجابة:</span>
          {SOURCE_MODES.map((mode: SourceMode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setSourceMode(mode)}
              aria-pressed={sourceMode === mode}
              className={`px-2 py-1 rounded-full transition-colors ${
                sourceMode === mode ? "bg-white/15 text-white" : "text-white/55 hover:bg-white/8"
              }`}
            >
              {SOURCE_MODE_LABELS[mode]}
            </button>
          ))}
          {/* 🎤 «اسألني أسئلة» (المرحلة 3): Magic يبقى مدرّس يسأل ويتابع. */}
          <button
            type="button"
            onClick={() => setTutorQuizMode(!tutorQuizMode)}
            aria-pressed={tutorQuizMode}
            title="Magic يسألك أسئلة متدرجة ويتابع إجاباتك — زي المدرّس في المراجعة"
            className={`px-2 py-1 rounded-full transition-colors ms-auto ${
              tutorQuizMode ? "bg-white/15 text-white" : "text-white/55 hover:bg-white/8"
            }`}
          >
            🎤 اسألني أسئلة
          </button>
        </div>
        <UnifiedChat
          compact={inDock && !dockFull}
          quickPrompts={quickPrompts}
          inputPlaceholder="اسأل Magic عن أي حاجة مش فاهمها…"
          augmentContext={augmentContext}
          onOpenSlide={requestOpenSlide}
          initialContext={{
            language: tc.language === "en" ? "en" : "ar",
            preferences: { language: tc.language === "en" ? "en" : "ar", field: tc.lesson.subject || "study" },
            // سياق الـ Studio (§2.4): القسم الحالي + مستوى الشرح + الفيديو المفتوح —
            // بيترسل مع كل رسالة جديدة من خلال initialContext الموجود — بدون تعديل السيرفر.
            studioContext: tc.extraContext,
          }}
          lesson={tc.lesson}
          /* 📌 «اسأل عن ده» / الصوت — البرومبت الخارجي بيتابع من الـ provider وبيتبعت مرة. */
          externalPrompt={tutorAsk}
          beforeSend={beforeSend}
          onExternalPromptConsumed={clearTutorSelection}
        />
      </div>
    </div>
  );
}

/** لوحة المساعد المقسومة — بديل النافذة العائمة (ديسكتوب) / bottom sheet (موبايل). */
export default function TutorPanel() {
  const { dockId, closeDock } = useLessonStudio();

  return (
    <DockPanel
      id="tutor"
      title="اسأل Magic — واعي بالدرس"
      icon="✨"
      open={dockId === "tutor"}
      onClose={closeDock}
      ariaLabel="اسأل Magic — لوحة المساعد المقسومة"
    >
      <div dir="rtl" className="h-full flex flex-col overflow-hidden">
        {/* 🎙️ Voice Tutor — إدخال صوتي + قراءة الشرح (Web Speech API الأصلي) — من main */}
        <VoiceTutorBar />
        {/* ⚡ تأكيد الأوامر المحلية (نوتة/سبورة) — بتنفذ فورًا بدون AI */}
        <TutorEchoBanner />
        {/* سلوتة اللوحة — الـ holder بيجي هنا لما اللوحة تفتح */}
        <div id="studio-tutor-dock-slot" className="flex-1 min-h-0" />
      </div>
    </DockPanel>
  );
}

/** ⚡ رسالة تأكيد الأوامر المحلية — بترند فوق الشات وبتختفي لوحدها. */
export function TutorEchoBanner() {
  const { tutorEcho, clearTutorEcho } = useLessonStudio();
  React.useEffect(() => {
    if (!tutorEcho) return;
    const timer = setTimeout(clearTutorEcho, 8_000);
    return () => clearTimeout(timer);
  }, [tutorEcho, clearTutorEcho]);
  if (!tutorEcho) return null;
  return (
    <div
      role="status"
      dir="rtl"
      className="mx-3 mt-2 flex items-start gap-2 rounded-xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] px-3 py-2 text-[12px] font-bold text-ink"
    >
      <span className="flex-1">{tutorEcho.text}</span>
      <button
        type="button"
        onClick={clearTutorEcho}
        aria-label="إخفاء رسالة التأكيد"
        className="text-ink/50 hover:text-ink"
      >
        ✕
      </button>
    </div>
  );
}
