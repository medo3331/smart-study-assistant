import { requireAdminPermission } from "@/lib/admin/auth-check";
import { AdminNotice, AdminPageHeader } from "@/components/admin/ui";
import { AssistantChat } from "./AssistantChat";

/**
 * 🤖 مساعد الأدمن الذكي — صفحة واحدة للدردشة مع المساعد.
 * المساعد بيوفر وقت الأدمن: بحث الطلبة، ملفاتهم، تجهيز وترتيب طلبات
 * الاشتراكات، وكتابة ردود جاهزة — وكل إجراء بيستنى موافقة الأدمن.
 */
export const dynamic = "force-dynamic";

export default async function AdminAssistantPage() {
  const { user } = await requireAdminPermission("users.read");

  const adminName = (user.email ?? "").split("@")[0] || "الأدمن";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="مساعد الأدمن الذكي"
        subtitle="بحث الطلبة وملفاتهم، تجهيز طلبات الاشتراكات وترتيبها، وصياغة ردود للطلبة — والتنفيذ دايمًا بموافقتك."
        badge="users.read"
        permissionKey="users.read"
      />
      <AssistantChat adminName={adminName} />
    </div>
  );
}
