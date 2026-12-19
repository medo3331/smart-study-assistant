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

export interface UniversitySubjectRow {
  id: string;
  name: string;
  name_en?: string | null;
  code?: string | null;
  type?: string | null;
  source_url?: string | null;
}

/** Context exact كامل للمستوى والترم — مفيد للعرض التفصيلي، مش شرط لجلب المواد. */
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

/**
 * نستعلم بالفلتر المتاح فقط. لو المستوى/الترم ناقصين نبقى على الجامعة +
 * الكلية أو القسم بدل ما نرجع قائمة فاضية أو مواد ترم تاني.
 */
async function fetchUniversitySubjects(
  supabase: SupabaseClient,
  ctx: UniversitySubjectContext,
  columns: string,
) {
  if (!ctx.universityId || !(ctx.facultyId || ctx.departmentId)) {
    return { data: [] as any[], error: null };
  }

  let query = supabase.from("university_subjects").select(columns);
  query = query.eq("university_id", ctx.universityId);
  if (ctx.facultyId) query = query.eq("faculty_id", ctx.facultyId);
  if (ctx.departmentId) query = query.eq("department_id", ctx.departmentId);
  if (ctx.academicLevelId) query = query.eq("academic_level_id", ctx.academicLevelId);
  if (ctx.semesterId) query = query.eq("semester_id", ctx.semesterId);

  const { data, error } = await query;
  return { data: data ?? [], error };
}

/** صفوف المواد الكاملة للصفحات والروابط — مع fallback عند نقص المستوى/الترم. */
export async function getUniversitySubjectRows(
  supabase: SupabaseClient,
  ctx: UniversitySubjectContext,
): Promise<UniversitySubjectRow[]> {
  const { data, error } = await fetchUniversitySubjects(
    supabase,
    ctx,
    "id,name,name_en,code,type,source_url",
  );
  if (error) return [];
  const rows = (data as UniversitySubjectRow[]).filter(
    (row) => row && typeof row.name === "string" && row.name.trim().length > 0,
  );
  if (ctx.academicLevelId && ctx.semesterId) return rows;
  const seenNames = new Set<string>();
  return rows.filter((row) => {
    const key = row.name.trim().toLowerCase();
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });
}

/** أسماء مواد السياق الدراسي — مصدر مشترك للأونبوردنج والأسيسمنت. */
export async function getUniversitySubjectNames(
  supabase: SupabaseClient,
  ctx: UniversitySubjectContext,
): Promise<string[]> {
  const { data, error } = await fetchUniversitySubjects(supabase, ctx, "name");
  if (error) return [];
  return Array.from(
    new Set(
      (data ?? [])
        .map((row) => String(row.name ?? "").trim())
        .filter(Boolean),
    ),
  );
}
