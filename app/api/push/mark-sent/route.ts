// ===========================================================================
// تسجيل مفاتيح منع تكرار إشعارات الصلاة من العميل.
// لما الموقع يكون مفتوح، WorshipReminders بيبعث الإشعار محليًا (Notification
// API) وبينادي هنا — فيسجل المفتاح قبل ما cron السيرفري يوصله، فمفيش
// إشعار مزدوج (الموقع مفتوح = محلي، مقفول = Web Push من الـ cron).
// المفاتيح المسموحة: من lib/messaging/push-keys (prayer:* بس) — حماية من
// أي مفتاح خارجي يتسجل عبر الجلسة.
// ===========================================================================

import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { markPrayerKeySent } from "@/lib/messaging/push-log";

export async function POST(req: NextRequest) {
  try {
    const { user, response: authError } = await requireUser("flat");
    if (authError) return authError;

    const body = await req.json().catch(() => null);
    const key = typeof body?.key === "string" ? body.key : "";
    if (!key.startsWith("prayer:")) {
      return NextResponse.json({ error: "مفتاح غير صالح" }, { status: 400 });
    }

    await markPrayerKeySent(user.id, key);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("push/mark-sent error:", err);
    return NextResponse.json({ error: "خطأ غير متوقع" }, { status: 500 });
  }
}
