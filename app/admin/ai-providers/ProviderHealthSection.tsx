import { requireAdminPermission } from "@/lib/admin/auth-check";
import { getProviderHealthReport, type ProviderKeyHealth } from "@/lib/admin/provider-health";
import { fetchProviderUsage, type ProviderDailyRow, type ProviderUsageRow } from "@/lib/admin/provider-usage";
import { groqKeyPressureSnapshot } from "@/lib/ai/groq";

export const dynamic = "force-dynamic";

const STATUS_STYLE: Record<ProviderKeyHealth["status"], { label: string; dot: string; text: string }> = {
  ok: { label: "شغال", dot: "bg-emerald-400", text: "text-emerald-300" },
  invalid: { label: "مرفوض", dot: "bg-rose-400", text: "text-rose-300" },
  error: { label: "خطأ", dot: "bg-orange-400", text: "text-orange-300" },
  missing: { label: "غير مضبوط", dot: "bg-slate-500", text: "text-slate-400" },
  skipped: { label: "غير مفحوص", dot: "bg-sky-400", text: "text-sky-300" },
};

function QuotaBar({ label, remaining, limit }: { label: string; remaining: number; limit: number }) {  if (!limit) return null;
  const pct = Math.max(0, Math.min(100, Math.round((remaining / limit) * 100)));
  const color = pct > 50 ? "bg-emerald-400" : pct > 20 ? "bg-amber-400" : "bg-rose-400";
  return (
    <div className="min-w-[140px]">
      <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
        <span>{label}</span>
        <span className="font-mono">{remaining}/{limit}</span>
      </div>
      <div className="h-1.5 rounded bg-slate-700 overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * ضغط مفاتيح Groq الحي — حالة الـ Rate Limit Manager في نفس العملية.
 * على Vercel اللوحة والـ API routes في نفس الـ lambda فالحالة حقيقية؛
 * لو انقرأ من عملية تانية هترجع فاضية — بنعرض «مفيش بيانات» بدل ما نكدب.
 */
function safeKeyPressure(): ReturnType<typeof groqKeyPressureSnapshot> {
  try {
    return groqKeyPressureSnapshot();
  } catch {
    return [];
  }
}

function keyPct(p: { tokensRemaining: number; tokensLimit: number }): number {
  if (!p.tokensLimit) return 100;
  return Math.max(0, Math.min(100, Math.round((p.tokensRemaining / p.tokensLimit) * 100)));
}

function ProviderUsageBlock({ rows, daily, days }: { rows: ProviderUsageRow[]; daily: ProviderDailyRow[]; days: number }) {
  if (rows.length === 0) {
    return <p className="text-xs text-slate-500">مفيش استخدام مسجّل في آخر {days} يوم.</p>;
  }
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-slate-950/60 text-slate-300 text-right">
              <th className="px-2 py-1.5">المزوّد</th>
              <th className="px-2 py-1.5">محاولات</th>
              <th className="px-2 py-1.5">نجحت</th>
              <th className="px-2 py-1.5">فشلت</th>
              <th className="px-2 py-1.5">429/مفيش رد</th>
              <th className="px-2 py-1.5">توكنز إدخال</th>
              <th className="px-2 py-1.5">توكنز إخراج</th>
              <th className="px-2 py-1.5">متوسط الزمن</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.provider} className="border-t border-slate-800">
                <td className="px-2 py-1.5 font-bold text-slate-100">{r.provider}</td>
                <td className="px-2 py-1.5 text-slate-300">{r.events}</td>
                <td className="px-2 py-1.5 text-emerald-300">{r.completed}</td>
                <td className={`px-2 py-1.5 ${r.failed > 0 ? "text-rose-300" : "text-slate-500"}`}>{r.failed}</td>
                <td className={`px-2 py-1.5 ${r.failedNoResponse > 0 ? "text-amber-300 font-bold" : "text-slate-500"}`}>{r.failedNoResponse}</td>
                <td className="px-2 py-1.5 text-slate-400 font-mono" dir="ltr">{r.promptTokens.toLocaleString("en-US")}</td>
                <td className="px-2 py-1.5 text-slate-400 font-mono" dir="ltr">{r.completionTokens.toLocaleString("en-US")}</td>
                <td className="px-2 py-1.5 text-slate-500 font-mono" dir="ltr">{r.latencyAvgMs === null ? "—" : `${r.latencyAvgMs}ms`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {daily.length > 0 ? (
        <div>
          <h4 className="text-xs font-bold text-slate-200 mb-1.5">الاتجاه اليومي (أحدث يوم الأول)</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-slate-950/60 text-slate-300 text-right">
                  <th className="px-2 py-1.5">اليوم</th>
                  <th className="px-2 py-1.5">المزوّد</th>
                  <th className="px-2 py-1.5">محاولات</th>
                  <th className="px-2 py-1.5">فشلت</th>
                  <th className="px-2 py-1.5">توكنز (إدخال→إخراج)</th>
                </tr>
              </thead>
              <tbody>
                {daily.slice(0, 30).map((d, i) => (
                  <tr key={`${d.day}-${d.provider}-${i}`} className="border-t border-slate-800">
                    <td className="px-2 py-1.5 text-slate-400 font-mono" dir="ltr">{d.day}</td>
                    <td className="px-2 py-1.5 text-slate-200">{d.provider}</td>
                    <td className="px-2 py-1.5 text-slate-300">{d.events}</td>
                    <td className={`px-2 py-1.5 ${d.failed > 0 ? "text-rose-300" : "text-slate-500"}`}>{d.failed}</td>
                    <td className="px-2 py-1.5 text-slate-400 font-mono" dir="ltr">{d.promptTokens.toLocaleString("en-US")}→{d.completionTokens.toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export async function ProviderHealthSection({ refresh }: { refresh?: boolean }) {
  await requireAdminPermission("audit.read");
  const report = await getProviderHealthReport(Boolean(refresh));
  const [usage, keyPressure] = await Promise.all([
    fetchProviderUsage(7).catch(() => null),
    Promise.resolve(safeKeyPressure()),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-2xl font-bold text-amber-300">صحة المزوّدين</h1>
          <p className="text-xs text-slate-400 mt-1">
            فحص حي لكل مفتاح AI — آخر فحص: <span className="font-mono">{report.checkedAt}</span>
            {report.cached ? " (متكاش)" : ""}
          </p>
        </div>
        <a
          href="/admin/ai?tab=providers&refresh=1"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/20"
        >
          ⟳ فحص من جديد
        </a>
      </div>

      <div className="flex gap-3 text-xs">
        <span className="rounded-full bg-emerald-500/10 text-emerald-300 px-3 py-1">شغال: {report.summary.ok}</span>
        <span className="rounded-full bg-rose-500/10 text-rose-300 px-3 py-1">مشاكل: {report.summary.issues}</span>
        <span className="rounded-full bg-slate-500/10 text-slate-400 px-3 py-1">ناقص: {report.summary.missing}</span>
      </div>

      {report.warnings.length > 0 ? (
        <div className="space-y-2">
          {report.warnings.map((w) => (
            <div key={w} className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{w}</div>
          ))}
        </div>
      ) : null}

      <div className="grid gap-3">
        {report.providers.map((p) => {
          const style = STATUS_STYLE[p.status];
          return (
            <div key={p.id} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex items-center gap-3 flex-wrap">
                <span className={`h-2.5 w-2.5 rounded-full ${style.dot}`} />
                <span className="font-bold text-sm text-slate-100">{p.id}</span>
                <span className={`text-xs font-bold ${style.text}`}>{style.label}</span>
                <span className="font-mono text-[10px] text-slate-500">{p.keyMask}</span>
                {p.httpStatus ? <span className="text-[10px] font-mono text-slate-500">HTTP {p.httpStatus}</span> : null}
                {p.latencyMs != null ? <span className="text-[10px] font-mono text-slate-500">{p.latencyMs}ms</span> : null}
                {p.models ? <span className="text-[10px] text-slate-500">{p.models}+ موديل</span> : null}
              </div>
              <p className="text-xs text-slate-300 mt-2">{p.detail}</p>
              {p.quota ? (
                <div className="flex gap-4 mt-3 flex-wrap">
                  <QuotaBar label="طلبات/دقيقة" remaining={p.quota.requestsRemaining} limit={p.quota.requestsLimit} />
                  <QuotaBar label="توكنات/دقيقة" remaining={p.quota.tokensRemaining} limit={p.quota.tokensLimit} />
                </div>
              ) : null}
              {p.usage ? (
                <div className="text-[10px] text-slate-500 mt-2">
                  Tier: {p.usage.freeTier ? "مجاني" : "مدفوع"} · استهلاك: ${p.usage.usageUsd?.toFixed(4) ?? "—"}
                  {p.usage.limitUsd != null ? ` من $${p.usage.limitUsd}` : " (بلا حد)"}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* 🩸 ضغط مفاتيح Groq الحي — حالة الـ Rate Limit Manager لحظة تحميل الصفحة */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="text-sm font-bold text-amber-300 mb-2">ضغط مفاتيح Groq (لحظي)</h2>
        {keyPressure.length === 0 ? (
          <p className="text-xs text-slate-500">مفيش بيانات ضغط مسجّلة في هذه اللحظة — يا إما المفاتيح مرتاحة يا الصفحة اتقرت من عملية مختلفة عن الـ API.</p>
        ) : (
          <div className="flex gap-4 flex-wrap">
            {keyPressure.map((p) => {
              const pct = keyPct(p);
              const bar = pct > 50 ? "bg-emerald-400" : pct > 15 ? "bg-amber-400" : "bg-rose-400";
              return (
                <div key={p.keyMask} className="min-w-[180px]">
                  <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                    <span className="font-mono" dir="ltr">{p.keyMask}</span>
                    <span className={p.inCooldown ? "text-rose-300 font-bold" : ""}>
                      {p.inCooldown ? "🔒 cooldown" : `${pct}%`}
                    </span>
                  </div>
                  <div className="h-1.5 rounded bg-slate-700 overflow-hidden">
                    <div className={`h-full ${bar}`} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[9px] text-slate-600 mt-0.5 font-mono" dir="ltr">
                    {p.tokensRemaining.toLocaleString("en-US")} / {p.tokensLimit.toLocaleString("en-US")} tok
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 📊 استهلاك كل مزوّد — آخر 7 أيام من ai_usage_events */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="text-sm font-bold text-amber-300 mb-2">استهلاك المزوّدين (آخر 7 أيام)</h2>
        {!usage ? (
          <p className="text-xs text-slate-500">تعذّرت قراءة تحليلات الاستهلاك.</p>
        ) : !usage.available ? (
          <p className="text-xs text-slate-500">{usage.message}</p>
        ) : (
          <ProviderUsageBlock rows={usage.rows} daily={usage.daily} days={usage.days} />
        )}
      </div>
    </div>
  );
}
