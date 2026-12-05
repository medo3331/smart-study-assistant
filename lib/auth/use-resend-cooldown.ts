"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * عدّاد تهدئة لزرار «إعادة إرسال الكود».
 *
 * Supabase نفسه بيطبّق حد أدنى 60 ثانية بين رسائل التأكيد، لكن الزرار كان
 * بيتقدر يتضغط بلا حدود — كل ضغطة طلب إرسال جديد (وده يتضاعف لما نركّب
 * Send Email Hook: كل ضغطة = رسالة فعلية من مزود البريد بتكلف). العدّاد
 * بيبدأ أول ما شاشة الكود تظهر، ومش بس عند الضغط.
 */
export function useResendCooldown(seconds = 60): {
  remaining: number;
  canResend: boolean;
  start: () => void;
} {
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (remaining <= 0) return;
    const id = setTimeout(() => setRemaining((r) => r - 1), 1000);
    return () => clearTimeout(id);
  }, [remaining]);

  const start = useCallback(() => setRemaining(seconds), [seconds]);

  return { remaining, canResend: remaining <= 0, start };
}
