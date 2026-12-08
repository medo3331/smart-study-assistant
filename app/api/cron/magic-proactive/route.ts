import { NextRequest, NextResponse } from "next/server";
import webpush from "web-push";

import { createServiceClient } from "@/lib/supabase/admin";
import { isAuthorizedCronRequest, nextPageRange } from "@/lib/cron/daily-maintenance";
import { cairoDateString } from "@/lib/time/cairo";
import { computeAndRecordProactive } from "@/lib/magic/proactive-data";

/**
 * GET /api/cron/magic-proactive — رسايل Magic الاستباقية اليومية (المرحلة 4).
 *
 * بتشتغل يوميًا صباحًا (9 صباحًا بتوقيت القاهرة): لكل طالب عنده اشتراك
 * push، بتجيب لقطة حالته (سلسلة/غياب/خطة امتحان/مهام)، تقرر بالقواعد
 * (cooldowns لكل نوع + سقف 2)، تسجّل في magic_proactive_log — الـ unique
 * (user_id, kind, cairo_day) هو قفل التكرار: اللي اتسجل قبل كده مايتبعّتش —
 * وتبعت Web Push للجديد بس.
 *
 * ⚠️ الأمان: `CRON_SECRET` فشل مُغلق (نفس streak-reminder).
 * ⚠️ فشل كل طالب بيتسجّل ويكمّل لللي بعده — طالب واحد واقف ما يوقفش الجميع.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE_SIZE = 200;
const MAX_PAGES = 25; // سقف 5000 اشتراك لكل تشغيل

type CronResult = {
  started_at: string;
  finished_at?: string;
  status: "success" | "error" | "skipped";
  cairo_day: string;
  scanned: number;
  nudged: number;
  pushed: number;
  failed: number;
  comeback_scanned?: number; // C31
  comeback_pushed?: number; // C31
  reason?: string;
  error?: string;
};

function readVapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  if (publicKey === "" || privateKey === "") return null;
  const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:support@magicly.app";
  return { publicKey, privateKey, subject };
}

export async function GET(req: NextRequest) {
  const today = cairoDateString();
  const result: CronResult = {
    started_at: new Date().toISOString(),
    status: "success",
    cairo_day: today,
    scanned: 0,
    nudged: 0,
    pushed: 0,
    failed: 0,
  };

  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const vapid = readVapidConfig();
  if (!vapid) {
    result.status = "skipped";
    result.reason = "VAPID keys غير مضبوطة — الاستباقية في التطبيق (GET /api/magic/proactive) شغالة عادي";
    console.warn("[cron/magic-proactive] skipped:", result.reason);
    return NextResponse.json(result, { status: 200 });
  }
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const supabase = createServiceClient();

  try {
    // ── ١) المستخدمون ذوو الاشتراكات — صفحة صفحة (صف فريد لكل user_id تقريبًا).
    const userIds: string[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const [from, to] = nextPageRange(page, PAGE_SIZE);
      const { data, error } = await supabase
        .from("push_subscriptions")
        .select("user_id")
        .order("user_id", { ascending: true })
        .range(from, to);
      if (error) {
        result.error = `push_subscriptions read: ${error.message}`;
        result.status = "error";
        break;
      }
      const rows = (data ?? []) as Array<{ user_id?: string }>;
      for (const row of rows) {
        if (typeof row.user_id === "string" && row.user_id && !userIds.includes(row.user_id)) {
          userIds.push(row.user_id);
        }
      }
      if (rows.length < PAGE_SIZE) break;
    }

    // ── ٢) لكل مستخدم: قرار + تسجيل + push.
    for (const userId of userIds) {
      result.scanned += 1;
      try {
        const nudges = await computeAndRecordProactive(supabase, userId, today);
        result.nudged += nudges.length;
        if (nudges.length === 0) continue;

        const { data: subs, error: subsError } = await supabase
          .from("push_subscriptions")
          .select("id, subscription")
          .eq("user_id", userId);
        if (subsError || !subs) continue;

        for (const sub of subs as Array<{ id?: string; subscription?: unknown }>) {
          if (!sub.subscription) continue;
          try {
            await webpush.sendNotification(
              sub.subscription as webpush.PushSubscription,
              JSON.stringify({
                title: nudges[0].title,
                body: nudges[0].body,
                url: nudges[0].href,
                tag: `magic-proactive-${nudges[0].kind}`,
              })
            );
            result.pushed += 1;
          } catch (pushError) {
            const statusCode = (pushError as { statusCode?: number }).statusCode;
            if (statusCode === 404 || statusCode === 410 && typeof sub.id === "string") {
              await supabase.from("push_subscriptions").delete().eq("id", sub.id);
            } else {
              result.failed += 1;
            }
          }
        }
      } catch (userError) {
        result.failed += 1;
        console.warn("[cron/magic-proactive] user failed:", userId, userError);
      }
    }
  } catch (error) {
    result.status = "error";
    result.error = error instanceof Error ? error.message : String(error);
  }

  result.finished_at = new Date().toISOString();

  // ── C31 — Push الرجعة: سجل أمس ومارجعش النهاردة ──
  try {
    const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" })
      .format(new Date(Date.now() - 24 * 86_400_000));
    const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
    const dayStart = new Date(`${todayKey}T00:00:00+02:00`).toISOString();
    const yStart = new Date(`${yesterday}T00:00:00+02:00`).toISOString();
    const yEnd = new Date(`${todayKey}T00:00:00+02:00`).toISOString();

    // مسجل أمس + آخر نشاط لسه قبل النهاردة = ما رجعش
    const { data: newcomers } = await supabase
      .from("profiles")
      .select("id")
      .gte("created_at", yStart)
      .lt("created_at", yEnd)
      .limit(2000);
    const ids = ((newcomers ?? []) as { id: string }[]).map((p) => p.id);
    if (ids.length > 0) {
      const { data: acts } = await supabase
        .from("social_profiles")
        .select("user_id, last_active_at")
        .in("user_id", ids)
        .lt("last_active_at", dayStart);
      const away = ((acts ?? []) as { user_id: string }[]).map((a) => a.user_id);
      result.comeback_scanned = away.length;
      for (const uid of away) {
        try {
          const { sendWebPushToUser } = await import("@/lib/messaging/push");
          await sendWebPushToUser(uid, {
            title: "اتذكرت بيك 😅",
            body: "تحدي النهاردة مستنيك — 5 دقايق بس وتخد +30 XP 🧠",
            url: "/dashboard",
            tag: "comeback",
          });
          result.comeback_pushed = (result.comeback_pushed ?? 0) + 1;
        } catch {
          result.failed += 1;
        }
      }
    }
  } catch (comebackError) {
    // الرجعة ميزة إضافية — فشلها مايكسرش الـ cron الأساسي
    console.warn("[cron/magic-proactive] comeback step:", comebackError);
  }

  return NextResponse.json(result, { status: 200 });
}
