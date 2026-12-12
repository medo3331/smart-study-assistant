"use client";

/**
 * اشتراك Web Push من المتصفح — مشترك بين صفحة إعدادات العبادات وإعدادات
 * الداشبورد. بيسأل عن إذن الإشعارات، ويسجّل الاشتراك في السيرفر مع نسخة من
 * إعدادات التنبيهات (عشان cron تذكير الصلاة يبعت صح حتى لو الموقع مقفول).
 */

/** تحويل مفتاح VAPID من base64url لـ Uint8Array. */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export interface PushSubscribeResult {
  ok: boolean;
  reason?: "unsupported" | "denied" | "no-key" | "sw-failed" | "subscribe-failed" | "save-failed";
}

/** إعدادات التنبيهات اللي السيرفر محتاجها مع الاشتراك (أسماء IslamicSettings). */
export interface PushSyncSettings {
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

/** يبني نسخة الإعدادات المرسلة للسيرفر من إعدادات العبادات المحلية. */
export function pushSettingsFromIslamic(s: {
  latitude: number;
  longitude: number;
  timezone: string;
  calculationMethod: string;
  madhab: string;
  prayerNotifications: boolean;
  adhanEnabled: boolean;
  adhanMuted?: boolean;
  reminderMinutes: number;
}): PushSyncSettings {
  return {
    latitude: s.latitude,
    longitude: s.longitude,
    timezone: s.timezone,
    calculationMethod: s.calculationMethod,
    madhab: s.madhab,
    prayerNotifications: s.prayerNotifications,
    adhanEnabled: s.adhanEnabled,
    adhanMuted: s.adhanMuted ?? false,
    reminderMinutes: s.reminderMinutes,
  };
}

/** هل Web Push مدعوم في المتصفح ده؟ */
export function isWebPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/**
 * طلب الإذن + الاشتراك + الحفظ على السيرفر.
 * لو الإذن متمنوح من قبل بيكمل على طول من غير سؤال تاني.
 */
export async function subscribeToWebPush(
  settings: PushSyncSettings,
): Promise<PushSubscribeResult> {
  if (!isWebPushSupported()) return { ok: false, reason: "unsupported" };

  const permission = Notification.permission === "granted"
    ? "granted"
    : await Notification.requestPermission();
  if (permission !== "granted") return { ok: false, reason: "denied" };

  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
  if (!key) return { ok: false, reason: "no-key" };

  try {
    const registration = await navigator.serviceWorker.ready;
    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
      });
    }

    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: sub.toJSON(), settings }),
    });
    if (!res.ok) return { ok: false, reason: "save-failed" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "subscribe-failed" };
  }
}

/** تحديث إعدادات الاشتراك القائم (بدون إنشاء اشتراك جديد) — fire-and-forget. */
export async function syncPushSettings(settings: PushSyncSettings): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const sub = await registration?.pushManager.getSubscription();
    if (!sub) return; // مشتركش أصلًا — مفيش حاجة تتزامن
    await fetch("/api/push/subscribe", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings }),
    });
  } catch {
    /* تجاهل — المزامنة تحسينية */
  }
}
