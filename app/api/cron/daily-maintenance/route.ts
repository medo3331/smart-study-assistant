import { NextRequest, NextResponse } from "next/server";

import { createServiceClient } from "@/lib/supabase/admin";
import {
  isAuthorizedCronRequest,
  nextPageRange,
} from "@/lib/cron/daily-maintenance";
import { cleanupOrphanLectureUploads } from "@/lib/ai/upload-cleanup";
import {
  attachmentProcessSecret,
  dispatchAttachmentProcess,
} from "@/lib/chat/attachment-processing";
import { sweepChatAttachments } from "@/lib/chat/attachment-sweep";

/**
 * GET /api/cron/daily-maintenance — صيانة الكريدت اليومية (Phase B2.3)
 *
 * ١) `expire_old_grants()` دائمًا: تُصفّر المنح المنتهية وتكتب صفوف `expire`
 *    سالبة في `ai_credit_ledger` (تنفيذ الدالة نفسها، لا نلمسها هنا).
 * ٢) `grant_monthly_credits(user)` **كل يوم** — idempotent بمرجع الفترة:
 *    free منحة شهرية (`monthly:<user>:<YYYY-MM>`)، والباقات المدفوعة
 *    أسبوعية (`weekly:<user>:<IYYY-Www>`). مافيش بوابة أيام — المرجع
 *    الفريد في credit_grants بيمنع التكرار.
 * ٣) كل تشغيل يُسجَّل في `cron_runs` بحالته ومدّته.
 *
 * ⚠️ **لماذا نمرّ على `profiles` لا على `entitlements`:**
 *   `grant_monthly_credits` تعالج المستخدم الذي لا يملك entitlement كخطة
 *   `free` (وله 50 كريدت شهريًا في `subscription_plans`). التمرير على
 *   `entitlements` فقط كان سيحرم **كل مستخدمي free** من منحهم.
 *
 * ⚠️ الأمان: الترويسة تُقارن زمنيًا آمنًا، ولو `CRON_SECRET` غير مضبوط
 *   فالطلب يُرفض دائمًا (fail-closed) — لا يوجد cron مفتوح.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const JOB_NAME = "daily-maintenance";
const PAGE_SIZE = 500;
const MAX_PAGES = 10; // سقف 5000 مستخدم لكل تشغيل

type CronResult = {
  started_at: string;
  finished_at?: string;
  status: "success" | "error" | "partial";
  expired?: unknown;
  monthly_grants?: unknown;
  orphan_uploads?: unknown;
  chat_attachments?: unknown;
  low_balance_alerts?: unknown;
  errors?: string[];
  error?: string;
};

export async function GET(req: NextRequest) {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();
  const results: CronResult = { started_at: startedAt, status: "success" };
  const errors: string[] = [];

  try {
    // ── ١) انتهاء المنح — كل يوم
    const { data: expireData, error: expireError } = await supabase.rpc("expire_old_grants");
    if (expireError) {
      errors.push(`expire_old_grants: ${expireError.message}`);
      results.expired = { error: expireError.message };
    } else {
      results.expired = expireData;
    }

    // ── ٢) منح الكريدت — كل يوم (idempotent بمرجع الفترة):
    //    free → مرجع شهري `monthly:<user>:<YYYY-MM>`، والباقات المدفوعة
    //    أسبوعية → مرجع `weekly:<user>:<IYYY-Www>`. تشغيل يومي آمن لأن
    //    المنحة تُنشأ مرة واحدة لكل مرجع (ON CONFLICT DO NOTHING).
    {
      let scanned = 0;
      let grantedCount = 0;
      let skippedCount = 0;
      let failedCount = 0;

      for (let page = 0; page < MAX_PAGES; page += 1) {
        const [from, to] = nextPageRange(page, PAGE_SIZE);
        const { data: users, error: usersError } = await supabase
          .from("profiles")
          .select("id")
          .order("id", { ascending: true })
          .range(from, to);

        if (usersError) {
          errors.push(`profiles read: ${usersError.message}`);
          break;
        }

        const rows = (users ?? []) as Array<{ id?: string }>;
        if (rows.length === 0) break;

        for (const row of rows) {
          if (typeof row?.id !== "string" || row.id === "") continue;
          scanned += 1;
          const { data, error } = await supabase.rpc("grant_monthly_credits", {
            p_user_id: row.id,
          });
          if (error) {
            failedCount += 1;
            continue;
          }
          const outcome = (Array.isArray(data) ? data[0] : data) as
            | { granted?: boolean }
            | null;
          if (outcome?.granted) grantedCount += 1;
          else skippedCount += 1;
        }

        if (rows.length < PAGE_SIZE) break;
      }

      // لا نُخزّن معرّفات المستخدمين في السجل — أعداد فقط.
      results.monthly_grants = {
        scanned,
        granted_count: grantedCount,
        skipped_count: skippedCount,
        failed_count: failedCount,
      };
      if (failedCount > 0) errors.push(`grant_monthly_credits failed for ${failedCount} users`);
    }

    // ── ٣) تنظيف ملفات المحاضرات اليتيمة — كل يوم.
    //    بديل قاعدة الـ lifecycle اليدوية: بيمسح بس اللي مالوش صف محاضرة
    //    بيشاور عليه (رفع زائر/حفظ فاشل) وبعد 48 ساعة. ملف محاضرة محفوظة
    //    (اللي استوديو المحاضرة بيقرأ منه) مايتمسش أبدًا.
    try {
      const cleanup = await cleanupOrphanLectureUploads(supabase);
      results.orphan_uploads = {
        scanned: cleanup.scanned,
        deleted: cleanup.deleted,
      };
      for (const e of cleanup.errors) errors.push(`orphan_uploads: ${e}`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`orphan_uploads: ${msg}`);
      results.orphan_uploads = { error: msg };
    }

    // ── ٤) 📎 Phase 0.5c — مرفقات الشات: تنظيف TTL + إعادة إطلاق المعلّق.
    //    الروابط المنتهية وملفات origin='chat' المنتهية تُحذف (المستند
    //    والفهرس يعيشان)، والمرفقات المتعطلة تُعاد معالجتها عبر dispatch
    //    موقّع — ننتظر الإرسال فقط (المعالجة لها ميزانية 300s مستقلة).
    try {
      const origin = (() => {
        try {
          return new URL(req.url).origin;
        } catch {
          return "";
        }
      })();
      const sweep = await sweepChatAttachments(supabase, (attachmentId, retry) =>
        dispatchAttachmentProcess(origin, attachmentId, attachmentProcessSecret(), 2500, { retry }),
      );
      results.chat_attachments = {
        links_deleted: sweep.linksDeleted,
        files_deleted: sweep.filesDeleted,
        redispatched: sweep.redispatched,
        retries_dispatched: sweep.retriesDispatched,
        stuck_marked_failed: sweep.stuckMarkedFailed,
      };
      if (sweep.storageFailures > 0) {
        errors.push(`chat_attachments: ${sweep.storageFailures} storage removals failed`);
      }
      for (const e of sweep.errors) errors.push(`chat_attachments: ${e}`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`chat_attachments: ${msg}`);
      results.chat_attachments = { error: msg };
    }

    // ── ٥) 💳 تنبيه قلة الرصيد — كل يوم.
    //    أصحاب الرصيد تحت 10 كريدت (find_low_balance_users يمنع التكرار —
    //    إشعار كل 7 أيام لكل مستخدم بحد أقصى). Push + إشعار داخل المنصة.
    try {
      const LOW_BALANCE_THRESHOLD = 10;
      const { data: lowRows, error: lowError } = await supabase.rpc("find_low_balance_users", {
        p_threshold: LOW_BALANCE_THRESHOLD,
        p_interval_days: 7,
        p_limit: 200,
      });
      if (lowError) throw lowError;
      const lowUsers = (lowRows ?? []) as Array<{ user_id: string; balance: number }>;
      const { sendWebPushToUser } = await import("@/lib/messaging/push");
      const { notifyUser } = await import("@/lib/store/purchase-requests");
      let notified = 0;
      for (const row of lowUsers) {
        if (typeof row?.user_id !== "string" || row.user_id === "") continue;
        await sendWebPushToUser(row.user_id, {
          title: "رصيد الكريدت بيخلص 😅",
          body: `باقي عندك ${row.balance} كريدت بس — اشحن دلوقتي وكمّل مذاكرة من غير توقف.`,
          url: "/dashboard/balance",
          tag: "low-credit-balance",
        });
        await notifyUser(
          row.user_id,
          "رصيد الكريدت بيخلص 😅",
          `باقي عندك ${row.balance} كريدت بس — اشحن من المتجر وكمّل مذاكرة.`,
        );
        await supabase
          .from("credit_low_balance_alerts")
          .upsert({ user_id: row.user_id, last_notified_at: new Date().toISOString() });
        notified += 1;
      }
      results.low_balance_alerts = { found: lowUsers.length, notified };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`low_balance_alerts: ${msg}`);
      results.low_balance_alerts = { error: msg };
    }
  } catch (error) {
    results.status = "error";
    results.error = error instanceof Error ? error.message : String(error);
    errors.push(results.error);
  }

  if (results.status !== "error") {
    results.status = errors.length > 0 ? "partial" : "success";
  }
  results.errors = errors;
  results.finished_at = new Date().toISOString();

  const durationMs = Date.now() - startedAtMs;

  // السجل غير قاتل: فشله لا يُخفي نتيجة العملية.
  try {
    const { error: logError } = await supabase.from("cron_runs").insert({
      job_name: JOB_NAME,
      status: results.status,
      result: results,
      error_message: errors.length > 0 ? errors.join(" | ").slice(0, 1000) : null,
      duration_ms: durationMs,
    });
    if (logError) console.warn("[cron/daily-maintenance] log insert failed:", logError.message);
  } catch (logError) {
    console.warn(
      "[cron/daily-maintenance] log insert threw:",
      logError instanceof Error ? logError.message : logError
    );
  }

  // الفشل يجب أن يظهر للـ cron (Vercel يعلّم التشغيل فاشلًا على 5xx).
  const httpStatus = results.status === "error" ? 500 : 200;
  return NextResponse.json(results, { status: httpStatus });
}
