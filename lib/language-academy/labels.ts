// lib/language-academy/labels.ts
//
// Phase 5 — Language Academy: تسميات عرض ONLY (بلا بنك أسئلة ولا إجابات).
//
// ⚠️ هذا الملف منفصل عن cefr.ts عن قصد: الواجهة (client component) تستورد
// التسميات منه، وcefr.ts يحتوي PLACEMENT_QUESTIONS بـ correctIndex
// (سيرفر-فقط). أي value-import من cefr.ts في كود عميل ⇒ بنك الإجابات
// يدخل حزمة المتصفح. لذلك التسميات عايشة هنا وحدها — نقي 100%.

import type { CefrLevel, LanguageGoal } from "./cefr";

export const LANGUAGE_GOAL_LABELS: Record<LanguageGoal, string> = {
  general: "عام",
  travel: "سفر",
  work: "عمل",
  exam: "امتحان",
  conversation: "محادثة",
};

export const CEFR_LEVEL_LABELS: Record<CefrLevel, string> = {
  A1: "مبتدئ (A1)",
  A2: "أساسي (A2)",
  B1: "متوسط (B1)",
  B2: "متوسط متقدم (B2)",
  C1: "متقدم (C1)",
  C2: "إتقان (C2)",
};
