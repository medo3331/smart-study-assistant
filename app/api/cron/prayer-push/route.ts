// ===========================================================================
// cron — تذكيرات الصلاة والأذان عبر Web Push (الموقع ممكن يكون مقفول خالص)
// ---------------------------------------------------------------------------
// بيتشغّل كل دقيقة (vercel.json). لكل مستخدم عنده اشتراك push:
//   1. يقرا إعدادات التنبيهات المخزنة مع الاشتراك (settings jsonb).
//   2. يحسب مواقيت الصلاة لمكانه (كاش 12h في service.ts — الاستدعاءات المتكررة رخيصة).
//   3. تذكير قبل الصلاة (reminderMinutes) + أذان عند دخول الوقت.
//   4. منع التكرار عبر push_notification_log — العميل (لما الموقع مفتوح)
//      بيسجل نفس المفتاح قبل الـ cron، فالإشعار بيوصّل من قناة واحدة بس.
// الأمان: نفس ترويسة cron المصرّح بها (CRON_SECRET) زمنيًا الآمنة.
// ===========================================================================

import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron/daily-maintenance";
import { getTodayPrayerTimes } from "@/lib/islamic/prayer-times/service";
import {
  PRAYERS_WITH_PUSH,
  prayerDedupeKey,
  type PrayerPushKind,
} from "@/lib/messaging/push-keys";
import {
  isPrayerKeySent,
  markPrayerKeySent,
  prunePushLog,
} from "@/lib/messaging/push-log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GRACE_MS = 4 * 60 * 1000; // أذكى من فترة cron — أول تشغيل بعد الوقت يرسل

interface PushSettings {
  latitude: number;
  longitude: number;
  timezone: string;
  calculationMethod: string;
  madhab: string;
  prayerNotifications: boolean;
  adhanEnabled: boolean;
  adhanMuted: boolean;
  reminderMinutes: number;
}

const PRAYER_AR: Record<string, string> = {
  fajr: "الفجر",
  dhuhr: "الظهر",
  asr: "العصر",
  maghrib: "المغرب",
  isha: "العشاء",
};

function normalizeSettings(raw: unknown): PushSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const latitude = typeof s.latitude === "number" ? s.latitude : NaN;
  const longitude = typeof s.longitude === "number" ? s.longitude : NaN;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    latitude,
    longitude,
    timezone: typeof s.timezone === "string" && s.timezone ? s.timezone : "Africa/Cairo",
    calculationMethod: typeof s.calculationMethod === "string" ? s.calculationMethod : "egyptian",
    madhab: s.madhab === "hanafi" ? "hanafi" : "shafi",
    prayerNotifications: s.prayerNotifications === true,
    adhanEnabled: s.adhanEnabled !== false, // شغّال افتراضيًا زي الموقع
    adhanMuted: s.adhanMuted === true,
    reminderMinutes:
      typeof s.reminderMinutes === "number" && s.reminderMinutes >= 0 && s.reminderMinutes <= 120
        ? Math.round(s.reminderMinutes)
        : 10,
  };
}

export async function GET(req: NextRequest) {
  return runPrayerPush(req);
}

/** pg_net (Supabase pg_cron) بيستخدم POST — نفس المنطق بالظبط. */
export async function POST(req: NextRequest) {
  return runPrayerPush(req);
}

async function runPrayerPush(req: NextRequest) {
  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  if (!publicKey || !privateKey) {
    return NextResponse.json({ ok: false, reason: "VAPID keys غير مضبوطة" }, { status: 200 });
  }

  const { createServiceClient } = await import("@/lib/supabase/admin");
  const service = createServiceClient();

  // الاشتراكات بالصفحات — الحد الأقصى للحماية، والباقي بيتكفل بيه تشغيل الـ cron الجاي
  const { data: subs, error } = await service
    .from("push_subscriptions")
    .select("id, user_id, subscription, settings")
    .order("user_id")
    .limit(2000);
  if (error) {
    return NextResponse.json({ ok: false, reason: error.message }, { status: 200 });
  }

  const webpush = (await import("web-push")).default;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || "mailto:support@magicly.app",
    publicKey,
    privateKey,
  );

  const now = Date.now();
  let sent = 0;
  let skippedDeduped = 0;
  let errors = 0;
  const perUser = new Map<string, { subscription: unknown; settings: unknown }[]>();
  for (const row of (subs ?? []) as {
    id: string;
    user_id: string;
    subscription: unknown;
    settings: unknown;
  }[]) {
    if (!row.subscription) continue;
    const list = perUser.get(row.user_id) ?? [];
    list.push({ subscription: row.subscription, settings: row.settings });
    perUser.set(row.user_id, list);
  }

  const sendToUser = async (
    userId: string,
    payload: { title: string; body: string; url: string; tag: string },
    subsList: { subscription: unknown }[],
  ): Promise<number> => {
    let ok = 0;
    for (const s of subsList) {
      try {
        await webpush.sendNotification(
          s.subscription as Parameters<typeof webpush.sendNotification>[0],
          JSON.stringify(payload),
        );
        ok += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // اشتراك ميت — اتمسح من الجدول زي ما lib/messaging/push.ts بيعمل
          await service
            .from("push_subscriptions")
            .delete()
            .match({ user_id: userId, subscription: s.subscription });
        }
        ok += 0;
      }
    }
    return ok;
  };

  // معالجة متوازية على مجموعات صغيرة — كل مستخدم مستقل
  const userIds = [...perUser.keys()];
  const CHUNK = 25;
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const chunk = userIds.slice(i, i + CHUNK);
    await Promise.all(
      chunk.map(async (userId) => {
        const subsList = perUser.get(userId)!;
        const settings = normalizeSettings(subsList[0]?.settings);
        if (!settings) return;
        if (!settings.prayerNotifications && !settings.adhanEnabled) return;

        let timestamps: Record<string, number> | null = null;
        try {
          const pt = await getTodayPrayerTimes(
            settings.latitude,
            settings.longitude,
            settings.timezone,
            settings.calculationMethod as never,
            settings.madhab as never,
          );
          timestamps = pt.timestamps as unknown as Record<string, number>;
        } catch {
          return; // فشل حساب المواقيت لمستخدم — الباقي يكمل
        }
        if (!timestamps) return;

        for (const prayerId of PRAYERS_WITH_PUSH) {
          const ts = timestamps[prayerId];
          if (typeof ts !== "number") continue;
          const arabicName = PRAYER_AR[prayerId] ?? prayerId;

          const dueReminders: { kind: PrayerPushKind; title: string; body: string }[] = [];
          if (settings.prayerNotifications) {
            const reminderAt = ts - settings.reminderMinutes * 60_000;
            if (now >= reminderAt && now <= ts) {
              dueReminders.push({
                kind: "reminder",
                title: `اقترب وقت صلاة ${arabicName} 🕐`,
                body: `باقي ${settings.reminderMinutes} دقيقة — جهّز نفسك للصلاة.`,
              });
            }
          }
          if (settings.adhanEnabled && now >= ts && now - ts <= GRACE_MS) {
            dueReminders.push({
              kind: "adhan",
              title: `حان الآن أذان صلاة ${arabicName} 🕌`,
              body: "حيّ على الصلاة — حيّ على الفلاح.",
            });
          }

          for (const due of dueReminders) {
            const key = prayerDedupeKey(settings.timezone, prayerId, due.kind, new Date(now));
            // eslint-disable-next-line no-await-in-loop
            if (await isPrayerKeySent(userId, key)) {
              skippedDeduped += 1;
              continue;
            }
            // eslint-disable-next-line no-await-in-loop
            const delivered = await sendToUser(
              userId,
              {
                title: due.title,
                body: due.body,
                url: "/worship/prayer-times",
                tag: `magicly-prayer-${key}`,
              },
              subsList,
            );
            if (delivered > 0) {
              // eslint-disable-next-line no-await-in-loop
              await markPrayerKeySent(userId, key);
              sent += 1;
            } else {
              errors += 1;
            }
          }
        }
      }),
    );
  }

  void prunePushLog();

  return NextResponse.json({
    ok: true,
    subscriptions: subs?.length ?? 0,
    users: userIds.length,
    sent,
    skippedDeduped,
    errors,
  });
}
