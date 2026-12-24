"use client";

import { useCallback, useState, type ReactNode } from "react";
import { CostConfirm } from "@/components/ui/CostConfirm";
import { COST_CONFIRM_THRESHOLD_CREDITS, estimateTtsCreditsFromChars } from "@/lib/usage-estimate";

/**
 * useTtsConfirm — تأكيد التكلفة قبل أي تشغيل صوتي طويل (TTS).
 * الاستخدام: لفّ الدالة اللي بتعمل fetch لـ /api/voice/speak
 *   const { request, confirmElement } = useTtsConfirm();
 *   request(text, (t) => playInner(t));
 *   … {confirmElement} جوه الـ JSX.
 * النصوص القصيرة (< ٥ كريدت) بتتشغل عادي من غير تأكيد.
 */
export function useTtsConfirm() {
  const [pending, setPending] = useState<{ text: string; run: (text: string) => void } | null>(null);

  const request = useCallback((text: string, run: (text: string) => void | Promise<void>) => {
    if (estimateTtsCreditsFromChars(text.length) >= COST_CONFIRM_THRESHOLD_CREDITS) {
      setPending({ text, run: (t) => { void run(t); } });
      return;
    }
    void run(text);
  }, []);

  const confirmElement: ReactNode = (
    <CostConfirm
      open={pending !== null}
      title="تشغيل صوتي طويل"
      message={
        pending
          ? `النص ده هيتحول لكلام ≈ ${estimateTtsCreditsFromChars(pending.text.length).toLocaleString("ar-EG")} كريدت. تحب تسمعه؟`
          : ""
      }
      onConfirm={() => {
        const p = pending;
        setPending(null);
        p?.run(p.text);
      }}
      onCancel={() => setPending(null)}
    />
  );

  return { request, confirmElement };
}
