/* ==========================================================================
   📊 trackEvent — إرسال حدث نمو من المتصفح (fire-and-forget)

   sendBeacon عشان الطلب يعدي حتى لو المستخدم قفل التاب، وfetch keepalive
   احتياطي. أي فشل هنا مسكوت عنه تمامًا — التتبع عمره ما يعطل الميزة.
   ========================================================================== */

export type GrowthEvent =
  | "landing_cta"
  | "demo_started"
  | "signup_completed"
  | "file_uploaded"
  | "whiteboard_generated"
  | "whiteboard_shared"
  | "whiteboard_downloaded"
  | "quiz_completed";

export function trackEvent(event: GrowthEvent, props?: Record<string, string | number | boolean>): void {
  try {
    if (typeof window === "undefined") return;
    const body = JSON.stringify({ event, props });
    if (typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/growth/track", new Blob([body], { type: "application/json" }));
      return;
    }
    void fetch("/api/growth/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* التتبع فشل؟ تجربة المستخدم أهم */
  }
}
