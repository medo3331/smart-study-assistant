"use client";

import React, { useCallback, useEffect, useRef } from "react";
import { UnifiedChat } from "@/components/unified-ai/UnifiedChat";
import { EXPLANATION_MODES, EXPLANATION_MODE_LABELS } from "@/lib/lesson/explanations";
import { parseExplainSlideIntent } from "@/lib/lesson/unit-explanations";
import { useLessonStudio, useTutorContext } from "../LessonStudioProvider";
import VoiceTutorBar from "./VoiceTutorBar";
import FloatingWindow from "../FloatingWindow";

/* ==========================================================================
   TutorPanel — UnifiedChat واحد بحجمين (مطلب «إعادة هيكلة مساحة العمل»):
   **نافذة عائمة** (قبل كده: عمود جانبي ثابت بياخد من عرض المحتوى) + تاب Tutor
   بحجم كامل. **المحادثة واحدة**: UnifiedChat بيتعمله mount مرة واحدة جوه
   TutorChatHost، والـ DOM node بتاعه بيتنقّل بين سلوتي النافذة العائمة
   والتاب (نقل DOM خارج React ⇒ صفر فقدان state).
   النافذة: سحب + resize + تصغير + إغلاق مع زر استعادة — محفوظة لكل درس.
   ========================================================================== */

/** حاوية الـ UnifiedChat الواحدة — بتتنقل بين سلوتة التاب وسلوتة النافذة. */
export function TutorChatHost() {
  const { activeTab, setExplanationMode, tutorAsk, clearTutorSelection, tutorPanelShown, studioSourceMaterial, lastUnitNumber } =
    useLessonStudio();
  const tutorContext = useTutorContext();
  const holderRef = useRef<HTMLDivElement | null>(null);
  const inTab = activeTab === "tutor";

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

  // ⚡ أزرار سريعة (P2): ضغطة واحدة = تحديد طريقة الشرح + سؤال الشات بنفس الوضع.
  const tcNow = tutorContext();
  const unitCount = studioSourceMaterial?.units.length ?? 0;
  // 📄 «اشرح Slide رقم…» — آخر وحدة فتحها الطالب (أو الأولى) + اللي بعدها.
  const focusUnit = lastUnitNumber && lastUnitNumber >= 1 && lastUnitNumber <= unitCount ? lastUnitNumber : 1;
  const unitQuickPrompts =
    studioSourceMaterial && unitCount > 0
      ? [
          {
            label: `📄 اشرح Slide ${focusUnit}`,
            prompt: `اشرح slide ${focusUnit} من مادة الدرس`,
            onClick: () => {},
          },
          ...(focusUnit < unitCount
            ? [
                {
                  label: `📄 اشرح Slide ${focusUnit + 1}`,
                  prompt: `اشرح slide ${focusUnit + 1} من مادة الدرس`,
                  onClick: () => {},
                },
              ]
            : []),
        ]
      : [];
  const quickPrompts = [
    ...unitQuickPrompts,
    ...EXPLANATION_MODES.map((mode) => ({
      label: EXPLANATION_MODE_LABELS[mode],
      prompt: `اشرح لي درس «${tcNow.lesson.title}» بـ${EXPLANATION_MODE_LABELS[mode]}.`,
      onClick: () => setExplanationMode(mode),
    })),
    // ⚖️ Compare Mode — زر سريع في الـ Tutor (المسار المخزّن جوه تاب Learn).
    {
      label: "⚖️ قارن مفهومين",
      prompt: `اقترح أهم مفهومين في درس «${tcNow.lesson.title}» يستحقوا المقارنة، وقارن بينهم في جدول (أوجه تشابه / أوجه اختلاف / متى تستخدم كل واحد) — وبعد كده استخدم زر «⚖️ قارن بين مفهومين» في تاب الشرح عشان المقارنة تتخزّن.`,
      onClick: () => {},
    },
  ];

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const target = inTab
      ? document.getElementById("studio-tutor-tab-slot")
      : document.getElementById("studio-tutor-panel-slot");
    // نقل الـ DOM node من غير لمس React — الـ state بتاع الشات بيفضل زي ما هو.
    if (target && holder.parentElement !== target) target.appendChild(holder);
    // tutorPanelShown: النافذة العائمة اتفتحت/اتقفلت ⇒ أعِد المحاولة (السلوتة بتتركيب/بتتفصل).
  }, [inTab, tutorPanelShown]);

  const tc = tutorContext();

  return (
    /* الغلاف الأصلي مخفي — الـ holder بيتنقل لسلوته في أول effect (قبل الرسم البصري عمليًا). */
    <div style={{ display: "none" }}>
      <div ref={holderRef} className="h-full">
        <UnifiedChat
          compact={!inTab}
          quickPrompts={quickPrompts}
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

/** النافذة العائمة للمساعد — مكان الـ panel الجانبي القديم (xl+ بس؛
 *  الموبايل والتاب هو السطح عبر زر ✨ العائم والـ bottom bar). */
export default function TutorPanel() {
  const { lesson, setTutorPanelShown, activeTab } = useLessonStudio();
  const chatInTab = activeTab === "tutor";

  return (
    <FloatingWindow
      id="tutor"
      dayId={lesson.dayId}
      title="مساعد Magic — واعي بالدرس"
      icon="✨"
      open
      onVisibleChange={setTutorPanelShown}
      /* 📐 مقاس مريح للشات كامل (إصلاح «مكان الكتابة مش بيظهر»): الأرضية
         العالية بتمنع انضغاط النافذة، ومكان الإدخال ثابت باين دايمًا. */
      width={440}
      height={640}
      minWidth={360}
      minHeight={480}
      mobile="desktop-only"
      ariaLabel="مساعد Magic AI — نافذة عائمة"
    >
      <div dir="rtl" className="h-full flex flex-col overflow-hidden">
        {/* 🎙️ Voice Tutor — إدخال صوتي + قراءة الشرح (Web Speech API الأصلي) — من main */}
        <VoiceTutorBar />
        {chatInTab && (
          <p className="px-4 py-3 text-xs text-ink-soft leading-relaxed border-b border-[var(--border)] shrink-0">
            المحادثة مفتوحة دلوقتي في تاب «مساعد الدرس» بحجم كامل — رجّع أي تاب تاني وهترجع هنا مصغّرة بنفس الرسائل.
          </p>
        )}
        {/* سلوتة النافذة — الـ holder بيجي هنا لما التاب النشط مش tutor */}
        <div id="studio-tutor-panel-slot" className="flex-1 min-h-0" />
      </div>
    </FloatingWindow>
  );
}
