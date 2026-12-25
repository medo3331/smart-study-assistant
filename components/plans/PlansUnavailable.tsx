"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

/**
 * حالة خطأ موحّدة لصفحات الباقات.
 *
 * ⚠️ السبب: كان في `app/plans` و`app/checkout` **fallback** بقيم باقات مكتوبة
 * في الكود. لو فشل استعلام `subscription_plans` كان المستخدم يشوف أسعارًا
 * وحدودًا قديمة — أي بيانات كاذبة تُقرأ كأنها حقيقية. الآن: القاعدة هي
 * المصدر الوحيد، وفشلها يُعرض كخطأ صريح قابل لإعادة المحاولة.
 */
export default function PlansUnavailable({
  title = "تعذّر تحميل الخطط",
  message = "حدث خطأ في تحميل الخطط. جرّب تاني.",
}: {
  title?: string;
  message?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <main
      dir="rtl"
      className="min-h-[60vh] flex items-center justify-center px-4 py-16 bg-[var(--bg)] text-[var(--text)]"
    >
      <div
        role="alert"
        className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-6 text-center"
      >
        <h1 className="text-xl font-extrabold text-[var(--text)] mb-2">{title}</h1>
        <p className="text-sm text-[var(--text-muted)] mb-6 leading-relaxed">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => startTransition(() => router.refresh())}
            disabled={isPending}
            className="rounded-xl bg-[var(--interactive)]/20 px-5 py-2.5 text-sm font-bold text-[var(--interactive-ink)] hover:bg-[var(--interactive)]/30 disabled:opacity-60 transition"
          >
            {isPending ? "جارٍ المحاولة…" : "إعادة المحاولة"}
          </button>
          <Link
            href="/dashboard"
            className="rounded-xl border border-[var(--border-strong)] px-5 py-2.5 text-sm font-bold text-[var(--text-muted)] hover:text-[var(--text)] transition"
          >
            رجوع
          </Link>
        </div>
      </div>
    </main>
  );
}
