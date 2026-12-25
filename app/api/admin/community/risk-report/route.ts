// ===========================================================================
// MAGICLY — C23 — مساعد المخاطر (Magic AI Risk Scanner)
// ---------------------------------------------------------------------------
// GET /api/admin/community/risk-report
// يجمع مؤشرات الشغب لكل مستخدم (آخر 30 يوم):
//   - مخالفات الفحص الآلي (moderation_audit_log → ai_content_blocked)
//   - تقارير المحتوى ضده (content_reports)
//   - العقوبات النشطة (moderation_actions) + التحذيرات والحظر (profiles)
// ثم Magic AI يحلل مقتطفات رسائل المخالفين ويرتّب الأخطر ويكتب تقييمًا مختصرًا.
// fail-open: لو الـAI وقع بترجع المؤشرات من غير تقييم.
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
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) return null;
  const actor = await resolveActor(supabase, user.id, user.email ?? null);
  if (!actorHasPermission(actor, "community.moderate")) return null;
  return { userId: user.id, service: createServiceClient() };
}

const AI_TIMEOUT_MS = 20_000;
const TOP_ANALYZE = 8;
const SNIPPETS_PER_USER = 5;

type RiskUser = {
  user_id: string;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  violations: number;
  reports: number;
  active_actions: number;
  warning_count: number;
  is_banned: boolean;
  restriction_until: string | null;
  snippets: string[];
  risk_score: number;
  ai_verdict: string | null;
};

export async function GET(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });

  try {
    const url = new URL(req.url);
    const skipAi = url.searchParams.get("ai") === "0";
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();

    // 1) مخالفات الفحص الآلي لكل مستخدم (رسايل/منشورات/تعليقات)
    const [auditRes, reportsRes, actionsRes] = await Promise.all([
      g.service
        .from("moderation_audit_log")
        .select("actor_id, target_type, details, created_at")
        .eq("action", "ai_content_blocked")
        .gte("created_at", since)
        .limit(500),
      g.service
        .from("content_reports")
        .select("target_id, target_type, reason, created_at, status")
        .gte("created_at", since)
        .limit(500),
      g.service
        .from("moderation_actions")
        .select("user_id, action_type, reason, created_at, expires_at, is_active")
        .order("created_at", { ascending: false })
        .limit(300),
    ]);

    const violationsByUser = new Map<string, { count: number; snippets: string[] }>();
    for (const a of (auditRes.data ?? []) as { actor_id: string; target_type: string; details: { category?: string; snippet?: string } | null; created_at: string }[]) {
      const cur = violationsByUser.get(a.actor_id) ?? { count: 0, snippets: [] };
      cur.count += 1;
      if (cur.snippets.length < SNIPPETS_PER_USER && a.details?.snippet) cur.snippets.push(a.details.snippet);
      violationsByUser.set(a.actor_id, cur);
    }

    // تقارير المحتوى: الضد يتحقق من target_id لو نوعه user، أو نربطها بالمخالفات
    const reportsByUser = new Map<string, number>();
    for (const r of (reportsRes.data ?? []) as { target_id: string; target_type: string }[]) {
      if (r.target_type === "user") {
        reportsByUser.set(r.target_id, (reportsByUser.get(r.target_id) ?? 0) + 1);
      }
    }

    // العقوبات النشطة
    const nowIso = new Date().toISOString();
    const actionsByUser = new Map<string, number>();
    for (const a of (actionsRes.data ?? []) as { user_id: string; is_active: boolean | null; expires_at: string | null }[]) {
      const active = a.is_active !== false && (!a.expires_at || a.expires_at > nowIso);
      if (active) actionsByUser.set(a.user_id, (actionsByUser.get(a.user_id) ?? 0) + 1);
    }

    // 2) المرشحون: أي مستخدم له مخالفات أو تقارير أو عقوبات نشطة
    const candidateIds = new Set<string>([...violationsByUser.keys(), ...reportsByUser.keys(), ...actionsByUser.keys()]);
    if (candidateIds.size === 0) {
      return NextResponse.json({ success: true, users: [], generated_at: new Date().toISOString() });
    }

    const ids = [...candidateIds].slice(0, 100);
    const [{ data: profiles }, { data: socials }] = await Promise.all([
      g.service.from("profiles").select("id, display_name, warning_count, is_banned, restriction_until").in("id", ids),
      g.service.from("social_profiles").select("user_id, display_name, handle, avatar_url").in("user_id", ids),
    ]);
    const profById = new Map(((profiles ?? []) as { id: string; display_name: string | null; warning_count: number | null; is_banned: boolean | null; restriction_until: string | null }[]).map((p) => [p.id, p]));
    const socialById = new Map(((socials ?? []) as { user_id: string; display_name: string | null; handle: string | null; avatar_url: string | null }[]).map((p) => [p.user_id, p]));

    const users: RiskUser[] = ids.map((uid) => {
      const v = violationsByUser.get(uid);
      const prof = profById.get(uid);
      const social = socialById.get(uid);
      const violations = v?.count ?? 0;
      const reports = reportsByUser.get(uid) ?? 0;
      const activeActions = actionsByUser.get(uid) ?? 0;
      return {
        user_id: uid,
        display_name: social?.display_name ?? prof?.display_name ?? "طالب",
        handle: social?.handle ?? null,
        avatar_url: social?.avatar_url ?? null,
        violations,
        reports,
        active_actions: activeActions,
        warning_count: prof?.warning_count ?? 0,
        is_banned: prof?.is_banned ?? false,
        restriction_until: prof?.restriction_until ?? null,
        snippets: v?.snippets ?? [],
        // درجة خطورة بسيطة: المخالفة ×3 + التقارير ×2 + العقوبات ×4 + التحذيرات
        risk_score: violations * 3 + reports * 2 + activeActions * 4 + (prof?.warning_count ?? 0),
        ai_verdict: null,
      };
    });

    users.sort((a, b) => b.risk_score - a.risk_score);

    // 3) Magic AI: تحليل الأخطر (fail-open)
    const top = users.filter((u) => u.snippets.length > 0 || u.violations > 0).slice(0, TOP_ANALYZE);
    if (!skipAi && top.length > 0) {
      try {
        const input = top.map((u) => {
          const flags = [
            u.is_banned ? "محظور" : u.restriction_until ? "مقيّد حاليًا" : null,
            u.active_actions > 0 ? `${u.active_actions} عقوبة نشطة` : null,
            u.violations > 0 ? `${u.violations} مخالفة فحص آلي (آخر 30 يوم)` : null,
            u.reports > 0 ? `${u.reports} بلاغ` : null,
          ].filter(Boolean).join(" · ");
          const snips = u.snippets.slice(0, 3).map((s) => `- «${s}»`).join("\n");
          return `المستخدم: ${u.display_name} (${flags || "لا يوجد"})\nمقتطفات:\n${snips || "- (لا توجد مقتطفات)"}`;
        }).join("\n\n");

        const { completeChatWithProviderFallback } = await import("@/lib/ai/routing");
        const response = await Promise.race([
          completeChatWithProviderFallback({
            messages: [
              {
                role: "system",
                content:
                  "أنت مساعد أمان لمجتمع طلابي اسمه Magicly. ده تقرير عن مستخدمين علَمهم نظام الفحص الآلي بمخالفات أو بلاغات. " +
                  "قيّم خطورة كل مستخدم في سطر واحد بالعربي البسيط: درجة الخطورة (مرتفعة/متوسطة/منخفضة) + سبب مختصر + توصية إجراء " +
                  "(مراقبة / تحذير / تقييد / حظر / لا إجراء). رد بصيغة صريحة: رقم المستخدم | التقييم. بدون مقدمات.",
              },
              { role: "user", content: input.slice(0, 6000) },
            ],
            temperature: 0.2,
            maxTokens: 900,
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("risk_timeout")), AI_TIMEOUT_MS)),
        ]);

        const text = (response.content ?? "").trim();
        // تحليل السطور: "1 | التقييم..." أو "المستخدم 1: ..."
        const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          const m = line.match(/^(\d{1,2})\s*[|:：-]\s*(.+)$/) ?? line.match(/^(?:المستخدم\s*)?(\d{1,2})\s*[|:：]\s*(.+)$/);
          if (m) {
            const idx = Number(m[1]) - 1;
            if (idx >= 0 && idx < top.length) top[idx].ai_verdict = m[2].slice(0, 300);
          }
        }
      } catch (e) {
        console.error("[admin/risk-report] AI skipped:", e instanceof Error ? e.message : e);
      }
    }

    await g.service.from("moderation_audit_log").insert({
      actor_id: g.userId,
      action: "risk_report_viewed",
      target_type: "system",
      details: { candidates: ids.length, top: top.length },
    });

    return NextResponse.json({ success: true, users, generated_at: new Date().toISOString() });
  } catch (e) {
    console.error("[admin/risk-report] GET unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
