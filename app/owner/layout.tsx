import Link from "next/link";
import { Bot, ClipboardList, Crown, LayoutDashboard, Users } from "lucide-react";
import { requireAdminPermission } from "@/lib/admin/auth-check";

/**
 * 👑 غلاف Owner Command Center — للمالك فقط (site.owner).
 *
 * الحارس server-side في اللإayout نفسه + كل صفحة بتعيد الفرض — الوصول
 * المباشر بالرابط مرفوض. الأدمن العادي مش بيشوف المسار ده خالص
 * (site.owner مش من صلاحياته بحكم ADMIN_PERMISSION_MAP).
 */
export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  await requireAdminPermission("site.owner");

  const links = [
    { href: "/owner", label: "النظرة العامة", icon: LayoutDashboard },
    { href: "/owner/students", label: "الطلاب", icon: Users },
    { href: "/owner/ai", label: "المساعد الذكي", icon: Bot },
    { href: "/owner/operations", label: "العمليات والتقارير", icon: ClipboardList },
  ];

  return (
    <div className="min-h-screen bg-[var(--app-bg,#090d16)] text-white" dir="rtl">
      <nav className="sticky top-0 z-50 bg-slate-950/90 backdrop-blur border-b border-amber-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-4 flex-wrap">
            <Link href="/owner" className="text-amber-400 font-extrabold text-base sm:text-lg flex items-center gap-2">
              <Crown size={20} /> Owner Command Center
            </Link>
            <div className="flex items-center gap-1">
              {links.map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-amber-300 px-2.5 py-1.5 rounded-lg hover:bg-amber-500/10"
                >
                  <Icon size={14} /> {label}
                </Link>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] bg-amber-500/10 text-amber-300 px-2 py-1 rounded whitespace-nowrap">
              المالك (Owner)
            </span>
            <Link href="/admin" className="text-[10px] sm:text-[11px] bg-slate-800 text-slate-300 px-2 py-1 rounded hover:bg-slate-700 whitespace-nowrap">
              لوحة الأدمن
            </Link>
          </div>
        </div>
      </nav>
      <main className="max-w-7xl mx-auto p-4 sm:p-6 md:p-8">{children}</main>
    </div>
  );
}
