import { cn } from "@/lib/cn";
import type { NavItem } from "@/lib/types";
import type { ReactNode } from "react";

interface SidebarProps {
  items: NavItem[];
  user: { name: string; initials: string };
  className?: string;
  /** سطر تحت الاسم — الحالة الحقيقية بدل النص الثابت القديم. */
  subtitle?: string;
  /** كتلة أسفل الشريط (فوق chip المستخدم) — زي رصيد الكوينز. */
  footer?: ReactNode;
}

/**
 * Fixed-width RTL sidebar. Spacing uses only the 4/8/16/24 scale.
 * Each item is a uniformly-sized row with a 40px IconBadge + label; the active
 * item gets a brand pill. Hover/focus states match the Button component.
 */
export function Sidebar({ items, user, className, subtitle, footer }: SidebarProps) {
  return (
    <aside
      className={cn(
        "hidden w-64 shrink-0 flex-col gap-6 border-l border-[var(--line)] bg-[var(--surface-1)]/40 p-6 md:flex",
        className
      )}
    >
      {/* Brand */}
      <div className="flex items-center gap-2 px-1">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)] font-bold text-[var(--on-accent)]">
          M
        </span>
        <span className="text-lg font-bold text-[var(--white)]">Magicly</span>
      </div>

      {/* Nav */}
      <nav className="flex flex-col gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.label}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "flex h-11 items-center gap-3 rounded-2xl px-3 text-sm font-medium transition-colors",
                item.active
                  ? "bg-[var(--accent)]/15 text-[var(--accent-ink)]"
                  : "text-[var(--muted)] hover:bg-[var(--panel-tint)] hover:text-[var(--white)]"
              )}
            >
              <Icon size={18} aria-hidden />
              <span>{item.label}</span>
            </a>
          );
        })}
      </nav>

      {/* Optional footer block (e.g. real coins balance → store) */}
      {footer}

      {/* User chip at the bottom */}
      <div className="mt-auto flex items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--panel-tint)] p-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)]/20 font-bold text-[var(--accent-ink)]">
          {user.initials}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[var(--white)]">{user.name}</p>
          {subtitle && (
            <p className="truncate text-xs text-[var(--muted)]">{subtitle}</p>
          )}
        </div>
      </div>
    </aside>
  );
}
