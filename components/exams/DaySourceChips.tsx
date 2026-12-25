/* ============================================================================
   📖 رقائق مصادر اليوم — مشتركة بين كارت الخطة (الداشبورد) ولوحة الزنقة.

   كل رقاقة = رابط مباشر لمساحة الدرس (/workspace/lesson/[id]) — المحاضرة
   من `lectures` والمستند من `materials` (مسار 24ج: كل ملف يبقى درس).

   Component غبي عن قصد: العناوين تتحمّل عند المستهلك (سيرفر أو كلاينت)
   — هنا عرض فقط. الفشل في العناوين غير قاتل: اسم افتراضي.
   ============================================================================ */

import Link from "next/link";

import type { ExamPlanDay } from "@/lib/exam-plans";

export function DaySourceChips({
  day,
  titles,
}: {
  day: ExamPlanDay;
  titles: Record<string, string>;
}) {
  const refs = [
    ...day.lectureIds.map((id) => ({ id, fallback: "محاضرة" })),
    ...day.documentIds.map((id) => ({ id, fallback: "مستند" })),
  ];
  if (refs.length === 0) return null;
  return (
    <span className="flex items-center gap-1.5 flex-wrap pt-1">
      {refs.map(({ id, fallback }) => (
        <Link
          key={id}
          href={`/workspace/lesson/${id}`}
          className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper-2 px-2 py-0.5 mono text-[10px] text-ink-soft hover:text-ink hover:border-rule-strong transition-colors"
        >
          <span aria-hidden>📖</span>
          <span className="max-w-40 truncate">{titles[id] ?? fallback}</span>
        </Link>
      ))}
    </span>
  );
}
