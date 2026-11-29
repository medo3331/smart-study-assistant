/**
 * Manager Profile 🎽 — ملف المدير + الوديات (Magic Football — db/149).
 *
 * المستوى بيُشتق من manager_xp اللي بيتجمع تلقائيًا بعد كل ماتش (db/146:
 * فوز ٦ · تعادل ٣ · خسارة ١) ومكافأة الودية (db/149: فايز ٣ · خاسر ١).
 *
 * منحنى المستوى (موثق — لازم يفضل مطابق للعرض والاختبار):
 *   level = 1 + floor(sqrt(xp / MANAGER_LEVEL_CURVE))   حيث CURVE = 40
 *   يعني المستوى الجاي محتاج XP = CURVE × level² (فجوات بتوسع تدريجيًا).
 *
 * الوديات: تحديات موجّهة لصديق محدد — كل الكتابة عبر RPCs security definer
 * (football_friendly_create / football_friendly_open / football_friendly_answer).
 * الحسم على السيرفر: نقاط الجهة = أهدافها + قوة XI ÷ ١٠ — الأعلى كسبان،
 * وتعادل تام → قرعة موثقة (outcome = 'coin_flip').
 * ممنوع كوينز في الودية — المكافأة XP مدير مباشر على السيرفر.
 */

/** عامل منحنى المستوى — CURVE = 40 (مطابق للتوثيق في db/149 والاختبار) */
export const MANAGER_LEVEL_CURVE = 40;

/** حالات الودية — 'answered' محجوزة (الإجابة بتتحسم فورًا لـ 'done' زي db/145) */
export type FriendlyStatus = "open" | "answered" | "done";

/** صف ودية من قائمة التحديات الواصلة — رجّعتها football_friendly_open() */
export type FriendlyOpenRow = {
  id: string;
  challenger_id: string;
  challenger_name: string | null;
  challenger_club: string | null;
  challenger_color: string | null;
  challenger_goals: number;
  challenger_rating: number;
  created_at: string;
};

/** نتيجة إنشاء ودية — رجّعتها football_friendly_create() */
export type FriendlyCreateResult = {
  id: string;
  challenger_id: string;
  challenged_id: string;
  challenger_goals: number;
  challenger_rating: number;
  status: FriendlyStatus;
};

/** نتيجة الإجابة والحسم — رجّعتها football_friendly_answer() */
export type FriendlyAnswerResult = {
  id: string;
  challenger_goals: number;
  challenger_rating: number;
  challenged_goals: number;
  challenged_rating: number;
  winner_id: string;
  you_won: boolean;
  /** 'coin_flip' معناها تعادل تام — القرعة الموثقة على السيرفر حسمت */
  outcome: "answered_win" | "challenger_win" | "coin_flip";
  xp_gain: number;
};

/** صف ودية من سجل المدير — قراءة مباشرة من football_friendlies (RLS للطرفين) */
export type FriendlyLogRow = {
  id: string;
  challenger_id: string;
  challenged_id: string;
  challenger_goals: number;
  challenged_goals: number | null;
  challenger_rating: number;
  challenged_rating: number | null;
  status: FriendlyStatus;
  winner_id: string | null;
  created_at: string;
  answered_at: string | null;
};

/** كأس من خزانة المدير — قراءة فقط من football_trophies (db/146b) */
export type TrophyRow = {
  id: string;
  kind: string;
  season: number | null;
  label: string;
  created_at: string;
};

/** صديق من list_community_friends() — لاختيار خصم الودية */
export type FriendlyFriend = {
  friend_id: string;
  display_name: string | null;
  avatar_url: string | null;
  public_user_code: string | null;
};

/* ------------------------------------------------------------------ */
/* المستوى واللقب                                                      */
/* ------------------------------------------------------------------ */

/** مستوى المدير من الـ XP: level = 1 + floor(sqrt(xp / 40)) */
export function managerLevel(xp: number): number {
  return 1 + Math.floor(Math.sqrt(Math.max(0, xp) / MANAGER_LEVEL_CURVE));
}

/** الـ XP المطلوب للوصول لمستوى معيّن: CURVE × (level − 1)² */
export function managerLevelXp(level: number): number {
  return MANAGER_LEVEL_CURVE * (level - 1) * (level - 1);
}

/** ألقاب المدير — بكل مستوى (المؤشر = level − 1، واللي بعد آخر لقب بيفضل عليه) */
export const MANAGER_TITLES = [
  "مبتدئ",      // ١
  "هاوٍ",        // ٢
  "واعد",        // ٣
  "محترف",      // ٤
  "مدرب مخضرم", // ٥
  "خبير",        // ٦
  "نجم المدرجات",// ٧
  "صانع أبطال",  // ٨
  "أيقونة",      // ٩
  "أسطورة",      // ١٠+
] as const;

/** لقب المدير حسب المستوى (المستويات بعد آخر لقب بتاخد اللقب الأعلى) */
export function managerTitle(level: number): string {
  return MANAGER_TITLES[Math.min(Math.max(level, 1), MANAGER_TITLES.length) - 1];
}

/** بيانات المستوى الحالي + شريط التقدم للمستوى الجاي */
export function managerLevelProgress(xp: number): {
  level: number;
  title: string;
  intoLevel: number;
  needed: number;
  pct: number;
} {
  const level = managerLevel(xp);
  const base = managerLevelXp(level);
  const next = managerLevelXp(level + 1);
  const intoLevel = Math.max(0, xp - base);
  const needed = next - base;
  const pct = needed > 0 ? Math.min(100, Math.round((intoLevel / needed) * 100)) : 100;
  return { level, title: managerTitle(level), intoLevel, needed, pct };
}

/* ------------------------------------------------------------------ */
/* المزايا — عرضية للعرض فقط (مش مربوطة بصلاحيات سيرفر في المرحلة دي)  */
/* ------------------------------------------------------------------ */

export type ManagerPerk = { level: number; emoji: string; label: string };

export const MANAGER_PERKS: ManagerPerk[] = [
  { level: 2, emoji: "📋", label: "تكتيك متقدم" },
  { level: 3, emoji: "🛒", label: "سوق موسّع" },
  { level: 4, emoji: "🏋️", label: "تدريب مكثّف" },
  { level: 5, emoji: "🔍", label: "كشّاف المواهب" },
  { level: 6, emoji: "🧠", label: "تحليل الخصم" },
  { level: 7, emoji: "🤝", label: "عقد رعاية" },
  { level: 8, emoji: "⛺", label: "معسكر إقامة" },
  { level: 10, emoji: "👑", label: "قاعة الأساطير" },
];

/* ------------------------------------------------------------------ */
/* الوديات — قواعد الحسم (مطابقة للسيرفر في db/149)                    */
/* ------------------------------------------------------------------ */

/** أقصى وديات مفتوحة صادرة لكل مدير (بيفرضه السيرفر) */
export const FRIENDLY_MAX_OPEN = 3;
/** أقصى أهداف لكل جهة في الودية */
export const FRIENDLY_GOALS_MAX = 5;
/** مكافأة XP المدير: فايز ٣ · خاسر ١ (مباشر على manager_xp — بلا كوينز) */
export const FRIENDLY_XP_WIN = 3;
export const FRIENDLY_XP_LOSS = 1;

/**
 * نقاط الجهة في الحسم: قوة XI + النتيجة تتحول لفارق —
 * score = goals + rating / 10 (مطابق للسيرفر: v_ch_score := goals + rating/10.0)
 */
export function friendlyScore(goals: number, rating: number): number {
  return goals + rating / 10;
}

/** نص نتيجة الودية للعرض */
export function friendlyOutcomeText(outcome: FriendlyAnswerResult["outcome"], youWon: boolean): string {
  if (outcome === "coin_flip") return youWon ? "تعادل — والقرعة لك 🪙" : "تعادل — والقرعة عليه 🪙";
  return youWon ? "فوز مستحق 🏆" : "خسارة — ردّ الانتقام الجاي 💪";
}

/** نتيجة صف من سجل الودية من منظور المستخدم (win/draw/loss — القرعة بتتحسم بـ winner_id) */
export function friendlyLogResult(row: FriendlyLogRow, myId: string | null): "win" | "draw" | "loss" {
  if (!row.winner_id || !myId) return "draw";
  return row.winner_id === myId ? "win" : "loss";
}
