"use client";

import ServiceTabs from "../components/ServiceTabs";
import { HUB_LOUNGE_TABS } from "../components/hub-loaders";
import { HubEmbedContext } from "../components/HubEmbedContext";
import { PathSystemBanner } from "@/components/PathSystemBanner";

/* ==========================================================================
   🎮 المجتمع والترفيه — /dashboard/lounge

   جزء مستقل مفصول عن المركز الموحد: المجتمع، الرسائل، الإحالات،
   الألعاب، المكافآت، والمتجر — بنفس واجهة التابات والتحميل الكسول.
   ========================================================================== */

export default function LoungePage() {
  return (
    <HubEmbedContext.Provider value={true}>
      <div className="mx-auto max-w-6xl px-4 pt-4">
        <PathSystemBanner only="social" />
      </div>
      <ServiceTabs
        basePath="/dashboard/lounge"
        groups={HUB_LOUNGE_TABS}
        title="المجتمع والترفيه"
        lede="زمايلك وألعابك ومكافآتك — استراحة دراستك في مكان واحد."
        crumbRoot="المجتمع والترفيه"
        withFilter
      />
    </HubEmbedContext.Provider>
  );
}
