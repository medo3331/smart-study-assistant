/**
 * Magic Cup 🏆 — عقد بطولة خروج المغلوب (db/144 — Football Universe Phase 5).
 *
 * ملف مستقل عن lib/games/football.ts (ممنوع تعديله) — بيعرض أنواع وثوابت
 * بطولة الكأس بس. كل الكتابة عبر RPCs security definer:
 *   - football_cup_list()   → البطولات المفتوحة والجارية + حالة دخولك.
 *   - football_cup_join()   → الدخول (null → أول مفتوحة أو ينشئ واحدة)
 *                             ويعبّي فرق الـ AI ويبني ربع النهائي عشوائيًا.
 *   - football_cup_play()   → أقدم مباراة لناديك في البطولة الجارية —
 *                             محاكاة ٩٠ دقيقة + ركلات ترجيح مبسطة عند التعادل.
 *   - football_cup_state(id) → شجرة البطولة كاملة.
 *
 * 💰 مكافأة البطل: ٥٠ كوين عبر award_coins('football_cup_win', cup_id)
 *    (db/141) — سقف ١/يوم، بتترصّص سيرفر-سايد بعد فوز النهائي.
 */

import type { MatchEvent } from "@/lib/games/football";

/** حجم البطولة — ٨ فرق فقط مبدئيًا (نفس check في db/144) */
export const CUP_SIZE = 8;

/**
 * أسماء فرق الـ AI الثابتة — لازم تفضل مطابقة لمصفوفة v_ai_names في
 * db/144-cup.sql (الاختبارات بتضمن التطابق).
 */
export const AI_CLUB_NAMES = [
  "فانتوم يونايتد",
  "صقور النيل",
  "عمالقة الظل",
  "نوافذ الفجر",
  "مارد الصحراء",
  "نسور ماجِك",
  "تنانين الدلتا",
  "فهد القاهرة",
] as const;

/** الأدوار — ١ = ربع النهائي، ٢ = نصف النهائي، ٣ = النهائي */
export const ROUND_LABELS: Record<number, string> = {
  1: "ربع النهائي",
  2: "نصف النهائي",
  3: "النهائي",
};

/** مكافأة كسب الكأس — نفس coin_source_rules 'football_cup_win' في db/141 */
export const CUP_WIN_COINS = 50;

/** حالة البطولة */
export type CupStatus = "open" | "running" | "done";

/** مشارك في البطولة (نادي حقيقي أو فريق AI) */
export type CupTeamRow = {
  slot: number;
  name: string;
  is_ai: boolean;
  is_me: boolean;
  placement: number | null;
};

/** طرف في مباراة شجرة — slot/name بييجوا null لحد ما الدور اللي فات يحسم */
export type CupSide = {
  slot: number | null;
  name: string;
  is_ai: boolean;
  is_me: boolean;
};

/** مباراة في الشجرة */
export type CupMatchView = {
  id: string;
  round: number;
  played: boolean;
  home_goals: number | null;
  away_goals: number | null;
  home: CupSide;
  away: CupSide;
};

/** دور كامل في الشجرة */
export type CupRoundView = {
  round: number;
  matches: CupMatchView[];
};

/** شجرة البطولة — رجعة football_cup_state */
export type CupState = {
  cup: {
    id: string;
    name: string;
    size: number;
    status: CupStatus;
    season_tag: string;
    winner_club_id: string | null;
  };
  my_club_id: string | null;
  entries: CupTeamRow[];
  rounds: CupRoundView[];
};

/** عنصر في قائمة البطولات — رجعة football_cup_list */
export type CupListItem = {
  id: string;
  name: string;
  size: number;
  status: CupStatus;
  season_tag: string;
  filled: number;
  my_joined: boolean;
  my_slot: number | null;
  teams: CupTeamRow[];
};

/** رجعة football_cup_play — النتيجة من منظور ناديك */
export type CupPlayResult = {
  cup_id: string;
  match_id: string;
  round: number;
  opponent: string;
  my_goals: number;
  opp_goals: number;
  result: "win" | "loss";
  pens: boolean;
  pens_win: boolean | null;
  events: MatchEvent[];
  coins: number;
  /** 💵 جوايز الجنيه (تذاكر + جايزة الفوز/البطولة — db/153) */
  cash?: number;
  cup_status: CupStatus;
  placement: number | null;
};
