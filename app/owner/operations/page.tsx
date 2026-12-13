import Link from "next/link";
import { ClipboardList, ScrollText } from "lucide-react";
import { AdminCard, AdminNotice, AdminPageHeader, AdminStatCard, AdminTableWrap } from "@/components/admin/ui";
import {
  getOwnerOperations,
  getOwnerReport,
  isReportPeriod,
  REPORT_PERIODS,
  type ReportPeriod,
} from "@/lib/owner/operations";

export const dynamic = "force-dynamic";

const fmtNum = (v: number | null) => (v === null ? "غير متاح" : v.toLocaleString("ar-EG"));
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("ar-EG", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * 🛠️ Owner Phase 4 — العمليات والتقارير:
 *   السجل الإداري المجمَّع (إحصائيات + توزيع + آخر العمليات) + التقرير الدوري.
 *   للسجل سطر بسطر فيه فلاتر كاملة → /admin/audit-log (نفس جدول admin_audit_log
 *   — هنا بنعرض التجميع اللي بيساعد المالك ياخد قرار، مش نكرر للصفحة).
 */
export default async function OwnerOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const sp = await searchParams;
  const period: ReportPeriod = isReportPeriod(sp.period) ? sp.period : "week";

  const [ops, report] = await Promise.all([getOwnerOperations(), getOwnerReport(period)]);
  const plansTotal = report.planGrants.reduce((a, b) => a + b.n, 0);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="العمليات والتقارير"
        subtitle="السجل الإداري المجمَّع + التقرير الدوري — نفس مصادر الحقيقة، بدون أرقام مُختلقة."
        badge="Owner only"
      />

      {/* ── التقرير الدوري ── */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2">
          <ClipboardList size={15} /> التقرير الدوري
        </h2>
        <div className="flex items-center gap-1.5 flex-wrap">
          {REPORT_PERIODS.map((p) => (
            <Link
              key={p.id}
              href={`/owner/operations?period=${p.id}`}
              className={`text-xs px-3 py-1.5 rounded-lg font-bold ${
                p.id === period
                  ? "bg-amber-500 text-amber-950"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {p.label}
            </Link>
          ))}
        </div>

        {report.error ? (
          <AdminNotice tone="rose" title="التقرير غير متاح">{report.error}</AdminNotice>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <AdminStatCard label="تسجيلات جديدة" value={fmtNum(report.signups)} />
              <AdminStatCard label="مستخدمون نشطون" value={fmtNum(report.activeUsers)} />
              <AdminStatCard label="عمليات AI" value={fmtNum(report.aiOps)} />
              <AdminStatCard label="عمليات AI فاشلة" value={fmtNum(report.aiFailed)} />
              <AdminStatCard label="كريدت ممنوح" value={fmtNum(report.creditsGranted)} />
              <AdminStatCard label="كريدت مستهلك" value={fmtNum(report.creditsSpent)} />
              <AdminStatCard label="خطط مُفعّلة" value={fmtNum(plansTotal)} />
              <AdminStatCard
                label="عمليات إدارية (نجاح/فشل)"
                value={
                  report.adminPass === null
                    ? "غير متاح"
                    : `${report.adminPass} / ${report.adminFail ?? "—"}`
                }
              />
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              <AdminCard title="الخطط المُفعّلة في الفترة" description="من entitlements (kind = plan) بتوقيت القاهرة.">
                {report.planGrants.length === 0 ? (
                  <p className="text-xs text-slate-400">مفيش خطط مُفعّلة في الفترة.</p>
                ) : (
                  <div className="flex items-center gap-2 flex-wrap">
                    {report.planGrants.map((g) => (
                      <span key={g.plan} className="text-xs bg-emerald-500/10 text-emerald-300 px-2.5 py-1 rounded-lg font-bold">
                        {g.plan}: {g.n.toLocaleString("ar-EG")}
                      </span>
                    ))}
                  </div>
                )}
              </AdminCard>

              <AdminCard title="أكثر الخصائص استخدامًا في الفترة" description="من ai_usage_events — أعلى 5.">
                {report.topFeatures.length === 0 ? (
                  <p className="text-xs text-slate-400">مفيش استخدام AI مسجّل في الفترة.</p>
                ) : (
                  <AdminTableWrap>
                    <thead>
                      <tr className="bg-slate-950/60 text-amber-300">
                        <th className="text-right px-3 py-2">الخاصية</th>
                        <th className="text-right px-3 py-2">عمليات</th>
                        <th className="text-right px-3 py-2">مستخدمون</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.topFeatures.map((f) => (
                        <tr key={f.feature} className="border-t border-slate-800">
                          <td className="p-2.5 text-xs font-bold text-slate-200">{f.feature}</td>
                          <td className="p-2.5 text-xs text-slate-400">{f.ops.toLocaleString("ar-EG")}</td>
                          <td className="p-2.5 text-xs text-slate-400">{f.users.toLocaleString("ar-EG")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </AdminTableWrap>
                )}
              </AdminCard>
            </div>
          </>
        )}
      </section>

      {/* ── السجل الإداري المجمَّع ── */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2">
          <ScrollText size={15} /> السجل الإداري — التجميع
          <Link href="/admin/audit-log" className="text-[11px] font-normal text-amber-300 hover:text-amber-200 underline">
            العرض سطر بسطر مع فلاتر كاملة ←
          </Link>
        </h2>

        {ops.error ? (
          <AdminNotice tone="rose" title="السجل غير متاح">{ops.error}</AdminNotice>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <AdminStatCard label="إجمالي العمليات المسجّلة" value={fmtNum(ops.totals.total)} />
              <AdminStatCard label="آخر 7 أيام" value={fmtNum(ops.totals.last7)} />
              <AdminStatCard label="فاشلة (FAIL)" value={fmtNum(ops.totals.fail)} />
              <AdminStatCard label="محجوبة (BLOCKED)" value={fmtNum(ops.totals.blocked)} />
              <AdminStatCard label="أسئلة المساعد الذكي" value={fmtNum(ops.totals.aiQuestions)} />
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              <AdminCard title="توزيع العمليات على الإجراءات" description="كل إجراء مُصدَّر من السجل — بالنجاح والفشل والحجب.">
                {ops.byAction.length === 0 ? (
                  <p className="text-xs text-slate-400">السجل فاضي — مفيش عمليات مسجّلة لحد الآن.</p>
                ) : (
                  <AdminTableWrap>
                    <thead>
                      <tr className="bg-slate-950/60 text-amber-300">
                        <th className="text-right px-3 py-2">الإجراء</th>
                        <th className="text-right px-3 py-2">نجاح</th>
                        <th className="text-right px-3 py-2">فشل</th>
                        <th className="text-right px-3 py-2">حجب</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ops.byAction.map((a) => (
                        <tr key={a.action} className="border-t border-slate-800">
                          <td className="p-2.5 font-mono text-[10px] text-amber-300" dir="ltr">{a.action}</td>
                          <td className="p-2.5 text-xs text-emerald-300">{a.pass.toLocaleString("ar-EG")}</td>
                          <td className={`p-2.5 text-xs ${a.fail > 0 ? "text-rose-300 font-bold" : "text-slate-500"}`}>
                            {a.fail.toLocaleString("ar-EG")}
                          </td>
                          <td className={`p-2.5 text-xs ${a.blocked > 0 ? "text-rose-400 font-bold" : "text-slate-500"}`}>
                            {a.blocked.toLocaleString("ar-EG")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </AdminTableWrap>
                )}
              </AdminCard>

              <AdminCard title="من امتى بيعمل إيه — أكثر المنفّذين" description="هوية المنفّذ بتسجل من الجلسة في recordAuditLog — مش من العميل.">
                {ops.byActor.length === 0 ? (
                  <p className="text-xs text-slate-400">مفيش منفّذين مسجّلين.</p>
                ) : (
                  <AdminTableWrap>
                    <thead>
                      <tr className="bg-slate-950/60 text-amber-300">
                        <th className="text-right px-3 py-2">المنفّذ</th>
                        <th className="text-right px-3 py-2">عمليات</th>
                        <th className="text-right px-3 py-2">آخر عملية</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ops.byActor.map((a) => (
                        <tr key={a.actor} className="border-t border-slate-800">
                          <td className="p-2.5 font-mono text-[10px] text-slate-300" dir="ltr">{a.actor}</td>
                          <td className="p-2.5 text-xs text-slate-300">{a.ops.toLocaleString("ar-EG")}</td>
                          <td className="p-2.5 text-[10px] text-slate-500">{fmtDateTime(a.lastAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </AdminTableWrap>
                )}
              </AdminCard>
            </div>

            <AdminCard title="آخر 15 عملية" description="أحدث الإدخالات في admin_audit_log.">
              {ops.recent.length === 0 ? (
                <AdminNotice tone="amber">السجل موجود لكن فاضي — مفيش عملية حساسة اتسجلت لحد الآن.</AdminNotice>
              ) : (
                <AdminTableWrap>
                  <thead>
                    <tr className="bg-slate-950/60 text-amber-300">
                      <th className="text-right px-3 py-2">المنفّذ</th>
                      <th className="text-right px-3 py-2">الإجراء</th>
                      <th className="text-right px-3 py-2">المورد</th>
                      <th className="text-right px-3 py-2">التاريخ</th>
                      <th className="text-right px-3 py-2">النتيجة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ops.recent.map((r) => (
                      <tr key={r.id} className="border-t border-slate-800 hover:bg-slate-800/30">
                        <td className="p-2.5 font-mono text-[10px] text-slate-400" dir="ltr">{r.actorEmail || "—"}</td>
                        <td className="p-2.5 font-mono text-[10px] font-bold text-amber-300" dir="ltr">{r.action}</td>
                        <td className="p-2.5 font-mono text-[10px] text-slate-500" dir="ltr">
                          {r.resourceType || "—"}{r.resourceId ? `:${r.resourceId.slice(0, 8)}` : ""}
                        </td>
                        <td className="p-2.5 text-[10px] text-slate-500">{fmtDateTime(r.createdAt)}</td>
                        <td className="p-2.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              r.result === "PASS"
                                ? "bg-emerald-500/10 text-emerald-300"
                                : r.result === "BLOCKED"
                                  ? "bg-rose-500/10 text-rose-300"
                                  : "bg-amber-500/10 text-amber-300"
                            }`}
                          >
                            {r.result}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </AdminTableWrap>
              )}
            </AdminCard>

            <AdminNotice tone="default">
              كل عملية إدارية (خطط، كريدت، هدايا، حظر، أسئلة المساعد) بتتسجل من السيرفر عبر{" "}
              <code>recordAuditLog</code> بالفاعل المحلول من الجلسة — مفيش كتابة من المتصفح في السجل.
            </AdminNotice>
          </>
        )}
      </section>
    </div>
  );
}
