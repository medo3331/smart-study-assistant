// ===========================================================================
// MAGICLY — Community C1: Follow / Block / Suggestions / Profile APIs
// ===========================================================================
// POST /api/community/follow   — { target, action: "follow" | "unfollow" }
// POST /api/community/block    — { target, action: "block" | "unblock" }
// GET  /api/community/suggestions — اقتراح أصدقاء حسب الجامعة/الكلية/التخصص
// GET/PATCH /api/community/profile — ملفي الاجتماعي (قراءة/تحديث)
// ===========================================================================

import { NextResponse } from "next/server";

export async function getAuthedClient() {
  const { createClient } = await import("@/lib/supabase/server");
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return null;
  return { client, user };
}

// ---------------------------------------------------------------- follow ---
export async function followHandler(req: Request) {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const target = body?.target;
  const action = body?.action;
  if (typeof target !== "string" || (action !== "follow" && action !== "unfollow")) {
    return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
  }

  const rpc = action === "follow"
    ? auth.client.rpc("follow_user", { p_target: target })
    : auth.client.rpc("unfollow_user", { p_target: target });

  const { data, error } = await rpc;
  if (error) {
    console.error("[community/follow] RPC error:", error);
    return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
  }
  type FollowRpcResult = { ok?: boolean } | null;
  const rpcResult = data as FollowRpcResult;
  if (action === "follow" && rpcResult?.ok && target !== auth.user.id) {
    void socialNotify(auth.client, target, "متابع جديد", "بدأ شخص بمتابعتك.", "/community");
  }
  return NextResponse.json({ success: true, ...(rpcResult ?? {}) }, { status: rpcResult?.ok ? 200 : 409 });
}

// ----------------------------------------------------------------- block ---
export async function blockHandler(req: Request) {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const target = body?.target;
  const action = body?.action;
  if (typeof target !== "string" || (action !== "block" && action !== "unblock")) {
    return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
  }
  if (target === auth.user.id) {
    return NextResponse.json({ success: false, error: "Cannot block yourself." }, { status: 400 });
  }

  if (action === "block") {
    // الحظر ينظّف العلاقة: إزالة صداقة ومتابعة بالاتجاهين + الطلبات المعلّقة
    const { error: cleanupErr } = await auth.client.rpc("cleanup_relation_on_block", {
      p_a: auth.user.id,
      p_b: target,
    });
    if (cleanupErr) {
      console.error("[community/block] cleanup error:", cleanupErr);
      return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
    }
    const { error } = await auth.client
      .from("user_blocks")
      .insert({ blocker_id: auth.user.id, blocked_id: target });
    if (error) {
      console.error("[community/block] insert error:", error);
      return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
    }
    return NextResponse.json({ success: true, ok: true });
  }

  const { error } = await auth.client
    .from("user_blocks")
    .delete()
    .eq("blocker_id", auth.user.id)
    .eq("blocked_id", target);
  if (error) {
    console.error("[community/block] delete error:", error);
    return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
  }
  return NextResponse.json({ success: true, ok: true });
}

// ----------------------------------------------------------- suggestions ---
export async function suggestionsHandler() {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  const { data, error } = await auth.client.rpc("suggest_community_friends", { p_limit: 12 });
  if (error) {
    console.error("[community/suggestions] RPC error:", error);
    return NextResponse.json({ success: false, error: "Failed to load suggestions." }, { status: 500 });
  }
  return NextResponse.json({ success: true, suggestions: data ?? [] });
}

// --------------------------------------------------------------- profile ---
export async function profileGetHandler() {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  const { data, error } = await auth.client
    .from("social_profiles")
    .select("*")
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (error) {
    console.error("[community/profile] read error:", error);
    return NextResponse.json({ success: false, error: "Failed to load profile." }, { status: 500 });
  }
  return NextResponse.json({ success: true, profile: data });
}

const ALLOWED_PROFILE_FIELDS = [
  "display_name", "bio", "avatar_url", "cover_url",
  "university", "faculty", "major", "year", "interests",
  "account_privacy", "allow_friend_requests", "allow_messages", "show_academic_info",
  "chat_wallpaper", // C19 — خلفية الشات: preset key (wp-*) أو URL صورة
] as const;

export async function profilePatchHandler(req: Request) {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
  }

  // اسم المستخدم في المجتمع (handle) — بيروح عبر change_handle عشان
  // التحقق من الصيغة والكلمات المحجوزة والتفرد يتم في مكان واحد.
  let handleChanged = false;
  if ("handle" in body && typeof body.handle === "string" && body.handle.trim()) {
    const handle = body.handle.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) {
      return NextResponse.json({
        success: false,
        error: "اسم المستخدم لازم يكون 3–20 حرف إنجليزي صغير أو أرقام أو _ فقط.",
      }, { status: 400 });
    }
    const { data: hRes, error: hErr } = await auth.client.rpc("change_handle", { p_handle: handle });
    if (hErr || !hRes?.ok) {
      const codeMessages: Record<string, string> = {
        invalid_handle: "اسم المستخدم لازم يكون 3–20 حرف إنجليزي صغير أو أرقام أو _ فقط.",
        reserved_handle: "الاسم ده محجوز للمنصة — اختار اسم تاني.",
        handle_taken: "الاسم ده مأخوذ — اختار اسم تاني.",
      };
      return NextResponse.json({
        success: false,
        error: codeMessages[hRes?.code ?? ""] ?? "تعذّر تغيير اسم المستخدم.",
      }, { status: 409 });
    }
    handleChanged = true;
  }

  const patch: Record<string, unknown> = {};
  for (const key of ALLOWED_PROFILE_FIELDS) {
    if (key in body) patch[key] = body[key];
  }
  if (patch.display_name !== undefined && patch.display_name !== null) {
    const name = String(patch.display_name).trim();
    if (name.length < 2 || name.length > 60) {
      return NextResponse.json({ success: false, error: "الاسم لازم يكون بين حرفين و60 حرف." }, { status: 400 });
    }
    patch.display_name = name;
  }
  if (patch.bio !== undefined && patch.bio !== null && String(patch.bio).length > 500) {
    return NextResponse.json({ success: false, error: "النبذة أطول من 500 حرف." }, { status: 400 });
  }
  if (patch.account_privacy !== undefined && !["public", "private"].includes(String(patch.account_privacy))) {
    return NextResponse.json({ success: false, error: "قيمة خصوصية غير صالحة." }, { status: 400 });
  }
  if (patch.interests !== undefined && !Array.isArray(patch.interests)) {
    return NextResponse.json({ success: false, error: "الاهتمامات لازم تكون قائمة." }, { status: 400 });
  }
  if (patch.chat_wallpaper !== undefined && patch.chat_wallpaper !== null) {
    const wp = String(patch.chat_wallpaper);
    if (wp.length > 500 || !(wp === "" || /^wp-[a-z0-9-]+$/.test(wp) || /^https:\/\/[^\s]+$/.test(wp))) {
      return NextResponse.json({ success: false, error: "قيمة خلفية غير صالحة." }, { status: 400 });
    }
  }
  if (Object.keys(patch).length === 0) {
    if (handleChanged) {
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ success: false, error: "لا يوجد حقول للتحديث." }, { status: 400 });
  }

  const { error } = await auth.client
    .from("social_profiles")
    .upsert({ user_id: auth.user.id, ...patch, updated_at: new Date().toISOString() });
  if (error) {
    console.error("[community/profile] upsert error:", error);
    return NextResponse.json({ success: false, error: "Failed to save profile." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

// ------------------------------------------------------- social notifier ---
// إشعار اجتماعي (لايك/تعليق/منشن) في الجدول الموحد — لا يُشعر المستخدم بنشاطه
// على نفسه، والفشل يُسجَّل فقط ولا يفشل الإجراء الأصلي.

export type SupabaseClient = Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>;

/**
 * C29 — الإشعار الاجتماعي = صف في notifications + Web Push (يوصل والتاب مقفول).
 * push=false للنداءات اللي بتدير الـ push بنفسها بقواعد خاصة (مثلاً رسايل
 * المحادثات: كتم + خفض إزعاج) — الباقي push افتراضيًا.
 */
export async function socialNotify(
  _client: SupabaseClient,
  recipientId: string,
  title: string,
  body: string,
  linkUrl: string,
  opts?: { push?: boolean },
): Promise<void> {
  try {
    // جدول notifications مفعّل عليه RLS بلا سياسة INSERT —
    // نكتب عبر service client حتى لا تفشل الإشعارات بصمت.
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const { error } = await service.from("notifications").insert({
      recipient_id: recipientId,
      type: "social",
      title,
      body,
      link_url: linkUrl,
    });
    if (error) console.error("[community/notify] insert error:", error.message);

    if (opts?.push === false) return;
    const { sendWebPushToUser } = await import("@/lib/messaging/push");
    await sendWebPushToUser(recipientId, {
      title,
      body,
      url: linkUrl,
      tag: `social-${linkUrl}`,
    });
  } catch (e) {
    console.error("[community/notify] unexpected:", e);
  }
}
