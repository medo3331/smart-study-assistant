import Link from "next/link";
import { Search } from "lucide-react";
import { AdminCard, AdminNotice, AdminPageHeader, AdminTableWrap } from "@/components/admin/ui";
import {
  getStudentsDirectory,
  type StudentPlanFilter,
  type StudentStatusFilter,
} from "@/lib/owner/students";

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" }) : "—";

const daysSince = (iso: string | null) => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
};

function planBadge(plan: string | null, expires: string | null) {
  if (!plan) return <span className="text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded">Free</span>;
  const expired = expires ? new Date(expires).getTime() < Date.now() : false;
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${expired ? "bg-rose-500/10 text-rose-300" : "bg-amber-500/10 text-amber-300"}`} dir="ltr">
      {plan}{expired ? " (منتهية)" : ""}
    </span>
  );
}

/**
 * 👑 Student Directory — كل طالب ظاهر بصفه: صورته التي رفعها، الخطة، الرصيد،
 * الحالة — بدون الدخول على ملفه. "آخر نشاط" = آخر نشاط AI مسجّل (مصدر صريح).
 */
export default async function OwnerStudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; plan?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const status = (["all", "active", "banned"].includes(sp.status ?? "") ? sp.status : "all") as StudentStatusFilter;
  const plan = (["all", "premium", "free"].includes(sp.plan ?? "") ? sp.plan : "all") as StudentPlanFilter;
  const page = Math.max(parseInt(sp.page ?? "1", 10) || 1, 1);

  const dir = await getStudentsDirectory({ q, status, plan, page, perPage: 30 });
  const totalPages = dir.total ? Math.ceil(dir.total / dir.perPage) : null;
  const qs = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status !== "all") params.set("status", status);
    if (plan !== "all") params.set("plan", plan);
    params.set("page", String(p));
    return `/owner/students?${params.toString()}`;
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="الطلاب"
        subtitle={dir.total !== null ? `${dir.total} طالب — الصورة والخطة والرصيد والحالة في القائمة مباشرة.` : "قائمة الطلاب — الصورة والخطة والرصيد والحالة في القائمة مباشرة."}
        badge="Owner only"
      />

      {/* الفلاتر */}
      <form action="/owner/students" className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[220px]">
          <label className="block text-[11px] text-slate-400 mb-1" htmlFor="owner-q">بحث بالاسم أو الإيميل أو كود MAG</label>
          <div className="relative">
            <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              id="owner-q"
              name="q"
              defaultValue={q}
              placeholder="اسم، إيميل، MAG-XXXX..."
              className="w-full bg-slate-950/60 border border-slate-800 rounded-lg px-9 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/50"
            />
          </div>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1" htmlFor="owner-status">الحالة</label>
          <select id="owner-status" name="status" defaultValue={status} className="bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200">
            <option value="all">الكل</option>
            <option value="active">غير محظور</option>
            <option value="banned">محظور</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1" htmlFor="owner-plan">الخطة</label>
          <select id="owner-plan" name="plan" defaultValue={plan} className="bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200">
            <option value="all">الكل</option>
            <option value="premium">مشترك (Pro/Ultra)</option>
            <option value="free">مجاني</option>
          </select>
        </div>
        <button type="submit" className="bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold px-4 py-2 rounded-lg hover:bg-amber-500/30">
          تطبيق
        </button>
      </form>

      {dir.error ? <AdminNotice tone="rose" title="تعذر جلب القائمة">{dir.error}</AdminNotice> : null}

      <AdminCard title="قائمة الطلاب">
        {dir.rows.length === 0 && !dir.error ? (
          <p className="text-xs text-slate-400">مفيش نتائج مطابقة للفلاتر.</p>
        ) : (
          <AdminTableWrap>
            <thead>
              <tr className="text-slate-500 border-b border-slate-800">
                <th className="text-right py-2.5 px-2 font-medium">الطالب</th>
                <th className="text-right py-2.5 px-2 font-medium">MAG</th>
                <th className="text-right py-2.5 px-2 font-medium">الخطة</th>
                <th className="text-right py-2.5 px-2 font-medium">الرصيد</th>
                <th className="text-right py-2.5 px-2 font-medium">التسجيل</th>
                <th className="text-right py-2.5 px-2 font-medium">آخر نشاط AI</th>
                <th className="text-right py-2.5 px-2 font-medium">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {dir.rows.map((s) => {
                const idleDays = daysSince(s.last_ai_at);
                return (
                  <tr key={s.id} className="border-b border-slate-900 last:border-0 hover:bg-slate-900/40">
                    <td className="py-2.5 px-2">
                      <Link href={`/owner/students/${s.id}`} className="flex items-center gap-2.5 group min-w-0">
                        {s.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={s.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover border border-slate-700 shrink-0" />
                        ) : (
                          <span className="w-9 h-9 rounded-full bg-slate-800 text-slate-400 flex items-center justify-center text-xs font-bold shrink-0">
                            {(s.display_name || "؟").trim().charAt(0)}
                          </span>
                        )}
                        <span className="min-w-0">
                          <span className="block text-slate-200 group-hover:text-amber-300 truncate max-w-[180px]">{s.display_name || "بدون اسم"}</span>
                          <span className="block text-[10px] text-slate-500 truncate max-w-[180px]" dir="ltr">{s.email || "—"}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="py-2.5 px-2 text-slate-400 font-mono text-[10px]" dir="ltr">{s.mag_code || "—"}</td>
                    <td className="py-2.5 px-2">{planBadge(s.plan_value, s.plan_expires_at)}</td>
                    <td className="py-2.5 px-2 text-slate-300 font-bold">{s.credit_balance ?? "غير متاح"}</td>
                    <td className="py-2.5 px-2 text-slate-400">{fmtDate(s.created_at)}</td>
                    <td className="py-2.5 px-2">
                      {idleDays === null ? (
                        <span className="text-slate-500 text-[10px]">مفيش نشاط AI مسجّل</span>
                      ) : (
                        <span className={idleDays >= 14 ? "text-rose-400" : idleDays >= 7 ? "text-amber-300" : "text-slate-300"}>
                          من {idleDays} يوم
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2">
                      {s.is_banned ? (
                        <span className="text-[10px] bg-rose-500/15 text-rose-300 px-1.5 py-0.5 rounded font-bold">محظور</span>
                      ) : (
                        <span className="text-[10px] bg-emerald-500/10 text-emerald-300 px-1.5 py-0.5 rounded">سليم</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </AdminTableWrap>
        )}

        {/* ترقيم الصفحات */}
        {totalPages !== null && totalPages > 1 ? (
          <div className="flex items-center justify-between gap-3 pt-2 text-[11px] text-slate-400">
            {page > 1 ? (
              <Link href={qs(page - 1)} className="hover:text-amber-300">← السابق</Link>
            ) : <span className="opacity-40">← السابق</span>}
            <span>صفحة {page} من {totalPages}</span>
            {page < totalPages ? (
              <Link href={qs(page + 1)} className="hover:text-amber-300">التالي →</Link>
            ) : <span className="opacity-40">التالي →</span>}
          </div>
        ) : null}
      </AdminCard>
    </div>
  );
}
