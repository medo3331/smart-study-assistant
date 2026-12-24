import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  getLearningMemoryEvents,
  getStudentLearningProfile,
  normalizeLearningMemoryValue,
  updateStudentLearningProfile,
  type LearningProfileUpdate,
} from "@/lib/ai/learning-memory";

const EDITABLE_FIELDS = ["goal", "subject", "lesson", "preferredStyle"] as const;

function error(message: string, status: number) {
  return NextResponse.json({ error: { message } }, { status });
}

async function snapshot(supabase: Parameters<typeof getStudentLearningProfile>[0], userId: string) {
  const [profile, events] = await Promise.all([
    getStudentLearningProfile(supabase, userId),
    getLearningMemoryEvents(supabase, userId),
  ]);
  return { profile, memories: profile.memories, weaknesses: profile.weaknesses, events };
}

export async function GET() {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  try {
    return NextResponse.json(await snapshot(supabase, user.id));
  } catch {
    return error("تعذر تحميل ملف التعلم.", 500);
  }
}

export async function PATCH(req: Request) {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return error("صيغة الطلب غير صالحة.", 400);
  }

  const input: LearningProfileUpdate = {};
  for (const field of EDITABLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const value = (body as Record<string, unknown>)[field];
    if (value !== null && value !== "" && !normalizeLearningMemoryValue(value)) {
      return error("قيمة الذاكرة غير صالحة أو تحتوي على بيانات حساسة.", 400);
    }
    input[field] = value;
  }
  if (Object.keys(input).length === 0) {
    return error("لا توجد حقول للتعديل.", 400);
  }

  try {
    // Writes use the authenticated user's id, never an id supplied by the body.
    const service = createServiceClient();
    const result = await updateStudentLearningProfile(service, user.id, input);
    if (!result.ok) return error(result.error ?? "تعذر حفظ ملف التعلم.", 500);
    return NextResponse.json(await snapshot(supabase, user.id));
  } catch {
    return error("تعذر حفظ ملف التعلم. حاول مرة أخرى.", 500);
  }
}
