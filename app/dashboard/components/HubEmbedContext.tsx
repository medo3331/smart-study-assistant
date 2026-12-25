"use client";

import { createContext, useContext } from "react";

/* ==========================================================================
   سياق التضمين في المركز التعليمي الموحد (/dashboard/hub)

   الصفحات المدموجة كتابات في المركز ما لازمش تبني شريطها الجانبي
   أو حشوها الكامل — المركز هو اللي بيدير التخطيط. PageShell بيقرأ
   السياق ده وبيرندر نسخة مضمومة من غير NavRail.
   ========================================================================== */

export const HubEmbedContext = createContext(false);

export function useHubEmbedded(): boolean {
  return useContext(HubEmbedContext);
}
