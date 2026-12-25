import { AlertTriangle, Bot, Coins } from "lucide-react";
import { AdminCard } from "@/components/admin/ui";
import {
  fetchUserAiActivity,
  ledgerReasonAr,
  statusAr,
  type UserAiActivity,
} from "@/lib/admin/user-ai-activity";

/** تاريخ + وقت مختصر بالعربي. */
function fmt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ar-EG", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function statusCls(status: string): string {
  if (status === "completed") return "text-emerald-300";
  if (status === "skipped") return "text-slate-400";
  return "text-rose-300";
}

function deltaCls(delta: number): string {
  return delta >= 0 ? "text-emerald-300" : "text-amber-300";
}

/**
 * 👤 نشاط AI للطالب — ثالث كارت في ملف الطالب (2026-12-18).
 * إظهار الأخطاء محكوم بوجودها؛ المكون server-only وقراءة فقط.
 */
export async function UserAiActivitySection({ userId }: { userId: string }) {
  let activity: UserAiActivity | null = null;
  let unavailable: string | null = null;
  try {
    activity = await fetchUserAiActivity(userId);
  } catch (e) {
    unavailable = e instanceof Error ? e.message : String(e);
  }

  if (unavailable || !activity) {
    return (
      <AdminCard title="نشاط الذكاء الاصطناعي" tone="purple">
        <p className="text-xs text-slate-400">تعذّرت قراءة سجلات AI: {unavailable ?? "غير معروف"}</p>
      </AdminCard>
    );
  }

  const t = activity.totals30d;
  const successRate = t.attempts > 0 ? Math.round((t.completed / t.attempts) * 100) : null;

  return (
    <AdminCard title="نشاط الذكاء الاصطناعي (آخر 30 يوم + آخر الأحداث)" tone="purple">
      <div className="space-y-5">
        {/* ملخصات */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-center">
          <div className="rounded bg-slate-950/60 p-2.5">
            <div className="text-[10px] text-slate-400">الرصيد الحالي</div>
            <div className="text-lg font-bold text-amber-300 flex items-center justify-center gap-1"><Coins size={14} /> {activity.balance}</div>
          </div>
          <div className="rounded bg-slate-950/60 p-2.5">
            <div className="text-[10px] text-slate-400">عمليات AI (30 يوم)</div>
            <div className="text-lg font-bold text-slate-100">{t.attempts}</div>
          </div>
          <div className="rounded bg-slate-950/60 p-2.5">
            <div className="text-[10px] text-slate-400">نسبة النجاح</div>
            <div className={`text-lg font-bold ${successRate === null ? "text-slate-500" : successRate >= 90 ? "text-emerald-300" : successRate >= 70 ? "text-amber-300" : "text-rose-300"}`}>
              {successRate === null ? "—" : `${successRate}%`}
            </div>
          </div>
          <div className="rounded bg-slate-950/60 p-2.5">
            <div className="text-[10px] text-slate-400">رصيد مستهلك (30 يوم)</div>
            <div className="text-lg font-bold text-slate-100">{t.creditsSpent}</div>
          </div>
        </div>
        <p className="text-[10px] text-slate-500 text-center">
          توكنز 30 يوم: إدخال {t.promptTokens.toLocaleString("en-US")} · إخراج {t.completionTokens.toLocaleString("en-US")} · فشل {t.failed} من {t.attempts}
        </p>

        {/* آخر محاولات AI */}
        <div>
          <h3 className="text-xs font-bold text-slate-200 mb-1.5 flex items-center gap-1"><Bot size={13} /> آخر {activity.attempts.length} محاولة AI</h3>
          {activity.attempts.length === 0 ? (
            <p className="text-xs text-slate-500">مفيش أي استخدام AI مسجّل للطالب ده.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="bg-slate-950/60 text-slate-300 text-right">
                    <th className="px-2 py-1.5">الوقت</th>
                    <th className="px-2 py-1.5">الميزة</th>
                    <th className="px-2 py-1.5">المزوّد / الموديل</th>
                    <th className="px-2 py-1.5">النتيجة</th>
                    <th className="px-2 py-1.5">توكنز</th>
                    <th className="px-2 py-1.5">تفاصيل الفشل</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.attempts.map((a, i) => (
                    <tr key={i} className="border-t border-slate-800 align-top">
                      <td className="px-2 py-1.5 text-slate-400 whitespace-nowrap">{fmt(a.createdAt)}</td>
                      <td className="px-2 py-1.5 text-slate-200 font-bold">{a.feature}</td>
                      <td className="px-2 py-1.5 text-slate-400 font-mono text-[10px]" dir="ltr">
                        {a.provider ?? "—"}
                        {a.model ? <span className="block text-slate-600">{a.model}</span> : null}
                      </td>
                      <td className={`px-2 py-1.5 font-bold ${statusCls(a.status)}`}>
                        {statusAr(a.status)}
                        {a.attemptNo > 0 ? <span className="block text-[9px] text-slate-500">محاولة بديلة #{a.attemptNo}</span> : null}
                      </td>
                      <td className="px-2 py-1.5 text-slate-400" dir="ltr">
                        {a.promptTokens === null && a.completionTokens === null ? "—" : `${a.promptTokens ?? "?"}→${a.completionTokens ?? "?"}`}
                      </td>
                      <td className="px-2 py-1.5 text-rose-300/80 text-[10px]" dir="ltr">{a.error ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* حركة الرصيد */}
        <div>
          <h3 className="text-xs font-bold text-slate-200 mb-1.5 flex items-center gap-1"><Coins size={13} /> حركة الرصيد (آخر {activity.ledger.length})</h3>
          {activity.ledger.length === 0 ? (
            <p className="text-xs text-slate-500">مفيش حركة رصيد.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="bg-slate-950/60 text-slate-300 text-right">
                    <th className="px-2 py-1.5">الوقت</th>
                    <th className="px-2 py-1.5">النوع</th>
                    <th className="px-2 py-1.5">القيمة</th>
                    <th className="px-2 py-1.5">مرجع العملية</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.ledger.map((l, i) => (
                    <tr key={i} className="border-t border-slate-800">
                      <td className="px-2 py-1.5 text-slate-400 whitespace-nowrap">{fmt(l.createdAt)}</td>
                      <td className="px-2 py-1.5 text-slate-200">{ledgerReasonAr(l.reason)} <span className="text-slate-600 text-[9px] font-mono" dir="ltr">{l.reason}</span></td>
                      <td className={`px-2 py-1.5 font-bold ${deltaCls(l.delta)}`} dir="ltr">{l.delta > 0 ? `+${l.delta}` : l.delta}</td>
                      <td className="px-2 py-1.5 text-slate-600 font-mono text-[9px]" dir="ltr">{l.refId ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* الأخطاء */}
        <div>
          <h3 className="text-xs font-bold text-slate-200 mb-1.5 flex items-center gap-1"><AlertTriangle size={13} /> المشاكل والأخطاء اللي وصلته (آخر {activity.errors.length})</h3>
          {activity.errors.length === 0 ? (
            <p className="text-xs text-slate-500">مفيش أخطاء مسجّلة باسمه — ممتاز.</p>
          ) : (
            <ul className="space-y-1.5">
              {activity.errors.map((e, i) => (
                <li key={i} className="rounded border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 text-[11px]">
                  <span className="text-slate-400">{fmt(e.createdAt)}</span>
                  <span className="mx-1.5 text-slate-600 font-mono" dir="ltr">{e.route}</span>
                  <span className="font-bold text-rose-300">{e.category}</span>
                  {e.provider ? <span className="mx-1 text-slate-500 font-mono text-[10px]" dir="ltr">({e.provider}{e.model ? `/${e.model}` : ""})</span> : null}
                  {e.message ? <p className="text-slate-400 mt-0.5 text-[10px]" dir="ltr">{e.message}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </AdminCard>
  );
}
