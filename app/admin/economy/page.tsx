import { requireAdminPermission } from "@/lib/admin/auth-check";
import { getEconomyBalancing } from "@/lib/admin/economy-balancing";
import { isPgConfigured } from "@/lib/admin/pg";
import { AdminCard, AdminNotice, AdminPageHeader, AdminStatCard } from "@/components/admin/ui";
import { EconomyBalancingClient } from "./EconomyBalancingClient";

/**
 * 🎛️ Economy Balancing (D-M-06) — تعديل المكافآت والأسعار من الجداول
 * بدون كود، مع Audit Log على كل تغيير. Owner فقط (rewards.manage).
 */
export default async function AdminEconomyPage() {
  await requireAdminPermission("rewards.manage");

  if (!isPgConfigured()) {
    return (
      <div className="space-y-6">
        <AdminPageHeader title="Economy Balancing" subtitle="تعديل اقتصاد العملات من الجداول" badge="rewards.manage = Owner" permissionKey="rewards.manage" />
        <AdminNotice tone="rose">DATABASE_URL غير متاح — غير قابل للتحقق من هنا.</AdminNotice>
      </div>
    );
  }

  const { data, error } = await getEconomyBalancing();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Economy Balancing"
        subtitle="تعديل المكافآت والأسعار ومحوّل العملات من الجداول — بدون نشر، وكل تغيير بيتسجّل في Audit Log (D-M-06)."
        badge="rewards.manage = Owner"
        permissionKey="rewards.manage"
      />

      {error ? <AdminNotice tone="rose">خطأ قراءة: {error}</AdminNotice> : null}
      {!data ? (
        <AdminNotice tone="rose">لا توجد بيانات.</AdminNotice>
      ) : (
        <>
          <AdminCard title="نظرة عامة على الإصدار" description="من أين بتيجي الكوينز؟ (ضد التضخم — التصميم §10)" tone="emerald">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {data.byClass.map((c) => (
                <AdminStatCard key={c.source_class} label={`إصدار (${c.source_class})`} value={`${c.total} 🪙`} />
              ))}
              <AdminStatCard label="متوسط رصيد الطالب" value={`${data.avgBalance} 🪙`} />
              <AdminStatCard label="يكسبون" value={data.earnUsers} hint="عندهم حركة earn" />
              <AdminStatCard label="ينفقون" value={data.spendUsers} hint="عندهم حركة spend" />
            </div>
            {data.topBalances.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-bold text-amber-300 mb-2">أعلى الأرصدة (مراقبة أرصدة غير طبيعية)</p>
                <div className="space-y-1">
                  {data.topBalances.map((t) => (
                    <div key={t.user_id} className="flex justify-between text-[11px] text-slate-300 font-mono">
                      <span dir="ltr">{t.user_id.slice(0, 8)}…</span>
                      <span className="text-amber-300">{t.balance} 🪙</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </AdminCard>

          {/* 💳 تحليلات الكريدت — استهلاك مقابل منح */}
          {data.analytics && (
            <AdminCard title="تحليلات الكريدت" description="الاستهلاك مقابل المنح — من ai_credit_ledger" tone="blue">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <AdminStatCard label="استهلاك اليوم 💸" value={`${data.analytics.todaySpent} 💎`} />
                <AdminStatCard label="منح اليوم 🎁" value={`${data.analytics.todayGranted} 💎`} />
                <AdminStatCard label="رصيد صفر أو أقل" value={data.analytics.zeroBalanceUsers} hint="مرشحين للشحن" />
                <AdminStatCard label="رصيد 1-10" value={data.analytics.lowBalanceUsers} hint="قريبين من النفاد" />
              </div>
              <div className="mt-4 space-y-1">
                {data.analytics.daily.map((d) => {
                  const max = Math.max(Number(d.spent), Number(d.granted), 1);
                  return (
                    <div key={d.day} className="flex items-center gap-2 text-[11px]">
                      <span className="font-mono text-slate-400 w-12">{d.day}</span>
                      <div className="flex-1 flex gap-1">
                        <div className="bg-rose-500/60 h-2.5 rounded" style={{ width: `${(Number(d.spent) / max) * 70}%` }} title={`مستهلك ${d.spent}`} />
                        <div className="bg-emerald-500/60 h-2.5 rounded" style={{ width: `${(Number(d.granted) / max) * 70}%` }} title={`ممنوح ${d.granted}`} />
                      </div>
                      <span className="text-slate-300 font-mono">-{d.spent} / +{d.granted}</span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-500 mt-2">أحمر = استهلاك · أخضر = منح (آخر 14 يوم)</p>
            </AdminCard>
          )}

          <EconomyBalancingClient
            rules={data.rules}
            exchange={data.exchange}
            coinPacks={data.coinPacks}
            creditPacks={data.creditPacks}
            coupons={data.coupons}
            bundles={data.bundles}
          />
        </>
      )}
    </div>
  );
}
