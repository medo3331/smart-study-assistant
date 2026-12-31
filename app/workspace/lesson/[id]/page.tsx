/* ======================================================================
   🚪 بوابة «مساحة الدرس» — /workspace/lesson/[id] (توحيد ستوديو الدرس)

   كل ملف/محاضرة في مكتبة الطالب ليه درس حقيقي في مكتبة مساحة العمل المخفية
   (lib/workspace-library.ts) — البوابة بتضمن الدرس وبتحوّل على /lesson/[dayId]:
   ستوديو درس الخطة نفسه بالحرف (نفس التابات: ابدأ/افهم/السبورة/النوتة/
   المختبر/اختبر فهمك + نفس أدوات المذاكرة وMagic والإكمال).

   ⚠️ Server Component: RLS شغّال + فلتر صريح بـ user_id.
   فشل ضمان الدرس ⇒ صفحة خطأ ودّية بشرح السبب (بدون crash).
   ====================================================================== */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ensureWorkspaceLessonDay } from "@/lib/workspace-library";

export const metadata: Metadata = {
  title: "مساحة الدرس — Magicly",
  description: "نفس تجربة درس الخطة كاملة: الشرح، Magic، المصادر، والاختبارات.",
};

export default async function WorkspaceLessonGatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ whiteboard?: string | string[] }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  // 🎨 «اشرح على السبورة» من Workspace — نمرّر الباراميتر للدرس بعد ضمانه.
  const autoWhiteboard =
    sp.whiteboard === "auto" ||
    (Array.isArray(sp.whiteboard) && sp.whiteboard.includes("auto"));
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/workspace/lesson/${id}`);

  // محاضرة ولا ملف؟ — نفس ترتيب البحث القديم: lectures أولًا ثم materials.
  const { data: lecture } = await supabase
    .from("lectures")
    .select("id")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  const kind = lecture ? ("lecture" as const) : ("material" as const);
  if (!lecture) {
    const { data: material } = await supabase
      .from("materials")
      .select("id")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!material) notFound();
  }

  const result = await ensureWorkspaceLessonDay(supabase, user.id, kind, id);
  if (result.ok) {
    redirect(`/lesson/${result.dayId}${autoWhiteboard ? "?whiteboard=auto" : ""}`);
  }

  // فشل ضمان الدرس — صفحة هادئة بشرح السبب بدل انهيار المسار.
  return (
    <div className="min-h-[60vh] grid place-items-center p-6" dir="rtl">
      <div className="mx-auto max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--card-primary)] p-8 text-center space-y-3">
        <p className="text-3xl" aria-hidden>
          🚧
        </p>
        <h1 className="text-base font-extrabold text-ink">مساحة الدرس غير متاحة حاليًا</h1>
        <p className="text-[13px] text-ink-soft leading-relaxed">
          حصلت مشكلة في تجهيز الدرس: {result.error}
          <br />
          جرّب تاني، ولو فضلت المشكلة شغّل migration مساحة العمل (db/179) في Supabase.
        </p>
        <Link href="/dashboard/workspace" className="btn btn-marker text-sm px-4 py-2.5 inline-block">
          رجوع لمساحة العمل
        </Link>
      </div>
    </div>
  );
}
