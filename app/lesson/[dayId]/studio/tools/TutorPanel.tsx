"use client";

import React, { useCallback, useEffect, useRef } from "react";
import { UnifiedChat } from "@/components/unified-ai/UnifiedChat";
import { parseExplainSlideIntent } from "@/lib/lesson/unit-explanations";
import { useLessonStudio, useTutorContext } from "../LessonStudioProvider";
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
  const { dockId, dockFull, setActiveTab, tutorAsk, clearTutorSelection, studioSourceMaterial } =
    useLessonStudio();
  const tutorContext = useTutorContext();
  const holderRef = useRef<HTMLDivElement | null>(null);
  const inDock = dockId === "tutor";

  // 🧩 كشف «اشرح slide N» على رسالة الطالب (client-side قبل الإرسال):
  // بيجيب نص الوحدة المطلوبة ويحطه في سياق الـ Tutor — توجيه مباشر للوحدة.
  const augmentContext = useCallback(
    (prompt: string, ctx: Record<string, unknown>): Record<string, unknown> => {
      const material = studioSourceMaterial;
      if (!material) return ctx;
      const unitNumber = parseExplainSlideIntent(prompt, material.units.length);
      if (!unitNumber) return ctx;
      const unit = material.units.find((u) => u.number === unitNumber);
      if (!unit) return ctx;
      const unitLine = [
        `🎯 الطالب طلب شرح ${unit.label} (وحدة ${unit.number} من ${material.units.length}) من مادة الدرس "${material.fileName}" — توجّه للوحدة دي مباشرة واشرحها.`,
        `نص الوحدة:\n«${unit.text.slice(0, 2500)}»`,
        "التزم بمحتوى الوحدة دي — لو محتاج سياق أوسع اذكر إنها جزء من محاضرة أكبر.",
      ].join("\n");
      return {
        ...ctx,
        studioContext: [typeof ctx.studioContext === "string" && ctx.studioContext ? ctx.studioContext : "", unitLine]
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
        <UnifiedChat
          compact={inDock && !dockFull}
          quickPrompts={quickPrompts}
          inputPlaceholder="اسأل Magic عن أي حاجة مش فاهمها…"
          augmentContext={augmentContext}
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
        {/* سلوتة اللوحة — الـ holder بيجي هنا لما اللوحة تفتح */}
        <div id="studio-tutor-dock-slot" className="flex-1 min-h-0" />
      </div>
    </DockPanel>
  );
}
