"use client";

import { useEffect, useMemo, useState } from "react";
import { MessageCircle, X } from "lucide-react";
import {
  getPersonalAssistantBriefing,
} from "@/lib/personal-assistant/briefing";
import type { PersonalAssistantContext } from "@/lib/personal-assistant/context";

/* ==========================================================================
   بانر المساعد الشخصي — يظهر مرة واحدة أعلى الداشبورد ثم يختفي

   بديل قسم «المساعد الشخصي» الكبير: رسالة ترحيب واحدة في بانر رفيع
   مع زر يفتح الشات الموحد (/chat). عند الإغلاق بنحفظ مفتاح في
   localStorage فما يظهرش تاني (المساعد الأصلي بقاله في /chat).
   ========================================================================== */

const DISMISS_KEY = "magicly_assistant_banner_dismissed";

export function AssistantGreetingBanner({
  context,
  onStart,
}: {
  context?: PersonalAssistantContext;
  /** يفتح الشات الموحد بنفس سياق الدرس الحالي */
  onStart: () => void;
}) {
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    // قراءة localStorage بعد الماونت عشان مفيش hydration mismatch
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage نظام خارجي؛ القراءة بعد الماونت مقصودة
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  const ctx: PersonalAssistantContext = useMemo(() => {
    if (context) return context;
    return {
      userName: "",
      role: null,
      studentLevel: null,
      subject: null,
      streak: 0,
      xp: 0,
      studyProgress: null,
      goals: null,
      recentActivity: null,
    };
  }, [context]);

  const briefing = useMemo(
    () => getPersonalAssistantBriefing({ ctx }),
    [ctx],
  );

  if (dismissed !== false) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
  };

  // أول سطر من الرسالة بس — البانر بيرفّع مش بيحكي
  const greeting = briefing.baseMessage.split("\n")[0];

  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-2xl border border-[var(--rule)] px-4 py-3"
      style={{ backgroundColor: "var(--card-primary)", boxShadow: "0 2px 10px var(--shade)" }}
    >
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
        style={{ backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" }}
        aria-hidden
      >
        <MessageCircle size={18} />
      </span>
      <p className="min-w-0 flex-1 text-sm font-semibold text-[var(--text)] leading-relaxed">
        {greeting}
      </p>
      <button
        type="button"
        onClick={onStart}
        className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-white transition hover:opacity-90"
      >
        ابدأ محادثتك
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="إغلاق ترحيب المساعد — لن يظهر مرة أخرى"
        className="shrink-0 rounded-full p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--rule)] hover:text-[var(--text)]"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
