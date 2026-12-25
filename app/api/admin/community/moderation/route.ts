// ===========================================================================
// MAGICLY — Community C4: /api/admin/community/moderation
// ---------------------------------------------------------------------------
// GET  — طوابير الإشراف: تقارير / عقوبات / اعتراضات / سجل تدقيق
// POST — إجراء: resolve_report | issue_action | lift_action | resolve_appeal
// صلاحية الوصول: community.moderate (owner/admin/support)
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
  return { userId: user.id, role: actor.role, service: createServiceClient() };
}

export async function GET(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });

  const url = new URL(req.url);
  const status = url.searchParams.get("status") === "all" ? null : (url.searchParams.get("status") ?? "pending");

  const [reports, actions, appeals, audit, blockedWords, moderators, bannedProfiles, pendingPosts, groupRequests] = await Promise.all([
    g.service.rpc("mod_list_reports", { p_status: status ?? "pending", p_limit: 100 }),
    g.service.rpc("mod_list_actions", { p_active_only: false, p_limit: 100 }),
    g.service.rpc("mod_list_appeals", { p_status: status ?? "pending", p_limit: 100 }),
    g.service.rpc("mod_list_audit", { p_limit: 80 }),
    g.service.from("moderation_blocked_words").select("id, word, created_at").order("created_at", { ascending: false }).limit(300),
    // إدارة الفريق للمالك/الأدمن فقط — المشرف العادي يشوف الفريق من غير إيميلات
    (g.role === "owner" || g.role === "admin")
      ? g.service.from("site_admins").select("user_id, role, permissions").eq("role", "moderator").order("user_id").limit(100)
      : Promise.resolve({ data: [], error: null }),
    // سجلات الحظر: كل حساب محظور أو مقيّد حاليًا — حتى الحظر اليدوي بغير عقوبة مسجلة
    g.service
      .from("profiles")
      .select("id, display_name, email, public_user_code, is_banned, banned_at, ban_reason, restriction_until, warning_count")
      .or("is_banned.eq.true,restriction_until.gt.now()")
      .order("banned_at", { ascending: false, nullsFirst: false })
      .limit(200),
    // طابور الموافقات (C15): المنشورات المنتظرة مراجعة الإشراف
    g.service.rpc("mod_list_pending_posts", { p_limit: 100 }),
    // طلبات إنشاء الجروبات (C20) — ببيانات صاحب الطلب
    g.service
      .from("group_creation_requests")
      .select("id, user_id, status, note, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  // أسماء المشرفين للعرض
  const moderatorRows = ((moderators.data ?? []) as { user_id: string; role: string }[]);
  let moderatorProfiles: { user_id: string; display_name: string | null; email: string | null }[] = [];
  if (moderatorRows.length > 0) {
    const { data: profs } = await g.service
      .from("profiles")
      .select("id, display_name, email")
      .in("id", moderatorRows.map((m) => m.user_id));
    moderatorProfiles = ((profs ?? []) as { id: string; display_name: string | null; email: string | null }[])
      .map((p) => ({ user_id: p.id, display_name: p.display_name, email: g.role === "owner" || g.role === "admin" ? p.email : null }));
  }

  // أسماء صاحبي طلبات الجروبات (C20)
  const greqRows = ((groupRequests.data ?? []) as { id: string; user_id: string; status: string; note: string | null; created_at: string }[]);
  let groupRequestProfiles: Record<string, { display_name: string | null; public_user_code: string | null }> = {};
  if (greqRows.length > 0) {
    const { data: greqProfs } = await g.service
      .from("profiles")
      .select("id, display_name, public_user_code")
      .in("id", greqRows.map((r) => r.user_id));
    groupRequestProfiles = Object.fromEntries(
      ((greqProfs ?? []) as { id: string; display_name: string | null; public_user_code: string | null }[]).map((p) => [p.id, { display_name: p.display_name, public_user_code: p.public_user_code }]),
    );
  }

  type ListPayload = { ok?: boolean; code?: string; reports?: unknown[]; actions?: unknown[]; appeals?: unknown[]; entries?: unknown[] };
  const pick = (r: { data?: unknown; error?: unknown }): ListPayload => {
    const d = (r.data ?? {}) as ListPayload;
    if (r.error || d.ok !== true) {
      console.error("[admin/moderation] list RPC error:", r.error ?? d.code);
      return {};
    }
    return d;
  };

  return NextResponse.json({
    success: true,
    reports: pick(reports).reports ?? [],
    actions: pick(actions).actions ?? [],
    appeals: pick(appeals).appeals ?? [],
    audit: pick(audit).entries ?? [],
    blockedWords: (blockedWords.data ?? []) as unknown[],
    pendingPosts: pick(pendingPosts).entries ?? [],
    moderators: moderatorProfiles,
    bannedProfiles: (bannedProfiles.data ?? []) as unknown[],
    groupRequests: greqRows.map((r) => ({ ...r, profile: groupRequestProfiles[r.user_id] ?? null })),
    canManageTeam: g.role === "owner" || g.role === "admin",
  });}

export async function POST(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });

  const body = await req.json().catch(() => null);
  const action = body?.action;
  if (typeof action !== "string") {
    return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
  }

  let rpcName: string;
  let args: Record<string, unknown>;
  switch (action) {
    case "resolve_report": {
      if (typeof body.reportId !== "string" || !UUID_RE.test(body.reportId) ||
          (body.status !== "reviewed" && body.status !== "dismissed")) {
        return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
      }
      rpcName = "mod_resolve_report";
      args = {
        p_report_id: body.reportId,
        p_new_status: body.status,
        p_notes: typeof body.notes === "string" ? body.notes : null,
      };
      break;
    }
    case "issue_action": {
      const actionType = body.actionType;
      const days = typeof body.days === "number" && Number.isFinite(body.days) ? Math.floor(body.days) : null;
      if (
        (actionType !== "warning" && actionType !== "restrict" && actionType !== "suspend") ||
        typeof body.userId !== "string" || !UUID_RE.test(body.userId) ||
        typeof body.reason !== "string" || !body.reason.trim()
      ) {
        return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
      }
      rpcName = "mod_issue_action";
      args = {
        p_user_id: body.userId,
        p_action_type: actionType,
        p_reason: body.reason.trim(),
        p_days: days,
        p_report_id: typeof body.reportId === "string" && UUID_RE.test(body.reportId) ? body.reportId : null,
      };
      break;
    }
    case "lift_action": {
      if (typeof body.actionId !== "string" || !UUID_RE.test(body.actionId)) {
        return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
      }
      rpcName = "mod_lift_action";
      args = {
        p_action_id: body.actionId,
        p_notes: typeof body.notes === "string" ? body.notes : null,
      };
      break;
    }
    case "resolve_appeal": {
      if (
        typeof body.appealId !== "string" || !UUID_RE.test(body.appealId) ||
        typeof body.approve !== "boolean"
      ) {
        return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
      }
      rpcName = "mod_resolve_appeal";
      args = {
        p_appeal_id: body.appealId,
        p_approve: body.approve,
        p_notes: typeof body.notes === "string" ? body.notes : null,
      };
      break;
    }
    case "review_post": {
      // C15 — موافقة/رفض منشور من طابور الموافقات
      if (
        typeof body.postId !== "string" || !UUID_RE.test(body.postId) ||
        typeof body.approve !== "boolean"
      ) {
        return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
      }
      rpcName = "mod_review_post";
      args = { p_post_id: body.postId, p_approve: body.approve };
      break;
    }
    case "add_blocked_word": {
      const word = typeof body.word === "string" ? body.word.trim().toLowerCase() : "";
      if (!word || word.length > 100) {
        return NextResponse.json({ success: false, error: "Invalid word." }, { status: 400 });
      }
      const { error: insErr } = await g.service
        .from("moderation_blocked_words")
        .upsert({ word, added_by: g.userId }, { onConflict: "word", ignoreDuplicates: true });
      if (insErr) {
        console.error("[admin/moderation] add_blocked_word error:", insErr);
        return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
      }
      return NextResponse.json({ success: true });
    }
    case "remove_blocked_word": {
      if (typeof body.wordId !== "string" || !UUID_RE.test(body.wordId)) {
        return NextResponse.json({ success: false, error: "Invalid wordId." }, { status: 400 });
      }
      const { error: delErr } = await g.service
        .from("moderation_blocked_words")
        .delete()
        .eq("id", body.wordId);
      if (delErr) {
        console.error("[admin/moderation] remove_blocked_word error:", delErr);
        return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
      }
      return NextResponse.json({ success: true });
    }
    case "add_moderator": {
      // المالك/الأدمن فقط — مشرف المجتمع جديد ياخد دور moderator بصلاحية community.moderate
      if (g.role !== "owner" && g.role !== "admin") {
        return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
      }
      const identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
      if (!identifier || identifier.length > 200) {
        return NextResponse.json({ success: false, error: "اكتب إيميل الطالب أو كود MAG أو الـUUID." }, { status: 400 });
      }
      let targetId: string | null = null;
      if (UUID_RE.test(identifier)) {
        targetId = identifier;
      } else if (/^MAG-[A-Z0-9]{3}-[A-Z0-9]{4}$/i.test(identifier)) {
        const { data } = await g.service.from("profiles").select("id").eq("public_user_code", identifier.toUpperCase()).maybeSingle();
        targetId = (data?.id as string) ?? null;
      } else {
        // سلسلة بحث: إيميل البروفايل ← اسم العرض ← إيميل auth.users
        // (37 من 109 بروفايل بس فيهم إيميل — فالبحث بالإيميل لوحده بيفشل كتير)
        const lower = identifier.toLowerCase();
        if (lower.includes("@")) {
          const { data } = await g.service.from("profiles").select("id").eq("email", lower).maybeSingle();
          targetId = (data?.id as string) ?? null;
        }
        if (!targetId) {
          const { data } = await g.service.from("profiles").select("id").ilike("display_name", identifier).limit(2);
          if ((data ?? []).length === 1) targetId = (data![0] as { id: string }).id;
        }
        if (!targetId && lower.includes("@")) {
          // آخر احتياط: الإيميل مسجّل في الدخول بس مش متخزّن في profiles
          for (let page = 1; page <= 5 && !targetId; page++) {
            const { data: usersData, error: listErr } = await g.service.auth.admin.listUsers({ page, perPage: 500 });
            if (listErr || !usersData?.users?.length) break;
            const match = usersData.users.find((u) => (u.email ?? "").toLowerCase() === lower);
            if (match) targetId = match.id;
            if (usersData.users.length < 500) break;
          }
        }
      }
      if (!targetId) {
        return NextResponse.json({
          success: false,
          error: "مفيش حساب بالمعرّف ده — جرّب كود MAG أو الإيميل المسجّل بيه الطالب أو اسمه بالظبط.",
        }, { status: 404 });
      }
      // منع ترقية أدوار موجودة — المودريتور دور مستقل
      const { data: existing } = await g.service.from("site_admins").select("role").eq("user_id", targetId).maybeSingle();
      if (existing?.role === "owner" || existing?.role === "admin" || existing?.role === "support") {
        return NextResponse.json({ success: false, error: "الحساب ده له دور إداري بالفعل." }, { status: 409 });
      }
      const { error: upErr } = await g.service
        .from("site_admins")
        .upsert({ user_id: targetId, role: "moderator", permissions: ["community.moderate"] }, { onConflict: "user_id" });
      if (upErr) {
        console.error("[admin/moderation] add_moderator error:", upErr);
        return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
      }
      const { socialNotify } = await import("@/lib/community/handlers");
      void socialNotify(g.service, targetId, "تم تعيينك مشرفًا في المجتمع", "دخول لوحة الإشراف: /community/moderation", "/community/moderation");
      return NextResponse.json({ success: true });
    }
    case "remove_moderator": {
      if (g.role !== "owner" && g.role !== "admin") {
        return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
      }
      if (typeof body.userId !== "string" || !UUID_RE.test(body.userId)) {
        return NextResponse.json({ success: false, error: "Invalid userId." }, { status: 400 });
      }
      const { error: rmErr } = await g.service
        .from("site_admins")
        .delete()
        .eq("user_id", body.userId)
        .eq("role", "moderator");
      if (rmErr) {
        console.error("[admin/moderation] remove_moderator error:", rmErr);
        return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
      }
      return NextResponse.json({ success: true });
    }
    case "lift_direct_ban": {
      // رفع حظر/تقييد مباشر (من غير صف عقوبة في moderation_actions — حظر يدوي قديم)
      if (typeof body.userId !== "string" || !UUID_RE.test(body.userId)) {
        return NextResponse.json({ success: false, error: "Invalid userId." }, { status: 400 });
      }
      const { error: upErr } = await g.service
        .from("profiles")
        .update({ is_banned: false, banned_at: null, ban_reason: null, restriction_until: null })
        .eq("id", body.userId);
      if (upErr) {
        console.error("[admin/moderation] lift_direct_ban error:", upErr);
        return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
      }
      const { socialNotify } = await import("@/lib/community/handlers");
      void socialNotify(g.service, body.userId, "تم رفع الإجراء الإشرافي", "تمت مراجعة حالتك ورُفع الإجراء — أهلًا بيك تاني في مجتمع Magicly.", "/community");
      return NextResponse.json({ success: true });
    }
    case "review_group_request": {
      // C20 — موافقة/رفض طلب إنشاء جروبات (RPC بيطبّق + بيبلّغ صاحب الطلب)
      if (typeof body.requestId !== "string" || !UUID_RE.test(body.requestId) ||
          (body.approve !== true && body.approve !== false)) {
        return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
      }
      const { data: rvRes, error: rvErr } = await g.service.rpc("review_group_creation", {
        p_request_id: body.requestId,
        p_approve: body.approve,
      });
      const rv = rvRes as { ok?: boolean; code?: string } | null;
      if (rvErr || !rv?.ok) {
        console.error("[admin/moderation] review_group_request:", rvErr?.message ?? rv?.code);
        const codes: Record<string, string> = { forbidden: "مش مسموح ليك.", not_found: "الطلب مش موجود.", already_reviewed: "الطلب اتراجع بالفعل." };
        return NextResponse.json({ success: false, error: codes[rv?.code ?? ""] ?? "Action failed." }, { status: 409 });
      }
      return NextResponse.json({ success: true });
    }
    case "ai_review": {
      // 🤖 Magic AI: تحليل تقرير واقتراح قرار — اقتراح فقط، القرار النهائي للمشرف
      if (typeof body.reportId !== "string" || !UUID_RE.test(body.reportId)) {
        return NextResponse.json({ success: false, error: "Invalid reportId." }, { status: 400 });
      }
      // جلب التقرير + المحتوى المُبلَّغ عنه مباشرة (service client يتجاوز RLS)
      const { data: reportData } = await g.service
        .from("content_reports")
        .select("id, reason, details, target_type, target_id")
        .eq("id", body.reportId)
        .maybeSingle();
      if (!reportData) {
        return NextResponse.json({ success: false, error: "Report not found." }, { status: 404 });
      }
      let targetPreview: string | null = null;
      if (reportData.target_type === "post") {
        const { data } = await g.service.from("community_posts").select("body").eq("id", reportData.target_id).maybeSingle();
        targetPreview = (data?.body as string | null)?.slice(0, 500) ?? null;
      } else if (reportData.target_type === "comment") {
        const { data } = await g.service.from("community_comments").select("body").eq("id", reportData.target_id).maybeSingle();
        targetPreview = (data?.body as string | null)?.slice(0, 500) ?? null;
      }
      const report = {
        reason: reportData.reason as string,
        details: reportData.details as string | null,
        target_type: reportData.target_type as string,
        target_preview: targetPreview,
      };
      const { completeChatWithProviderFallback } = await import("@/lib/ai/routing");
      const aiResponse = await Promise.race([
        completeChatWithProviderFallback({
          messages: [
            {
              role: "system",
              content: [
                "أنت مساعد إشراف لمجتمع Magicly الطلابي. بيوصلك تقرير عن محتوى مخالف محتمل.",
                "قيّم الخطورة واقترح قرارًا واحدًا: dismiss (بدون مخالفة) أو warning أو restrict أو suspend.",
                "المبادئ: السخرية الخفيفة والآراء والنقد العادي = dismiss. التنمر/الإهانة = warning أو restrict.",
                "التحرش أو التهديد أو خطاب الكراهية = restrict أو suspend. السبام = warning.",
                "أجب بـ JSON فقط بدون أي شرح:",
                '{"recommended_action": "dismiss|warning|restrict|suspend", "explanation_ar": "سبب مختصر بالعامية المصرية في سطر أو سطرين"}',
              ].join("\n"),
            },
            {
              role: "user",
              content: JSON.stringify({
                reason: report.reason,
                details: report.details,
                content_preview: report.target_preview,
                target_type: report.target_type,
              }),
            },
          ],
          temperature: 0,
          maxTokens: 200,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("ai_review_timeout")), 12_000),
        ),
      ]);
      const cleaned = (aiResponse.content ?? "").replace(/```(?:json)?/g, "").trim();
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start === -1 || end <= start) {
        return NextResponse.json({ success: false, error: "AI returned no suggestion." }, { status: 502 });
      }
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { recommended_action?: string; explanation_ar?: string };
      const allowed = ["dismiss", "warning", "restrict", "suspend"];
      if (!parsed.recommended_action || !allowed.includes(parsed.recommended_action)) {
        return NextResponse.json({ success: false, error: "AI returned no suggestion." }, { status: 502 });
      }
      return NextResponse.json({
        success: true,
        suggestion: {
          recommended_action: parsed.recommended_action,
          explanation_ar: parsed.explanation_ar || "",
        },
      });
    }
    default:
      return NextResponse.json({ success: false, error: "Unknown action." }, { status: 400 });
  }

  const { data, error } = await g.service.rpc(rpcName, args);
  if (error) {
    console.error(`[admin/moderation] ${rpcName} RPC error:`, error);
    return NextResponse.json({ success: false, error: "Action failed." }, { status: 500 });
  }
  const result = data as { ok: boolean; code?: string };
  if (!result.ok) {
    return NextResponse.json({ success: false, code: result.code, error: "Rejected." }, { status: 409 });
  }

  // C24 — حظر أجهزة المخالف (IP): تلقائي مع الإيقاف (suspend) أو بطلب صريح banIp
  if (rpcName === "mod_issue_action") {
    const actionType = (body as { actionType?: string }).actionType;
    const wantIpBan = (body as { banIp?: boolean }).banIp === true || actionType === "suspend";
    const targetUserId = (args as { p_user_id?: string }).p_user_id;
    if (wantIpBan && targetUserId && UUID_RE.test(targetUserId)) {
      const bannedCount = await banUserIps(
        g.service,
        targetUserId,
        (args as { p_reason?: string }).p_reason ?? "عقوبة إشراف",
        g.userId,
      );
      return NextResponse.json({ success: true, banned_ips: bannedCount, ...(result as object) });
    }
  }

  return NextResponse.json({ success: true, ...(result as object) });
}
