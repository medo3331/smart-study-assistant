import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { readExcludedKeys } from "@/lib/ai/exam-quality";

/* ============================================================================
   POST /api/exam-sessions/[id]/review — حفظ استبعادات الطالب قبل الحل
   ============================================================================
   الخطوة 1.5 من Phase 1 (واجهة مراجعة الأسئلة): الطالب يعرض أسئلة ورقته
   قبل بدء الحل ويستبعد ما يريده، ثم يبدأ الحل. الاستبعادات تُخزَّن في
   `exam_sessions.metadata.excluded_keys` (بلا migration — additive كامل).

   • المفاتيح تُتحقق على السيرفر ضد مخزون الأسئلة الفعلي (نيّة لا ثقة).
   • الجلسة يجب أن تكون `ready` وغير مكتملة — بعد بدء الحل (أي إجابة
     محفوظة) لا تعديل.
   ========================================================================== */

export const dynamic = "force-dynamic";

const MAX_EXCLUDED = 100;

function fail(error: string, status: number, detail?: string) {
  const body = detail ? { error, detail } : { error };
  if (status >= 500) console.warn("[exam-sessions] review", error, detail ?? "");
  else console.info("[exam-sessions] review", error, detail ?? "");
  return NextResponse.json(body, { status });
}

/** مفتاح سؤال صالح: `"<ordinal>:<index>"`. */
function isValidQuestionKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,2}:\d{1,3}$/.test(value);
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await requireUser();
  if (!user) return fail("UNAUTHORIZED", 401);

  const { id: sessionId } = await ctx.params;

  const body = (await req.json().catch(() => null)) as { excluded?: unknown } | null;
  if (!body || typeof body !== "object") return fail("VALIDATION", 400, "body required");

  const excludedRaw = body.excluded ?? [];
  if (!Array.isArray(excludedRaw)) return fail("VALIDATION", 400, "excluded must be an array");
  if (excludedRaw.length > MAX_EXCLUDED) return fail("VALIDATION", 400, "too many excluded keys");

  const excluded: string[] = [];
  for (const value of excludedRaw) {
    if (!isValidQuestionKey(value)) return fail("VALIDATION", 400, `bad question key`);
    if (!excluded.includes(value)) excluded.push(value);
  }

  // ── الجلسة (ملكية صريحة) ──
  const { data: session, error: sessionError } = await supabase
    .from("exam_sessions")
    .select("id, status, metadata")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (sessionError) return fail("INTERNAL", 500, sessionError.message);
  if (!session) return fail("NOT_FOUND", 404);
  if (session.status === "completed") return fail("ALREADY_COMPLETED", 409);
  if (session.status !== "ready") return fail("NOT_READY", 409, `status=${session.status}`);

  // ── التحقق ضد المخزون الفعلي (service-role بعد إثبات الملكية) ──
  let admin;
  try {
    admin = createServiceClient();
  } catch (error) {
    console.warn("[exam-sessions] review service unavailable:", error);
    return fail("INTERNAL", 500);
  }

  const { data: items, error: itemsError } = await admin
    .from("exam_session_items")
    .select("ordinal, result_json")
    .eq("session_id", sessionId)
    .order("ordinal", { ascending: true });
  if (itemsError) return fail("INTERNAL", 500, itemsError.message);

  const validKeys = new Set<string>();
  for (const item of (items ?? []) as Array<{
    ordinal: number;
    result_json: { questions?: unknown } | null;
  }>) {
    const list = Array.isArray(item.result_json?.questions) ? item.result_json!.questions : [];
    list.forEach((_, index) => validKeys.add(`${item.ordinal}:${index}`));
  }
  if (validKeys.size === 0) return fail("NO_QUESTIONS", 409);

  const unknown = excluded.filter((key) => !validKeys.has(key));
  if (unknown.length > 0) {
    return fail("VALIDATION", 400, `unknown question keys: ${unknown.slice(0, 5).join(", ")}`);
  }
  // لا يستبعد كل الورقة — يجب أن يبقى سؤال واحد على الأقل.
  if (excluded.length >= validKeys.size) {
    return fail("VALIDATION", 400, "cannot exclude all questions");
  }

  const metadata =
    session.metadata && typeof session.metadata === "object" && !Array.isArray(session.metadata)
      ? { ...(session.metadata as Record<string, unknown>) }
      : {};
  metadata.excluded_keys = excluded;

  const now = new Date().toISOString();
  const { error: updateError } = await admin
    .from("exam_sessions")
    .update({ metadata, updated_at: now })
    .eq("id", sessionId)
    .eq("user_id", user.id);
  if (updateError) return fail("INTERNAL", 500, updateError.message);

  console.info("[exam-sessions] review saved", { sessionId, excluded: excluded.length });
  return NextResponse.json({ ok: true, excluded: excluded });
}

/** GET — قراءة الاستبعادات الحالية (نفس تحقق الملكية). */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await requireUser();
  if (!user) return fail("UNAUTHORIZED", 401);

  const { id: sessionId } = await ctx.params;
  const { data: session, error: sessionError } = await supabase
    .from("exam_sessions")
    .select("id, metadata")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (sessionError) return fail("INTERNAL", 500, sessionError.message);
  if (!session) return fail("NOT_FOUND", 404);

  return NextResponse.json({ excluded: [...readExcludedKeys(session.metadata)] });
}
