"use client";
import { useTheme } from "@/theme/ThemeProvider";

/* أيقونات مرسومة بالسطر بدل الإيموجي — زي TopControls في اللاندينج */
function SunIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 14.6A8.6 8.6 0 1 1 9.4 3.5a6.8 6.8 0 0 0 11.1 11.1Z" />
    </svg>
  );
}

/* زرار تبديل المود (فاتح/غامق) — مثبت أعلى صفحة الداشبورد (fixed) ويفضل
   ظاهر مع السكرول. تغيير الثيمات الكامل بيفضل من الإعدادات؛ الزرار ده
   للتبديل السريع بين المودين بس. */
export function DashboardModeToggle() {
  const { mode, toggle } = useTheme();

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={mode === "dark" ? "التحويل للوضع الفاتح" : "التحويل للوضع الغامق"}
      title={mode === "dark" ? "الوضع الفاتح" : "الوضع الغامق"}
      className="fixed z-50 flex h-11 w-11 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition-colors duration-200"
      style={{
        top: "1rem",
        insetInlineEnd: "1rem",
        backgroundColor: "color-mix(in srgb, var(--surface-1) 82%, transparent)",
        borderColor: "var(--border)",
        color: "var(--text)",
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "var(--border-strong)")}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
    >
      {mode === "dark" ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}
