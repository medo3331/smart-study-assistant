import Link from "next/link";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { getPlatformOverview } from "@/lib/admin/overview";
import { isPgConfigured, pgQuery } from "@/lib/admin/pg";
import { AdminCard, AdminNotice, AdminPageHeader, AdminStatCard } from "@/components/admin/ui";

/* ⚡ الأداء: recharts + تبعياتها (~360KB غير مضغوط) بتتحمّل كـ chunk منفصلة
   بعد ما جدول الأرقام يظهر، مش مع أول بايت للصفحة. الغلاف ده Client Component
   لأن `ssr: false` مش مسموح في مكوّن سيرفر. */
import AnalyticsCharts from "./AnalyticsChartsLazy";

export default async function AdminAnalyticsPage() {
  await requireAdminPermission("users.read");
  const overview = await getPlatformOverview();
  const ov = overview.data;
  const pgReady = isPgConfigured();

  let activeSubs = 0;
  let revokedSubs = 0;
  let inboxCount = 0;
  let emailSent = 0;
  let aiTotal = 0;
  let ai24h = 0;
  type UserRow = { id: string; email: string | null; display_name: string | null; created_at: string | null; files_count: string; ai_count: string; last_ai: string | null; is_premium: boolean };
  let users: UserRow[] = [];
  let daily: { day: string; count: number }[] = [];
  let plans: { name: string; value: number }[] = [];
  type GrowthFunnelRow = { event: string; d1: string; d7: string; d30: string; total: string; users: string };
  let funnel: GrowthFunnelRow[] = [];
  if (pgReady) {
    try {
      const [a, r, i, e, t, h] = await Promise.all([
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.subscription_activations WHERE revoked_at IS NULL`),
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.subscription_activations WHERE revoked_at IS NOT NULL`),
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.user_inbox`),
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.email_deliveries WHERE status='sent'`),
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.ai_credit_ledger WHERE reason='ai_reserve'`),
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.ai_credit_ledger WHERE reason='ai_reserve' AND created_at >= now() - interval '24 hours'`),
      ]);
      activeSubs = parseInt(a[0]?.c || "0", 10);
      revokedSubs = parseInt(r[0]?.c || "0", 10);
      inboxCount = parseInt(i[0]?.c || "0", 10);
      emailSent = parseInt(e[0]?.c || "0", 10);
      aiTotal = parseInt(t[0]?.c || "0", 10);
      ai24h = parseInt(h[0]?.c || "0", 10);
    } catch {}
    try {
      users = await pgQuery<UserRow>(`
        SELECT p.id::text AS id,
               p.email,
               p.display_name,
               p.created_at::text AS created_at,
               COALESCE((SELECT count(*) FROM public.files f WHERE f.user_id = p.id),0)::text AS files_count,
               COALESCE((SELECT count(*) FROM public.ai_credit_ledger l WHERE l.user_id = p.id AND l.reason='ai_reserve'),0)::text AS ai_count,
               (SELECT max(l.created_at)::text FROM public.ai_credit_ledger l WHERE l.user_id = p.id) AS last_ai,
               EXISTS (SELECT 1 FROM public.entitlements e WHERE e.user_id=p.id AND e.kind='plan' AND e.value='premium' AND (e.expires_at IS NULL OR e.expires_at > now())) AS is_premium
        FROM public.profiles p
        ORDER BY p.created_at DESC NULLS LAST
        LIMIT 200
      `);
    } catch {}
    try {
      const d = await pgQuery<{ day: string; count: string }>(`
        SELECT date_trunc('day', created_at)::date::text AS day, count(*)::text AS count
        FROM public.ai_credit_ledger
        WHERE reason='ai_reserve' AND created_at >= now() - interval '7 days'
        GROUP BY 1 ORDER BY 1
      `);
      daily = d.map((r) => ({ day: r.day, count: parseInt(r.count, 10) }));
    } catch {}
    try {
      const p = await pgQuery<{ plan_key: string; users: string }>(`
        SELECT plan_key, count(distinct user_id)::text AS users
        FROM public.subscription_activations
        WHERE revoked_at IS NULL GROUP BY plan_key
      `);
      plans = p.map((r) => ({ name: r.plan_key, value: parseInt(r.users, 10) }));
    } catch {}
    try {
      // 📊 قمع النمو — أحداث first-party من growth_events (لاندنج → تسجيل → استخدام → مشاركة).
      funnel = await pgQuery<GrowthFunnelRow>(`
        SELECT event,
               count(*) FILTER (WHERE created_at >= now() - interval '1 day')::text AS d1,
               count(*) FILTER (WHERE created_at >= now() - interval '7 days')::text AS d7,
               count(*) FILTER (WHERE created_at >= now() - interval '30 days')::text AS d30,
               count(*)::text AS total,
               count(DISTINCT user_id)::text AS users
        FROM public.growth_events
        GROUP BY event
        ORDER BY count(*) DESC
      `);
    } catch {}
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title="التحليلات والمراقبة" subtitle="نظرة شاملة على المنصة (بيانات حقيقية)" badge="analytics" permissionKey="users.read" />
      {!pgReady ? <AdminNotice tone="amber">DATABASE_URL غير متاح — الأرقام من Postgres ستظهر N/A.</AdminNotice> : null}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <AdminStatCard label="إجمالي المستخدمين" value={pgReady ? (ov?.totalUsers ?? 0) : "N/A"} hint="profiles" tone="blue" />
        <AdminStatCard label="مشتركو Premium" value={pgReady ? (ov?.premium ?? 0) : "N/A"} hint="entitlements" tone="purple" />
        <AdminStatCard label="اشتراكات فعالة" value={pgReady ? activeSubs : "N/A"} hint="subscription_activations (غير ملغاة)" tone="emerald" />
        <AdminStatCard label="اشتراكات ملغاة" value={pgReady ? revokedSubs : "N/A"} hint="subscription_activations.revoked_at" tone="rose" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <AdminStatCard label="رسائل AI (24h)" value={ov?.messagesToday ?? "N/A"} hint="ai_credit_ledger" tone="emerald" />
        <AdminStatCard label="AI requests (total)" value={pgReady ? aiTotal : "N/A"} hint="ai_credit_ledger reason=ai_reserve" tone="blue" />
        <AdminStatCard label="AI requests (24h)" value={pgReady ? ai24h : "N/A"} hint="آخر 24 ساعة" tone="blue" />
        <AdminStatCard label="رسائل Inbox" value={pgReady ? inboxCount : "N/A"} hint="user_inbox" tone="amber" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <AdminStatCard label="إيميلات مرسلة" value={pgReady ? emailSent : "N/A"} hint="email_deliveries status=sent" tone="emerald" />
        <AdminStatCard label="ملفات (7d)" value={ov?.filesWeek ?? "N/A"} hint="files" tone="purple" />
      </div>
      <AdminCard title="روابط سريعة" tone="default">
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/admin/subscriptions?tab=users" className="underline">المستخدمين</Link>
          <Link href="/admin/subscriptions" className="underline">الاشتراكات</Link>
          <Link href="/admin/communications?tab=messaging" className="underline">الرسائل</Link>
          <Link href="/inbox" className="underline">صندوق المستخدم</Link>
        </div>
      </AdminCard>
      <AnalyticsCharts daily={daily} plans={plans} />
      <AdminCard title="قمع النمو — growth_events (لاندنج → تسجيل → استخدام → مشاركة)" tone="default">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-right">
                <th className="p-2">الحدث</th>
                <th className="p-2">24 ساعة</th>
                <th className="p-2">7 أيام</th>
                <th className="p-2">30 يوم</th>
                <th className="p-2">الإجمالي</th>
                <th className="p-2">مستخدمون مميزون</th>
              </tr>
            </thead>
            <tbody>
              {funnel.length === 0 && (
                <tr><td className="p-2 text-slate-400" colSpan={6}>مفيش أحداث متسجّلة بعد — أو جدول growth_events غير موجود.</td></tr>
              )}
              {funnel.map((f) => (
                <tr key={f.event} className="border-t border-slate-800">
                  <td className="p-2 font-mono">{f.event}</td>
                  <td className="p-2">{f.d1}</td>
                  <td className="p-2">{f.d7}</td>
                  <td className="p-2">{f.d30}</td>
                  <td className="p-2">{f.total}</td>
                  <td className="p-2">{f.users}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminCard>
      <AdminCard title="مستخدمون وحركتهم (آخر 200)" tone="default">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-right">
                <th className="p-2">المستخدم</th>
                <th className="p-2">الباقة</th>
                <th className="p-2">ملفات</th>
                <th className="p-2">AI</th>
                <th className="p-2">آخر AI</th>
                <th className="p-2">انضم</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-t border-slate-800">
                  <td className="p-2">
                    <div className="font-medium">{u.display_name || "—"}</div>
                    <div className="text-xs text-slate-400">{u.email || u.id}</div>
                  </td>
                  <td className="p-2">{u.is_premium ? "Premium" : "Free"}</td>
                  <td className="p-2">{u.files_count}</td>
                  <td className="p-2">{u.ai_count}</td>
                  <td className="p-2">{u.last_ai ? new Date(u.last_ai).toLocaleString() : "—"}</td>
                  <td className="p-2">{u.created_at ? new Date(u.created_at).toLocaleDateString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminCard>
      <AdminNotice tone="default">
        تكلفة Tokens/مزودي AI (provider cost) unavailable — لا توجد بيانات تكلفة في الـschema. مراقبة الأعطال (API errors) unavailable — لا جدول errors في الـschema (يمكن إضافته لاحقًا).
      </AdminNotice>
    </div>
  );
}
