import Link from "next/link";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { isPgConfigured, pgQuery } from "@/lib/admin/pg";
import { createServiceClient } from "@/lib/supabase/admin";
import { AdminNotice, AdminPageHeader } from "@/components/admin/ui";
import UserAnalyticsClient, { type AnalyticsUserRow } from "./UserAnalyticsClient";

type ProfileRow = {
  id: string;
  display_name: string | null;
  email: string | null;
  public_user_code: string | null;
  avatar_url: string | null;
  created_at: string | null;
  is_premium: boolean;
  is_trial: boolean;
};

type CountRow = { user_id: string; total: string; ok: string; fail: string };
type FileAggRow = { profile_id: string; files_count: string; files_bytes: string | null };
type SupabaseProfileRow = {
  id: string;
  display_name: string | null;
  public_user_code: string | null;
  avatar_url?: string | null;
  created_at: string | null;
};
type EntitlementRow = {
  user_id: string;
  kind: string;
  value: string;
  expires_at: string | null;
  metadata?: { source?: string } | null;
};
type AiOpRow = { user_id: string | null; status: string };
type FileServiceRow = { profile_id: string | null; file_size: number | null };

function errorMessage(e: unknown, fallback: string): string {
  if (typeof e === "object" && e !== null && "message" in e) {
    const m = (e as { message: unknown }).message;
    if (typeof m === "string" && m) return m;
  }
  return fallback;
}

export async function AnalyticsSection() {
  await requireAdminPermission("users.read");

  let profiles: ProfileRow[] = [];
  const aiCounts: Record<string, { total: number; ok: number; fail: number }> = {};
  const fileStats: Record<string, { count: number; bytes: number }> = {};
  let dbError: string | null = null;

  const hasPg = isPgConfigured();
  const hasService = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)
  );

  if (!hasPg && !hasService) {
    dbError = "No database access (set SUPABASE_SECRET_KEY or DATABASE_URL in Vercel)";
  } else if (hasPg) {
    try {
      profiles = await pgQuery<ProfileRow>(`
        SELECT p.id::text AS id,
               p.display_name,
               u.email,
               p.public_user_code,
               p.avatar_url,
               p.created_at::text AS created_at,
               EXISTS (
                 SELECT 1 FROM public.entitlements e
                  WHERE e.user_id = p.id AND e.kind = 'plan' AND e.value = 'premium'
                    AND (e.expires_at IS NULL OR e.expires_at > now())
               ) AS is_premium,
               EXISTS (
                 SELECT 1 FROM public.entitlements e
                  WHERE e.user_id = p.id AND e.kind = 'plan'
                    AND e.metadata->>'source' = 'premium_trial_0_5'
                    AND (e.expires_at IS NULL OR e.expires_at > now())
               ) AS is_trial
        FROM public.profiles p
        LEFT JOIN auth.users u ON u.id = p.id
        ORDER BY p.created_at DESC NULLS LAST
        LIMIT 200
      `);
    } catch (e: unknown) {
      dbError = errorMessage(e, "profiles query failed");
    }

    if (!dbError) {
      try {
        const c = await pgQuery<CountRow>(`
          SELECT user_id::text AS user_id,
                 count(*)::text AS total,
                 count(*) FILTER (WHERE status = 'completed')::text AS ok,
                 count(*) FILTER (WHERE status IS DISTINCT FROM 'completed')::text AS fail
          FROM public.ai_operations
          WHERE user_id IS NOT NULL
          GROUP BY user_id
        `);
        for (const row of c) {
          aiCounts[row.user_id] = {
            total: parseInt(row.total, 10) || 0,
            ok: parseInt(row.ok, 10) || 0,
            fail: parseInt(row.fail, 10) || 0,
          };
        }
      } catch (e: unknown) {
        if (!dbError) dbError = errorMessage(e, "ai_operations query failed");
      }

      try {
        const f = await pgQuery<FileAggRow>(`
          SELECT profile_id::text AS profile_id,
                 count(*)::text AS files_count,
                 coalesce(sum(file_size), 0)::text AS files_bytes
          FROM public.files
          WHERE profile_id IS NOT NULL
          GROUP BY profile_id
        `);
        for (const row of f) {
          fileStats[row.profile_id] = {
            count: parseInt(row.files_count, 10) || 0,
            bytes: parseInt(row.files_bytes || "0", 10) || 0,
          };
        }
      } catch {
        // جدول files اختياري لو مش متاح في بيئة معينة
      }
    }
  } else {
    try {
      const supabase = createServiceClient();
      const { data: profData, error: profErr } = await supabase
        .from("profiles")
        .select("id, display_name, public_user_code, avatar_url, created_at")
        .order("created_at", { ascending: false, nullsFirst: false })
        .limit(200);
      if (profErr) throw profErr;

      const emailMap = new Map<string, string | null>();
      try {
        const { data: usersData } = await supabase.auth.admin.listUsers({ perPage: 1000 });
        for (const u of usersData?.users ?? []) emailMap.set(String(u.id), u.email ?? null);
      } catch {}

      const profRows = (profData ?? []) as SupabaseProfileRow[];
      const ids = profRows.map((p) => p.id);
      let ents: EntitlementRow[] = [];
      if (ids.length) {
        const { data: entData, error: entErr } = await supabase
          .from("entitlements")
          .select("user_id, kind, value, expires_at, metadata")
          .in("user_id", ids);
        if (entErr) throw entErr;
        ents = (entData ?? []) as EntitlementRow[];
      }

      const now = Date.now();
      const premiumSet = new Set<string>();
      const trialSet = new Set<string>();
      for (const e of ents) {
        if (e.kind !== "plan") continue;
        if (e.expires_at && new Date(e.expires_at).getTime() <= now) continue;
        if (e.value === "premium") premiumSet.add(String(e.user_id));
        if (e.value === "premium" && e.metadata?.source === "premium_trial_0_5") {
          trialSet.add(String(e.user_id));
        }
      }

      profiles = profRows.map((p) => ({
        id: String(p.id),
        display_name: p.display_name ?? null,
        email: emailMap.get(String(p.id)) ?? null,
        public_user_code: p.public_user_code ?? null,
        avatar_url: p.avatar_url ?? null,
        created_at: p.created_at ?? null,
        is_premium: premiumSet.has(String(p.id)),
        is_trial: trialSet.has(String(p.id)),
      }));

      const { data: opsData, error: opsErr } = await supabase
        .from("ai_operations")
        .select("user_id, status")
        .not("user_id", "is", null)
        .limit(100000);
      if (opsErr) throw opsErr;
      for (const r of (opsData ?? []) as AiOpRow[]) {
        const uid = String(r.user_id);
        if (!aiCounts[uid]) aiCounts[uid] = { total: 0, ok: 0, fail: 0 };
        aiCounts[uid].total++;
        if (r.status === "completed") aiCounts[uid].ok++;
        else aiCounts[uid].fail++;
      }

      try {
        const { data: filesData } = await supabase
          .from("files")
          .select("profile_id, file_size")
          .not("profile_id", "is", null)
          .limit(100000);
        for (const f of (filesData ?? []) as FileServiceRow[]) {
          const uid = String(f.profile_id);
          if (!fileStats[uid]) fileStats[uid] = { count: 0, bytes: 0 };
          fileStats[uid].count++;
          fileStats[uid].bytes += Number(f.file_size || 0);
        }
      } catch {}
    } catch (e: unknown) {
      dbError = errorMessage(e, "service client query failed");
    }
  }

  const rows: AnalyticsUserRow[] = profiles.map((p) => {
    const c = aiCounts[p.id] ?? { total: 0, ok: 0, fail: 0 };
    const f = fileStats[p.id] ?? { count: 0, bytes: 0 };
    return {
      id: p.id,
      name: p.display_name?.trim() || `مستخدم #${p.id.slice(0, 6)}`,
      email: p.email || "—",
      code: p.public_user_code || "—",
      avatarUrl: p.avatar_url ?? null,
      plan: p.is_premium ? (p.is_trial ? "تجربة" : "Premium") : "مجاني",
      aiTotal: c.total,
      aiOk: c.ok,
      aiFail: c.fail,
      filesCount: f.count,
      filesBytes: f.bytes,
      created: p.created_at ? new Date(p.created_at).toLocaleDateString("ar-EG") : "—",
      createdAtMs: p.created_at ? new Date(p.created_at).getTime() : 0,
    };
  });

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="تحليلات المستخدمين"
        subtitle="الترتيب الكامل حسب استخدام AI وحجم التخزين والملفات المرفوعة مع الصور الشخصية والرسوم البيانية."
        badge="users.read"
      />
      {dbError ? <AdminNotice tone="rose">خطأ في جلب البيانات: {dbError}</AdminNotice> : null}
      {!hasPg && !hasService ? <AdminNotice tone="amber">DATABASE_URL غير متاح — لا توجد بيانات.</AdminNotice> : null}
      <UserAnalyticsClient rows={rows} />
      <AdminNotice tone="default">
        <Link href="/admin/subscriptions?tab=users" className="underline hover:text-amber-300">
          العودة إلى إدارة المستخدمين
        </Link>
      </AdminNotice>
    </div>
  );
}
