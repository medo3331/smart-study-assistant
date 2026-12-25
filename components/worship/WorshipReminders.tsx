"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Mosque, VolumeX, X } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useSharedWorshipData } from "@/components/worship/worship-context";
import { useTodayPrayerTimes } from "@/hooks/usePrayerTimes";
import {
  getQuranReadingPosition,
  getTodayWorship,
  loadSettings,
  localWorshipDate,
  saveSettings,
  subscribeSettings,
  type IslamicSettings,
  type WorshipDayRecord,
} from "@/lib/islamic/worship-progress";
import { playAdhan, stopAdhan } from "@/lib/islamic/adhan-audio";
import { prayerDedupeKey, type PrayerPushKind } from "@/lib/messaging/push-keys";
import {
  pushSettingsFromIslamic,
  syncPushSettings,
} from "@/lib/messaging/push-client";
import { todayUtc } from "@/lib/worship-data";
import {
  getNotificationPermission,
  insertWorshipReminderNotification,
  markFiredKey,
  pruneFiredKeys,
  readFiredKeys,
  sendWorshipNotification,
} from "@/lib/islamic/notifications";

const PRAYER_AR: Record<string, string> = {
  fajr: "الفجر",
  dhuhr: "الظهر",
  asr: "العصر",
  maghrib: "المغرب",
  isha: "العشاء",
};

const PRAYER_IDS = Object.keys(PRAYER_AR);

/** فتحة السماح للتذكير المتأخر — لو الصفحة اتفتحت متأخر عن الموعد أكتر من كده بنسجّله صامت. */
const FIRE_GRACE_MS = 3 * 60 * 1000;

/** مدة بقاء التوست على الشاشة قبل الاختفاء التلقائي. */
const TOAST_DURATION_MS: Record<ReminderToastState["kind"], number> = {
  adhan: 90_000,
  reminder: 30_000,
};

interface ReminderToastState {
  key: string;
  kind: "adhan" | "reminder";
  title: string;
  body: string;
  href: string;
}

/**
 * مجدول تذكيرات مركز العبادات — مركّب على مستوى التطبيق كلها (app/layout.tsx)
 * فالتذكير بيوصلك وأنت في الداشبورد أو أي صفحة، مش صفحات العبادات بس:
 * • تنبيه قبل كل صلاة (reminderMinutes) + أذان عند دخول الوقت
 * • الأذان بقناتين: توست ظاهر على الشاشة + صوت فعلي (لو مش مكتوم)
 *   + إشعار متصفح (لو الإذن granted) + إشعار جرس جوه المنصة
 * • تذكير أذكار الصباح/المساء/النوم وورد القرآن
 * بيتخزّن المفتاح المُطلق لكل يوم في localStorage فمفيش تكرار.
 *
 * مصادر البيانات: جوه صفحات العبادات بيقرا الـ context المشترك (صفر فتشات
 * زيادة)، وبره بيقرا الإعدادات والتقدّم محليًا (localStorage) + جلسة خفيفة
 * واحدة لإشعارات الجرس.
 */
export function WorshipReminders() {
  const shared = useSharedWorshipData();

  /* ── مصدر محلي مستقل (بره صفحات العبادات) ──────────────────────────── */
  const [localSettings, setLocalSettings] = useState<IslamicSettings | null>(
    null,
  );
  const [localProgress, setLocalProgress] = useState<WorshipDayRecord | null>(
    null,
  );
  const [localUser, setLocalUser] = useState<User | null>(null);

  useEffect(() => {
    setLocalSettings(loadSettings());
    const unsub = subscribeSettings(setLocalSettings);
    const handler = () => setLocalSettings(loadSettings());
    window.addEventListener("islamic-settings-change", handler);
    return () => {
      unsub();
      window.removeEventListener("islamic-settings-change", handler);
    };
  }, []);

  useEffect(() => {
    const read = () => {
      const settings = loadSettings();
      const day = getTodayWorship(
        localWorshipDate(new Date(), settings.timezone),
      );
      const position = getQuranReadingPosition();
      setLocalProgress(
        position ? { ...day, quran: { ...day.quran, ...position } } : day,
      );
    };
    read();
    window.addEventListener("worship-progress-change", read);
    return () => window.removeEventListener("worship-progress-change", read);
  }, []);

  useEffect(() => {
    let cancelled = false;
    try {
      const supabase = createClient();
      void supabase.auth
        .getUser()
        .then(({ data }) => {
          if (!cancelled) setLocalUser(data.user ?? null);
        })
        .catch(() => {});
    } catch {
      /* مفيش Supabase متاح (وضع زائر كامل) — الإشعارات المحلية تكفي */
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const settings = shared?.settings ?? localSettings;
  const progress = shared?.progress ?? localProgress;
  const user = shared?.user ?? localUser;

  const { data: prayerTimes } = useTodayPrayerTimes(
    settings?.latitude,
    settings?.longitude,
    settings?.timezone,
    settings?.calculationMethod,
    settings?.madhab,
  );

  /* ── التوست الظاهر + صوت الأذان ─────────────────────────────────────── */
  const [toast, setToast] = useState<ReminderToastState | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const settingsRef = useRef(settings);
  const progressRef = useRef(progress);
  const userRef = useRef(user);
  const prayerTimesRef = useRef(prayerTimes);

  // مزامنة الـ refs بعد كل رندر (مش أثناءه) — الـ tick بيقرأها خارج الرندر.
  useEffect(() => {
    settingsRef.current = settings;
    progressRef.current = progress;
    userRef.current = user;
    prayerTimesRef.current = prayerTimes;
  });

  // 🔔 مزامنة إعدادات التنبيهات مع السيرفر — عشان cron الـ Web Push (الموقع
  // مقفول) يبعت حسب آخر إعدادات. fire-and-forget: لو المستخدم مشتركش Push
  // الـ sync بيتجاهل بهدوء (بيتحقق من وجود اشتراك أولًا).
  useEffect(() => {
    if (!settings) return;
    const timer = setTimeout(() => {
      void syncPushSettings(pushSettingsFromIslamic(settings));
    }, 2_000);
    return () => clearTimeout(timer);
  }, [
    settings?.latitude,
    settings?.longitude,
    settings?.timezone,
    settings?.calculationMethod,
    settings?.madhab,
    settings?.prayerNotifications,
    settings?.adhanEnabled,
    settings?.adhanMuted,
    settings?.reminderMinutes,
  ]);

  const dismissToast = useCallback(() => {
    stopAdhan();
    audioRef.current = null;
    setToast(null);
  }, []);

  const muteAdhan = useCallback(() => {
    const current = loadSettings();
    saveSettings({ ...current, adhanMuted: true });
    window.dispatchEvent(new Event("islamic-settings-change"));
    dismissToast();
  }, [dismissToast]);

  // اختفاء تلقائي — الأذان بيفضل أطول لأن فيه صوت شغّال.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(dismissToast, TOAST_DURATION_MS[toast.kind]);
    return () => clearTimeout(timer);
  }, [toast, dismissToast]);

  const tick = useCallback(() => {
    const currentSettings = settingsRef.current;
    if (!currentSettings) return;

    const wantsPrayerAlerts =
      currentSettings.prayerNotifications || currentSettings.adhanEnabled;
    const wantsAdhkarAlerts =
      currentSettings.morningAdhkarReminder ||
      currentSettings.eveningAdhkarReminder ||
      currentSettings.sleepAdhkarReminder;
    if (!wantsPrayerAlerts && !wantsAdhkarAlerts) return;

    const day = todayUtc();
    const fired = readFiredKeys(day);
    const now = Date.now();

    // إذن الجهاز بيحدد إشعار المتصفح بس — إشعار المنصة (الجرس) بيوصل دايمًا.
    const permission = getNotificationPermission();
    // المستخدم الزائر (is_anonymous) أو اللي من غير جلسة — إشعارات المنصة مش ليه.
    const currentUser = userRef.current;
    const wantsInboxNotification = !!currentUser && !currentUser.is_anonymous;

    const fire = (
      key: string,
      dueAt: number,
      title: string,
      body: string,
      link: string,
      kind: ReminderToastState["kind"] = "reminder",
    ) => {
      if (fired.has(key) || now < dueAt) return;
      if (now - dueAt > FIRE_GRACE_MS) {
        markFiredKey(day, key);
        return;
      }
      if (kind === "adhan" && !currentSettings.adhanMuted) {
        audioRef.current = playAdhan();
      }
      if (permission === "granted") sendWorshipNotification(title, body);
      if (wantsInboxNotification) {
        void insertWorshipReminderNotification({ title, body, link });
      }
      setToast({ key, kind, title, body, href: link });
      markFiredKey(day, key);

      // 🔔 تسجيل مفتاح منع التكرار على السيرفر: الموقع مفتوح → الإشعار المحلي
      // جه — cron الـ Web Push يتخطى نفس الصلاة (مفيش إشعار مزدوج).
      // الأذان والتذكير بس ليهم قناة جهاز؛ أذكار/ورد محليين وجرس المنصة بس.
      const pushPrayerId = PRAYER_IDS.includes(key.split("-")[0]) ? key.split("-")[0] : null;
      if (pushPrayerId) {
        const pushKind: PrayerPushKind = kind === "adhan" ? "adhan" : "reminder";
        void fetch("/api/push/mark-sent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            key: prayerDedupeKey(
              currentSettings.timezone,
              pushPrayerId,
              pushKind,
              new Date(),
            ),
          }),
        }).catch(() => {});
      }
    };

    const prayerTimes = prayerTimesRef.current?.times;
    if (prayerTimes && wantsPrayerAlerts) {
      for (const prayer of prayerTimes) {
        const id = prayer.name.toLowerCase();
        if (!PRAYER_IDS.includes(id)) continue;
        const arabicName = PRAYER_AR[id];

        if (currentSettings.prayerNotifications) {
          const reminderAt = prayer.timestamp - currentSettings.reminderMinutes * 60_000;
          fire(
            `${id}-reminder`,
            reminderAt,
            `اقترب وقت صلاة ${arabicName} 🕐`,
            `باقي ${currentSettings.reminderMinutes} دقيقة — جهّز نفسك للصلاة.`,
            "/worship/prayer-times",
          );
        }

        if (currentSettings.adhanEnabled) {
          fire(
            `${id}-adhan`,
            prayer.timestamp,
            `حان الآن أذان صلاة ${arabicName} 🕌`,
            "حيّ على الصلاة — حيّ على الفلاح.",
            "/worship/prayer-times",
            "adhan",
          );
        }
      }
    }

    const currentProgress = progressRef.current;
    const adhkarDone = (category: string) =>
      !!currentProgress?.adhkar[category]?.completed;

    const adhkarReminders: Array<{
      category: string;
      enabled: boolean;
      fallbackHour: number;
      fallbackMinute: number;
      title: string;
    }> = [
      {
        category: "morning",
        enabled: currentSettings.morningAdhkarReminder,
        fallbackHour: 7,
        fallbackMinute: 0,
        title: "حان وقت أذكار الصباح 🌅",
      },
      {
        category: "evening",
        enabled: currentSettings.eveningAdhkarReminder,
        fallbackHour: 16,
        fallbackMinute: 0,
        title: "حان وقت أذكار المساء 🌆",
      },
      {
        category: "sleep",
        enabled: currentSettings.sleepAdhkarReminder,
        fallbackHour: 21,
        fallbackMinute: 30,
        title: "حان وقت أذكار النوم 🌙",
      },
    ];

    for (const reminder of adhkarReminders) {
      if (!reminder.enabled || adhkarDone(reminder.category)) continue;
      const anchorPrayer =
        reminder.category === "morning"
          ? prayerTimes?.find((p) => p.name.toLowerCase() === "fajr")
          : prayerTimes?.find((p) => p.name.toLowerCase() === "asr");
      const dueAt = anchorPrayer
        ? anchorPrayer.timestamp + 45 * 60_000
        : dueAtWallClock(reminder.fallbackHour, reminder.fallbackMinute);
      fire(
        `adhkar-${reminder.category}`,
        dueAt,
        reminder.title,
        "افتح صفحة الأذكار وأتمّ ورد اليوم — لك +3 عملات عند الإكمال.",
        "/worship/adhkar",
      );
    }

    const quranTarget = currentSettings.quranDailyTarget ?? 0;
    const quranRead = currentProgress?.quran.dailyCount ?? 0;
    if (quranTarget > 0 && quranRead < quranTarget) {
      fire(
        "quran-wird",
        dueAtWallClock(20, 0),
        "ورد القرآن لسه مستنيك 📖",
        `قرأت ${quranRead} من ${quranTarget} آية اليوم — كمّل وردك (+5 عملات).`,
        "/worship/quran",
      );
    }

    pruneFiredKeys();
  }, []);

  useEffect(() => {
    const interval = setInterval(tick, 20_000);
    tick();
    return () => clearInterval(interval);
  }, [tick]);

  return toast ? (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-[70] flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto w-full max-w-md rounded-2xl border border-[var(--success)]/30 bg-[var(--surface-1)]/95 p-4 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-[var(--success)]/15 text-[var(--success-ink)]"
          >
            {toast.kind === "adhan" ? <Mosque size={20} /> : <Bell size={20} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-[var(--white)]">{toast.title}</p>
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">
              {toast.body}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Link
                href={toast.href}
                onClick={dismissToast}
                className="rounded-xl bg-[var(--success)]/15 px-3 py-1.5 text-xs font-bold text-[var(--success-ink)] transition-colors hover:bg-[var(--success)]/25"
              >
                افتح الصفحة
              </Link>
              {toast.kind === "adhan" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      stopAdhan();
                      audioRef.current = null;
                    }}
                    className="rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
                  >
                    إيقاف الصوت
                  </button>
                  <button
                    type="button"
                    onClick={muteAdhan}
                    className="flex items-center gap-1 rounded-xl border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
                  >
                    <VolumeX size={14} aria-hidden />
                    كتم الأذان
                  </button>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="إغلاق التنبيه"
            className="flex-shrink-0 rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  ) : null;
}

/** إيجاد timestamp لساعة/دقيقة محددة النهارده (بتوقيت الجهاز). */
function dueAtWallClock(hour: number, minute: number): number {
  const due = new Date();
  due.setHours(hour, minute, 0, 0);
  return due.getTime();
}
