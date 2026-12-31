// ===========================================================================
// MAGICLY — Community C45: Cafe admin API (ديكور مواسم + فعاليات)
// GET   /api/admin/cafe — الإعدادات والفعاليات
// PATCH /api/admin/cafe — { decor: "auto" | "none" | "winter" | "ramadan" }
// POST  /api/admin/cafe — { action: "event", title, description, startsAt, endsAt }
// صلاحية: community.moderate
// ===========================================================================

import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { resolveActor, actorHasPermission } from "@/lib/policy";
import { createServiceClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function guard() {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { get: (name) => cookieStore.get(name)?.value } },
  );
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) return null;
  const actor = await resolveActor(supabase, user.id, user.email ?? null);
  if (!actorHasPermission(actor, "community.moderate")) return null;
  return { userId: user.id, service: createServiceClient() };
}

export async function GET() {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const [settings, events] = await Promise.all([
    g.service.from("cafe_settings").select("*"),
    g.service.from("cafe_events").select("*").order("starts_at", { ascending: false }).limit(20),
  ]);
  return NextResponse.json({ success: true, settings: settings.data ?? [], events: events.data ?? [] });
}

export async function PATCH(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const body = await req.json().catch(() => null);
  const decor = body?.decor;
  if (!["auto", "none", "winter", "ramadan"].includes(decor)) {
    return NextResponse.json({ success: false, error: "Invalid decor." }, { status: 400 });
  }
  const { error } = await g.service.from("cafe_settings").upsert({ key: "decor", value: decor });
  if (error) {
    console.error("[admin/cafe] decor error:", error);
    return NextResponse.json({ success: false, error: "Failed." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

export async function POST(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const body = await req.json().catch(() => null);
  if (body?.action !== "event") {
    return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
  }
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const startsAt = typeof body?.startsAt === "string" ? body.startsAt : "";
  const endsAt = typeof body?.endsAt === "string" ? body.endsAt : "";
  if (title.length < 1 || title.length > 80 || Number.isNaN(Date.parse(startsAt)) || Number.isNaN(Date.parse(endsAt))) {
    return NextResponse.json({ success: false, error: "بيانات الفعالية غير صالحة." }, { status: 400 });
  }
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    return NextResponse.json({ success: false, error: "نهاية الفعالية لازم بعد بدايتها." }, { status: 400 });
  }
  const { error } = await g.service.from("cafe_events").insert({
    title,
    description: typeof body?.description === "string" ? body.description.trim().slice(0, 300) : null,
    starts_at: new Date(startsAt).toISOString(),
    ends_at: new Date(endsAt).toISOString(),
    created_by: g.userId,
  });
  if (error) {
    console.error("[admin/cafe] event error:", error);
    return NextResponse.json({ success: false, error: "Failed to create event." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
