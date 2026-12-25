// ===========================================================================
// MAGICLY — C24 — الأمان: تتبّع أجهزة المستخدمين (IP) وحظر الأجهزة
// ---------------------------------------------------------------------------
// getClientIp: الـIP الحقيقي من هيدرات Vercel (x-forwarded-for / x-real-ip)
// trackUserIp: تسجيل الجهاز أول مرة + تحديث آخر ظهور
// isIpBanned: هل الجهاز محظور؟ (بتتفحص في إرسال الرسايل)
// banUserIps: حظر كل أجهزة مستخدم (تنفذ مع عقوبة الإيقاف أو طلب الأدمن)
// كلها عبر service client — جداول RLS مفتوحة للسيرفر فقط.
// ===========================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

/** الـIP الحقيقي للطلب (Vercel بيحط القايمة في x-forwarded-for). */
export function getClientIp(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const real = req.headers.get("x-real-ip")?.trim();
  return real ? real.slice(0, 64) : null;
}

/** تسجيل جهاز مستخدم (upsert — أول ظهور + آخر ظهور). */
export async function trackUserIp(service: SupabaseClient, userId: string, ip: string): Promise<void> {
  try {
    await service
      .from("user_known_ips")
      .upsert(
        { user_id: userId, ip, last_seen: new Date().toISOString() },
        { onConflict: "user_id,ip" },
      );
  } catch (e) {
    console.error("[security/ip] track:", e instanceof Error ? e.message : e);
  }
}

/** هل الجهاز محظور؟ */
export async function isIpBanned(service: SupabaseClient, ip: string): Promise<boolean> {
  try {
    const { data } = await service.from("banned_ips").select("id").eq("ip", ip).maybeSingle();
    return !!data;
  } catch {
    return false;
  }
}

/** حظر كل الأجهزة المعروفة لمستخدم (تُستدعى مع الإيقاف أو بطلب الأدمن). */
export async function banUserIps(
  service: SupabaseClient,
  userId: string,
  reason: string,
  bannedBy: string,
): Promise<number> {
  try {
    const { data: rows } = await service
      .from("user_known_ips")
      .select("ip")
      .eq("user_id", userId)
      .limit(50);
    const ips = [...new Set((rows ?? []).map((r: { ip: string }) => r.ip))];
    if (ips.length === 0) return 0;
    const { error } = await service.from("banned_ips").upsert(
      ips.map((ip) => ({ ip, user_id: userId, reason, banned_by: bannedBy })),
      { onConflict: "ip" },
    );
    if (error) {
      console.error("[security/ip] ban:", error.message);
      return 0;
    }
    return ips.length;
  } catch (e) {
    console.error("[security/ip] ban unexpected:", e instanceof Error ? e.message : e);
    return 0;
  }
}

/** أجهزة مستخدم معروفة (لعرضها للأدمن). */
export async function getUserIps(service: SupabaseClient, userId: string): Promise<{ ip: string; last_seen: string; banned: boolean }[]> {
  try {
    const [{ data: rows }, { data: bans }] = await Promise.all([
      service.from("user_known_ips").select("ip, last_seen").eq("user_id", userId).order("last_seen", { ascending: false }).limit(20),
      service.from("banned_ips").select("ip").eq("user_id", userId),
    ]);
    const bannedSet = new Set((bans ?? []).map((b: { ip: string }) => b.ip));
    return (rows ?? []).map((r: { ip: string; last_seen: string }) => ({ ip: r.ip, last_seen: r.last_seen, banned: bannedSet.has(r.ip) }));
  } catch {
    return [];
  }
}
