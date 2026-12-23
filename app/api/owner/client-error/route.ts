import { NextResponse } from "next/server";
import { clampText } from "@/lib/api-guard";
import { alertOwnerOfError } from "@/lib/owner/error-alerts";

/**
 * 🚨 استقبال كراشات الكلاينت (React error boundaries) وتحويلها لإشعار مالك.
 *
 * ليه: كراشات الرندر في المتصفح مش بتوصل للوجز السيرفر — الطالب بيشوف
 * «حصل عطل مؤقت» ومحدش يعرف إيه اللي حصل. الحد ده بيلقط الـstack والراوت
 * ويبعتها للمالك فورًا (نفس خط أنابيب إشعارات أخطاء السيرفر).
 *
 * الحماية: حد معدل النداءات في الذاكرة (نفس الـdigest مرة كل 5 دقائق
 * لكل lambda) عشان كراش متكرر ما يغرقش الإيميل. مفيش أي بيانات مستخدم
 * حساسة — الـstack والراوت بس.
 */

export const dynamic = "force-dynamic";

/** نفس عملية السيرفر ممكن تستقبل نداءات كتير — الكاش هنا فقط ضد التكرار اللحظي. */
const recentDigests = new Map<string, number>();
const THROTTLE_MS = 5 * 60_000;
const MAX_CACHE = 200;

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ ok: false }, { status: 400 });

    const message = clampText(String(body.message ?? ""), 300).trim();
    const stack = clampText(String(body.stack ?? ""), 3_000);
    const digest = clampText(String(body.digest ?? ""), 64).trim();
    const url = clampText(String(body.url ?? ""), 300).trim();
    const componentStack = clampText(String(body.componentStack ?? ""), 2_000);

    // مفتاح التكرار: الـdigest لو موجود، وإلا رسالة الخطأ.
    const dedupeKey = digest || `${message}|${url}`;
    const now = Date.now();
    const last = recentDigests.get(dedupeKey);
    if (last && now - last < THROTTLE_MS) {
      return NextResponse.json({ ok: true, throttled: true });
    }
    // نظافة الكاش — سقف صريح عشان ما تنفخش الذاكرة.
    if (recentDigests.size > MAX_CACHE) {
      for (const [k, t] of recentDigests) {
        if (now - t > THROTTLE_MS) recentDigests.delete(k);
      }
    }
    recentDigests.set(dedupeKey, now);

    alertOwnerOfError({
      route: url || "/client-crash",
      code: "REACT_CRASH",
      httpStatus: 0,
      message:
        `كراش رندر في المتصفح: ${message || "(بدون رسالة)"}` +
        (digest ? ` — digest: ${digest}` : "") +
        (stack ? `\n\nStack:\n${stack}` : "") +
        (componentStack ? `\n\nComponent stack:\n${componentStack}` : ""),
      severity: "critical",
    });

    return NextResponse.json({ ok: true });
  } catch {
    // النداء ده best-effort — فشله ما يكسرش حاجة.
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
