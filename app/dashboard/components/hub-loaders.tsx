"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { HUB_CORE_GROUPS, HUB_LOUNGE_GROUPS, type HubLinkGroup } from "./hub-links";

/* ==========================================================================
   ⚡ لوادر مكوّنات التابات — كل مكوّن بيجي في حزمة لوحده أول ما تابه يتفتح
   (بيتعمل dynamic على مستوى الموديل فمفيش كومبوننت جديد كل رندر)
   ========================================================================== */

const page = (importFn: () => Promise<{ default: ComponentType }>): (() => Promise<ComponentType>) =>
  () => importFn().then((m) => m.default as ComponentType);

export type HubLoader = () => Promise<ComponentType>;

export const LOADERS: Record<string, HubLoader> = {
  courses: page(() => import("@/app/dashboard/courses/page")),
  lessons: page(() => import("@/app/lessons/page")),
  workspace: page(() => import("@/app/dashboard/workspace/page")),
  slides: page(() => import("@/app/dashboard/slides/page")),
  ai_chat: () => import("@/components/unified-ai/UnifiedChat").then((m) => m.UnifiedChat as ComponentType),
  create: () => import("@/components/ai/AiStudioTabs").then((m) => m.AiStudioTabs as ComponentType),
  planner: page(() => import("@/app/dashboard/planner/page")),
  missions: page(() => import("@/app/missions/page")),
  notebook: () => import("@/components/notes/NotesLibrary").then((m) => m.default as ComponentType),
  tracks: page(() => import("@/app/dashboard/tracks/page")),
  worship: page(() => import("@/app/worship/page")),
  progress: page(() => import("@/app/dashboard/progress/page")),
  achievements: page(() => import("@/app/dashboard/achievements/page")),
  inventory: page(() => import("@/app/inventory/page")),
  community: page(() => import("@/app/community/page")),
  inbox: () => import("@/components/messaging/InboxClient").then((m) => m.default as ComponentType),
  referrals: page(() => import("@/app/dashboard/referrals/page")),
  shop: page(() => import("@/app/shop/page")),
  games: page(() => import("@/app/games/page")),
  rewards: page(() => import("@/app/rewards/page")),
  balance: page(() => import("@/app/dashboard/balance/page")),
  profile: page(() => import("@/app/dashboard/profile/page")),
  settings: page(() => import("@/app/dashboard/settings/page")),
  career: page(() => import("@/app/dashboard/career/page")),
};

/** يربط كل بند بكومبوننت تابه (dynamic مرة واحدة على مستوى الموديل) */
export function withComps(groups: HubLinkGroup[]): { id: string; label: string; latin?: string; items: { id: string; label: string; latin?: string; service?: string; href?: string; comp?: ComponentType }[] }[] {
  const cache = new Map<string, ComponentType>();
  const compFor = (id: string): ComponentType | undefined => {
    const loader = LOADERS[id];
    if (!loader) return undefined;
    let c = cache.get(id);
    if (!c) {
      c = dynamic(loader, {
        ssr: false,
        loading: () => (
          <div className="space-y-3" aria-busy="true">
            <div className="h-24 rounded-2xl bg-[var(--rule)] animate-pulse" aria-hidden />
            <div className="h-48 rounded-2xl bg-[var(--rule)] animate-pulse" aria-hidden />
          </div>
        ),
      });
      cache.set(id, c);
    }
    return c;
  };
  return groups.map((g) => ({
    ...g,
    items: g.items.map((i) => ({ ...i, comp: compFor(i.id) })),
  }));
}

/** مجموعات المركز الموحد (الدراسة) جاهزة بالكومبوننتات */
export const HUB_CORE_TABS = withComps(HUB_CORE_GROUPS);

/** مجموعات المجتمع والترفيه جاهزة بالكومبوننتات */
export const HUB_LOUNGE_TABS = withComps(HUB_LOUNGE_GROUPS);
