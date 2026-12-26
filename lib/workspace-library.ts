// lib/workspace-library.ts
//
// 🗄️ مكتبة مساحة العمل — درس حقيقي لكل ملف/محاضرة (توحيد ستوديو الدرس).
//
// ستوديو درس الخطة كله مخزّن في `lesson_content` ومرتبط بمفتاح أجنبي بجدول
// study_days (db/46) — فتوحيد «مساحة الدرس» للملفات والمحاضرات معناه إن كل
// ملف/محاضرة يبقى له «درس ظل» في نفس الجداول:
//   • مكتبة مخفية: study_configs بـ category مميّز (بيتفلتر من قوائم الكورسات
//     والداشبورد والتقدم — فلترة JS على القيمة الثابتة تحت).
//   • mapping: materials.workspace_day_id / lectures.workspace_day_id (db/179).
//   • بدون XP: xp_reward = 0 (قرار المستخدم — المذاكرة من ملفاتك بدون نقاط).
//   • مفتوح دايمًا: صف في study_day_unlocks (cost_paid = 0) عشان القفل التسلسلي
//     مايسدّش الدرس التاني في المكتبة.
//   • مصدر الشرح: نص الملف/تفريغ المحاضرة يتحوّل lesson_content.source_material
//     (نفس مسار Content Pipeline) — الشرح بنظام الاقتباسات من مصادرك فعليًا.
//
// الدوال هنا server-side (SupabaseClient بجلسة المستخدم — RLS شغّال).

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSourceMaterial } from "@/lib/lesson/source-material";

/** قيمة category المميّزة لمكتبة الظل — الفلترة كلها في الكود على النص ده. */
export const WORKSPACE_LIBRARY_CATEGORY = "مكتبة مساحة العمل (داخلية)";

/** اسم المادة المعروض للمكتبة (لو ظهر في أي مكان إداري). */
export const WORKSPACE_LIBRARY_SUBJECT = "مكتبتي";

/** دروس المكتبة بدون XP — صفر = مسموح في complete_study_day (0..500). */
const WORKSPACE_LIBRARY_XP_REWARD = 0;

/** هل الـ config ده من مكتبة الظل؟ — الفلتر الموحّد في كل القوائم. */
export function isWorkspaceLibraryCategory(category: string | null | undefined): boolean {
  return category === WORKSPACE_LIBRARY_CATEGORY;
}

/** أقصى حروف لوصف الدرس الظل (ملخص أو مقتطف) — يكفي التوليد الاحتياطي. */
const MAX_DESCRIPTION_CHARS = 1_500;

/** أقصى حروف للمادة المزروعة كوحدات (buildSourceMaterial عنده سقف 60k). */
const MAX_SOURCE_SEED_CHARS = 60_000;

/** تقسيم نص طويل لوحدات: فقرات أولاً، ولو مفيش فقرات — قطع ثابت. */
function textToUnits(text: string): { number: number; text: string }[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 40);
  const base = paragraphs.length > 0 ? paragraphs : chunkText(clean, 2_000);
  return base.slice(0, 120).map((p, i) => ({ number: i + 1, text: p }));
}

function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks;
}

type EnsureResult = { ok: true; dayId: string } | { ok: false; error: string };

/**
 * يضمن وجود درس ظل للملف/المحاضرة ويرجّع dayId بتاعه — idempotent:
 * أول نداء يبني الدرس ويزرع المصدر، والباقي بيرجّعوا نفس dayId.
 */
export async function ensureWorkspaceLessonDay(
  supabase: SupabaseClient,
  userId: string,
  kind: "material" | "lecture",
  id: string,
): Promise<EnsureResult> {
  const table = kind === "material" ? "materials" : "lectures";

  // ⚠️ select("*") + cast — الأعمدة الجديدة (workspace_day_id من db/179) مش في
  //    inferred types قبل تشغيل الـ migration، والـ select الديناميكي بيبوّظ
  //    الـ parser. RLS + فلتر user_id حاميين الزيادة.
  const { data: item, error: itemError } = await supabase
    .from(table)
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (itemError) return { ok: false, error: itemError.message };
  if (!item) return { ok: false, error: "المصدر مش موجود في مكتبتك." };

  type ItemRow = {
    id: string;
    title: string | null;
    original_filename?: string | null;
    content?: string | null;
    transcript_text?: string | null;
    summary?: string | null;
    workspace_day_id?: string | null;
  };
  const row = item as unknown as ItemRow;

  // ١) الدرس موجود من قبل؟ — نتحقق إنه لسه موجود فعلًا (on delete set null).
  if (row.workspace_day_id) {
    const { data: day } = await supabase
      .from("study_days")
      .select("id")
      .eq("id", row.workspace_day_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (day) return { ok: true, dayId: (day as { id: string }).id };
  }

  // ٢) مكتبة الظل — config واحد لكل مستخدم.
  let configId: string | null = null;
  const { data: existingConfig } = await supabase
    .from("study_configs")
    .select("id")
    .eq("user_id", userId)
    .eq("category", WORKSPACE_LIBRARY_CATEGORY)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingConfig) {
    configId = (existingConfig as { id: string }).id;
  } else {
    // نفس شكل إنشاء تراك الضيف في الداشبورد (أقل أعمدة ممكنة).
    const { data: createdConfig, error: configError } = await supabase
      .from("study_configs")
      .insert({
        user_id: userId,
        subject: WORKSPACE_LIBRARY_SUBJECT,
        category: WORKSPACE_LIBRARY_CATEGORY,
        days_count: 0,
        focus_topics: [],
        curriculum_version: 1,
      })
      .select("id")
      .single();
    if (configError || !createdConfig) {
      return { ok: false, error: configError?.message ?? "تعذّر إنشاء مكتبة مساحة العمل." };
    }
    configId = (createdConfig as { id: string }).id;
  }
  if (!configId) return { ok: false, error: "مكتبة مساحة العمل غير متاحة." };

  // ٣) رقم اليوم التالي داخل المكتبة.
  const { data: lastDay } = await supabase
    .from("study_days")
    .select("day_number")
    .eq("config_id", configId)
    .order("day_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextDayNumber = (((lastDay as { day_number: number | null } | null)?.day_number) ?? 0) + 1;

  // ٤) بيانات الدرس من المصدر نفسه.
  const title = ((row.title ?? row.original_filename ?? (kind === "material" ? "مستند" : "محاضرة")) as string)
    .trim()
    .slice(0, 200) || (kind === "material" ? "مستند" : "محاضرة");
  const sourceText = (kind === "material" ? row.content : row.transcript_text) ?? "";
  const description = ((row.summary ?? "") as string).trim().slice(0, MAX_DESCRIPTION_CHARS) ||
    sourceText.trim().slice(0, MAX_DESCRIPTION_CHARS);

  const { data: createdDay, error: dayError } = await supabase
    .from("study_days")
    .insert({
      config_id: configId,
      user_id: userId,
      day_number: nextDayNumber,
      title,
      topic: title,
      description,
      is_completed: false,
      xp_reward: WORKSPACE_LIBRARY_XP_REWARD,
      learning_style: "practical",
    })
    .select("id")
    .single();
  if (dayError || !createdDay) {
    return { ok: false, error: dayError?.message ?? "تعذّر إنشاء درس مساحة العمل." };
  }
  const dayId = (createdDay as { id: string }).id;

  // ٥) مفتوح دايمًا — RPC مخصوصة (security definer): جدول study_day_unlocks
  //    مفيهوش سياسة INSERT للكلاينت، والفتح المبكر العادي بيتمنّ ١٥٠ XP.
  //    best-effort: فشلها معناه الدرس التاني في المكتبة ممكن يتقفل تسلسليًا.
  await supabase.rpc("grant_workspace_library_unlock", { p_day_id: dayId });

  // ٦) الـ mapping على المصدر — لو فشل، الدرس اتبني والنداء الجاي هيبني واحد جديد. best-effort.
  await supabase.from(table).update({ workspace_day_id: dayId }).eq("id", row.id);

  // ٧) زرع مصدر الشرح (source_material) — بنفس عقد Content Pipeline. best-effort:
  //    لو فشل، الستوديو يولّد من topic/description زي أي درس.
  if (sourceText.trim().length >= 120) {
    const material = buildSourceMaterial({
      fileName: title,
      kind: "text",
      units: textToUnits(sourceText.slice(0, MAX_SOURCE_SEED_CHARS)),
      uploadedAt: new Date().toISOString(),
    });
    if (material) {
      await supabase
        .from("lesson_content")
        .upsert(
          { user_id: userId, day_id: dayId, source_material: material, updated_at: new Date().toISOString() },
          { onConflict: "user_id,day_id" },
        );
    }
  }

  return { ok: true, dayId };
}

/* --------------------------------------------------------------------------
   📅 أيام خطة الامتحان — درس حقيقي بنفس معرّف يوم الخطة
   --------------------------------------------------------------------------
   أيام exam_plan_days مش موجودة في study_days، وستوديو الدرس بيقرا من
   study_days بس — يعني رابط يوم الخطة كان بيقع. الحل من غير migration:
   أول ما الطالب يفتح يوم خطة، بنزرع له درس في study_days **بنفس معرّفه**
   (id = يوم الخطة) داخل مكتبة الظل. النتيجة: نفس المعرّف في الخريطة
   وفي الدرس وفي تقدم الكويزات — من غير أي جدول.mapping جديد.
   -------------------------------------------------------------------------- */

export interface PlanDayLike {
  id: string;
  day_number: number;
  title: string;
  description?: string | null;
  is_done?: boolean;
}

/** يضمن درس في study_days ليوم خطة (id idempotent) — best-effort. */
export async function ensureStudyDayForPlanDay(
  supabase: SupabaseClient,
  userId: string,
  planDay: PlanDayLike
): Promise<EnsureResult> {
  // الدرس موجود؟ نرجّعه على طول.
  const { data: existing } = await supabase
    .from("study_days")
    .select("id")
    .eq("id", planDay.id)
    .eq("user_id", userId)
    .maybeSingle();
  if (existing) return { ok: true, dayId: (existing as { id: string }).id };

  // مكتبة الظل — config واحد لكل مستخدم (نفس منطق ensureWorkspaceLessonDay).
  let configId: string | null = null;
  const { data: existingConfig } = await supabase
    .from("study_configs")
    .select("id")
    .eq("user_id", userId)
    .eq("category", WORKSPACE_LIBRARY_CATEGORY)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingConfig) {
    configId = (existingConfig as { id: string }).id;
  } else {
    const { data: createdConfig, error: configError } = await supabase
      .from("study_configs")
      .insert({
        user_id: userId,
        subject: WORKSPACE_LIBRARY_SUBJECT,
        category: WORKSPACE_LIBRARY_CATEGORY,
        days_count: 0,
        focus_topics: [],
        curriculum_version: 1,
      })
      .select("id")
      .single();
    if (configError || !createdConfig) {
      return { ok: false, error: configError?.message ?? "تعذّر تجهيز درس يوم الخطة." };
    }
    configId = (createdConfig as { id: string }).id;
  }
  if (!configId) return { ok: false, error: "مكتبة مساحة العمل غير متاحة." };

  const title = (planDay.title ?? "درس").trim().slice(0, 200) || "درس";
  const { error: dayError } = await supabase.from("study_days").upsert(
    {
      // ⚠️ نفس معرّف يوم الخطة — الخريطة والدرس والتقدم على نفس المفتاح.
      id: planDay.id,
      config_id: configId,
      user_id: userId,
      day_number: planDay.day_number,
      title,
      topic: title,
      description: (planDay.description ?? "").trim().slice(0, MAX_DESCRIPTION_CHARS),
      is_completed: Boolean(planDay.is_done),
      xp_reward: WORKSPACE_LIBRARY_XP_REWARD,
      learning_style: "practical",
    },
    { onConflict: "id" }
  );
  if (dayError) return { ok: false, error: dayError.message };

  // مفتوح دايمًا داخل المكتبة — best-effort.
  await supabase.rpc("grant_workspace_library_unlock", { p_day_id: planDay.id });

  return { ok: true, dayId: planDay.id };
}
