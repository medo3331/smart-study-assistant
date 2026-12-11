/* ======================================================================
   GET /api/diagnostic/professor/profiles — تحليلات نمط الدكتور المحفوظة
   ----------------------------------------------------------------------
   قائمة تحليلات الطالب (الأحدث أولاً) عشان يعيد التدريب على تحليل سابق
   بدون ما يلصق الامتحان تاني. قراءة فقط — تحت RLS.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";

interface ProfileRow {
  id: string;
  subject_name: string;
  title: string;
  style_summary: {
    questionTypes?: string[];
    difficultyLevel?: string;
    recurringTopics?: string[];
  } | null;
  created_at: string;
}

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit("prof-profiles:" + user.id, 30, 60_000, "message");
  if (limited) return limited;

  const { data } = (await supabase
    .from("professor_exam_profiles")
    .select("id, subject_name, title, style_summary, created_at")
    .order("created_at", { ascending: false })
    .limit(30)) as { data: ProfileRow[] | null };

  return NextResponse.json({
    success: true,
    data: {
      profiles: (data ?? []).map((p) => ({
        id: p.id,
        subjectName: p.subject_name,
        title: p.title,
        questionTypes: p.style_summary?.questionTypes ?? [],
        difficultyLevel: p.style_summary?.difficultyLevel ?? "",
        recurringTopics: p.style_summary?.recurringTopics ?? [],
        createdAt: p.created_at,
      })),
    },
  });
}

export const runtime = "nodejs";
