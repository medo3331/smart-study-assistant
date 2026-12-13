// app/api/engagement/heartbeat/route.ts
//
// Owner Phase 2 — Session Tracking: نبضة حضور.
//
// POST { path?: string }
// - المتصفح يبعثها كل بضع دقايق (والتبويب ظاهر فقط) — شوف SessionHeartbeat.
// - الحدث بيتكتب عبر المسار الموثوق الوحيد: record_engagement_event (db/59)
//   بنوع session_heartbeat (client_reported) — تحليلات فقط، مش إثبات مكافأة.
// - الـsession id بيتولد سيرفرًا ويتبعت cookie httpOnly — العميل مايتحكمش فيه.
// - source_id = `${sessionId}:${دقيقة-UTC}` ⇒ الـidempotency بتمتص الـretries،
//   والـUNIQUE constraint في db/58 يمنع التكرار نهائيًا.
//
// ⛔ مفيش PII هنا: المسار فقط (بلا query strings) — ننظّفه قبل التسجيل.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { recordClientReportedEvent, ENGAGEMENT_EVENT_TYPES } from "@/lib/engagement/events";

export const dynamic = "force-dynamic";

const SESSION_COOKIE = "magic_sid";
const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 180; // 180 يومًا

function minuteBucketUtc(date = new Date()): string {
  return date.toISOString().slice(0, 16);
}

function sanitizePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // نصّ المسار فقط — من غير query ولا hash، وبحد أقصى
  const path = raw.split("?")[0]?.split("#")[0] ?? "";
  if (!path.startsWith("/") || path.length > 200) return null;
  return path;
}

export async function POST(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError) return authError;
  // الزوار (جلسة مجهولة) مش طلاب — مفيش تتبع لأي حد مش مسجل بحساب حقيقي
  if (user.is_anonymous) {
    return NextResponse.json({ error: { message: "التتبع للحسابات الحقيقية فقط." } }, { status: 403 });
  }

  const rl = await checkRateLimit(`hb:${user.id}`, 30, 60 * 60 * 1000);
  if (rl) return rl;

  let sessionId: string;
  let isNewSession = false;
  const cookieSid = req.headers
    .get("cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);

  if (cookieSid && /^[0-9a-f-]{36}$/i.test(cookieSid)) {
    sessionId = cookieSid;
  } else {
    sessionId = crypto.randomUUID();
    isNewSession = true;
  }

  let body: { path?: unknown } = {};
  try {
    body = (await req.json()) as { path?: unknown };
  } catch {
    // جسم فارغ/تالف = نبضة بلا مسار — مقبولة
  }
  const path = sanitizePath(body.path);

  const result = await recordClientReportedEvent({
    type: ENGAGEMENT_EVENT_TYPES.SESSION_HEARTBEAT,
    sourceId: `${sessionId}:${minuteBucketUtc()}`,
    userId: user.id,
    metadata: path ? { path } : {},
  });

  const res = NextResponse.json({ ok: true, recorded: result.recorded, error: result.error ?? null });
  if (isNewSession) {
    res.cookies.set(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: SESSION_COOKIE_MAX_AGE,
      path: "/",
    });
  }
  return res;
}
