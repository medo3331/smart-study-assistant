/**
 * مفاتيح منع تكرار إشعارات الصلاة — مشتركة بين العميل والسيرفر.
 * العميل (WorshipReminders) والـ cron السيرفري الاتنين بيحسبوا نفس المفتاح:
 * `prayer:<YYYY-MM-DD بتوقيت المستخدم>:<صلاة>:<reminder|adhan>`
 * أول طرف يوصل (عميل بسجل، أو سيرفر بيبعت push) بيسجل المفتاح، والتاني
 * بيتخطاه — فمفيش إشعار مزدوج.
 */

export type PrayerPushKind = "reminder" | "adhan";

export const PRAYERS_WITH_PUSH = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;

export type PrayerWithPush = (typeof PRAYERS_WITH_PUSH)[number];

/** تاريخ اليوم بصيغة YYYY-MM-DD في توقيت معيّن (Intl — يعمل على العميل والسيرفر). */
export function dayInTimeZone(now: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** المفتاح القياسي لمنع تكرار إشعار صلاة. */
export function prayerDedupeKey(
  timezone: string,
  prayerId: string,
  kind: PrayerPushKind,
  now: Date = new Date(),
): string {
  return `prayer:${dayInTimeZone(now, timezone)}:${prayerId}:${kind}`;
}
