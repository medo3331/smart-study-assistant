/**
 * Football Foundation — العقد المشترك بين الواجهة والسيرفر (db/137).
 *
 * ⚠️ التشكيلات والمراكز والندرة لازم تفضل مطابقة لـ db/137-football-core.sql:
 *   - FORMATIONS نفس slots اللي في جدول football_formations.
 *   - RARITY_PRICE نفس football_rarity_price، والفئات نفس check constraints.
 * الاختبارات بتضمن التطابق (tests/football-core.test.ts).
 *
 * كل الكتابة عبر RPCs سيرفر-أوثوريتيتيف — الواجهة ماتبعتش قيم محسوبة،
 * والكوينز بتتخصم/تترجع من السيرفر جوه coin_ledger (source: football_buy /
 * football_sell) — نفس عقد الاقتصاد الموحد (db/113).
 */

export const FOOTBALL_POSITIONS = [
  "GK", "CB", "LB", "RB", "DM", "CM", "AM", "LM", "RM", "LW", "RW", "ST",
] as const;
export type FootballPosition = (typeof FOOTBALL_POSITIONS)[number];

export const POSITION_LABELS: Record<FootballPosition, string> = {
  GK: "حارس", CB: "قلب دفاع", LB: "ظهير شمال", RB: "ظهير يمين",
  DM: "ارتكاز", CM: "وسط", AM: "صانع ألعاب", LM: "جناح أوسط شمال",
  RM: "جناح أوسط يمين", LW: "جناح شمال", RW: "جناح يمين", ST: "مهاجم",
};

/** مجموعة المركز — نفس football_position_group في db/137 */
export function positionGroup(p: string): "GK" | "DEF" | "MID" | "ATT" {
  if (p === "GK") return "GK";
  if (p === "CB" || p === "LB" || p === "RB") return "DEF";
  if (p === "DM" || p === "CM" || p === "AM" || p === "LM" || p === "RM") return "MID";
  return "ATT";
}

export type SlotDef = { slot: string; position: FootballPosition; x: number; y: number };

/** التشكيلات — مطابقة لجدول football_formations في db/137 (x/y للعرض فقط) */
export const FORMATIONS: Record<string, SlotDef[]> = {
  "4-3-3": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "lb", position: "LB", x: 15, y: 74 }, { slot: "cb1", position: "CB", x: 38, y: 76 },
    { slot: "cb2", position: "CB", x: 62, y: 76 }, { slot: "rb", position: "RB", x: 85, y: 74 },
    { slot: "cm1", position: "CM", x: 30, y: 50 }, { slot: "cm2", position: "CM", x: 50, y: 55 },
    { slot: "cm3", position: "CM", x: 70, y: 50 },
    { slot: "lw", position: "LW", x: 15, y: 26 }, { slot: "st", position: "ST", x: 50, y: 20 },
    { slot: "rw", position: "RW", x: 85, y: 26 },
  ],
  "4-2-3-1": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "lb", position: "LB", x: 15, y: 74 }, { slot: "cb1", position: "CB", x: 38, y: 76 },
    { slot: "cb2", position: "CB", x: 62, y: 76 }, { slot: "rb", position: "RB", x: 85, y: 74 },
    { slot: "dm1", position: "DM", x: 40, y: 58 }, { slot: "dm2", position: "DM", x: 60, y: 58 },
    { slot: "am", position: "AM", x: 50, y: 38 },
    { slot: "lw", position: "LW", x: 15, y: 28 }, { slot: "rw", position: "RW", x: 85, y: 28 },
    { slot: "st", position: "ST", x: 50, y: 15 },
  ],
  "4-4-2": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "lb", position: "LB", x: 15, y: 74 }, { slot: "cb1", position: "CB", x: 38, y: 76 },
    { slot: "cb2", position: "CB", x: 62, y: 76 }, { slot: "rb", position: "RB", x: 85, y: 74 },
    { slot: "lm", position: "LM", x: 15, y: 50 }, { slot: "cm1", position: "CM", x: 40, y: 52 },
    { slot: "cm2", position: "CM", x: 60, y: 52 }, { slot: "rm", position: "RM", x: 85, y: 50 },
    { slot: "st1", position: "ST", x: 40, y: 22 }, { slot: "st2", position: "ST", x: 60, y: 22 },
  ],
  "3-5-2": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "cb1", position: "CB", x: 28, y: 78 }, { slot: "cb2", position: "CB", x: 50, y: 80 },
    { slot: "cb3", position: "CB", x: 72, y: 78 },
    { slot: "lm", position: "LM", x: 10, y: 48 }, { slot: "cm1", position: "CM", x: 35, y: 55 },
    { slot: "cm2", position: "CM", x: 50, y: 46 }, { slot: "cm3", position: "CM", x: 65, y: 55 },
    { slot: "rm", position: "RM", x: 90, y: 48 },
    { slot: "st1", position: "ST", x: 40, y: 20 }, { slot: "st2", position: "ST", x: 60, y: 20 },
  ],
  "4-1-4-1": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "lb", position: "LB", x: 15, y: 74 }, { slot: "cb1", position: "CB", x: 38, y: 76 },
    { slot: "cb2", position: "CB", x: 62, y: 76 }, { slot: "rb", position: "RB", x: 85, y: 74 },
    { slot: "dm", position: "DM", x: 50, y: 60 },
    { slot: "lm", position: "LM", x: 15, y: 46 }, { slot: "cm1", position: "CM", x: 40, y: 48 },
    { slot: "cm2", position: "CM", x: 60, y: 48 }, { slot: "rm", position: "RM", x: 85, y: 46 },
    { slot: "st", position: "ST", x: 50, y: 18 },
  ],
  "3-4-3": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "cb1", position: "CB", x: 28, y: 78 }, { slot: "cb2", position: "CB", x: 50, y: 80 },
    { slot: "cb3", position: "CB", x: 72, y: 78 },
    { slot: "lm", position: "LM", x: 12, y: 52 }, { slot: "cm1", position: "CM", x: 40, y: 55 },
    { slot: "cm2", position: "CM", x: 60, y: 55 }, { slot: "rm", position: "RM", x: 88, y: 52 },
    { slot: "lw", position: "LW", x: 18, y: 24 }, { slot: "st", position: "ST", x: 50, y: 18 },
    { slot: "rw", position: "RW", x: 82, y: 24 },
  ],
  "5-3-2": [
    { slot: "gk", position: "GK", x: 50, y: 92 },
    { slot: "lb", position: "LB", x: 8, y: 70 }, { slot: "cb1", position: "CB", x: 28, y: 78 },
    { slot: "cb2", position: "CB", x: 50, y: 81 }, { slot: "cb3", position: "CB", x: 72, y: 78 },
    { slot: "rb", position: "RB", x: 92, y: 70 },
    { slot: "cm1", position: "CM", x: 30, y: 50 }, { slot: "cm2", position: "CM", x: 50, y: 53 },
    { slot: "cm3", position: "CM", x: 70, y: 50 },
    { slot: "st1", position: "ST", x: 40, y: 20 }, { slot: "st2", position: "ST", x: 60, y: 20 },
  ],
};

export const FORMATION_IDS = Object.keys(FORMATIONS) as string[];

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";

/** نفس football_rarity_price في db/137 */
export const RARITY_PRICE: Record<Rarity, number> = {
  common: 100, uncommon: 250, rare: 500, epic: 1000, legendary: 2500, mythic: 6000,
};

/** نفس football_rarity_band في db/137 */
export const RARITY_BAND: Record<Rarity, [number, number]> = {
  common: [45, 59], uncommon: [60, 69], rare: [70, 79],
  epic: [80, 87], legendary: [88, 93], mythic: [94, 97],
};

export const RARITY_META: Record<Rarity, { label: string; color: string }> = {
  common: { label: "عادي", color: "#9ca3af" },
  uncommon: { label: "جيد", color: "#22c55e" },
  rare: { label: "مميز", color: "#3b82f6" },
  epic: { label: "قوي", color: "#a855f7" },
  legendary: { label: "أسطوري", color: "#f59e0b" },
  mythic: { label: "أسطورة ماجِك", color: "#ec4899" },
};

export const ATTR_META: Record<string, { label: string; short: string }> = {
  spd: { label: "سرعة", short: "SPD" },
  sho: { label: "تسديد", short: "SHO" },
  dri: { label: "مراوغة", short: "DRI" },
  pas: { label: "تمرير", short: "PAS" },
  def: { label: "دفاع", short: "DEF" },
  phy: { label: "قوة", short: "PHY" },
  gk: { label: "حراسة", short: "GK" },
};

/** نسبة البيع من القيمة — نفس round(value/2) في db/137 */
export const FOOTBALL_SELL_RATE = 0.5;
/** حجم السوق السريع — نفس v_need في db/137 */
export const FOOTBALL_MARKET_SIZE = 12;

export type FootballPlayerRow = {
  id: string;
  club_id: string;
  name: string;
  position: FootballPosition;
  age: number;
  foot: "right" | "left";
  rarity: Rarity;
  overall: number;
  attrs: Record<string, number>;
  potential: number;
  value: number;
  salary: number;
  squad_slot: string | null;
};

export type FootballClubRow = {
  id: string;
  name: string;
  short_name: string;
  primary_color: string;
  secondary_color: string;
  motto: string;
  stadium_name: string;
  formation: string;
  mentality?: string;
  pressing?: string;
  tempo?: string;
};

/* ------------------------------------------------------------------ */
/* التكتيكات — مطابقة لقيود football_tactics_set في db/140             */
/* ------------------------------------------------------------------ */

export const TACTIC_OPTIONS = {
  mentality: [
    { id: "defensive", label: "دفاعي" },
    { id: "balanced", label: "متوازن" },
    { id: "attacking", label: "هجومي" },
  ],
  pressing: [
    { id: "low", label: "منخفض" },
    { id: "medium", label: "متوسط" },
    { id: "high", label: "مرتفع" },
  ],
  tempo: [
    { id: "slow", label: "بطيء" },
    { id: "medium", label: "متوسط" },
    { id: "fast", label: "سريع" },
  ],
} as const;

/* ------------------------------------------------------------------ */
/* المنشآت — مطابقة لـ football_facilities / football_facility_base    */
/* في db/140 (السعر = base × (level+1)، مستويات 0–5)                   */
/* ------------------------------------------------------------------ */

export const FACILITY_BASE: Record<FootballFacility, number> = {
  main_stadium: 500,
  training_ground: 400,
  youth_academy: 450,
  medical_center: 350,
  fitness_center: 300,
  vip_stands: 600,
};

export const FACILITY_MAX_LEVEL = 5;

export type FootballFacility =
  | "main_stadium"
  | "training_ground"
  | "youth_academy"
  | "medical_center"
  | "fitness_center"
  | "vip_stands";

export const FACILITY_META: Record<FootballFacility, { emoji: string; label: string; desc: string }> = {
  main_stadium: { emoji: "🏟️", label: "الملعب الرئيسي", desc: "سعة جمهور أكبر — دخول أكبر في يوم المباراة" },
  training_ground: { emoji: "🏋️", label: "أرض التدريب", desc: "خصم ٨٪/مستوى على تكلفة تدريب اللاعبين (حد أدنى ٥٠)" },
  youth_academy: { emoji: "🎓", label: "أكاديمية الناشئين", desc: "+١ Potential لكل مستوى على مواهب الأكاديمية (حد أقصى +٥)" },
  medical_center: { emoji: "🏥", label: "المركز الطبي", desc: "تقليل احتمال إصابة اللاعبين في المباريات" },
  fitness_center: { emoji: "💪", label: "مركز اللياقة", desc: "لياقة أعلى — أداء أثبت في الـ ٩٠ دقيقة" },
  vip_stands: { emoji: "👑", label: "المدرجات VIP", desc: "هيبة النادي — صورة أقوى قدام المنافسين" },
};

/** سعر الترقية القادمة — نفس football_facility_base × (level+1) في db/140 */
export function facilityUpgradeCost(f: FootballFacility, level: number): number {
  return FACILITY_BASE[f] * (level + 1);
}

/* ------------------------------------------------------------------ */
/* المباريات — مطابقة لجدول football_matches و football_match_play     */
/* في db/140                                                           */
/* ------------------------------------------------------------------ */

export type MatchEvent = {
  minute: number;
  type: "goal" | "yellow" | "injury" | "fulltime";
  side: "me" | "opp" | "none";
  text: string;
};

export type MatchResultRow = {
  match_id: string;
  opponent: string;
  my_goals: number;
  opp_goals: number;
  result: "win" | "draw" | "loss";
  team_rating: number;
  opp_rating: number;
  events: MatchEvent[];
  coins: number;
};

export type FootballMatchRow = {
  id: string;
  opponent: string;
  my_goals: number;
  opp_goals: number;
  result: "win" | "draw" | "loss";
  team_rating: number;
  opp_rating: number;
  tactics: { mentality: string; pressing: string; tempo: string };
  events: MatchEvent[];
  created_at: string;
};

export type FootballMarketRow = {
  id: string;
  name: string;
  position: FootballPosition;
  age: number;
  foot: "right" | "left";
  rarity: Rarity;
  overall: number;
  attrs: Record<string, number>;
  potential: number;
  price: number;
  salary: number;
  expires_at: string;
};

/** Team Rating — متوسط الـ Overall للأساسيين (XI) */
export function teamRating(players: FootballPlayerRow[]): number {
  const xi = players.filter((p) => p.squad_slot);
  const pool = xi.length > 0 ? xi : players;
  if (pool.length === 0) return 0;
  return Math.round(pool.reduce((s, p) => s + p.overall, 0) / pool.length);
}

/** لون بطاقة اللاعب حسب الندرة */
export function rarityColor(r: Rarity): string {
  return RARITY_META[r]?.color ?? RARITY_META.common.color;
}
