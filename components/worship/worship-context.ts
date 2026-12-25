"use client";

import { createContext, useContext } from "react";
import type { UseWorshipDataReturn } from "@/hooks/useWorshipData";
import type { RewardToastState } from "./RewardToast";

/* ==========================================================================
   كونتكستات مركز العبادات — مفصولة عن WorshipChrome عشان المكونات الخفيفة
   (زي WorshipReminders على مستوى التطبيق كلها في app/layout.tsx) تقدر تقراها
   من غير ما تسحب كود الـ Sidebar والشِل بتاع صفحات العبادات في الباندل.
   ========================================================================== */

export interface WorshipRewardContextValue {
  toast: RewardToastState | null;
  showReward: (coins: number, label?: string) => void;
  clearReward: () => void;
}

export const WorshipRewardContext = createContext<WorshipRewardContextValue>({
  toast: null,
  showReward: () => {},
  clearReward: () => {},
});

export const WorshipDataContext = createContext<UseWorshipDataReturn | null>(
  null,
);

/** حالة المكافأة المشتركة — للتوست بعد تأكيد السيرفر. */
export function useWorshipReward(): WorshipRewardContextValue {
  return useContext(WorshipRewardContext);
}

/** بيانات العبادة المشاركة — null خارج WorshipChrome. */
export function useSharedWorshipData(): UseWorshipDataReturn | null {
  return useContext(WorshipDataContext);
}
