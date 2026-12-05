// ============================================================
// EPIC-2 / Rewards — Winners Read + Rewards History
// ============================================================

"use server";

import { createServiceClient } from "@/lib/supabase/admin";
import { requireAdminPermission } from "@/lib/admin/auth-check";

/** صف من جدول rewards_issued كما يُقرأ هنا. */
type RewardsIssuedRow = {
  id: string;
  recipient_user_id: string;
  reward_type: string;
  reward_value: number;
  duration_days: number | null;
  note: string | null;
  created_at: string;
};

/** صف من جدول profiles كما يُقرأ هنا. */
type ProfileRow = {
  id: string;
  email: string | null;
  display_name: string | null;
};

export interface RewardHistoryRow {
  id: string;
  recipient_user_id: string;
  recipient_email: string | null;
  recipient_display_name: string | null;
  reward_type: string;
  reward_value: number;
  duration_days: number | null;
  issued_by_email: string | null;
  note: string | null;
  created_at: string;
}

export async function getRewardsHistory(limitRaw = 20): Promise<RewardHistoryRow[]> {
  // Phase 4.8 (RBAC review): الحماية جوه الفعل نفسه — server actions
  // قابلة للاستدعاء بالـaction ID من أي عميل، فمفيش فايدة من فحص الصفحة فقط.
  await requireAdminPermission("rewards.manage");
  const limit = Math.min(Math.max(Math.floor(Number(limitRaw) || 20), 1), 100);
  const supabase = createServiceClient();
  try {
    const { data } = await supabase
      .from("rewards_issued")
      .select(`
        id,
        recipient_user_id,
        reward_type,
        reward_value,
        duration_days,
        note,
        created_at,
        issued_by
      `)
      .order("created_at", { ascending: false })
      .limit(limit);

    const rows = (data ?? null) as RewardsIssuedRow[] | null;
    if (!rows) return [];

    // Enrich recipient info from profiles
    const userIds = [...new Set(rows.map((r) => r.recipient_user_id).filter(Boolean))] as string[];
    const { data: profilesData } = await supabase.from("profiles").select("id, email, display_name").in("id", userIds.slice(0, 50));
    const profiles = (profilesData ?? null) as ProfileRow[] | null;
    const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

    // Enrich issuer email from site_admins / auth (simplified: just show user id if no profile match)
    const result: RewardHistoryRow[] = rows.map((r) => ({
      id: r.id,
      recipient_user_id: r.recipient_user_id,
      recipient_email: profileMap.get(r.recipient_user_id)?.email || null,
      recipient_display_name: profileMap.get(r.recipient_user_id)?.display_name || null,
      reward_type: r.reward_type,
      reward_value: r.reward_value,
      duration_days: r.duration_days,
      issued_by_email: null, // Could be enriched from auth.users if needed; kept simple
      note: r.note,
      created_at: r.created_at,
    }));
    return result;
  } catch (e) {
    console.error(
      "[rewards-winners] DB unavailable:",
      (e instanceof Error ? e.message : (e as { message?: string } | null | undefined)?.message) || e
    );
    return [];
  }
}
