// ===========================================================================
// MAGICLY — Community C43: Workstation API (كافيه المذاكرة)
// GET    /api/community/workstation — لوحة الطلاب اللي بيذاكروا دلوقتي
// POST   /api/community/workstation — انضمام/تحديث/نبض { subject, status }
// DELETE /api/community/workstation — خروج من الورشة
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, socialNotify } from "@/lib/community/handlers";
import { scanCommunityText } from "@/lib/community/moderation";
import { getActiveDecor } from "@/lib/community/cafe";

export const dynamic = "force-dynamic";

const ONLINE_WINDOW_MS = 90_000;

type ProfileRow = {
  id: string;
  display_name: string | null;
  faculty_name: string | null;
  university_name: string | null;
  public_user_code: string | null;
};
type SocialRow = {
  user_id: string;
  avatar_url: string | null;
  faculty: string | null;
  university: string | null;
  show_academic_info: boolean;
};
type PresenceRow = { user_id: string; subject: string; status: string; drink: string; joined_at: string; last_seen_at: string };

const DRINKS = ["qahwa", "shay", "nescafe", "orange", "water"];
const DRINKS_LABEL: Record<string, string> = {
  qahwa: "قهوة",
  shay: "شاي",
  nescafe: "نسكافيه",
  orange: "عصير برتقال",
  water: "مية",
};

export async function GET() {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString();
    const { data: presence, error } = await auth.client
      .from("workstation_presence")
      .select("*")
      .gt("last_seen_at", since)
      .order("last_seen_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("[workstation] list error:", error);
      return NextResponse.json({ success: false, error: "Failed to load workstation." }, { status: 500 });
    }

    const rows = (presence ?? []) as PresenceRow[];
    const userIds = rows.map((r) => r.user_id);
    const [profilesRes, socialsRes] = await Promise.all([
      userIds.length
        ? auth.client.from("profiles").select("id, display_name, faculty_name, university_name, public_user_code").in("id", userIds)
        : Promise.resolve({ data: [], error: null }),
      userIds.length
        ? auth.client.from("social_profiles").select("user_id, avatar_url, faculty, university, show_academic_info").in("user_id", userIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const profiles = new Map<string, ProfileRow>();
    for (const p of (profilesRes.data ?? []) as ProfileRow[]) profiles.set(p.id, p);
    const socials = new Map<string, SocialRow>();
    for (const s of (socialsRes.data ?? []) as SocialRow[]) socials.set(s.user_id, s);

    const students = rows.map((r) => {
      const p = profiles.get(r.user_id);
      const s = socials.get(r.user_id);
      const showAcademic = s?.show_academic_info !== false;
      return {
        user_id: r.user_id,
        name: p?.display_name || "طالب",
        public_user_code: p?.public_user_code ?? null,
        avatar_url: s?.avatar_url ?? null,
        faculty: showAcademic ? s?.faculty || p?.faculty_name || null : null,
        university: showAcademic ? s?.university || p?.university_name || null : null,
        subject: r.subject,
        status: r.status,
        drink: r.drink,
        joined_at: r.joined_at,
      };
    });
    // أنا أول الكروت
    students.sort((a, b) => Number(b.user_id === auth.user.id) - Number(a.user_id === auth.user.id));

    const me = rows.find((r) => r.user_id === auth.user.id) ?? null;

    // C45 — طلبيات الويتر + الديكور + الفعاليات
    const [ordersRes, decor, eventsRes] = await Promise.all([
      auth.client
        .from("cafe_orders")
        .select("id, drink, status, created_at, served_at")
        .eq("user_id", auth.user.id)
        .order("created_at", { ascending: false })
        .limit(5),
      getActiveDecor(auth.client),
      auth.client
        .from("cafe_events")
        .select("id, title, description, starts_at, ends_at")
        .gt("ends_at", new Date().toISOString())
        .order("starts_at")
        .limit(5),
    ]);

    return NextResponse.json({
      success: true,
      students,
      online: students.length,
      me: me ? { subject: me.subject, status: me.status, drink: me.drink } : null,
      orders: ordersRes.data ?? [],
      decor,
      events: eventsRes.data ?? [],
    });
  } catch (e) {
    console.error("[workstation] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const body = await req.json().catch(() => null);

    // C45 — طلب من الويتر
    if (body?.action === "order") {
      const drink = typeof body?.drink === "string" && DRINKS.includes(body.drink) ? body.drink : null;
      if (!drink) {
        return NextResponse.json({ success: false, error: "مشروب غير صالح." }, { status: 400 });
      }
      const { data: membership } = await auth.client
        .from("workstation_presence")
        .select("user_id")
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (!membership) {
        return NextResponse.json({ success: false, error: "ادخل الكافيه الأول." }, { status: 403 });
      }
      const { error } = await auth.client.from("cafe_orders").insert({ user_id: auth.user.id, drink });
      if (error) {
        console.error("[workstation/order] error:", error);
        return NextResponse.json({ success: false, error: "تعذّر إرسال الطلب." }, { status: 500 });
      }
      return NextResponse.json({ success: true });
    }

    const subject = typeof body?.subject === "string" ? body.subject.trim() : "عام";
    const status = body?.status === "break" ? "break" : "studying";
    const drink = typeof body?.drink === "string" && DRINKS.includes(body.drink) ? body.drink : "qahwa";

    if (subject.length < 1 || subject.length > 40) {
      return NextResponse.json({ success: false, error: "المادة من 1 لـ 40 حرف." }, { status: 400 });
    }

    // 🛡️ فحص المادة (fail-open)
    const { data: hasBlockedWord } = await auth.client.rpc("community_text_has_blocked_word", { p_text: subject });
    if (hasBlockedWord === true) {
      return NextResponse.json({ success: false, code: "content_blocked", error: "المادة فيها عبارة مخالفة." }, { status: 409 });
    }
    const scan = await scanCommunityText(subject);
    if (scan.violation) {
      return NextResponse.json({ success: false, code: "content_blocked", error: "Rejected." }, { status: 409 });
    }

    const { error } = await auth.client.from("workstation_presence").upsert(
      { user_id: auth.user.id, subject, status, drink, last_seen_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
    if (error) {
      console.error("[workstation] upsert error:", error);
      return NextResponse.json({ success: false, error: "Failed to join." }, { status: 500 });
    }

    // C45 — الويتر بيقدّم الطلب بعد ~45 ثانية من النبض (محاكاة توصيل حقيقي)
    const { data: dueOrders } = await auth.client
      .from("cafe_orders")
      .select("id, drink, created_at")
      .eq("user_id", auth.user.id)
      .eq("status", "pending")
      .lt("created_at", new Date(Date.now() - 45_000).toISOString());
    for (const order of (dueOrders ?? []) as { id: string; drink: string }[]) {
      await auth.client.from("cafe_orders").update({ status: "served", served_at: new Date().toISOString() }).eq("id", order.id);
      const drinkLabel = DRINKS_LABEL[order.drink] ?? "مشروبك";
      void socialNotify(
        auth.client,
        auth.user.id,
        `🧑‍🍳 ${drinkLabel} وصلت!`,
        "الويتر جابلك طلبك من كافيه المذاكرة — بالهنا والشفا ☕",
        "/community/workstation",
      );
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[workstation] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { error } = await auth.client.from("workstation_presence").delete().eq("user_id", auth.user.id);
    if (error) {
      console.error("[workstation] delete error:", error);
      return NextResponse.json({ success: false, error: "Failed to leave." }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[workstation] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
