import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/api-guard";
import { logGrowthEvent, type GrowthProps } from "@/lib/growth/server";

/* ==========================================================================
   📊 تتبع نمو first-party — سجل حدث في growth_events

   ليه من غير SDK خارجي؟ لأن عناوين التحليلات بتتحمّل كوكي موافقة وربط
   طرف ثالث، واحنا محتاجين ٥ أرقام بس: مين داس، مين سجّل، مين رفع ملف،
   مين ولّد فيديو، مين شارك. جدول واحد + راوت واحد بيحل المشكلة كلها.

   الأمان:
   - أسماء الأحداث من قائمة مسموحة بس (whitelist) — مفيش حقن نص عشوائي.
   - props مقيّدة: مفاتيح نصية قصيرة وقيم string/number/boolean فقط.
   - rate limit على مستوى الـIP — مفيش سبام يسخّن الجدول.
   ========================================================================== */

/** الأحداث المسموح تتبعها من المتصفح — أي اسم تاني بيرجع 400. */
const ALLOWED_TRACK_EVENTS = new Set([
  "landing_cta",
  "demo_started",
  "signup_completed",
  "file_uploaded",
  "whiteboard_generated",
  "whiteboard_shared",
  "whiteboard_downloaded",
  "quiz_completed",
]);

function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  if (xf) return xf.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

/** تنقية props — مفاتيح قصيرة وقيم بدائية بس، بحد أقصى 10 مفاتيح. */
function sanitizeProps(raw: unknown): GrowthProps {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: GrowthProps = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= 10) break;
    const key = String(k).slice(0, 40);
    if (typeof v === "string") out[key] = v.slice(0, 120);
    else if (typeof v === "number" && Number.isFinite(v)) out[key] = v;
    else if (typeof v === "boolean") out[key] = v;
  }
  return out;
}

export async function POST(req: Request) {
  const limited = await checkRateLimit(`growth:track:${clientIp(req)}`, 30, 60_000);
  if (limited) return limited;

  let body: { event?: unknown; props?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const event = typeof body.event === "string" ? body.event : "";
  if (!ALLOWED_TRACK_EVENTS.has(event)) {
    return NextResponse.json({ error: "Unknown event." }, { status: 400 });
  }

  // المستخدم اختياري — أحداث اللاندنج بتيجي قبل التسجيل.
  let userId: string | null = null;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user && !user.is_anonymous) userId = user.id;
  } catch {
    /* زائر مجهول — بيتسجل من غير user_id */
  }

  await logGrowthEvent(event as Parameters<typeof logGrowthEvent>[0], { userId, props: sanitizeProps(body.props) });
  return NextResponse.json({ ok: true });
}
