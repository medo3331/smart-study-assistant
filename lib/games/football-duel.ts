/**
 * Penalty Duel ⚽🥊 — تحديات ركلات جزاء غير متزامنة بين مستخدمين حقيقيين
 * (Magic Penalty — Phase 2 completion / db/145).
 *
 * الفكرة: اللاعب بيكمل Shootout ضد الحارس AI، وبينشر نتيجته (أهداف من ٥
 * تسديدات) كتحدٍّ — أي حد يقدر يقبله، أو صديق معيّن (نظام الأصدقاء من
 * db/100). الخصم بيلعب ٥ تسديدات بنفس القواعد ويسجّل نتيجته، والسيرفر
 * بيحسم الفائز (أهداف أكثر · تعادل → قرعة عشوائية موثقة على السيرفر).
 *
 * كل الكتابة عبر RPCs security definer (football_penalty_challenge_*) —
 * الواجهة مبتكتبش في الجدول مباشرة. مفيش كوينز في المرحلة دي.
 */

/** حالات التحدي — 'answered' محجوزة لمرحلة لاحقة (الإجابة بتتحسم فورًا لـ 'done') */
export type PenaltyDuelStatus = "open" | "answered" | "done";

/** صف تحدٍّ من قائمة المفتوحة — رجّعتها football_penalty_challenge_open() */
export type PenaltyDuelOpenRow = {
  id: string;
  challenger_id: string;
  challenger_name: string | null;
  challenger_goals: number;
  challenger_shots: number;
  is_targeted: boolean;
  created_at: string;
};

/** نتيجة إنشاء تحدٍّ — رجّعتها football_penalty_challenge_create() */
export type PenaltyDuelCreateResult = {
  id: string;
  challenger_id: string;
  challenged_id: string | null;
  challenger_goals: number;
  status: PenaltyDuelStatus;
};

/** نتيجة الإجابة والحسم — رجّعتها football_penalty_challenge_answer() */
export type PenaltyDuelAnswerResult = {
  id: string;
  challenger_goals: number;
  challenged_goals: number;
  winner_id: string;
  you_won: boolean;
  /** 'coin_flip' معناها تعادل — القرعة العشوائية الموثقة على السيرفر حسمت */
  outcome: "answered_win" | "challenger_win" | "coin_flip";
};

/** صديق من list_community_friends() — لاختيار خصم موجّه */
export type PenaltyDuelFriend = {
  friend_id: string;
  display_name: string | null;
};

/** عدد تسديدات التحدي (ثابت في المرحلة دي) */
export const PENALTY_DUEL_SHOTS = 5;
/** سقف التحديات المفتوحة في نفس الوقت لكل مستخدم (بيفرضه السيرفر) */
export const PENALTY_DUEL_MAX_OPEN = 3;

/** نص نتيجة التحدي للعرض */
export function duelOutcomeText(outcome: PenaltyDuelAnswerResult["outcome"], youWon: boolean): string {
  if (outcome === "coin_flip") return youWon ? "تعادل — والقرعة كسبتها! 🍀" : "تعادل — والقرعة راحت للخصم 🪙";
  return youWon ? "كسبت التحدي! 🏆" : "خسرت التحدي 💔";
}
