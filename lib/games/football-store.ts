/**
 * Football Store 🏪 — عقد المتجر (db/143 — Football Universe Phase 6).
 *
 * ⚠️ الـ seed لازم يفضل مطابق لـ insert football_store_items في db/143-store.sql:
 *   - نفس الـ ids والـ kinds والأسماء والأسعار والندرة وبنفس الترتيب.
 * الاختبارات بتضمن التطابق (tests/football-store.test.ts) — زي معادلة
 * formations في db/137.
 *
 * كل الكتابة عبر RPCs سيرفر-أوثوريتيتيف — السعر مصدره السيرفر
 * (football_store_items) والواجهة بتعرض أسعار هذا الملف للعرض فقط.
 * الخصم في coin_ledger (source: football_store / football_legend) —
 * نفس عقد الاقتصاد الموحد (db/113). المتجر صرف فقط.
 */

import type { Rarity } from "@/lib/games/football";

export type FootballStoreKind =
  | "kit"
  | "crest"
  | "celebration"
  | "ball"
  | "banner"
  | "stadium_look";

export type FootballStoreItem = {
  id: string;
  kind: FootballStoreKind;
  label: string;
  emoji: string;
  rarity: Rarity;
  price: number;
};

/** صف من football_store_list — الكتالوج + حالة الملكية والتلبس */
export type FootballStoreListRow = FootballStoreItem & {
  purchased: boolean;
  equipped: boolean;
};

/**
 * الكتالوج الثابت — مطابق لـ db/143-store.sql (١٨ عنصر، أسعار ١٥٠..٢٥٠٠).
 * كل الأسماء والتصاميم خيالية بالكامل.
 */
export const FOOTBALL_STORE_ITEMS: FootballStoreItem[] = [
  { id: "kit_stripe", kind: "kit", label: "طقم الخطوط السماوية", emoji: "👕", rarity: "common", price: 150 },
  { id: "crest_star", kind: "crest", label: "شعار النجمة", emoji: "⭐", rarity: "common", price: 150 },
  { id: "ball_classic", kind: "ball", label: "كرة الكلاسيك", emoji: "⚽", rarity: "common", price: 200 },
  { id: "kit_neon", kind: "kit", label: "طقم النيون", emoji: "🟢", rarity: "uncommon", price: 250 },
  { id: "crest_wolf", kind: "crest", label: "شعار الذئب", emoji: "🐺", rarity: "uncommon", price: 300 },
  { id: "celeb_robot", kind: "celebration", label: "رقصة الروبوت", emoji: "🤖", rarity: "uncommon", price: 350 },
  { id: "banner_thunder", kind: "banner", label: "راية الرعد", emoji: "⚡", rarity: "uncommon", price: 400 },
  { id: "crest_falcon", kind: "crest", label: "شعار الصقر", emoji: "🦅", rarity: "rare", price: 500 },
  { id: "celeb_fireworks", kind: "celebration", label: "احتفال الألعاب النارية", emoji: "🎆", rarity: "rare", price: 600 },
  { id: "banner_magic", kind: "banner", label: "راية ماجِك", emoji: "🪄", rarity: "rare", price: 700 },
  { id: "stadium_look_flame", kind: "stadium_look", label: "أكاليل اللهب", emoji: "🔥", rarity: "rare", price: 800 },
  { id: "kit_gold", kind: "kit", label: "طقم الذهب", emoji: "🟡", rarity: "epic", price: 1000 },
  { id: "crest_pharaoh", kind: "crest", label: "شعار الفرعون", emoji: "🏺", rarity: "epic", price: 1200 },
  { id: "ball_gold", kind: "ball", label: "الكرة الذهبية", emoji: "🥇", rarity: "epic", price: 1500 },
  { id: "kit_dragon", kind: "kit", label: "طقم التنين", emoji: "🐉", rarity: "legendary", price: 2000 },
  { id: "celeb_king", kind: "celebration", label: "احتفال الملك", emoji: "👑", rarity: "legendary", price: 2200 },
  { id: "ball_plasma", kind: "ball", label: "كرة البلازما", emoji: "🔮", rarity: "legendary", price: 2400 },
  { id: "stadium_look_aurora", kind: "stadium_look", label: "إضاءة الشفق", emoji: "🌌", rarity: "legendary", price: 2500 },
];

/** تسميات أنواع العناصر — للفلاتر والعرض */
export const STORE_KIND_META: Record<FootballStoreKind, { label: string; emoji: string }> = {
  kit: { label: "أطقم", emoji: "👕" },
  crest: { label: "شعارات", emoji: "🛡️" },
  celebration: { label: "احتفالات", emoji: "🎉" },
  ball: { label: "كرات", emoji: "⚽" },
  banner: { label: "رايات", emoji: "🚩" },
  stadium_look: { label: "شكل الملعب", emoji: "🏟️" },
};

export const STORE_KINDS = Object.keys(STORE_KIND_META) as FootballStoreKind[];

/** سعر حزمة الأسطورة — مطابق لـ football_legend_pack في db/143 */
export const LEGEND_PACK_PRICE = 5000;
/** احتمال خروج mythic من الحزمة — مطابق لـ random() < 0.10 في db/143 */
export const LEGEND_PACK_MYTHIC_CHANCE = 0.10;
