import type { SupabaseClient } from "@supabase/supabase-js";
import { buildEducationalContext } from "./prompts";

/**
 * مصدر الحقيقة للتصنيف التعليمي هو ملف الطالب في قاعدة البيانات.
 * الفشل هنا غير حرج: السياق بيتخطى والموديل يكمل من المادة فقط.
 */
export async function loadEducationalContext(
  db: SupabaseClient,
  userId: string
): Promise<string> {
  try {
    const { data: profile } = await db
      .from("profiles")
      .select("education_stage_id, education_grade_id, education_track_id")
      .eq("id", userId)
      .maybeSingle();
    if (!profile) return "";

    const lookupName = async (
      table: "education_stages" | "education_grades" | "education_tracks",
      id: unknown
    ): Promise<string | null> => {
      if (!id || typeof id !== "string") return null;
      const { data } = await db.from(table).select("name").eq("id", id).maybeSingle();
      return typeof data?.name === "string" ? data.name : null;
    };

    return buildEducationalContext({
      stage: await lookupName("education_stages", profile.education_stage_id),
      grade: await lookupName("education_grades", profile.education_grade_id),
      track: await lookupName("education_tracks", profile.education_track_id),
    });
  } catch (error) {
    console.error("loadEducationalContext failed", error);
    return "";
  }
}
