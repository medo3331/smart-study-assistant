/* ==========================================================================
   lib/curriculum/weak-focus.ts — Phase 3: تغذّي الموضوعات الضعيفة المكتشفة
   --------------------------------------------------------------------------
   المصدر: user_weaknesses (الإتقان التراكمي المبني من skill_evidence عبر
   refresh_user_skill_mastery) — قراءة سيرفر-سايد بعميل المستخدم فRLS يقيد
   الصفوف لمالكها، ولا يُقبل أي user id من جسم الطلب.

   ⚠️ الحدود:
     • planner_goals جدول يومي للمهام — مش دليل إتقان ومش بنقرأه هنا أبدًا.
     • الموضوعات الضعيفة تُغذّى في مدخل focusTopics الموجود في
       /api/curriculum/generate — مفيش نظام منهج موازٍ.
     • نقي 100%: لا DB، لا I/O — الدالة بتاخد صفوف وترجع أسماء موضوعات.
   ========================================================================== */

import { WEAK_THRESHOLD } from "@/lib/diagnostic-mastery";
import { masteryToPercent } from "@/lib/ai/skill-mastery";
import {
  CURRICULUM_MAX_FOCUS_TOPIC_CHARS,
  CURRICULUM_MAX_FOCUS_TOPICS,
} from "./types";

/** الصف الأدنى المطلوب من user_weaknesses. */
export interface WeaknessTopicRow {
  topic_name?: unknown;
  mastery_level?: unknown;
}

/**
 * يستخرج الموضوعات الضعيفة (إتقان < WEAK_THRESHOLD) من صفوف user_weaknesses,
 * الأضعف أولًا، بلا تكرار (case-insensitive)، بحد أقصى max.
 *
 * mastery_level المحفوظ 0..1 according to user_weaknesses_mastery_check، لكن
 * masteryToPercent يقبل 0..100 احتياطًا للصفوف القديمة — base واحدة للتصنيف.
 * صف بلا نسبة صالحة (null/NaN) لا يصنَّف ضعيف — لا افتراض.
 */
export function weakFocusTopicsFromRows(
  rows: readonly WeaknessTopicRow[],
  max: number = CURRICULUM_MAX_FOCUS_TOPICS,
): string[] {
  const weakPercent = WEAK_THRESHOLD * 100;
  const seen = new Set<string>();
  const out: string[] = [];

  const ranked = rows
    .map((row) => ({
      topic: typeof row?.topic_name === "string" ? row.topic_name.trim() : "",
      percent:
        typeof row?.mastery_level === "number" && Number.isFinite(row.mastery_level)
          ? masteryToPercent(row.mastery_level)
          : null,
    }))
    .filter(
      (r): r is { topic: string; percent: number } =>
        r.topic.length > 0 && r.percent !== null && r.percent < weakPercent,
    )
    .sort((a, b) => a.percent - b.percent || a.topic.localeCompare(b.topic));

  for (const r of ranked) {
    const key = r.topic.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r.topic.slice(0, CURRICULUM_MAX_FOCUS_TOPIC_CHARS));
    if (out.length >= max) break;
  }
  return out;
}
