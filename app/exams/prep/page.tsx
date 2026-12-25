/* ======================================================================
   /exams/prep — رحلة الاستعداد للامتحان (Phase 1)
   ----------------------------------------------------------------------
   مدخل الرحلة المُوجَّهة: بيانات المادة/الموعد/الدرجة المستهدفة → خطة
   مقترحة → مراجعة الطالب واعتمادها. تبقى متمّمة لصفحة /exams (الامتحان
   المنفرد يبقى متاحاً كما هو في تبويب «امتحاناتي»).
   ====================================================================== */

import type { Metadata } from "next";

import Link from "next/link";

import { ExamPrepWizard } from "@/components/exams/ExamPrepWizard";

export const metadata: Metadata = {
  title: "رحلة الاستعداد للامتحان — Magicly",
  description:
    "حدد مادتك وموعد امتحانك ودرجتك المستهدفة، واحصل على خطة استعداد كاملة تراجعها وتعتمدها، تتعدّل تلقائياً حسب أدائك.",
};

export default function ExamPrepPage() {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8">
      <header className="mb-6 flex items-center justify-between">
        <Link
          href="/exams"
          className="rounded-lg border px-3 py-1.5 text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/10"
        >
          ← امتحاناتي
        </Link>
        <Link
          href="/diagnostic"
          className="text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
        >
          اختبار تشخيصي
        </Link>
      </header>
      <ExamPrepWizard />
    </div>
  );
}
