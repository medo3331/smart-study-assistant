"use client";

import { useLessonStudio } from "./LessonStudioProvider";

/* ==========================================================================
   StudioSideRail — قائمة جانبية رائسية للأدوات (زي جوجل Docs):
   شريط أيقونات رأسي ثابت على الديسكتوب — كل الأدوات في مكان واحد:
   Magic · النوتة · السبورة · أدوات المذاكرة.
   - لوحة Dock بتفتح جنب المحتوى (60/40) زي ما هي — الريل مجرد نقطة وصول سريعة.
   - الموبايل (< lg) مغطى بالـ Bottom Bar الموجود — الريل ديسكتوب بس.
   ========================================================================== */

export default function StudioSideRail() {
  const { activeTab, setActiveTab, dockId, toggleDock } = useLessonStudio();

  const items = [
    {
      id: "tutor",
      icon: "✨",
      label: "Magic",
      active: dockId === "tutor",
      title: "Magic — اسأل المساعد جنب الشرح",
      onClick: () => toggleDock("tutor"),
    },
    {
      id: "notebook",
      icon: "📝",
      label: "النوتة",
      active: dockId === "notebook" || activeTab === "notes",
      title: "النوتة المرتبطة بالدرس — تفتح جنب الشرح",
      onClick: () => toggleDock("notebook"),
    },
    {
      id: "whiteboard",
      icon: "🎨",
      label: "السبورة",
      active: activeTab === "whiteboard",
      title: "السبورة التعليمية — Magic يرسم ويشرح بالصوت",
      onClick: () => setActiveTab("whiteboard"),
    },
    {
      id: "tools",
      icon: "🧰",
      label: "الأدوات",
      active: dockId === "tools",
      title: "أدوات المذاكرة — كروت، ملخصات، خريطة مفاهيم…",
      onClick: () => toggleDock("tools"),
    },
  ] as const;

  return (
    <aside
      dir="rtl"
      aria-label="أدوات الدرس السريعة"
      className="hidden lg:flex lg:flex-col gap-1.5 shrink-0 self-start sticky top-4 rounded-2xl border border-[var(--border)] bg-[var(--card-primary)]/70 backdrop-blur-xl p-1.5"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={item.onClick}
          aria-pressed={item.active}
          title={item.title}
          className={`flex w-14 flex-col items-center gap-0.5 rounded-xl px-1.5 py-2 min-h-[52px] transition ${
            item.active
              ? "bg-ink text-paper-2"
              : "text-ink-soft hover:text-ink hover:bg-[var(--card-secondary)]"
          }`}
        >
          <span aria-hidden className="text-lg leading-none">
            {item.icon}
          </span>
          <span className="text-[9.5px] font-bold leading-none">{item.label}</span>
        </button>
      ))}
    </aside>
  );
}
