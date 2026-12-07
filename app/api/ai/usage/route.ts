import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  checkAiRateLimit,
  checkGuestRateLimit,
  isPremiumUser,
} from "@/lib/ai/rate-limit";

/**
 * GET /api/ai/usage
 * REAL DATA ONLY — reads ai_credit_ledger via existing rate-limit helpers.
 * No hard-coded limits, no new table.
 * Returns text/vision windowed usage for current user.
 */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ ok: false, error: "غير مسجل", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const isAnonymous = Boolean((user as unknown as { is_anonymous?: boolean }).is_anonymous);

  if (isAnonymous) {
    const guest = await checkGuestRateLimit(supabase, user.id);
    // degraded: تعذر التحقق من العدّاد — الأرقام غير موثوقة، لا تُعرض كأرقام
    // حقيقية ولا كتجاوز للحد.
    const isDegraded = !guest.allowed && "degraded" in guest;
    const exceeded = !guest.allowed && !isDegraded ? guest : null;
    return NextResponse.json({
      ok: true,
      isAnonymous: true,
      isPremium: false,
      ...(isDegraded ? { degraded: true } : {}),
      guest: {
        limit: guest.limit,
        used: guest.used,
        remaining: guest.remaining,
        windowHours: guest.windowHours,
        ...(exceeded ? { retryAfter: exceeded.retryAfter, oldestAt: exceeded.oldestAt } : {}),
      },
      text: {
        limit: guest.limit,
        used: guest.used,
        remaining: guest.remaining,
        windowHours: guest.windowHours,
        ...(exceeded ? { retryAfter: exceeded.retryAfter } : {}),
      },
      vision: {
        limit: 0,
        used: 0,
        remaining: 0,
        windowHours: 0,
      },
    });
  }

  const isPremium = await isPremiumUser(supabase, user.id);

  const [textRate, visionRate] = await Promise.all([
    checkAiRateLimit(supabase, user.id, { isVisionOrFile: false }),
    checkAiRateLimit(supabase, user.id, { isVisionOrFile: true }),
  ]);

  // degraded: تعذر التحقق من العدّاد — الأرقام غير موثوقة، لا تُعرض كتجاوز.
  const isDegraded = (r: typeof textRate | typeof visionRate) => !r.allowed && "degraded" in r;
  const exceeded = <T extends typeof textRate | typeof visionRate>(r: T) =>
    (!r.allowed && !isDegraded(r) ? (r as Extract<T, { allowed: false; degraded?: false }>) : null);

  const textExceeded = exceeded(textRate);
  const visionExceeded = exceeded(visionRate);
  const degraded = isDegraded(textRate) || isDegraded(visionRate);

  return NextResponse.json({
    ok: true,
    isAnonymous: false,
    isPremium,
    ...(degraded ? { degraded: true } : {}),
    text: {
      limit: textRate.limit,
      used: textRate.used,
      remaining: textRate.remaining,
      windowHours: textRate.windowHours,
      ...(textExceeded ? { retryAfter: textExceeded.retryAfter, oldestAt: textExceeded.oldestAt } : {}),
    },
    vision: {
      limit: visionRate.limit,
      used: visionRate.used,
      remaining: visionRate.remaining,
      windowHours: visionRate.windowHours,
      ...(visionExceeded ? { retryAfter: visionExceeded.retryAfter, oldestAt: visionExceeded.oldestAt } : {}),
    },
  });
}
