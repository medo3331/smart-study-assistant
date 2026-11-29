"use client";

import React, { useEffect, useRef } from "react";
import { UnifiedChat } from "@/components/unified-ai/UnifiedChat";
import { EXPLANATION_MODES, EXPLANATION_MODE_LABELS } from "@/lib/lesson/explanations";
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
  const { activeTab, setExplanationMode, tutorAsk, clearTutorSelection, tutorPanelShown } = useLessonStudio();
  const tutorContext = useTutorContext();
  const holderRef = useRef<HTMLDivElement | null>(null);
  const inTab = activeTab === "tutor";

  // ⚡ أزرار سريعة (P2): ضغطة واحدة = تحديد طريقة الشرح + سؤال الشات بنفس الوضع.
  const quickPrompts = [
    ...EXPLANATION_MODES.map((mode) => ({
      label: EXPLANATION_MODE_LABELS[mode],
      prompt: `اشرح لي درس «${tutorContext().lesson.title}» بـ${EXPLANATION_MODE_LABELS[mode]}.`,
      onClick: () => setExplanationMode(mode),
    })),
    // ⚖️ Compare Mode — زر سريع في الـ Tutor (المسار المخزّن جوه تاب Learn).
    {
      label: "⚖️ قارن مفهومين",
      prompt: `اقترح أهم مفهومين في درس «${tutorContext().lesson.title}» يستحقوا المقارنة، وقارن بينهم في جدول (أوجه تشابه / أوجه اختلاف / متى تستخدم كل واحد) — وبعد كده استخدم زر «⚖️ قارن بين مفهومين» في تاب الشرح عشان المقارنة تتخزّن.`,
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
      width={420}
      height={640}
      minWidth={340}
      minHeight={380}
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
