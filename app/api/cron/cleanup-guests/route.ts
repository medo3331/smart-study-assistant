import { NextRequest, NextResponse } from "next/server";

import { createServiceClient } from "@/lib/supabase/admin";
import { isAuthorizedCronRequest } from "@/lib/cron/daily-maintenance";

/* ==========================================================================
   GET /api/cron/cleanup-guests — تنظيف جلسات الزوار المجهولة

   كل زائر بيدخل الداشبورد من غير حساب بياخد جلسة مجهولة (signInAnonymously)
   وصفوف في profiles / study_configs / study_days. أغلبهم بيقعوا في cascade
   عند حذف auth.users (profile/study_configs/study_days كلها ON DELETE
   CASCADE)، فالحذف من auth.users بيكفي.

   القواعد:
   - زائر مجهول فقط (is_anonymous=true) — الحسابات الحقيقية ما تلمس خالص.
   - عمره أكتر من 7 أيام من غير أي تسجيل دخول جديد (last_sign_in_at).
   - سقف 200 مستخدم لكل تشغيل — المزودة بضمن 60 ثانية.
   - الحذف واحد واحد مع tolerance: صفوف الـFKs اللي مش cascade
     (study_rooms بـNO ACTION مثلاً) بتخلي الحذف يفشل لهذا المستخدم بس
     والباقي بيكمل.
   ========================================================================== */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const JOB_NAME = "cleanup-guests";
const GUEST_MAX_AGE_DAYS = 7;
const MAX_DELETIONS_PER_RUN = 200;

type CleanupResult = {
  started_at: string;
  finished_at?: string;
  status: "success" | "error" | "partial";
  scanned?: number;
  deleted?: number;
  failed?: number;
  errors?: string[];
  error?: string;
};

export async function GET(req: NextRequest) {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result: CleanupResult = { started_at: startedAt, status: "success" };
  const errors: string[] = [];
  let supabase: ReturnType<typeof createServiceClient> | null = null;

  try {
    supabase = createServiceClient();

    const cutoffIso = new Date(Date.now() - GUEST_MAX_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    let scanned = 0;
    let deleted = 0;
    let failed = 0;

    /* admin.listUsers متصفّح بصفحات — بنمشّي لحد السقف أو خلص الزوار المؤهلين */
    let page = 1;
    let done = false;
    while (!done && deleted + failed < MAX_DELETIONS_PER_RUN) {
      const { data, error: listError } = await supabase.auth.admin.listUsers({ page, perPage: 500 });
      if (listError) throw new Error(`listUsers failed: ${listError.message}`);
      const users = data?.users ?? [];
      if (users.length === 0) break;

      for (const u of users) {
        if (deleted + failed >= MAX_DELETIONS_PER_RUN) { done = true; break; }
        if (!u.is_anonymous) continue;
        const lastActive = u.last_sign_in_at ?? u.created_at;
        if (lastActive && lastActive > cutoffIso) continue;
        scanned++;
        const { error: delError } = await supabase.auth.admin.deleteUser(u.id);
        if (delError) {
          failed++;
          if (errors.length < 10) errors.push(`${u.id}: ${delError.message}`);
        } else {
          deleted++;
        }
      }

      if (users.length < 500) break;
      page++;
      /* حدود أمان: أقصى 20 صفحة (10 آلاف مستخدم ممسوح فحصًا) */
      if (page > 20) break;
    }

    result.scanned = scanned;
    result.deleted = deleted;
    result.failed = failed;
    if (failed > 0) result.status = "partial";
  } catch (e) {
    result.status = "error";
    result.error = e instanceof Error ? e.message : String(e);
  }

  result.finished_at = new Date().toISOString();
  if (errors.length > 0) result.errors = errors;

  const durationMs = Date.now() - startedAtMs;

  /* السجل غير قاتل — نفس نمط daily-maintenance */
  try {
    const { error: logError } = await supabase!.from("cron_runs").insert({
      job_name: JOB_NAME,
      status: result.status,
      result,
      error_message: errors.length > 0 ? errors.join(" | ").slice(0, 1000) : (result.error ?? null),
      duration_ms: durationMs,
    });
    if (logError) console.warn("[cron/cleanup-guests] log insert failed:", logError.message);
  } catch (logError) {
    console.warn("[cron/cleanup-guests] log insert threw:", logError instanceof Error ? logError.message : logError);
  }

  const httpStatus = result.status === "error" ? 500 : 200;
  return NextResponse.json(result, { status: httpStatus });
}
