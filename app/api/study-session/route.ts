/* ======================================================================
   POST /api/study-session — إدارة جلسة المذاكرة (Phase 2: Study Execution)
   ----------------------------------------------------------------------
   actions:
     start     {dayId}     → فتح/استئناف جلسة لمهمة اليوم (جلسة نشطة واحدة)
     heartbeat {sessionId} → نبضة: الوقت الفعلي += (now − last_active_at) بسقف
     complete  {sessionId} → الطالب قفل الجلسة — تصفية نهائية بالسيرفر

   مبدأ الحقيقة: الكلاينت **مايبعتش ثواني أبدًا** — الوقت محسوب من فروق
   تواريخ السيرفر بين النبضات. الملكية: كل الاستعلامات بفلتر user_id من
   الجلسة المسجلة (تحت RLS + فلاتر صريحة).
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { heartbeatDeltaSeconds, HEARTBEAT_CAP_SECONDS } from "@/lib/study-day";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SessionRow {
  id: string;
  day_id: string;
  plan_id: string;
  status: string;
  active_seconds: number;
  last_active_at: string;
  started_at: string;
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit("study-session:" + user.id, 120, 60_000, "message");
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as {
    action?: unknown;
    dayId?: unknown;
    sessionId?: unknown;
  } | null;

  const action = body?.action;

  /* ── start: فتح أو استئناف جلسة لمهمة ── */
  if (action === "start") {
    const dayId = typeof body?.dayId === "string" && UUID_RE.test(body.dayId) ? body.dayId : "";
    if (!dayId) {
      return NextResponse.json({ error: "معرّف المهمة غير صالح." }, { status: 400 });
    }

    // المهمة لازم تكون بتاعت الطالب (عبر الخطة) ولسه ما اتعملتش.
    const { data: day, error: dayError } = await supabase
      .from("exam_plan_days")
      .select("id, plan_id, is_done, user_id")
      .eq("id", dayId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (dayError) {
      console.error("study-session start day error:", dayError.message);
      return NextResponse.json({ error: "مش قادرين نقرأ المهمة." }, { status: 500 });
    }
    const dayRow = day as { id: string; plan_id: string; is_done: boolean } | null;
    if (!dayRow) {
      return NextResponse.json({ error: "المهمة مش موجودة أو مش بتاعتك." }, { status: 404 });
    }
    if (dayRow.is_done) {
      return NextResponse.json({ error: "المهمة دي خلصت خلاص — اختار مهمة تانية." }, { status: 409 });
    }

    // استئناف؟ جلسة نشطة لنفس اليوم بترجع زي ما هي.
    const { data: existing } = await supabase
      .from("study_day_sessions")
      .select("id, day_id, status, active_seconds, last_active_at, started_at")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .eq("status", "active")
      .maybeSingle();

    if (existing) {
      const row = existing as SessionRow;
      return NextResponse.json({
        session: { id: row.id, dayId: row.day_id, activeSeconds: row.active_seconds, resumed: true },
      });
    }

    // جلسة نشطة تانية للطالب؟ نسبها — جلسة واحدة نشطة في نفس الوقت
    // (الوقت الفعلي محفوظ، مفقودش حاجة).
    await supabase
      .from("study_day_sessions")
      .update({ status: "abandoned" })
      .eq("user_id", user.id)
      .eq("status", "active");

    const { data: created, error: insertError } = await supabase
      .from("study_day_sessions")
      .insert({ user_id: user.id, plan_id: dayRow.plan_id, day_id: dayId, status: "active" })
      .select("id, day_id, active_seconds")
      .single();

    if (insertError || !created) {
      // 23505 = فهرس «جلسة نشطة واحدة» — سباق طلبين start لنفس اليوم.
      const code = (insertError as { code?: string } | null)?.code;
      if (code === "23505") {
        const { data: race } = await supabase
          .from("study_day_sessions")
          .select("id, day_id, active_seconds")
          .eq("user_id", user.id)
          .eq("day_id", dayId)
          .eq("status", "active")
          .maybeSingle();
        if (race) {
          const r = race as SessionRow;
          return NextResponse.json({
            session: { id: r.id, dayId: r.day_id, activeSeconds: r.active_seconds, resumed: true },
          });
        }
      }
      console.error("study-session insert error:", insertError?.message);
      return NextResponse.json({ error: "مش قادرين نفتح جلسة المذاكرة." }, { status: 500 });
    }

    const row = created as SessionRow;
    return NextResponse.json({
      session: { id: row.id, dayId: row.day_id, activeSeconds: row.active_seconds, resumed: false },
    });
  }

  /* ── heartbeat / complete: الجلسة لازم تكون بتاعت الطالب ونشطة ── */
  if (action === "heartbeat" || action === "complete") {
    const sessionId =
      typeof body?.sessionId === "string" && UUID_RE.test(body.sessionId) ? body.sessionId : "";
    if (!sessionId) {
      return NextResponse.json({ error: "معرّف الجلسة غير صالح." }, { status: 400 });
    }

    const { data: session, error: fetchError } = await supabase
      .from("study_day_sessions")
      .select("id, status, active_seconds, last_active_at")
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchError) {
      console.error("study-session fetch error:", fetchError.message);
      return NextResponse.json({ error: "مش قادرين نقرأ الجلسة." }, { status: 500 });
    }
    const row = session as SessionRow | null;
    if (!row) {
      return NextResponse.json({ error: "الجلسة مش موجودة أو مش بتاعتك." }, { status: 404 });
    }
    if (row.status !== "active") {
      return NextResponse.json(
        { error: "الجلسة مش نشطة.", activeSeconds: row.active_seconds },
        { status: 409 }
      );
    }

    // الوقت الفعلي: فرق تواريخ السيرفر بسقف — الكلاينت مابيبعتش ثواني.
    const delta = heartbeatDeltaSeconds(
      Date.parse(row.last_active_at),
      Date.now(),
      HEARTBEAT_CAP_SECONDS
    );
    const activeSeconds = row.active_seconds + delta;

    if (action === "heartbeat") {
      const { error: hbError } = await supabase
        .from("study_day_sessions")
        .update({ active_seconds: activeSeconds, last_active_at: new Date().toISOString() })
        .eq("id", sessionId)
        .eq("user_id", user.id)
        .eq("status", "active");
      if (hbError) {
        console.error("study-session heartbeat error:", hbError.message);
        return NextResponse.json({ error: "النبضة ماتسجلتش." }, { status: 500 });
      }
      return NextResponse.json({ activeSeconds });
    }

    // complete — تصفية نهائية.
    const { error: doneError } = await supabase
      .from("study_day_sessions")
      .update({
        active_seconds: activeSeconds,
        last_active_at: new Date().toISOString(),
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", sessionId)
      .eq("user_id", user.id);
    if (doneError) {
      console.error("study-session complete error:", doneError.message);
      return NextResponse.json({ error: "مش قادرين نقفل الجلسة." }, { status: 500 });
    }
    return NextResponse.json({ activeSeconds, completed: true });
  }

  return NextResponse.json({ error: "إجراء غير معروف." }, { status: 400 });
}

export const runtime = "nodejs";
