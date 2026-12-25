// ===========================================================================
// MAGICLY — C26 — تنفيذ أوامر المساعد الأمني (بتأكيد الأدمن)
// ---------------------------------------------------------------------------
// POST /api/admin/community/security-action
// { actionType: "warning"|"restrict"|"suspend"|"lift", userRef?, actionId?,
//   reason?, days?, banIp? }
//
// حدود السلاح (مقصودة):
// - المساعد الأمني ينفّذ عقوبات إشراف بس، بعد ما الأدمن يضغط «تأكيد التنفيذ».
// - مفيش تعديل كود، مفيش رفع/تنزيل صلاحيات، مفيش حذف بيانات — دي خارج نطاقه
//   عمدًا (المساعد بيتغذى على محتوى المستخدمين = مصدر غير موثوق).
// - userRef ممكن كود عام أو @هاندل أو اسم بالظبط — بيتحل لـ UUID هنا.
// - كل تنفيذ بيتسجل في سجل التدقيق باسم security_assistant_action.
// ===========================================================================

import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { resolveActor, actorHasPermission } from "@/lib/policy";
import { createServiceClient } from "@/lib/supabase/admin";
import { banUserIps } from "@/lib/security/ip";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function guard() {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { get: (name) => cookieStore.get(name)?.value } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) return null;
  const actor = await resolveActor(supabase, user.id, user.email ?? null);
  if (!actorHasPermission(actor, "community.moderate")) return null;
  return { userId: user.id, service: createServiceClient() };
}

/** تحليل مرجع المستخدم (كود عام / @هاندل / اسم بالظبط) إلى UUID — بدون تخمين. */
async function resolveUserRef(
  service: ReturnType<typeof createServiceClient>,
  userRef: string,
): Promise<string | null> {
  const ref = userRef.trim().replace(/^@/, "");
  if (UUID_RE.test(ref)) return ref;

  // 1) كود عام
  const byCode = await service
    .from("profiles")
    .select("id")
    .eq("public_user_code", ref)
    .maybeSingle();
  if (byCode.data?.id) return byCode.data.id as string;

  // 2) هاندل
  const byHandle = await service
    .from("social_profiles")
    .select("user_id")
    .eq("handle", ref)
    .maybeSingle();
  if (byHandle.data?.user_id) return byHandle.data.user_id as string;

  // 3) اسم بالظبط — لو أكتر من تطابق نرفض (مبهم)
  const byName = await service
    .from("social_profiles")
    .select("user_id")
    .eq("display_name", userRef.trim())
    .limit(2);
  const rows = (byName.data ?? []) as { user_id: string }[];
  if (rows.length === 1) return rows[0].user_id;

  return null;
}

export async function POST(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });

  try {
    const body = await req.json().catch(() => null);
    const actionType = body?.actionType;
    const banIp = body?.banIp === true;
    const days = typeof body?.days === "number" && Number.isFinite(body.days) ? Math.floor(body.days) : null;
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";

    if (actionType !== "lift") {
      if (
        (actionType !== "warning" && actionType !== "restrict" && actionType !== "suspend") ||
        typeof body?.userRef !== "string" || !body.userRef.trim() ||
        !reason
      ) {
        return NextResponse.json({ success: false, error: "بيانات الأمر ناقصة أو غير صالحة." }, { status: 400 });
      }

      const userId = await resolveUserRef(g.service, body.userRef);
      if (!userId) {
        return NextResponse.json({ success: false, error: "مقدرتش أحدد الطالب من المرجع — اكتب كوده العام بالظبط." }, { status: 404 });
      }

      const { data, error } = await g.service.rpc("mod_issue_action", {
        p_user_id: userId,
        p_action_type: actionType,
        p_reason: reason,
        p_days: days,
        p_report_id: null,
      });
      if (error) {
        console.error("[admin/security-action] RPC error:", error);
        return NextResponse.json({ success: false, error: "فشل تنفيذ الأمر." }, { status: 500 });
      }
      const result = data as { ok: boolean; code?: string };
      if (!result.ok) {
        return NextResponse.json({ success: false, error: "النظام رفض الأمر (ممكن يكون الطالب متقيّد بالفعل)." }, { status: 409 });
      }

      let bannedIps: number | null = null;
      if (banIp || actionType === "suspend") {
        bannedIps = await banUserIps(g.service, userId, reason, g.userId);
      }

      await g.service.from("moderation_audit_log").insert({
        actor_id: g.userId,
        action: "security_assistant_action",
        target_type: "user",
        target_id: userId,
        details: { actionType, reason: reason.slice(0, 200), days, banIp, bannedIps, via: "security_assistant" },
      });

      return NextResponse.json({ success: true, userId, bannedIps });
    }

    // رفع العقوبة — بمعرّف العقوبة نفسه
    if (typeof body?.actionId !== "string" || !UUID_RE.test(body.actionId)) {
      return NextResponse.json({ success: false, error: "معرّف العقوبة غير صالح." }, { status: 400 });
    }
    const { data, error } = await g.service.rpc("mod_lift_action", {
      p_action_id: body.actionId,
      p_notes: reason || "رفع عبر المساعد الأمني",
    });
    if (error || !(data as { ok?: boolean })?.ok) {
      return NextResponse.json({ success: false, error: "فشل رفع العقوبة." }, { status: 500 });
    }
    await g.service.from("moderation_audit_log").insert({
      actor_id: g.userId,
      action: "security_assistant_action",
      target_type: "moderation_action",
      target_id: body.actionId,
      details: { actionType: "lift", via: "security_assistant" },
    });
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[admin/security-action]", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: false, error: "خطأ غير متوقع." }, { status: 500 });
  }
}
