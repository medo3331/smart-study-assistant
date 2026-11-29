/**
 * Magic League — عقد الدوري الأونلاين (db/142 — Football Universe Phase 5).
 *
 * موسم دوري غير متزامن بين مديرين حقيقيين + فرق AI لتكميل العدد:
 *   - football_league_join:     انضمام + تعبئة النواقص بـ AI + توليد جدول الذهاب.
 *   - football_league_play:     لعب أقدم مباراة غير ملعوبة (محاكاة السيرفر)
 *                               + مكافأة الفوز عبر award_coins فقط (db/141).
 *   - football_league_standings: الترتيب — نقاط ثم فارق ثم له.
 *
 * ⚠️ ملف مستقل عن lib/games/football.ts — بس بيستعير نوع الأحداث MatchEvent.
 * كل الكتابة عبر RPCs سيرفر-أوثوريتيتيف — الواجهة ماتبعتش قيم محسوبة.
 */
import type { MatchEvent } from "./football";

/** حجم الدوري — نفس حدود football_league_join في db/142 */
export const LEAGUE_SIZE = 10;

/** مكافأة فوز مباراة الدوري — نفس coin_source_rules في db/141 */
export const LEAGUE_WIN_COINS = 15;
export const LEAGUE_WIN_DAILY_CAP = 2;

/** جولات موسم الذهاب: ١٠ فرق → ٩ مواجهات لكل فريق */
export const LEAGUE_MATCHDAYS = LEAGUE_SIZE - 1;

/** فجوة قوة أندية AI حوالين متوسط قوة المديرين (±٥) — نفس db/142 */
export const AI_RATING_SPREAD = 5;

/** أسماء أندية AI الثابتة — لازم تطابق قائمة db/142 (الاختبارات بتضمنها) */
export const AI_CLUB_NAMES = [
  "Red Wolves", "Thunder United", "Cairo Eagles", "Neon City", "Shadow Wolves",
  "Royal Magic", "Pharaoh FC", "Cyber United", "Blue Titans", "Legends FC",
] as const;

/** صف في جدول الترتيب — رجوع football_league_standings */
export type LeagueStandingsRow = {
  rank: number;
  club_id: string;
  club_name: string;
  is_ai: boolean;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goals_diff: number;
  points: number;
};

/** مباراة في جدول الذهاب — صف من football_fixtures */
export type LeagueFixtureRow = {
  id: string;
  league_id: string;
  season: number;
  matchday: number;
  home_club_id: string;
  away_club_id: string;
  home_user_id: string | null;
  away_user_id: string | null;
  home_goals: number | null;
  away_goals: number | null;
  played: boolean;
  created_at: string;
};

/** رجوع football_league_join */
export type LeagueJoinResult = {
  league_id: string;
  league_name: string;
  season: number;
  members: number;
  ai_fill: number;
  fixtures: number;
  already: boolean;
};

/** رجوع football_league_play — نفس روح MatchResultRow في lib/games/football */
export type LeaguePlayResult = {
  fixture_id: string;
  matchday: number;
  opponent: string;
  my_goals: number;
  opp_goals: number;
  home_goals: number;
  away_goals: number;
  result: "win" | "draw" | "loss";
  team_rating: number;
  opp_rating: number;
  events: MatchEvent[];
  coins: number;
};

/** نتيجة المباراة من منظور نادي معيّن (للعرض في آخر النتائج) */
export function fixturePerspective(
  f: LeagueFixtureRow,
  myClubId: string,
): { my_goals: number; opp_goals: number; result: "win" | "draw" | "loss" } | null {
  if (!f.played || f.home_goals === null || f.away_goals === null) return null;
  const my = f.home_club_id === myClubId ? f.home_goals : f.away_goals;
  const opp = f.home_club_id === myClubId ? f.away_goals : f.home_goals;
  return {
    my_goals: my,
    opp_goals: opp,
    result: my > opp ? "win" : my === opp ? "draw" : "loss",
  };
}

/** شكل النتيجة بالحروف — ف / ت / خ */
export function resultLabel(r: "win" | "draw" | "loss"): string {
  return r === "win" ? "فوز" : r === "draw" ? "تعادل" : "خسارة";
}
