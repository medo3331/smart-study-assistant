import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { validateProfessorStyleSummary, type ProfessorStyleSummary } from "@/lib/ai/professor-style";
import { normalizeSubjectKey } from "@/lib/final-survival";

/**
 * 🎓 قارئ بروفايل أسلوب الدكتور — server-only
 * ═══════════════════════════════════════════════════════════════════
 * أحدث تحليل لامتحانات الدكتور للمادة — قراءة عبر عميل الطالب نفسه (RLS)
 * بلا كتابة. المطابقة بالمفتاح المطبّع لأن أسماء المواد نص حر في كل جدول.
 *
 * المعرّف المُرجع (id) مطلوب لمفتاح كاش الأسئلة: تغيير بروفايل الدكتور
 * ⇒ أسئلة جديدة بأسلوبه بدل رد قديم من الكاش.
 */

export interface ProfessorStyleForSubject {
  id: string;
  style: ProfessorStyleSummary;
}

export async function fetchProfessorStyleForSubject(
  supabase: SupabaseClient,
  userId: string,
  subjectName: string
): Promise<ProfessorStyleForSubject | null> {
  const subject = subjectName.trim();
  if (!subject) return null;
  try {
    const { data, error } = await supabase
      .from("professor_exam_profiles")
      .select("id, subject_name, style_summary")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error || !data || data.length === 0) return null;

    const needle = normalizeSubjectKey(subject);
    for (const row of data as Array<{
      id: string;
      subject_name: string | null;
      style_summary: unknown;
    }>) {
      if (normalizeSubjectKey(row.subject_name ?? "") !== needle) continue;
      try {
        // المحقق بيرمي على التحليل التالف — نكمل للبروفايل الأقدم السليم.
        const style = validateProfessorStyleSummary(row.style_summary);
        return { id: row.id, style };
      } catch {
        continue;
      }
    }
    return null;
  } catch (e) {
    // مفيش بروفايل ⇒ الشرح والأسئلة بأسلوبهم الافتراضي — مش فشل.
    console.warn("professor style read failed (متجاهَل):", e);
    return null;
  }
}
