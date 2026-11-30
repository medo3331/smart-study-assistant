/**
 * 💵 Football Cash — الجنيه المصري: عملة كرة القدم الجديدة (db/151).
 *
 * ⚠️⚠️ الجنيه المصري هنا **عملة داخل اللعبة (in-game cash)** — مش فلوس
 * حقيقية، مفيش شرا بالفلوس ولا أي مسار دفع. كل الأرقام دريمة (fantasy)
 * مستوحاة من سوق الانتقالات المصري.
 *
 * الاقتصاد المثبّت:
 *   - الجنيه = عملة كرة القدم: قيم اللاعبين والشرا والبيع والفاوضات بالجنيه.
 *   - الكوينز تفضل زي ما هي للمتجر التجميلي (db/143) و Legend Pack والأركيد
 *     — الملف ده مش بيلمس coin_ledger إطلاقًا.
 *   - مكاسب: جايزة فوز ماتش (٢–٥م حسب الخصم) + تذاكر الملعب عند كل ماتش
 *     (سعة الملعب × ١٥٠ ج) + جايزة موسم/دوري/كأس (محجوزة — شوف تحت) +
 *     بيع لاعب (نص القيمة). الصرف: شرا اللاعبين. مفيش سقف يومي على الجنيه.
 *
 * القيم الفعلية كلها من السيرفر (value_egp / price_egp / ask_price_egp
 * على الجداول، و football_egp_value هي مصدر الحقيقة) — الجدول هنا مرآة
 * مطابقة لجدول التحويل في db/155-rebalance.sql واختبارات
 * tests/football-rebalance.test.ts + tests/football-cash.test.ts
 * بتضمن تطابق SQL↔lib.
 */

import type { Rarity } from "./football";

/* ------------------------------------------------------------------ */
/* جدول التحويل — مرآة football_egp_value (db/151)                     */
/* ------------------------------------------------------------------ */

/** band الندرة: [أقل Overall، أعلى Overall، أقل قيمة بالمليون، أعلى قيمة بالمليون] */
export type EgpBand = readonly [number, number, number, number];

/**
 * جدول التحويل (مليون جنيه) — interpolation خطي للـ Overall جوه band الندرة
 * (⚖️ db/155 rebalance — بدل مقياس db/151 المتضخم قصاد مكاسب الماتش):
 *   common    (45–59) → 0.8–2م · uncommon (60–69) → 2.5–5م
 *   rare      (70–79) → 6–11م · epic (80–87) → 12–22م
 *   legendary (88–93) → 25–45م · mythic (94–97) → 60–90م
 * المعادلة: value_egp = (lowM + (ovr − lowOvr) / (highOvr − lowOvr)
 *                        × (highM − lowM)) × 1,000,000
 * بالكسب المتوسط ≈ ٣٫٥م لكل ماتش فوز: rare ≈ ٢–٣ ماتشات، epic ≈ ٥،
 * legendary ≈ ١٠، mythic ≈ ٢١ (عينات في tests/football-rebalance.test.ts).
 */
export const EGP_VALUE_BANDS_M: Record<Rarity, EgpBand> = {
  common: [45, 59, 0.8, 2],
  uncommon: [60, 69, 2.5, 5],
  rare: [70, 79, 6, 11],
  epic: [80, 87, 12, 22],
  legendary: [88, 93, 25, 45],
  mythic: [94, 97, 60, 90],
};

/** القيمة السوقية بالجنيه — نفس معادلة football_egp_value في db/155 */
export function egpValue(rarity: Rarity, overall: number): number {
  const [lowOvr, highOvr, lowM, highM] = EGP_VALUE_BANDS_M[rarity] ?? EGP_VALUE_BANDS_M.common;
  const span = Math.max(1, highOvr - lowOvr);
  const clamped = Math.max(lowOvr, Math.min(highOvr, overall));
  return Math.round((lowM + ((clamped - lowOvr) / span) * (highM - lowM)) * 1_000_000);
}

/* ------------------------------------------------------------------ */
/* الثوابت الاقتصادية — مطابقة لرأس db/151-cash.sql                    */
/* ------------------------------------------------------------------ */

/** رصيد بداية النادي — حركة opening (source 'club_opening') في أول نداء رصيد */
export const CASH_START = 30_000_000;

/** سعر التذكرة — إيراد الملعب = سعة الملعب × ١٥٠ ج لكل ماتش بيتلعب */
export const TICKET_PRICE = 150;

/** سعة الملعب حسب مستوى main_stadium (٠–٥) — نفس football_stadium_capacity */
export const STADIUM_CAPACITY = [8_000, 12_000, 18_000, 25_000, 35_000, 50_000] as const;

/** إيراد تذاكر ماتش — السيرفر هو اللي بيصرفه؛ دي للعرض/الاختبارات */
export function ticketRevenue(stadiumLevel: number): number {
  const level = Math.max(0, Math.min(5, stadiumLevel));
  return STADIUM_CAPACITY[level] * TICKET_PRICE;
}

/**
 * جايزة فوز الماتش: ٢م + (قوة الخصم − ٤٥) × ١٠٠ ألف — مقفولة عند ٥م
 * (نفس معادلة football_match_cash في db/151). الجنيه مالوش سقف يومي.
 */
export function matchWinPrize(oppRating: number): number {
  return Math.min(5_000_000, 2_000_000 + Math.max(0, oppRating - 45) * 100_000);
}

/**
 * 📌 محجوزة — لسه مش مصروفة آليًا: حقنها محتاج إعادة تعريف
 * football_cup_play / football_season_play (نطاق مؤجل موثّق في db/151).
 */
export const LEAGUE_TITLE_PRIZE = 50_000_000;
export const CUP_WIN_PRIZE = 30_000_000;

/** حدود العرض في الفاوضات بالجنيه — نفس حدود football_transfer_negotiate (db/151) */
export const CASH_TRANSFER_OFFER_MIN = 1;
export const CASH_TRANSFER_OFFER_MAX = 500_000_000;

/** أقل استرداد بيع — نفس greatest(500000, …) في football_market_sell (db/151) */
export const CASH_SELL_REFUND_MIN = 500_000;

/** مصادر حركات الجنيه — نفس قائمة football_cash_earn (db/151) */
export const CASH_SOURCES = [
  "club_opening",
  "football_tickets",
  "football_match_cash",
  "football_league_title",
  "football_cup_win_cash",
  "football_sell",
  "football_transfer_sell",
] as const;
export type CashSource = (typeof CASH_SOURCES)[number];

/* ------------------------------------------------------------------ */
/* فورمات الجنيه — «٤٥م ج» / «٣٫٥م ج» / «١٥٠ ألف ج»                    */
/* ------------------------------------------------------------------ */

/** أرقام عربية-هندية (٠١٢…) زي ما مكتوبة في المواصفة */
export function toArabicDigits(s: string): string {
  const d = "٠١٢٣٤٥٦٧٨٩";
  return s.replace(/[0-9]/g, (c) => d[Number(c)]);
}

function trimNum(n: number): string {
  // تقريب لمنزلتين وقطع الأصفار الزائدة — الفاصلة العربية «٫»
  return n.toFixed(2).replace(/\.?0+$/, "").replace(".", "٫");
}

/** فورمات الجنيه: مليون → «٤٥م ج»، ألف → «٣٥٠ ألف ج»، أقل → «٩٩ ج» */
export function formatEgp(n: number): string {
  const sign = n < 0 ? "−" : "";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${sign}${toArabicDigits(trimNum(abs / 1_000_000))}م ج`;
  if (abs >= 1_000) return `${sign}${toArabicDigits(trimNum(abs / 1_000))} ألف ج`;
  return `${sign}${toArabicDigits(String(abs))} ج`;
}

/* ------------------------------------------------------------------ */
/* صفوف الجداول بالجنيه — امتدادات لصفوف lib/games/football.ts (قراءة)  */
/* ------------------------------------------------------------------ */

import type {
  FootballMarketRow,
  FootballPlayerRow,
} from "./football";
import type {
  TransferBidRow,
  TransferListingRow,
  WorldPlayerRow,
} from "./football-transfer";

/** لاعب فريق بالقيمة الجنيه (عمود value_egp على football_players — db/151) */
export type FootballPlayerCashRow = FootballPlayerRow & { value_egp?: number | null };

/** قائمة سوق سريع بالسعر الجنيه (عمود price_egp على football_market — db/151) */
export type FootballMarketCashRow = FootballMarketRow & { price_egp?: number | null };

/** لاعب الـ Pool بالقيمة الجنيه (عمود value_egp على football_world_players — db/151) */
export type WorldPlayerCashRow = WorldPlayerRow & { value_egp?: number | null };

/** معروض بيع بالسعر الجنيه (عمود ask_price_egp على football_transfer_listings — db/151) */
export type TransferListingCashRow = TransferListingRow & { ask_price_egp?: number | null };

/** سجل خزينة الجنيه — قراءة فقط (football_cash_ledger) */
export type CashLedgerRow = {
  id: string;
  user_id: string;
  source: CashSource;
  amount: number; // موجب كسب / سالب صرف
  ref_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

/* ------------------------------------------------------------------ */
/* نتائج الـ RPCs بالجنيه — نفس jsonb_build_object في db/151           */
/* ------------------------------------------------------------------ */

export type CashBuyResult = number; // الرصيد المتبقي بعد الشرا

export type CashNegotiateResult = {
  status: "accepted" | "countered" | "rejected";
  player_id?: string;
  paid?: number;
  balance?: number;
  counter?: number;
  value?: number;
};

export type CashListOwnResult = {
  listing_id: string;
  ask: number;
  min: number;
  max: number;
};

export type CashRespondResult = {
  status: "accepted" | "rejected";
  earned?: number;
  balance?: number;
};

/** قيمة لاعب الفعّالة بالجنيه — من العمود أو من المعادلة (نفس fallback السيرفر) */
export function playerEgpValue(p: FootballPlayerCashRow): number {
  return p.value_egp ?? egpValue(p.rarity, p.overall);
}
