// ===========================================================================
// MAGICLY — C30 — الملخص الأسبوعي (Web Push)
// ---------------------------------------------------------------------------
// GET /api/cron/weekly-digest — تاب Vercel (الجمعة 18:00 بتوقيت القاهرة).
// لكل مستخدم نشط آخر 30 يوم: رسايل غير مقروءة + تنبيهات غير مقروءة + سلسلته
// → Push واحد «📊 ملخصك الأسبوعي». فشل مغلق بـ CRON_SECRET، idempotent tag.
// ===========================================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { sendWebPushToUser } from "@/lib/messaging/push";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE_SIZE = 500;
const MAX_PAGES = 10; // سقف 5000 مستخدم لكل تشغيل

function isAuthorizedCronRequest(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret) return false; // فشل مغلق
  return authHeader === `Bearer ${secret}`;
}

type DigestResult = {
  status: "success" | "partial" | "skipped" | "error";
  scanned: number;
  notified: number;
  failed: number;
  reason?: string;
  error?: string;
};

export async function GET(req: NextRequest) {
  const result: DigestResult = { status: "success", scanned: 0, notified: 0, failed: 0 };

  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const service = createServiceClient();
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();

    let page = 0;
    let cursor: string | undefined;
    while (page < MAX_PAGES) {
      // C31-fix: last_active_at على social_profiles (مش profiles) — بنصفحه هنا
      // ثم نجيب بيانات السلسلة من profiles بالمعرّفات.
      let socialQuery = service
        .from("social_profiles")
        .select("user_id")
        .gte("last_active_at", since)
        .order("user_id")
        .limit(PAGE_SIZE);
      if (cursor) socialQuery = socialQuery.gt("user_id", cursor);
      const { data: socials, error } = await socialQuery;
      if (error) throw error;
      const rows = (socials ?? []) as { user_id: string }[];
      if (rows.length === 0) break;
      result.scanned += rows.length;
      cursor = rows[rows.length - 1].user_id;
      page += 1;

      const ids = rows.map((r) => r.user_id);
      const { data: profs } = await service
        .from("profiles")
        .select("id, streak")
        .in("id", ids);
      const streakById = new Map(((profs ?? []) as { id: string; streak: number | null }[]).map((p) => [p.id, p.streak]));

      // عدّادات غير المقروء لكل المستخدمين في الصفحة (استعلام واحد لكل نوع)
      const [notifRes, msgRes] = await Promise.all([
        service.from("notifications").select("recipient_id").in("recipient_id", ids).is("read_at", null),
        service.from("conversation_participants").select("participant_id, conversation_id, last_read_at").in("participant_id", ids),
      ]);
      const notifCounts = new Map<string, number>();
      for (const n of (notifRes.data ?? []) as { recipient_id: string }[]) {
        notifCounts.set(n.recipient_id, (notifCounts.get(n.recipient_id) ?? 0) + 1);
      }
      // الرسايل غير المقروءة: آخر رسالة في محادثاته بعد last_read_at
      const convIds = [...new Set(((msgRes.data ?? []) as { conversation_id: string }[]).map((m) => m.conversation_id))];
      const unreadMsgs = new Map<string, number>();
      if (convIds.length > 0) {
        const { data: recentMsgs } = await service
          .from("messages")
          .select("conversation_id, sender_id, created_at")
          .in("conversation_id", convIds.slice(0, 500))
          .gt("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
          .order("created_at", { ascending: false })
          .limit(2000);
        const lastRead = new Map<string, string>();
        for (const p of (msgRes.data ?? []) as { participant_id: string; conversation_id: string; last_read_at: string | null }[]) {
          if (p.last_read_at) lastRead.set(`${p.participant_id}:${p.conversation_id}`, p.last_read_at);
        }
        for (const m of (recentMsgs ?? []) as { conversation_id: string; sender_id: string; created_at: string }[]) {
          for (const pid of ids) {
            if (m.sender_id === pid) continue;
            const lr = lastRead.get(`${pid}:${m.conversation_id}`);
            if (!lr || new Date(lr) < new Date(m.created_at)) {
              unreadMsgs.set(pid, (unreadMsgs.get(pid) ?? 0) + 1);
            }
          }
        }
      }

      for (const p of rows) {
        const uid = p.user_id;
        const notifs = notifCounts.get(uid) ?? 0;
        const msgs = Math.min(unreadMsgs.get(uid) ?? 0, 99);
        if (notifs === 0 && msgs === 0) continue;
        const streak = streakById.get(uid) ?? 0;
        const parts: string[] = [];
        if (msgs > 0) parts.push(`💬 ${msgs} رسالة غير مقروءة`);
        if (notifs > 0) parts.push(`🔔 ${notifs} تنبيه`);
        if (streak > 0) parts.push(`🔥 سلسلتك ${streak} يوم`);
        try {
          await sendWebPushToUser(uid, {
            title: "📊 ملخصك الأسبوعي — Magicly",
            body: parts.join(" • ") + " — افتح وشوف اللي فاتك!",
            url: "/dashboard",
            tag: "weekly-digest",
          });
          result.notified += 1;
        } catch {
          result.failed += 1;
        }
      }
    }

    if (result.failed > 0) result.status = "partial";
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    result.status = "error";
    result.error = e instanceof Error ? e.message : String(e);
    console.error("[cron/weekly-digest]", result.error);
    return NextResponse.json({ success: false, ...result }, { status: 500 });
  }
}
