// app/api/workspace-lesson/route.ts
//
// 🚪 بوابة «مساحة الدرس» للملفات والمحاضرات — يضمن درس الظل ويرجّع رابطه.
//
// أول ضغطة على «مساحة الدرس» لملف/محاضرة: يبني درسًا ظلًا في مكتبة مساحة العمل
// المخفية (xp_reward = 0 — بدون XP) ويزرع نص المصدر كـ source_material، وبعدها
// بيرجّع نفس dayId دايمًا. الواجهة تحوّل المستخدم لـ /lesson/[dayId] — ستوديو
// درس الخطة نفسه بالحرف (نفس التابات ونفس الأدوات).

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { ensureWorkspaceLessonDay } from "@/lib/workspace-library";

export async function POST(request: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;
  if (!user) return NextResponse.json({ error: { message: "غير مصرّح." } }, { status: 401 });

  let body: { kind?: unknown; id?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { message: "طلب غير صالح." } }, { status: 400 });
  }

  const kind = body.kind === "material" || body.kind === "lecture" ? body.kind : null;
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!kind || !id || id.length > 64) {
    return NextResponse.json(
      { error: { message: "نوع أو معرّف المصدر غير صالح." } },
      { status: 400 },
    );
  }

  const result = await ensureWorkspaceLessonDay(supabase, user.id, kind, id);
  if (!result.ok) {
    return NextResponse.json(
      { error: { message: result.error } },
      { status: result.error.includes("مش موجود") ? 404 : 500 },
    );
  }

  return NextResponse.json({ ok: true, dayId: result.dayId, href: `/lesson/${result.dayId}` });
}
