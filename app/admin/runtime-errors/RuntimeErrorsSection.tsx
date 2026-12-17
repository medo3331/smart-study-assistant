import { requireAdminPermission } from "@/lib/admin/auth-check";
import { fetchRuntimeErrorsReport } from "@/lib/admin/runtime-errors";

export const dynamic = "force-dynamic";

export async function RuntimeErrorsSection({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; route?: string; category?: string; user?: string }>;
}) {
  const sp = await searchParams;
  await requireAdminPermission("audit.read"); // دفاع إضافي — المركز مش هيعرض التاب غير المصرح به
  const report = await fetchRuntimeErrorsReport(sp);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-amber-300">أخطاء Runtime (مراقبة)</h1>
      {!report.available ? (
        <div className="rounded border border-rose-500/30 bg-rose-500/10 p-4 text-rose-200">
          <p className="font-bold">{report.reason}</p>
          <p>{report.message}</p>
          <p className="text-xs mt-2">هذا ليس «لا توجد أخطاء» — التسجيل غير مفعّل أو غير قابل للقراءة.</p>
        </div>
      ) : (
        <>
          <div className="text-xs text-slate-400">الإجمالي في النطاق: {report.summary.total} (محدود بـ 500)</div>

          {/* فلاتر — Route / Category / المستخدم */}
          <form className="flex flex-wrap gap-2 text-xs" method="get">
            <input name="route" defaultValue={sp.route ?? ""} placeholder="الراوت (مثلًا /api/chat)" className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200" />
            <input name="category" defaultValue={sp.category ?? ""} placeholder="التصنيف (provider/internal…)" className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200" />
            <input name="user" defaultValue={sp.user ?? ""} placeholder="المستخدم (إيميل أو User ID)" className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200 w-64" />
            <button type="submit" className="rounded bg-slate-700 px-3 py-1 font-bold text-slate-100 hover:bg-slate-600">تصفية</button>
          </form>

          <section>
            <h2 className="font-bold mb-2">حسب التصنيف</h2>
            <ul className="text-xs space-y-1">{report.summary.byCategory.map((r) => <li key={r.category}>{r.category}: {r.count}</li>)}</ul>
          </section>
          <section>
            <h2 className="font-bold mb-2">حسب المسار</h2>
            <ul className="text-xs space-y-1">{report.summary.byRoute.map((r) => <li key={r.route}>{r.route}: {r.count}</li>)}</ul>
          </section>
          <section>
            <h2 className="font-bold mb-2">الأخطاء</h2>
            <table className="w-full text-xs"><tbody>
              {report.rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-800 align-top">
                  <td className="font-mono">{r.createdAt}</td>
                  <td>{r.route}</td>
                  <td>{r.category}</td>
                  <td>{r.errorType}</td>
                  <td>{r.provider ?? ""}{r.model ? ` · ${r.model}` : ""}</td>
                  <td>{r.userEmail ?? r.userId ?? "زائر"}</td>
                  <td>{r.message}</td>
                </tr>
              ))}
            </tbody></table>
          </section>
        </>
      )}
    </div>
  );
}
