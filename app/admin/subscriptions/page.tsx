import Link from "next/link";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { hasPermission, type AdminPermissionKey } from "@/lib/auth-roles";
import { AdminNotice, AdminPageHeader } from "@/components/admin/ui";
import { ProfileSection } from "./ProfileSection";
import { UsersSection } from "@/app/admin/users/UsersSection";
import { AnalyticsSection } from "@/app/admin/users/analytics/AnalyticsSection";
import { RequestsSection } from "@/app/admin/subscription-requests/RequestsSection";
import { PaymentsSection } from "@/app/admin/payments/PaymentsSection";
import { GrantsSection } from "@/app/admin/grants/GrantsSection";
import { FilesSection } from "@/app/admin/files/FilesSection";

/**
 * 👥 مركز المستخدمين — الصفحة الموحّدة لكل ما يخص المستخدمين وبياناتهم.
 *
 * بدل 7 صفحات متفرقة (مركز المستخدمين القديم، إدارة المستخدمين، تحليلات
 * المستخدمين، طلبات الاشتراك، طلبات الشراء، الدفعات اليدوية، منح الكريدت،
 * الملفات) — الصفحة دي بتجمعهم في تابات، وكل تاب لسه بيفرض صلاحيته
 * server-side (التاب مش ظاهر أصلًا لمن ليس لديه الصلاحية).
 *
 * المسارات القديمة بتعمل redirect للتاب المناسب — الروابط القديمة شغالة.
 */

type TabDef = {
  id: string;
  label: string;
  permission: AdminPermissionKey;
};

const TABS: TabDef[] = [
  { id: "profile", label: "الملف والإجراءات", permission: "users.read" },
  { id: "users", label: "إدارة المستخدمين", permission: "users.read" },
  { id: "analytics", label: "تحليلات المستخدمين", permission: "users.read" },
  { id: "requests", label: "الطلبات", permission: "subscriptions.manage" },
  { id: "payments", label: "الدفعات اليدوية", permission: "subscriptions.manage" },
  { id: "credits", label: "منح الكريدت", permission: "credits.manage" },
  { id: "files", label: "الملفات", permission: "files.moderate" },
];

export const dynamic = "force-dynamic";

export default async function AdminSubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const { user, isOwner, supabase } = await requireAdminPermission("users.read");

  const requested = sp.tab ?? "profile";
  const allowedTabs: TabDef[] = [];
  for (const t of TABS) {
    const ok = isOwner || (await hasPermission(supabase, user.id, user.email ?? null, t.permission));
    if (ok) allowedTabs.push(t);
  }
  const active = allowedTabs.find((t) => t.id === requested) ?? allowedTabs[0];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="مركز المستخدمين"
        subtitle="كل ما يخص المستخدمين وبياناتهم في مكان واحد: الملف والإجراءات، إدارة المستخدمين، التحليلات، الطلبات، الدفعات، الكريدت، الملفات."
        badge="users.read"
        permissionKey="users.read"
      />

      {/* التابات — الظاهر منها فقط اللي عندها صلاحية */}
      <nav className="flex items-center gap-1.5 flex-wrap border-b border-slate-800 pb-px">
        {allowedTabs.map((t) => (
          <Link
            key={t.id}
            href={`/admin/subscriptions?tab=${t.id}`}
            className={`text-xs font-bold px-3 py-2 rounded-t-lg transition-colors ${
              t.id === active.id
                ? "bg-amber-500/15 text-amber-300 border-b-2 border-amber-400"
                : "text-slate-400 hover:text-amber-300"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {requested !== active.id && requested !== "profile" ? (
        <AdminNotice tone="amber">
          التاب المطلوب غير متاح بصلاحياتك — اتعرض «{active.label}» بدلًا منه.
        </AdminNotice>
      ) : null}

      {active.id === "profile" ? <ProfileSection searchParams={Promise.resolve(sp)} /> : null}
      {active.id === "users" ? <UsersSection searchParams={Promise.resolve(sp)} /> : null}
      {active.id === "analytics" ? <AnalyticsSection /> : null}
      {active.id === "requests" ? <RequestsSection /> : null}
      {active.id === "payments" ? <PaymentsSection /> : null}
      {active.id === "credits" ? <GrantsSection /> : null}
      {active.id === "files" ? <FilesSection searchParams={Promise.resolve(sp)} /> : null}
    </div>
  );
}
