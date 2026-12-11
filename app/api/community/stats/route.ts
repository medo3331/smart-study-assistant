// ===========================================================================
// MAGICLY — C32 — إحصائيات المجتمع الحية (لهيدر الصفحة)
// ---------------------------------------------------------------------------
// GET /api/community/stats — { active_today, members, posts_today }
// عبارات مختصرة عبر service client — فشل → أصفار (الهيدر يعرض برضو).
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

function cairoDayStartISO(): string {
  const key = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  return new Date(`${key}T00:00:00+02:00`).toISOString();
}

export async function GET() {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  try {
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const since = cairoDayStartISO();

    const [activeRes, membersRes, postsRes] = await Promise.all([
      service.from("social_profiles").select("user_id", { count: "exact", head: true }).gte("last_active_at", since),
      service.from("profiles").select("id", { count: "exact", head: true }),
      service.from("community_posts").select("id", { count: "exact", head: true }).gte("created_at", since).is("deleted_at", null),
    ]);

    return NextResponse.json({
      success: true,
      active_today: activeRes.count ?? 0,
      members: membersRes.count ?? 0,
      posts_today: postsRes.count ?? 0,
    });
  } catch (e) {
    console.error("[community/stats]", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: true, active_today: 0, members: 0, posts_today: 0 });
  }
}
