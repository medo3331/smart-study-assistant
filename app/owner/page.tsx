import Link from "next/link";
import { Activity, ArrowUpRight, BellRing, ShieldAlert, Info, UserPlus, Users } from "lucide-react";
import { AdminCard, AdminNotice, AdminPageHeader, AdminStatCard, AdminTableWrap } from "@/components/admin/ui";
import { getOwnerOverview } from "@/lib/owner/overview";
import { getOwnerAnalytics } from "@/lib/owner/analytics";
import { getOwnerAlerts, type OwnerAlert } from "@/lib/owner/operations";

const ALERT_STYLES: Record<OwnerAlert["severity"], { box: string; title: string; label: string }> = {
  critical: { box: "border-rose-500/40 bg-rose-500/5", title: "text-rose-300", label: "حرج" },
  warning: { box: "border-amber-500/40 bg-amber-500/5", title: "text-amber-300", label: "تحذير" },
  info: { box: "border-sky-500/30 bg-sky-500/5", title: "text-sky-300", label: "للمتابعة" },
};

function AlertCard({ alert }: { alert: OwnerAlert }) {
  const s = ALERT_STYLES[alert.severity];
  const Icon = alert.severity === "info" ? Info : ShieldAlert;
  const body = (
    <div className={`flex items-start gap-2.5 border rounded-xl px-3.5 py-2.5 ${s.box}`}>
      <Icon size={16} className={`${s.title} shrink-0 mt-0.5`} />
      <div className="min-w-0">
        <p className={`text-xs font-bold ${s.title}`}>
          {alert.title}
          <span className="ms-2 text-[9px] font-normal bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded align-middle">
            {s.label}
          </span>
        </p>
        <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{alert.detail}</p>
      </div>
      {alert.href ? <ArrowUpRight size={14} className="text-slate-500 shrink-0 ms-auto mt-0.5" /> : null}
    </div>
  );
  return alert.href ? (
    <Link href={alert.href} className="block hover:opacity-90 transition-opacity">
      {body}
    </Link>
  ) : (
    body
  );
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" }) : "—";

/**
 * 👑 Owner Overview — تجميع أرقام المنصة من مصادر موجودة (Phase 0 Audit).
 * ملحوظة مصدر صريحة: "النشطون" هنا نشط AI (ai_usage_events) — login tracking
 * لسه في Phase 2، والأرقام مش بتُختلق لو مصدرها مش موجود.
 */
export default async function OwnerOverviewPage() {
  const ov = await getOwnerOverview();
  const an = await getOwnerAnalytics(30);
  const alerts = await getOwnerAlerts();
  const p = ov.platform;
  const maxDaily = Math.max(1, ...an.dailyActive.map((d) => d.users));

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="النظرة العامة"
        subtitle="حالة المنصة والمستخدمين والاستخدام — مجمّعة من مصادر الحقيقة الموجودة."
        badge="Owner only"
      />

      {!ov.pgReady ? (
        <AdminNotice tone="amber" title="DATABASE_URL غير متاح">
          أرقام قاعدة البيانات غير قابلة للعرض من هذه البيئة — بدل الأرقام المُختلقة تظهر &quot;غير متاح&quot;.
        </AdminNotice>
      ) : null}
      {ov.platformError ? <AdminNotice tone="rose" title="تعذر جلب إحصائيات الاشتراكات">{ov.platformError}</AdminNotice> : null}

      {/* التنبيهات — محسوبة من البيانات الموجودة فقط (Phase 4) */}
      {alerts.alerts.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2">
            <BellRing size={15} /> التنبيهات
            <span className="text-[10px] font-normal text-slate-500">اللي بيقدر يتحسب بس — مفيش تنبيه بيتختلق</span>
          </h2>
          <div className="grid gap-2.5">
            {alerts.alerts.map((al) => (
              <AlertCard key={al.id} alert={al} />
            ))}
          </div>
        </section>
      ) : ov.pgReady ? (
        <AdminNotice tone="default" title="مفيش تنبيهات نشطة">
          كل المؤشرات المُتاحة تحت السيُوف — أو البيانات لسه مش كفاية لحساب تنبيه.
        </AdminNotice>
      ) : null}

      {/* المستخدمون */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2"><Users size={15} /> المستخدمون</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <AdminStatCard label="إجمالي الحسابات" value={p?.totalUsers ?? "غير متاح"} />
          <AdminStatCard label="مشتركو Pro/Ultra" value={p ? p.activationsByPlan.reduce((a, b) => a + b.users, 0) : "غير متاح"} />
          <AdminStatCard label="حسابات محظورة" value={ov.bannedUsers ?? "غير متاح"} />
          <AdminStatCard label="تسجيلات آخر 7 أيام" value={ov.signups7d ?? "غير متاح"} />
          <AdminStatCard label="تسجيلات آخر 30 يوم" value={ov.signups30d ?? "غير متاح"} />
          <AdminStatCard label="كريدت في التداول" value={ov.creditsCirculation ?? "غير متاح"} />
        </div>
      </section>

      {/* النشاط والاحتفاظ */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2">
          <Activity size={15} /> النشاط والاحتفاظ
          <span className="text-[10px] font-normal text-slate-500">
            النشاط = نبضات حضور + استخدام AI{an.trackingDays !== null ? ` · تتبع النبضات منذ ${an.trackingDays} يوم` : ""}
          </span>
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <AdminStatCard label="نشط النهارده (DAU)" value={an.dau ?? "غير متاح"} />
          <AdminStatCard label="نشط آخر 7 أيام (WAU)" value={an.wau ?? "غير متاح"} />
          <AdminStatCard label="نشط آخر 30 يوم (MAU)" value={an.mau ?? "غير متاح"} />
          <AdminStatCard label="الالتصاق (MAU ÷ الإجمالي)" value={an.stickiness !== null ? `${an.stickiness}%` : "غير متاح"} />
        </div>
      </section>

      {an.error ? <AdminNotice tone="rose" title="تحليلات النشاط">{an.error}</AdminNotice> : null}

      {/* رسم النشاط اليومي — 30 يوم */}
      <AdminCard title="المستخدمون النشطون يوميًا — آخر 30 يوم" description="كل عمود = عدد المستخدمين اللي عندهم نشاط موثّق في اليوم ده (توقيت القاهرة).">
        {an.dailyActive.length === 0 ? (
          <p className="text-xs text-slate-400">مفيش بيانات نشاط في الفترة بعد.</p>
        ) : (
          <div className="flex items-end gap-1 h-28" dir="ltr">
            {an.dailyActive.map((d) => (
              <div key={d.day} className="flex-1 flex flex-col items-center justify-end min-w-0 group relative">
                <span className="absolute -top-5 hidden group-hover:block text-[9px] bg-slate-800 text-slate-200 px-1 rounded whitespace-nowrap z-10">
                  {d.day.slice(5)}: {d.users}
                </span>
                <div
                  className="w-full bg-amber-500/60 hover:bg-amber-400 rounded-t"
                  style={{ height: `${Math.max(4, (d.users / maxDaily) * 96)}px` }}
                  title={`${d.day}: ${d.users}`}
                />
              </div>
            ))}
          </div>
        )}
      </AdminCard>

      {/* رجوع وغياب */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <AdminCard title={`سجلكوا ومستخدموش (${an.retention.registeredUnusedTotal ?? 0})`} description="حسابات قبلها 7+ أيام ومفيش أي نشاط مسجّل ليها.">
          {an.retention.registeredUnused.length === 0 ? (
            <p className="text-xs text-slate-400">مفيش — كويس.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {an.retention.registeredUnused.map((u) => (
                <li key={u.id}>
                  <Link href={`/owner/students/${u.id}`} className="text-slate-200 hover:text-amber-300 block truncate">
                    {u.display_name || u.email || u.id.slice(0, 8)}
                    <span className="text-slate-500 text-[10px]"> · قبل {u.days_since_signup} يوم</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>

        <AdminCard title={`غايبين (${an.retention.goneTotal ?? 0})`} description="كانوا نشطين ووقفوا — آخر نشاط من 7 لـ45 يوم. حملة رجوع مرشّحة.">
          {an.retention.gone.length === 0 ? (
            <p className="text-xs text-slate-400">مفيش غياب في النطاق ده.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {an.retention.gone.map((u) => (
                <li key={u.id}>
                  <Link href={`/owner/students/${u.id}`} className="text-slate-200 hover:text-amber-300 block truncate">
                    {u.display_name || u.email || u.id.slice(0, 8)}
                    <span className="text-rose-400 text-[10px]"> · غائب {u.days_inactive} يوم</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>

        <AdminCard title={`رجعوا بعد غياب (${an.retention.returnedTotal ?? 0})`} description="نشطين آخر 7 أيام بعد غياب 7–30 يوم — قيم الحفاظ عليهم.">
          {an.retention.returned.length === 0 ? (
            <p className="text-xs text-slate-400">مفيش رجوع مسجّل بعد.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {an.retention.returned.map((u) => (
                <li key={u.id}>
                  <Link href={`/owner/students/${u.id}`} className="text-slate-200 hover:text-amber-300 block truncate">
                    {u.display_name || u.email || u.id.slice(0, 8)}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>
      </div>

      {/* النشاط (AI) */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2">
          <Activity size={15} /> النشاط
          <span className="text-[10px] font-normal text-slate-500">نشط AI فقط — تتبع الدخول الكامل في Phase 2</span>
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <AdminStatCard label="عمليات AI — 24 ساعة" value={ov.aiOps24h ?? "غير متاح"} />
          <AdminStatCard label="عمليات AI — 7 أيام" value={ov.aiOps7d ?? "غير متاح"} />
          <AdminStatCard label="عمليات AI — 30 يوم" value={ov.aiOps30d ?? "غير متاح"} />
          <AdminStatCard label="مستخدمو AI — 24 ساعة" value={ov.aiUsers24h ?? "غير متاح"} />
          <AdminStatCard label="مستخدمو AI — 7 أيام" value={ov.aiUsers7d ?? "غير متاح"} />
          <AdminStatCard label="عمليات فاشلة — 7 أيام" value={ov.aiFailed7d ?? "غير متاح"} />
        </div>
      </section>

      {/* أكثر Features استخدامًا (30 يوم) */}
      <AdminCard title="أكثر الخصائص استخدامًا — آخر 30 يوم (ai_usage_events)" tone="default">
        {ov.topFeatures.length === 0 ? (
          <p className="text-xs text-slate-400">غير متاح — مفيش أحداث استخدام في الفترة.</p>
        ) : (
          <AdminTableWrap>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-500 border-b border-slate-800">
                  <th className="text-right py-2 px-2 font-medium">الخاصية</th>
                  <th className="text-right py-2 px-2 font-medium">العمليات</th>
                  <th className="text-right py-2 px-2 font-medium">المستخدمون</th>
                  <th className="text-right py-2 px-2 font-medium">الفاشلة</th>
                </tr>
              </thead>
              <tbody>
                {ov.topFeatures.map((f) => (
                  <tr key={f.feature} className="border-b border-slate-900 last:border-0">
                    <td className="py-2 px-2 text-slate-200" dir="ltr">{f.feature}</td>
                    <td className="py-2 px-2 text-slate-300">{f.ops}</td>
                    <td className="py-2 px-2 text-slate-300">{f.users}</td>
                    <td className={`py-2 px-2 ${f.failed > 0 ? "text-rose-400" : "text-slate-400"}`}>{f.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminTableWrap>
        )}
      </AdminCard>

      {/* الاشتراكات حسب الخطة + آخر التسجيلات */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AdminCard title="الاشتراكات النشطة حسب الخطة" tone="default">
          {!p || p.activationsByPlan.length === 0 ? (
            <p className="text-xs text-slate-400">غير متاح — مفيش اشتراكات نشطة.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {p.activationsByPlan.map((a) => (
                <li key={a.plan_key} className="flex items-center justify-between border-b border-slate-900 last:border-0 pb-2 last:pb-0">
                  <span className="text-slate-300" dir="ltr">{a.plan_key}</span>
                  <span className="text-amber-300 font-bold">{a.users}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] text-slate-500">
            التجارب المجانية النشطة: {p?.trials ?? "غير متاح"} · خطط Premium (entitlements): {p?.premium ?? "غير متاح"}
          </p>
        </AdminCard>

        <AdminCard title="آخر التسجيلات" tone="default">
          <ul className="space-y-2 text-xs">
            <li className="flex items-center justify-between text-slate-500 border-b border-slate-900 pb-2">
              <span>الطالب</span><span>التسجيل</span>
            </li>
            {(p?.recent ?? []).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 border-b border-slate-900 last:border-0 pb-2 last:pb-0">
                <Link href={`/owner/students/${r.id}`} className="flex items-center gap-1 text-slate-200 hover:text-amber-300 min-w-0">
                  <UserPlus size={12} className="shrink-0 text-slate-500" />
                  <span className="truncate">{r.display_name || r.email || r.id.slice(0, 8)}</span>
                </Link>
                <span className="text-slate-400 shrink-0">{fmtDate(r.created_at)}</span>
              </li>
            ))}
          </ul>
          <Link href="/owner/students" className="mt-3 inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200">
            كل الطلاب <ArrowUpRight size={12} />
          </Link>
        </AdminCard>
      </div>
    </div>
  );
}
