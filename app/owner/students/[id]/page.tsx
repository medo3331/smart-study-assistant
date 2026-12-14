import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { AdminCard, AdminNotice, AdminStatCard, AdminTableWrap } from "@/components/admin/ui";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { getStudentFullProfile } from "@/lib/owner/students";
import { getStudentJourney } from "@/lib/owner/analytics";
import { getUserProfileInsights } from "@/lib/admin/user-profile-insights";
import { OwnerStudentActions } from "./OwnerStudentActions";

const fmtDateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" }) : "—";
const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" }) : "—";

const daysSince = (iso: string | null) => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
};

/**
 * 👑 الملف الكامل للطالب — كل شيء في صفحة واحدة:
 * بيانات الحساب + الصورة التي رفعها + الخطة والرصيد + سجل الاشتراكات +
 * استخدام الخصائص (ai_usage_events) + حركة الكريدت + إجراءات المالك.
 * بيانات الدراسة (المواد/المحاضرات/الامتحانات) معاد استخدامها من
 * lib/admin/user-profile-insights — نفس مصدر /admin/users/[id].
 */
export default async function OwnerStudentProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPermission("site.owner");
  const { id } = await params;

  const profile = await getStudentFullProfile(id);
  if (!profile) notFound();

  // رحلة الطالب — مصادر النشاط الموحدة (معزولة: فشلها ما يمنعش باقي الملف)
  const journey = await getStudentJourney(id).catch((e: unknown) => ({
    first_activity: null,
    last_activity: null,
    active_days_30: null,
    active_days_total: null,
    signup_to_first_use_days: null,
    error: (e as { message?: string })?.message || "تعذر جلب رحلة الطالب",
  }));

  // بيانات الدراسة معزولة: فشلها ما يمنعش باقي الملف (الدالة بتبني عميل service خاص بيها)
  let insights: Awaited<ReturnType<typeof getUserProfileInsights>> | null = null;
  let insightsError: string | null = null;
  try {
    insights = await getUserProfileInsights(id);
  } catch (e) {
    insightsError = (e as { message?: string })?.message || "تعذر جلب بيانات الدراسة";
  }

  const hasActivePlan = !!profile.plan_value;
  const idleDays = daysSince(profile.last_ai_at);
  const journeyIdleDays = daysSince(journey.last_activity);
  const journeyStale = journeyIdleDays !== null && journeyIdleDays >= 14;

  return (
    <div className="space-y-6">
      <div className="text-xs">
        <Link href="/owner/students" className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-300">
          <ArrowRight size={14} /> العودة لقائمة الطلاب
        </Link>
      </div>

      {/* الهوية */}
      <div className="flex flex-wrap items-center gap-4 border-b border-slate-800 pb-5">
        {profile.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={profile.avatar_url} alt="" className="w-16 h-16 rounded-full object-cover border-2 border-amber-500/40" />
        ) : (
          <span className="w-16 h-16 rounded-full bg-slate-800 text-slate-400 flex items-center justify-center text-xl font-bold">
            {(profile.display_name || "؟").trim().charAt(0)}
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-extrabold text-white flex flex-wrap items-center gap-2">
            {profile.display_name || "بدون اسم"}
            {profile.is_banned ? (
              <span className="text-[10px] bg-rose-500/15 text-rose-300 px-2 py-0.5 rounded font-bold">محظور</span>
            ) : (
              <span className="text-[10px] bg-emerald-500/10 text-emerald-300 px-2 py-0.5 rounded">الحساب سليم</span>
            )}
            {hasActivePlan ? (
              <span className="text-[10px] bg-amber-500/10 text-amber-300 px-2 py-0.5 rounded font-bold" dir="ltr">{profile.plan_value}</span>
            ) : null}
          </h1>
          <p className="text-xs text-slate-400 mt-1" dir="ltr">{profile.email || "—"}</p>
          <p className="text-[10px] text-slate-500 mt-0.5 font-mono" dir="ltr">
            {profile.mag_code || "بدون كود MAG"} · مسجّل {fmtDate(profile.created_at)}
          </p>
        </div>
      </div>

      {profile.is_banned && profile.ban_reason ? (
        <AdminNotice tone="rose" title="سبب الحظر">
          {profile.ban_reason} — بتاريخ {fmtDateTime(profile.banned_at)}
        </AdminNotice>
      ) : null}

      {/* الأرقام */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <AdminStatCard label="الخطة الحالية" value={profile.plan_value ?? "Free"} hint={profile.plan_expires_at ? `حتى ${fmtDate(profile.plan_expires_at)}` : undefined} />
        <AdminStatCard label="رصيد الكريدت" value={profile.credit_balance ?? "غير متاح"} />
        <AdminStatCard label="عمليات AI — إجمالي" value={profile.ai_ops_total ?? "غير متاح"} />
        <AdminStatCard label="عمليات AI — 30 يوم" value={profile.ai_ops_30d ?? "غير متاح"} />
        <AdminStatCard label="عمليات فاشلة" value={profile.ai_ops_failed ?? "غير متاح"} tone={profile.ai_ops_failed ? "rose" : "default"} />
        <AdminStatCard
          label="آخر نشاط AI"
          value={idleDays === null ? "مفيش سجل" : `من ${idleDays} يوم`}
          tone={idleDays !== null && idleDays >= 14 ? "rose" : "default"}
        />
      </div>

      {/* رحلة الطالب */}
      <AdminCard
        title="رحلة الطالب"
        description="النشاط الموحّد = نبضات الحضور + استخدام AI + أي أحداث engagement موثّقة."
      >
        {journey.error ? (
          <p className="text-xs text-slate-400">{journey.error}</p>
        ) : journey.first_activity === null ? (
          <p className="text-xs text-slate-400">
            مفيش أي نشاط موثّق — الطالب سجل ومستخدمش المنصة (أو سجل قبل بدء التتبع).
          </p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <AdminStatCard label="أول استخدام" value={fmtDate(journey.first_activity)} />
            <AdminStatCard
              label="من التسجيل لأول استخدام"
              value={journey.signup_to_first_use_days !== null ? `${journey.signup_to_first_use_days} يوم` : "—"}
            />
            <AdminStatCard label="أيام نشطة — 30 يوم" value={journey.active_days_30 ?? "غير متاح"} />
            <AdminStatCard label="أيام نشطة — إجمالي" value={journey.active_days_total ?? "غير متاح"} />
            <AdminStatCard
              label="آخر نشاط"
              value={fmtDateTime(journey.last_activity)}
              tone={journeyStale ? "rose" : "default"}
            />
          </div>
        )}
      </AdminCard>

      {/* إجراءات المالك */}
      <AdminCard title="إجراءات المالك" tone="amber">
        <OwnerStudentActions
          userId={profile.id}
          displayName={profile.display_name ?? ""}
          userCode={profile.mag_code}
          hasActivePlan={hasActivePlan}
          isBanned={Boolean(profile.is_banned)}
        />
        <p className="text-[10px] text-slate-500 leading-relaxed border-t border-slate-800 pt-3">
          الحظر/فك الحظر والتحذيرات والإجراءات المؤقتة: من{" "}
          <Link href={`/admin/users/${profile.id}`} className="text-amber-300 hover:text-amber-200">ملف الطالب في لوحة الأدمن</Link>{" "}
          (Moderation Panel الكامل).
        </p>
      </AdminCard>

      {/* استخدام الخصائص */}
      <AdminCard title="استخدام الخصائص (ai_usage_events)" description="كل خاصية استخدمها الطالب: عدد العمليات، الفاشلة، آخر استخدام.">
        {profile.featureUsage.length === 0 ? (
          <p className="text-xs text-slate-400">مفيش أحداث استخدام مسجّلة لهذا الطالب.</p>
        ) : (
          <AdminTableWrap>
            <thead>
              <tr className="text-slate-500 border-b border-slate-800">
                <th className="text-right py-2 px-2 font-medium">الخاصية</th>
                <th className="text-right py-2 px-2 font-medium">العمليات</th>
                <th className="text-right py-2 px-2 font-medium">الفاشلة</th>
                <th className="text-right py-2 px-2 font-medium">آخر استخدام</th>
              </tr>
            </thead>
            <tbody>
              {profile.featureUsage.map((f) => (
                <tr key={f.feature} className="border-b border-slate-900 last:border-0">
                  <td className="py-2 px-2 text-slate-200" dir="ltr">{f.feature}</td>
                  <td className="py-2 px-2 text-slate-300">{f.ops}</td>
                  <td className={`py-2 px-2 ${f.failed > 0 ? "text-rose-400" : "text-slate-400"}`}>{f.failed}</td>
                  <td className="py-2 px-2 text-slate-400">{fmtDateTime(f.last_used_at)}</td>
                </tr>
              ))}
            </tbody>
          </AdminTableWrap>
        )}
      </AdminCard>

      {/* سجل الاشتراكات */}
      <AdminCard title="سجل الاشتراكات" description="كل تفعيلات الاشتراك — النشط والملغي.">
        {profile.subscriptionHistory.length === 0 ? (
          <p className="text-xs text-slate-400">مفيش اشتراكات مسجّلة.</p>
        ) : (
          <AdminTableWrap>
            <thead>
              <tr className="text-slate-500 border-b border-slate-800">
                <th className="text-right py-2 px-2 font-medium">الخطة</th>
                <th className="text-right py-2 px-2 font-medium">المدة</th>
                <th className="text-right py-2 px-2 font-medium">التاريخ</th>
                <th className="text-right py-2 px-2 font-medium">الحالة</th>
                <th className="text-right py-2 px-2 font-medium">ملاحظة</th>
              </tr>
            </thead>
            <tbody>
              {profile.subscriptionHistory.map((s) => (
                <tr key={s.id} className="border-b border-slate-900 last:border-0">
                  <td className="py-2 px-2 text-slate-200" dir="ltr">{s.plan_name || s.plan_key}</td>
                  <td className="py-2 px-2 text-slate-300">{s.duration_days} يوم</td>
                  <td className="py-2 px-2 text-slate-400">{fmtDateTime(s.created_at)}</td>
                  <td className="py-2 px-2">
                    {s.revoked_at ? (
                      <span className="text-[10px] text-rose-300">ملغي {fmtDate(s.revoked_at)}</span>
                    ) : (
                      <span className="text-[10px] text-emerald-300">نشط</span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-slate-500 max-w-[220px] truncate" title={s.note ?? undefined}>{s.note || "—"}</td>
                </tr>
              ))}
            </tbody>
          </AdminTableWrap>
        )}
      </AdminCard>

      {/* حركة الكريدت */}
      <AdminCard title="حركة الكريدت الأخيرة (ai_credit_ledger)" description="الرصيد الحالي = مجموع كل الحركات — مصدر الحقيقة.">
        {profile.ledger.length === 0 ? (
          <p className="text-xs text-slate-400">مفيش حركة كريدت مسجّلة.</p>
        ) : (
          <AdminTableWrap>
            <thead>
              <tr className="text-slate-500 border-b border-slate-800">
                <th className="text-right py-2 px-2 font-medium">التغيير</th>
                <th className="text-right py-2 px-2 font-medium">السبب</th>
                <th className="text-right py-2 px-2 font-medium">التاريخ</th>
              </tr>
            </thead>
            <tbody>
              {profile.ledger.map((l, i) => (
                <tr key={i} className="border-b border-slate-900 last:border-0">
                  <td className={`py-2 px-2 font-bold ${l.delta >= 0 ? "text-emerald-300" : "text-rose-300"}`} dir="ltr">
                    {l.delta >= 0 ? `+${l.delta}` : l.delta}
                  </td>
                  <td className="py-2 px-2 text-slate-300" dir="ltr">{l.reason || "—"}</td>
                  <td className="py-2 px-2 text-slate-400">{fmtDateTime(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </AdminTableWrap>
        )}
      </AdminCard>

      {/* بيانات الدراسة */}
      {insightsError ? (
        <AdminNotice tone="amber" title="بيانات الدراسة غير متاحة">{insightsError}</AdminNotice>
      ) : insights ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <AdminCard title="المواد والتقدم">
            {insights.courses.length === 0 ? (
              <p className="text-xs text-slate-400">مفيش خطط دراسية.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {insights.courses.slice(0, 8).map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 border-b border-slate-900 last:border-0 pb-2 last:pb-0">
                    <span className="text-slate-200 truncate">{c.subject || "خطة دراسية"}</span>
                    <span className="text-slate-400 shrink-0">{c.completed_days}/{c.total_days} يوم</span>
                  </li>
                ))}
              </ul>
            )}
          </AdminCard>
          <AdminCard title="الامتحانات والمحاضرات">
            <p className="text-[11px] text-slate-400">آخر محاضرات: {insights.lectures.length} · جلسات امتحان: {insights.exams.length}</p>
            <ul className="space-y-1.5 text-xs">
              {insights.lectures.slice(0, 5).map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2">
                  <span className="text-slate-300 truncate">{l.title || l.original_filename || "محاضرة"}</span>
                  <span className="text-slate-500 shrink-0">{fmtDate(l.created_at)}</span>
                </li>
              ))}
              {insights.exams.slice(0, 3).map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-2">
                  <span className="text-slate-300 truncate" dir="ltr">Exam · {x.mode}</span>
                  <span className={`shrink-0 ${x.status === "completed" ? "text-emerald-300" : "text-slate-500"}`}>{x.status}</span>
                </li>
              ))}
            </ul>
          </AdminCard>
        </div>
      ) : null}
    </div>
  );
}
