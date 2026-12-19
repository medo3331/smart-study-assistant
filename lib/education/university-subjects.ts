import type { SupabaseClient } from "@supabase/supabase-js";

export type UniversitySubjectContext = {
  universityId?: string | null;
  facultyId?: string | null;
  departmentId?: string | null;
  academicLevelId?: string | null;
  semesterId?: string | null;
};

export type CompleteUniversitySubjectContext = {
  universityId: string;
  facultyId: string;
  departmentId: string;
  academicLevelId: string;
  semesterId: string;
};

/**
 * مواد الجامعة مرتبطة بخمسة مفاتيح، مش بالجامعة والقسم بس.
 * لو أي مفتاح ناقص نرجّع قائمة فاضية بدل مواد من ترم/فرقة تانية.
 */
export function isCompleteUniversitySubjectContext(
  ctx: UniversitySubjectContext,
): ctx is CompleteUniversitySubjectContext {
  return Boolean(
    ctx.universityId &&
      ctx.facultyId &&
      ctx.departmentId &&
      ctx.academicLevelId &&
      ctx.semesterId,
  );
}

/** أسماء مواد السياق الدراسي Exact — مصدر مشترك للأونبوردنج والأسيسمنت. */
export async function getUniversitySubjectNames(
  supabase: SupabaseClient,
  ctx: UniversitySubjectContext,
): Promise<string[]> {
  if (!isCompleteUniversitySubjectContext(ctx)) return [];

  const { data, error } = await supabase
    .from("university_subjects")
    .select("name")
    .eq("university_id", ctx.universityId)
    .eq("faculty_id", ctx.facultyId)
    .eq("department_id", ctx.departmentId)
    .eq("academic_level_id", ctx.academicLevelId)
    .eq("semester_id", ctx.semesterId);

  if (error) return [];
  return Array.from(
    new Set(
      (data ?? [])
        .map((row) => String(row.name ?? "").trim())
        .filter(Boolean),
    ),
  );
}
