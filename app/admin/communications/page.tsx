import Link from "next/link";
import { Megaphone, Mail, MessageSquare, Star } from "lucide-react";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { hasPermission, type AdminPermissionKey } from "@/lib/auth-roles";
import { AdminNotice, AdminPageHeader } from "@/components/admin/ui";
import { AnnouncementsSection } from "@/app/admin/announcements/AnnouncementsSection";
import { MessagingSection } from "@/app/admin/messaging/MessagingSection";
import { EmailCampaignsSection } from "@/app/admin/announcement-emails/EmailCampaignsSection";
import { TestimonialsSection } from "@/app/admin/testimonials/TestimonialsSection";

/**
 * 📣 مركز الاتصالات — الصفحة الموحّدة (بدل 4 صفحات متفرقة)، مقسّمة بالوظيفة:
 *   ١) إشعارات المنصة: تنبيه سريع داخل التطبيق لجمهور محدد.
 *   ٢) الرسائل: رسالة موجهة (لكل المستخدمين أو واحد) — داخل المنصة + بريد،
 *      وتحتها سجل تسليم كل البريد المرسل من المنصة.
 *   ٣) حملات البريد: حملة بريدية كاملة (قوالب، مستلمون، مراجعة قبل الإرسال).
 *   ٤) آراء المستخدمين: مراجعة التقييمات والموافقة على نشرها.
 * المسارات القديمة بتعمل redirect للتاب المناسب.
 */

type TabDef = { id: string; label: string; icon: typeof Megaphone; permission: AdminPermissionKey };

const TABS: TabDef[] = [
  { id: "announcements", label: "إشعارات المنصة", icon: Megaphone, permission: "announcements.manage" },
  { id: "messaging", label: "الرسائل والتسليم", icon: MessageSquare, permission: "announcements.manage" },
  { id: "email-campaigns", label: "حملات البريد", icon: Mail, permission: "announcements.manage" },
  { id: "testimonials", label: "آراء المستخدمين", icon: Star, permission: "announcements.manage" },
];

export const dynamic = "force-dynamic";

export default async function AdminCommunicationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const { user, isOwner, supabase } = await requireAdminPermission("announcements.manage");

  const requested = sp.tab ?? "announcements";
  const allowedTabs: TabDef[] = [];
  for (const t of TABS) {
    const ok = isOwner || (await hasPermission(supabase, user.id, user.email ?? null, t.permission));
    if (ok) allowedTabs.push(t);
  }
  const active = allowedTabs.find((t) => t.id === requested) ?? allowedTabs[0];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="مركز الاتصالات"
        subtitle="كل ما بتوصل به للمستخدمين في مكان واحد — إشعارات، رسائل، بريد، ومراجعة الآراء."
        badge="announcements.manage"
        permissionKey="announcements.manage"
      />

      {/* دليل سريع — امتى تستخدم إيه (التقسيم الصح بين الأدوات) */}
      <AdminNotice tone="default" title="امتى تستخدم إيه؟">
        <ul className="list-disc pr-5 space-y-1 text-[11px] leading-relaxed">
          <li><strong>إشعار سريع داخل المنصة</strong> لجمهور محدد (الكل / الطلاب / الخريجون...) ← تاب «إشعارات المنصة».</li>
          <li><strong>رسالة موجهة</strong> لمستخدم واحد بالـUUID أو للكل، داخل المنصة وبالبريد ← تاب «الرسائل والتسليم» (وسجل تسليم كل بريد صادر تحت فيه).</li>
          <li><strong>حملة بريدية كاملة</strong> بمستلمين مختارين ومراجعة قبل الإرسال ← تاب «حملات البريد».</li>
          <li>مش للإرسال — <strong>مراجعة تقييمات المستخدمين</strong> قبل ظهورها على الموقع ← تاب «آراء المستخدمين».</li>
        </ul>
      </AdminNotice>

      {/* التابات */}
      <nav className="flex items-center gap-1.5 flex-wrap border-b border-slate-800 pb-px">
        {allowedTabs.map((t) => {
          const Icon = t.icon;
          return (
            <Link
              key={t.id}
              href={`/admin/communications?tab=${t.id}`}
              className={`text-xs font-bold px-3 py-2 rounded-t-lg transition-colors flex items-center gap-1.5 ${
                t.id === active.id
                  ? "bg-amber-500/15 text-amber-300 border-b-2 border-amber-400"
                  : "text-slate-400 hover:text-amber-300"
              }`}
            >
              <Icon size={13} /> {t.label}
            </Link>
          );
        })}
      </nav>

      {requested !== active.id && requested !== "announcements" ? (
        <AdminNotice tone="amber">
          التاب المطلوب غير متاح بصلاحياتك — اتعرض «{active.label}» بدلًا منه.
        </AdminNotice>
      ) : null}

      {active.id === "announcements" ? <AnnouncementsSection /> : null}
      {active.id === "messaging" ? <MessagingSection searchParams={Promise.resolve(sp)} /> : null}
      {active.id === "email-campaigns" ? <EmailCampaignsSection /> : null}
      {active.id === "testimonials" ? <TestimonialsSection searchParams={Promise.resolve(sp)} /> : null}
    </div>
  );
}
