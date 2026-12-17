import Link from "next/link";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { hasPermission, type AdminPermissionKey } from "@/lib/auth-roles";
import { AdminNotice, AdminPageHeader } from "@/components/admin/ui";
import { AiOverviewSection } from "@/app/admin/ai-overview/AiOverviewSection";
import { AiUsageSection } from "@/app/admin/ai-usage/AiUsageSection";
import { AiCostsSection } from "@/app/admin/ai-costs/AiCostsSection";
import { AiTelemetrySection } from "@/app/admin/ai-telemetry/AiTelemetrySection";
import { RuntimeErrorsSection } from "@/app/admin/runtime-errors/RuntimeErrorsSection";
import { ProviderHealthSection } from "@/app/admin/ai-providers/ProviderHealthSection";

/**
 * 🤖 مراقبة AI — الصفحة الموحّدة (بدل 5 صفحات متفرقة):
 *   نظرة عامة، استخدام AI، التكاليف، المراقبة التقنية، أخطاء Runtime.
 * التابات بتظهر حسب الصلاحية وكل تاب بيفرض صلاحيته server-side.
 * المسارات القديمة بتعمل redirect هنا.
 */

type TabDef = { id: string; label: string; permission: AdminPermissionKey };

const TABS: TabDef[] = [
  { id: "overview", label: "نظرة عامة", permission: "audit.read" },
  { id: "usage", label: "استخدام AI", permission: "audit.read" },
  { id: "costs", label: "التكاليف", permission: "plans.manage" },
  { id: "telemetry", label: "المراقبة التقنية", permission: "users.read" },
  { id: "errors", label: "أخطاء Runtime", permission: "audit.read" },
  { id: "providers", label: "صحة المزوّدين", permission: "audit.read" },
];

export const dynamic = "force-dynamic";

export default async function AdminAiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const { user, isOwner, supabase } = await requireAdminPermission("users.read");

  const requested = sp.tab ?? "overview";
  const allowedTabs: TabDef[] = [];
  for (const t of TABS) {
    const ok = isOwner || (await hasPermission(supabase, user.id, user.email ?? null, t.permission));
    if (ok) allowedTabs.push(t);
  }
  const active = allowedTabs.find((t) => t.id === requested) ?? allowedTabs[0];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="مراقبة AI"
        subtitle="حالة الموديلات والمزوّدين، الاستخدام، التكاليف، المحاولات التقنية، وأخطاء الإنتاج — في مكان واحد."
        badge="حسب التاب"
        permissionKey="users.read"
      />

      <nav className="flex items-center gap-1.5 flex-wrap border-b border-slate-800 pb-px">
        {allowedTabs.map((t) => (
          <Link
            key={t.id}
            href={`/admin/ai?tab=${t.id}`}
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

      {requested !== active.id && requested !== "overview" ? (
        <AdminNotice tone="amber">
          التاب المطلوب غير متاح بصلاحياتك — اتعرض «{active.label}» بدلًا منه.
        </AdminNotice>
      ) : null}

      {active.id === "overview" ? <AiOverviewSection /> : null}
      {active.id === "usage" ? <AiUsageSection searchParams={Promise.resolve(sp)} /> : null}
      {active.id === "costs" ? <AiCostsSection /> : null}
      {active.id === "telemetry" ? <AiTelemetrySection /> : null}
      {active.id === "errors" ? <RuntimeErrorsSection searchParams={Promise.resolve(sp)} /> : null}
      {active.id === "providers" ? <ProviderHealthSection refresh={sp.refresh === "1"} /> : null}
    </div>
  );
}
