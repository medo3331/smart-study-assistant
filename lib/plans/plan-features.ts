import {
  IMAGE_MODELS_BY_TIER,
  SERVICE_REGISTRY,
  type AiServiceId,
  type ServiceTier,
} from "@/lib/ai/service-registry";
import {
  MAGIC_EDITIONS,
  magicEditionForPlan,
  normalizeMagicPlanKey,
  type MagicEdition,
  type MagicPlanKey,
} from "@/lib/ai/magic-editions";
import type { ImageModel } from "@/lib/ai/image-generator";

/**
 * 📦 PLAN_FEATURES — مصدر الحقيقة الموحّد لمميزات الباقات.
 *
 * يجمع في مكان واحد ما كان مبعثراً بين ثلاثة سجلات:
 *   · حدود نافذة الشات (chat-usage + SQL) — هنا الأرقام، والتنفيذ الذري في القاعدة.
 *   · إصدار ماجيك لكل باقة (magic-editions).
 *   · حدود الخدمات اليومية وموديلات الصور (service-registry).
 *
 * ⚠️ أي تغيير رقم هنا لازم يرافقه: (1) migration SQL matching لحد النافذة،
 * (2) اختبار plan-features يتحقق من التطابق مع السجلات المصدر.
 * الصفحات (pricing / balance / chat header) تقرأ من هنا — لا أرقام مكررة في الواجهات.
 */
export type { ServiceTier, MagicPlanKey };

export const CHAT_WINDOW_HOURS = 5;

/** 🪟 حد رسائل الشات داخل النافذة (5 ساعات) — قرار منتج 2026-12-30. */
export const CHAT_WINDOW_LIMITS: Record<ServiceTier, number> = {
  free: 50,
  basic: 100,
  pro: 200,
  ultra: 350,
};

export function chatWindowLimitForTier(tier: string | null | undefined): number {
  const normalized = normalizeMagicPlanKey(tier ?? "");
  return normalized ? CHAT_WINDOW_LIMITS[normalized] : CHAT_WINDOW_LIMITS.free;
}

export interface PlanServiceFeature {
  id: AiServiceId;
  labelAr: string;
  dailyLimit: number;
  upgradeHintAr?: string;
}

export interface PlanFeatures {
  tier: ServiceTier;
  chatWindowLimit: number;
  chatWindowHours: number;
  /** أعلى إصدار ماجيك **نشط** متاح للباقة — هذا ما يراه المستخدم في الشات. */
  edition: MagicEdition | undefined;
  /** كل الإصدارات المشمولة في الباقة (بما فيها planned للعرض فقط). */
  editions: MagicEdition[];
  services: PlanServiceFeature[];
  imageModels: ImageModel[];
}

/** مميزات باقة واحدة — تُبنى من السجلات المصدر مباشرة، لا تُنسخ أرقامها هنا. */
export function getPlanFeatures(tierInput: string | null | undefined): PlanFeatures {
  const tier = (normalizeMagicPlanKey(tierInput ?? "") ?? "free") as ServiceTier;
  return {
    tier,
    chatWindowLimit: CHAT_WINDOW_LIMITS[tier],
    chatWindowHours: CHAT_WINDOW_HOURS,
    edition: magicEditionForPlan(tier),
    editions: MAGIC_EDITIONS.filter((e) => e.plans.includes(tier)),
    services: Object.values(SERVICE_REGISTRY).map((s) => ({
      id: s.id,
      labelAr: s.labelAr,
      dailyLimit: s.dailyLimits[tier],
      upgradeHintAr: s.upgradeHintAr,
    })),
    imageModels: IMAGE_MODELS_BY_TIER[tier],
  };
}

export const ALL_PLAN_FEATURES: PlanFeatures[] = (
  ["free", "basic", "pro", "ultra"] as ServiceTier[]
).map(getPlanFeatures);
