/**
 * /api/lesson/whiteboard/versions — سجل إصدارات سبورة الدرس.
 *
 * الطالب بيقدر يحفظ نسخ من سبورته في أي لحظة (قبل تعديل كبير مثلًا)
 * ويفتحها بعدين أو يرجّع لنسخة سابقة.
 *
 *   GET    ?dayId=...        ⇒ قائمة إصدارات الدرس (من غير الـ lesson الكامل)
 *   POST   { dayId, label?, lesson } ⇒ حفظ إصدار جديد
 *   DELETE { id }            ⇒ حذف إصدار milik المستخدم فقط
 *
 * الأمان: requireUser + rate limit + RLS على مستوى الدATABASE.
 * صفر تكلفة كريديت — دي عملية تخزين محلية بس.
 */
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { readWhiteboardLesson } from "@/lib/lesson/whiteboard/types";
import {
  readVersionLabel,
  readVersionLesson,
  rowToSummary,
  rowToDetail,
  buildVersionInsert,
  MAX_VERSIONS_IN_LIST,
  type WhiteboardVersionRow,
} from "@/lib/lesson/whiteboard/versions";

function badRequest(message: string, code: string) {
  return NextResponse.json({ error: { message, code } }, { status: 400 });
}

async function loadDay(supabase: SupabaseClient, userId: string, dayId: string) {
  const { data } = await supabase
    .from("study_days")
    .select("id, topic")
    .eq("id", dayId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

/* ─────────────────────────────── GET ─────────────────────────────── */

export async function GET(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`whiteboard-versions:read:${user.id}`, 60, 60_000, "message");
    if (limited) return limited;

    const url = new URL(req.url);
    const dayId = clampText(url.searchParams.get("dayId") ?? "", 64).trim();
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    // ?id= ⇒ تفاصيل إصدار واحد بالـ lesson الكامل (للاستعادة).
    const versionId = clampText(url.searchParams.get("id") ?? "", 64).trim();
    if (versionId) {
      const { data: row, error } = await supabase
        .from("whiteboard_versions")
        .select("id, user_id, day_id, label, lesson, created_at")
        .eq("id", versionId)
        .eq("user_id", user.id)
        .eq("day_id", dayId)
        .maybeSingle();
      if (error) {
        console.error("whiteboard-versions GET detail error:", error);
        return NextResponse.json({ error: { message: "مقدرش أجيب الإصدار دلوقتي.", code: "FETCH_FAILED" } }, { status: 500 });
      }
      const detail = row ? rowToDetail(row as WhiteboardVersionRow) : null;
      if (!detail) {
        return NextResponse.json({ error: { message: "الإصدار غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
      }
      return NextResponse.json({ ok: true, version: detail });
    }

    // نتأكد إن الدرس ملك المستخدم قبل أي حاجة.
    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const { data: rows, error } = await supabase
      .from("whiteboard_versions")
      .select("id, user_id, day_id, label, lesson, created_at")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .order("created_at", { ascending: false })
      .limit(MAX_VERSIONS_IN_LIST);

    if (error) {
      console.error("whiteboard-versions GET error:", error);
      return NextResponse.json(
        { error: { message: "مقدرش أجيب الإصدارات دلوقتي. جرّب تاني.", code: "FETCH_FAILED" } },
        { status: 500 }
      );
    }

    const versions = ((rows ?? []) as WhiteboardVersionRow[]).map(rowToSummary);
    return NextResponse.json({ ok: true, versions });
  } catch (error) {
    console.error("whiteboard-versions GET error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

/* ─────────────────────────────── POST ─────────────────────────────── */

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`whiteboard-versions:write:${user.id}`, 30, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const dayId = typeof body?.dayId === "string" ? clampText(body.dayId, 64).trim() : "";
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    // نتأكد إن الدرس ملك المستخدم.
    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const label = readVersionLabel(body?.label);
    const lesson = readVersionLesson(body?.lesson);
    if (!lesson) {
      return badRequest("درس السبورة غير صالح — تأكد إنه فيه فصول ومقاطع.", "BAD_LESSON");
    }

    const insert = buildVersionInsert({ userId: user.id, dayId, label, lesson });
    if (!insert) {
      return badRequest("بيانات الإصدار غير صالحة.", "BAD_VERSION");
    }

    const { data: row, error } = await supabase
      .from("whiteboard_versions")
      .insert(insert)
      .select("id, user_id, day_id, label, lesson, created_at")
      .single();

    if (error || !row) {
      console.error("whiteboard-versions POST error:", error);
      return NextResponse.json(
        { error: { message: "الحفظ فشل — حاول تاني.", code: "SAVE_FAILED" } },
        { status: 500 }
      );
    }

    const detail = rowToDetail(row as WhiteboardVersionRow);
    if (!detail) {
      return NextResponse.json(
        { error: { message: "الحفظ تم لكن القراءة فشلت — جرّب تاني.", code: "READ_FAILED" } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, version: detail }, { status: 201 });
  } catch (error) {
    console.error("whiteboard-versions POST error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء الحفظ.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

/* ─────────────────────────────── DELETE ─────────────────────────────── */

export async function DELETE(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`whiteboard-versions:delete:${user.id}`, 30, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const id = typeof body?.id === "string" ? clampText(body.id, 64).trim() : "";
    if (!id) return badRequest("مفيش معرّف إصدار.", "BAD_ID");

    // RLS بتضمن إن المستخدم بيقدر يحذف صفحاته بس — لكن نتأكد إضافيًا.
    const { data: existing } = await supabase
      .from("whiteboard_versions")
      .select("id")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: { message: "الإصدار غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const { error } = await supabase.from("whiteboard_versions").delete().eq("id", id).eq("user_id", user.id);

    if (error) {
      console.error("whiteboard-versions DELETE error:", error);
      return NextResponse.json(
        { error: { message: "الحذف فشل — حاول تاني.", code: "DELETE_FAILED" } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("whiteboard-versions DELETE error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء الحذف.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}
