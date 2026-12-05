/**
 * Transfer Market — عقد سوق الانتقالات بنظام الفاوضات (OSM-style) — db/148.
 *
 * ⚠️ القيم والأحكام كلها من السيرفر:
 *   - قيمة اللاعب في الـ Pool محسوبة في football_transfer_pool من
 *     football_rarity_price × معامل العمر × فجوة الـ Potential (db/137 + db/148).
 *   - حدود الفاوضة والعرض والمضادات كلها بتتحقق في الدوال — الأرقام هنا
 *     للعرض والحماية الاستباقية في الواجهة فقط.
 * كل الكتابة عبر RPCs — الواجهة مالهاش وصول مباشر لجداول db/148.
 *
 * 🪪 أسماء اللاعبين (فريقك + الـ Pool) سيرفر-سايد ديناميكية من
 *    football_player_name(p_nation) — db/152: اسم واقعي حسب جنسية اللاعب.
 *    مفيش ثوابت أسماء لاعبين هنا — ثابت الأندية تحت بس (أندية، مش لاعبين).
 */

import type { FootballPosition, Rarity } from "./football";

/** حجم الـ Pool — نفس v_need في football_transfer_pool (db/148) */
export const TRANSFER_POOL_SIZE = 24;

/** حد المضاد: من ٠.٨٥ × القيمة فما فوق بيقابل بمضاد — نفس ceil(value * 0.85) */
export const TRANSFER_COUNTER_THRESHOLD = 0.85;

/** سقف الفاوضات الفاشلة (مضادات + رفضات) على نفس اللاعب — نفس db/148 */
export const TRANSFER_MAX_FAILED_NEGOS = 3;

/** حدود سعر العرض: من ٠.٦ × القيمة لـ ٣ × القيمة — نفس football_transfer_list_own */
export const TRANSFER_LIST_MIN_RATIO = 0.6;
export const TRANSFER_LIST_MAX_RATIO = 3;

/** صلاحية قائمة البيع بالساعات — نفس interval '48 hours' في db/148 */
export const TRANSFER_LISTING_HOURS = 48;
/** صلاحية عرض الـ AI الوارد بالساعات — نفس interval '1 hour' في db/148 */
export const TRANSFER_BID_TTL_HOURS = 1;
/** أقصى عدد عروض AI يولّدها الـ tick في المرة — نفس db/148 */
export const TRANSFER_MAX_TICK_OFFERS = 2;

/** حدود العرض على لاعب من الـ Pool (فحص استباقي في الواجهة — الحكم عند السيرفر) */
export const TRANSFER_OFFER_MIN = 1;
export const TRANSFER_OFFER_MAX = 10_000_000;

/**
 * أندية العالم الخيالية للعروض — مطابقة لمصفوفة v_clubs في
 * football_transfer_pool (db/148). بتظهر في البطاقات وفي عروض الـ AI.
 */
export const WORLD_CLUB_NAMES = [
  "Inter Volcano", "Real Sirocco", "Atlético Nova", "Borussia Mysteria",
  "Olympique Mirage", "Cairo Comets", "Riyadh Rovers", "Casablanca Storm",
  "Tokyo Zenith", "São Paulo Specter", "London Lions", "Marseille Mist",
  "Milan Meteor", "Berlin Bolt", "Amman Falcones", "Dakar Dynamo",
  "Seville Sultans", "Porto Phantom",
] as const;

/* ------------------------------------------------------------------ */
/* صفوف الجداول (db/148) — قراءة فقط من الواجهة                        */
/* ------------------------------------------------------------------ */

export type WorldPlayerRow = {
  id: string;
  user_id: string;
  name: string;
  position: FootballPosition;
  age: number;
  foot: "right" | "left";
  rarity: Rarity;
  overall: number;
  potential: number;
  attrs: Record<string, number>;
  value: number;
  world_club_name: string;
  created_at: string;
};

export type TransferListingRow = {
  id: string;
  user_id: string;
  player_id: string;
  ask_price: number;
  status: "open" | "sold" | "cancelled";
  expires_at: string;
  created_at: string;
};

export type TransferBidRow = {
  id: string;
  user_id: string;
  listing_id: string | null;
  world_player_id: string | null;
  bidder: "ai" | "user";
  amount: number;
  status: "pending" | "accepted" | "rejected" | "countered";
  counter_amount: number | null;
  expires_at: string;
  created_at: string;
};

/* ------------------------------------------------------------------ */
/* نتائج الـ RPCs — نفس jsonb_build_object في db/148                    */
/* ------------------------------------------------------------------ */

export type NegotiateResult = {
  status: "accepted" | "countered" | "rejected";
  /** في القبول: اللاعب الجديد في فريقك */
  player_id?: string;
  paid?: number;
  balance?: number;
  /** في المضاد: السعر المضاد — تعاود النداء بـ p_offer = counter */
  counter?: number;
  value?: number;
};

export type ListOwnResult = {
  listing_id: string;
  ask: number;
  min: number;
  max: number;
};

export type RespondResult = {
  status: "accepted" | "rejected";
  earned?: number;
  balance?: number;
};
