"use client";

import ServiceTabs from "../components/ServiceTabs";
import { HUB_CORE_TABS } from "../components/hub-loaders";
import { HubEmbedContext } from "../components/HubEmbedContext";
import { PathSystemBanner } from "@/components/PathSystemBanner";

/* ==========================================================================
   🏛️ المركز التعليمي الموحد — /dashboard/hub

   صفحات الدراسة والخدمات الأساسية في تابات، مع فلتر بيصنّف الصفحات
   حسب الخدمة اللي بتقدمها (مذاكرة، امتحانات، ذكاء اصطناعي، تنظيم…).
   المجتمع والترفيه والباقة والرصيد ليهم أقسامهم المنفصلة —
   /dashboard/lounge والقايمة الجانبية.
   ========================================================================== */

export default function HubPage() {
  return (
    <HubEmbedContext.Provider value={true}>
      <div className="mx-auto max-w-6xl px-4 pt-4">
        <PathSystemBanner only="lessons" />
      </div>
      <ServiceTabs
        basePath="/dashboard/hub"
        groups={HUB_CORE_TABS}
        title="المركز التعليمي الموحد"
        lede="صفحات دراستك التعليمية في مكان واحد — استخدم الفلتر عشان تصنّفها حسب الخدمة."
        crumbRoot="المركز التعليمي الموحد"
        withFilter
      />
    </HubEmbedContext.Provider>
  );
}
