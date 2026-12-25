/**
 * OSM Magicly Edition — محرك المواسم والعالم الثابت (db/147-seasons.sql).
 *
 * العالم الثابت: درجتان ثابتتان في السييد (SQL = lib والاختبارات بتضمن التطابق):
 *   - الدرجة ١: «دوري النيل الممتاز» — ١٨ نادي بطابع مصري خيالي (قوة 50–72).
 *   - الدرجة ٢: «دوري القارات» — ١٨ نادي عالمي الخلط خيالي (قوة 42–60).
 * موسم المدير = ناديه + نوادي العالم الثابتة — 17 جولة، مباراة لكل جولة،
 * ومكافأة الفوز الوحيدة عبر award_coins('football_league_win') (db/141).
 *
 * ⚠️ ملف مستقل عن lib/games/football.ts و football-league.ts — مفيش أي تعديل
 * على ملفات مشتركة. كل الكتابة عبر RPCs سيرفر-أوثوريتيتيف.
 */

/** عدد جولات الموسم — دوري ١٨ فريق من دور واحد (١٧ جولة) */
export const SEASON_ROUNDS = 17;

/** عدد نوادي العالم في كل درجة (مثبّت في السييد) */
export const TIER_CLUBS = 18;

/** الهبوط: آخر ٤ في جدول الدرجة ينزلوا — والترقية: أول ٤ في الدرجة التانية */
export const PROMOTION_RELEGATION_SPOTS = 4;

/** meta الدرجتين — أسماء الدوريات الثابتة (لازم تطابق db/147) */
export const TWO_TIERS = {
  1: { name: "دوري النيل الممتاز", tier: 1 as const },
  2: { name: "دوري القارات", tier: 2 as const },
} as const;

/** اسم درجة معيّنة */
export function tierLeagueName(tier: number): string {
  return tier === 1 ? TWO_TIERS[1].name : TWO_TIERS[2].name;
}

/** نادي في العالم الثابت — صف من football_world_clubs (db/147) */
export type WorldClub = {
  id: string;
  tier: 1 | 2;
  name: string;
  short_name: string;
  base_rating: number;
  primary_color: string;
  secondary_color: string;
};

/**
 * سييد العالم الثابت — لازم يطابق db/147-seasons.sql بالحرف
 * (الاختبار بيقارن السييد في الملفين عنصر بعنصر).
 */
export const WORLD_CLUBS = [
  // —— الدرجة ١: دوري النيل الممتاز (طابع مصري خيالي — قوة 50–72) ——
  { id: "wc-t1-01", tier: 1 as const, name: "نسور القاهرة",       short_name: "نسور",  base_rating: 72, primary_color: "#c81e1e", secondary_color: "#111827" },
  { id: "wc-t1-02", tier: 1 as const, name: "صقور الإسكندرية",    short_name: "صقور",  base_rating: 70, primary_color: "#0ea5e9", secondary_color: "#0f172a" },
  { id: "wc-t1-03", tier: 1 as const, name: "غزل المحلة",         short_name: "غزل",   base_rating: 68, primary_color: "#f59e0b", secondary_color: "#1f2937" },
  { id: "wc-t1-04", tier: 1 as const, name: "طرطاعة بورسعيد",     short_name: "طرطاع", base_rating: 66, primary_color: "#16a34a", secondary_color: "#dc2626" },
  { id: "wc-t1-05", tier: 1 as const, name: "أبو الهول الجيزة",   short_name: "هول",   base_rating: 65, primary_color: "#eab308", secondary_color: "#0f172a" },
  { id: "wc-t1-06", tier: 1 as const, name: "وادي الذهب أسيوط",   short_name: "ذهب",   base_rating: 63, primary_color: "#d97706", secondary_color: "#111827" },
  { id: "wc-t1-07", tier: 1 as const, name: "ملوك الأقصر",        short_name: "ملوك",  base_rating: 62, primary_color: "#7c3aed", secondary_color: "#fbbf24" },
  { id: "wc-t1-08", tier: 1 as const, name: "أسود طنطا",          short_name: "أسود",  base_rating: 60, primary_color: "#15803d", secondary_color: "#fde047" },
  { id: "wc-t1-09", tier: 1 as const, name: "رياح السويس",        short_name: "رياح",  base_rating: 58, primary_color: "#06b6d4", secondary_color: "#1e293b" },
  { id: "wc-t1-10", tier: 1 as const, name: "مراكب أسوان",        short_name: "مراكب", base_rating: 57, primary_color: "#b45309", secondary_color: "#facc15" },
  { id: "wc-t1-11", tier: 1 as const, name: "عيون الفيوم",        short_name: "عيون",  base_rating: 55, primary_color: "#0d9488", secondary_color: "#134e4a" },
  { id: "wc-t1-12", tier: 1 as const, name: "نسيم دمياط",         short_name: "نسيم",  base_rating: 54, primary_color: "#22c55e", secondary_color: "#0f172a" },
  { id: "wc-t1-13", tier: 1 as const, name: "شباب المنوفية",      short_name: "شباب",  base_rating: 53, primary_color: "#dc2626", secondary_color: "#f8fafc" },
  { id: "wc-t1-14", tier: 1 as const, name: "نجوم بني سويف",      short_name: "نجوم",  base_rating: 52, primary_color: "#8b5cf6", secondary_color: "#fde68a" },
  { id: "wc-t1-15", tier: 1 as const, name: "شفق قنا",            short_name: "شفق",   base_rating: 51, primary_color: "#be123c", secondary_color: "#1f2937" },
  { id: "wc-t1-16", tier: 1 as const, name: "واحة سيوة",          short_name: "واحة",  base_rating: 50, primary_color: "#14b8a6", secondary_color: "#f5f5f4" },
  { id: "wc-t1-17", tier: 1 as const, name: "مرجان البحر الأحمر", short_name: "مرجان", base_rating: 50, primary_color: "#0891b2", secondary_color: "#ecfeff" },
  { id: "wc-t1-18", tier: 1 as const, name: "دروب الوادي الجديد", short_name: "دروب",  base_rating: 50, primary_color: "#84cc16", secondary_color: "#1c1917" },
  // —— الدرجة ٢: دوري القارات (عالمي خيالي — قوة 42–60) ——
  { id: "wc-t2-01", tier: 2 as const, name: "Neon City",     short_name: "NEO", base_rating: 60, primary_color: "#22d3ee", secondary_color: "#0f172a" },
  { id: "wc-t2-02", tier: 2 as const, name: "Royal Magic",   short_name: "ROY", base_rating: 59, primary_color: "#8b5cf6", secondary_color: "#facc15" },
  { id: "wc-t2-03", tier: 2 as const, name: "Osaka Blades",  short_name: "OSA", base_rating: 58, primary_color: "#ef4444", secondary_color: "#111827" },
  { id: "wc-t2-04", tier: 2 as const, name: "Berlin Iron",   short_name: "BER", base_rating: 57, primary_color: "#9ca3af", secondary_color: "#111827" },
  { id: "wc-t2-05", tier: 2 as const, name: "Vesuvio FC",    short_name: "VES", base_rating: 56, primary_color: "#38bdf8", secondary_color: "#1e3a8a" },
  { id: "wc-t2-06", tier: 2 as const, name: "Atlas Warriors", short_name: "ATL", base_rating: 55, primary_color: "#16a34a", secondary_color: "#dc2626" },
  { id: "wc-t2-07", tier: 2 as const, name: "Oslo Polar",    short_name: "OSL", base_rating: 54, primary_color: "#e0f2fe", secondary_color: "#0369a1" },
  { id: "wc-t2-08", tier: 2 as const, name: "Dubai Falcons", short_name: "DXB", base_rating: 53, primary_color: "#ca8a04", secondary_color: "#0f172a" },
  { id: "wc-t2-09", tier: 2 as const, name: "Rio Samba",     short_name: "RIO", base_rating: 52, primary_color: "#facc15", secondary_color: "#16a34a" },
  { id: "wc-t2-10", tier: 2 as const, name: "NY Metro",      short_name: "NYM", base_rating: 51, primary_color: "#2563eb", secondary_color: "#f87171" },
  { id: "wc-t2-11", tier: 2 as const, name: "London Fog",    short_name: "LDN", base_rating: 50, primary_color: "#94a3b8", secondary_color: "#0f172a" },
  { id: "wc-t2-12", tier: 2 as const, name: "Andes FC",      short_name: "AND", base_rating: 49, primary_color: "#f97316", secondary_color: "#7c2d12" },
  { id: "wc-t2-13", tier: 2 as const, name: "Sahara Stars",  short_name: "SAH", base_rating: 48, primary_color: "#eab308", secondary_color: "#7c2d12" },
  { id: "wc-t2-14", tier: 2 as const, name: "Tokyo Ronin",   short_name: "TKY", base_rating: 47, primary_color: "#e11d48", secondary_color: "#1f2937" },
  { id: "wc-t2-15", tier: 2 as const, name: "Viking Nord",   short_name: "VIK", base_rating: 46, primary_color: "#0ea5e9", secondary_color: "#f8fafc" },
  { id: "wc-t2-16", tier: 2 as const, name: "Safari Kings",  short_name: "SAF", base_rating: 45, primary_color: "#f59e0b", secondary_color: "#065f46" },
  { id: "wc-t2-17", tier: 2 as const, name: "Ocean Drive",   short_name: "OCN", base_rating: 44, primary_color: "#06b6d4", secondary_color: "#164e63" },
  { id: "wc-t2-18", tier: 2 as const, name: "Moon Base FC",  short_name: "MOON", base_rating: 42, primary_color: "#a5b4fc", secondary_color: "#1e1b4b" },
] as const;

/** صف في جدول ترتيب الموسم — رجوع football_season_status */
export type SeasonStandingsRow = {
  rank: number;
  club_name: string;
  is_user: boolean;
  short_name: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goals_diff: number;
  points: number;
  base_rating: number;
  primary_color: string;
  secondary_color: string;
};

/** نتيجة سابقة من سجل الموسم */
export type SeasonLastResult = {
  matchday: number;
  opponent: string;
  my_goals: number;
  opp_goals: number;
  result: "win" | "draw" | "loss";
};

/** مباراة جولة تانية في نفس الجولة (AI × AI) */
export type SeasonOtherResult = {
  home: string;
  away: string;
  home_goals: number;
  away_goals: number;
};

/** موسم سابق في تاريخ المدير */
export type SeasonHistoryRow = {
  number: number;
  tier: number;
  status: string;
  champion: string | null;
  user_rank: number | null;
  outcome: "promoted" | "relegated" | null;
};

/** رجوع football_season_join */
export type SeasonJoinResult = {
  season_id: string;
  number: number;
  tier: number;
  league_name: string;
  clubs: number;
  fixtures: number;
};

/** رجوع football_season_status */
export type SeasonStatus = {
  season: {
    id: string;
    number: number;
    tier: number;
    status: "active" | "done";
    matchday: number;
    league_name: string;
    champion: string | null;
    user_rank: number | null;
    outcome: "promoted" | "relegated" | null;
  } | null;
  standings: SeasonStandingsRow[];
  next: {
    matchday: number;
    opponent: string;
    opponent_color: string;
    home: boolean;
    opp_base_rating: number;
  } | null;
  last_results: SeasonLastResult[];
  history: SeasonHistoryRow[];
};

/** رجوع football_season_play */
export type SeasonPlayResult = {
  season_id: string;
  matchday: number;
  opponent: string;
  my_goals: number;
  opp_goals: number;
  result: "win" | "draw" | "loss";
  team_rating: number;
  opp_rating: number;
  events: import("./football").MatchEvent[];
  coins: number;
  /** 💵 جايزة الجولة بالجنيه (db/153) — اختيارية للاسترجاع الآمن من نسخ قديمة */
  cash?: number;
  others: SeasonOtherResult[];
  season_done: boolean;
  champion: string | null;
  user_rank: number | null;
  outcome: "promoted" | "relegated" | null;
  next_tier: number | null;
  new_season_id: string | null;
};

/** شكل النتيجة بالحروف — ف / ت / خ (نفس روح football-league) */
export function resultLabel(r: "win" | "draw" | "loss"): string {
  return r === "win" ? "فوز" : r === "draw" ? "تعادل" : "خسارة";
}

/** نتيجة جولة تانية من منظور نصي — «أصحاب × ضيوف» */
export function otherResultLine(o: SeasonOtherResult): string {
  return `${o.home} ${o.home_goals} - ${o.away_goals} ${o.away}`;
}
