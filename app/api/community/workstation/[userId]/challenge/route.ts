// ===========================================================================
// MAGICLY — Community C43: Workstation challenge API
// POST /api/community/workstation/[userId]/challenge — تحدي أسئلة لطالب
// بيبعت إشعار للطالب المستهدف + لينك المسابقات
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, socialNotify } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(_req: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { userId } = await params;
    if (!UUID_RE.test(userId)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }
    if (userId === auth.user.id) {
      return NextResponse.json({ success: false, error: "مينفعش تتحدى نفسك." }, { status: 400 });
    }

    const { data: target } = await auth.client.from("profiles").select("display_name").eq("id", userId).maybeSingle();
    if (!target) {
      return NextResponse.json({ success: false, error: "الطالب غير موجود." }, { status: 404 });
    }

    const { data: meRow } = await auth.client.from("profiles").select("display_name").eq("id", auth.user.id).maybeSingle();
    const myName = (meRow as { display_name?: string | null } | null)?.display_name || "طالب من مجتمع Magicly";

    await socialNotify(
      auth.client,
      userId,
      `⚔️ ${myName} تحدّاك في أسئلة!`,
      "في طالب من ورشة العمل تحدّاك في كويز سريع — اقبل التحدي!",
      "/community/competitions",
    );

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[workstation/challenge] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
