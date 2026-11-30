/**
 * ⚡ Football Quick Match — الماتش السريع (db/154).
 *
 * ماتش فوري ضد خصم AI في أي وقت — من غير موسم ولا دوري ولا صديق.
 * السيرفر هو مصدر الحقيقة: كل حاجة بتتلعب عبر RPC football_quick_play
 * (security definer) — الـ lib ده مرآة للثوابت والأنواع بس:
 *   - الخصم AI: اسم/إيموجي/لون من قايمة أندية خيالية (مطابقة للـ SQL)،
 *     وقوته قريبة من قوتك ±٦ — محصورة ٤٢–٨٨.
 *   - نفس محرك الماتش (db/140): ٩٠ دقيقة بأحداث بالدقائق وجمل السكورر.
 *   - الجوايز زي db/151: تذاكر الملعب (سعة × ١٥٠ج) + جايزة فوز
 *     (min(٥م، ٢م + (قوة الخصم − ٤٥) × ١٠٠ ألف)) + كوينز الفوز
 *     عبر award_coins بس.
 *   - السقف: ٦ ماتشات سريعة/يوم (عدّاد من football_matches — يوم القاهرة).
 */

import type { MatchEvent } from "./football";

/** سقف الماتشات السريعة/النهارية — نفس v_quick_cap في db/154 */
export const QUICK_MATCH_DAILY_CAP = 6;

/** حدود قوة خصم الـ AI — greatest(42, base±6) ثم least(88, …) في db/154 */
export const QUICK_OPP_RATING_MIN = 42;
export const QUICK_OPP_RATING_MAX = 88;

/** نطاق تشويش قوة الخصم حوالين قوة فريقك (±٦) */
export const QUICK_OPP_RATING_SPREAD = 6;

/** قايمة الأندية الخيالية — مطابقة للصفوف v_opp_names/emojis/colors في db/154 */
export const QUICK_AI_CLUBS = [
  { name: "Red Wolves", emoji: "🐺", color: "#ef4444" },
  { name: "Thunder United", emoji: "⚡", color: "#f59e0b" },
  { name: "Cairo Eagles", emoji: "🦅", color: "#10b981" },
  { name: "Neon City", emoji: "🌃", color: "#22d3ee" },
  { name: "Shadow Wolves", emoji: "🌑", color: "#6b7280" },
  { name: "Royal Magic", emoji: "👑", color: "#a855f7" },
  { name: "Pharaoh FC", emoji: "🏺", color: "#eab308" },
  { name: "Cyber United", emoji: "🤖", color: "#3b82f6" },
  { name: "Blue Titans", emoji: "🔵", color: "#2563eb" },
  { name: "Legends FC", emoji: "🏆", color: "#f97316" },
] as const;

/** نتيجة الماتش السريع — مطابقة لريسبونس football_quick_play (db/154) */
export type QuickMatchResultRow = {
  match_id: string;
  opponent: string;
  opp_emoji: string;
  opp_color: string;
  my_goals: number;
  opp_goals: number;
  result: "win" | "draw" | "loss";
  team_rating: number;
  opp_rating: number;
  events: MatchEvent[];
  coins: number;
  cash: number;
  quick_played_today: number;
  quick_remaining: number;
};
