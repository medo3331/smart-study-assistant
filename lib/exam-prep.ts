/* ==========================================================================
   رحلة الاستعداد للامتحان (Exam Preparation Journey) — Phase 1
   Assessment Intelligence & Exam Preparation.

   **إعادة استخدام لا استبدال**: الرحلة هي خطة امتحان (`exam_plans` +
   `exam_plan_days`) بمرحلة اعتماد إضافية. كل منطق الأيام والتواريخ
   والعرض يأتي من `lib/exam-plans.ts` و`lib/exam-intent.ts` كما هو —
   هنا فقط: تحقق المدخلات، دورة الحالة (proposed → active → archived)،
   والحقول الجديدة (target_grade / journey).

   دورة الحياة (Guided Planning — قرار معتمد):
     proposed  → الخطة المولَّدة **مقترح** لا يُفعَّل إلا بموافقة الطالب.
     active    → الطالب اعتمدها (ربما بعد تعديل عناوين الأيام).
     archived  → مؤرشفة (نفس دلالة is_archived القديمة للصفوف التاريخية).

   ⚠️ لا تغييرات جوهرية تلقائية على خطة معتمدة — أي إعادة ترتيب تمر عبر
      مسار replan التشخيصي الموجود (المطَّرد على الطالب في واجهته).
   ========================================================================== */

import type { SupabaseClient } from "@supabase/supabase-js";

import { addDaysISO, diffDaysISO, todayISO } from "./exam-plans";
import { MAX_EXAM_DAYS, planShape, type DayKind } from "./exam-intent";

/* --------------------------------------------------------------------------
   المدخلات — تحقق صارم (الراوت يرجّع 400 لا يخمّن نيّة الطالب)
   -------------------------------------------------------------------------- */

export const MAX_TARGET_GRADE_CHARS = 30;
const MAX_SUBJECT_CHARS = 120;
const MAX_TOPICS_CHARS = 1500;
/** أقصى عدد مصادر لكل نوع — الرحلة تستفيد منها في التوليد (Phase 2). */
export const MAX_SOURCE_REFS = 10;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ExamPrepInput {
  subject: string;
  examDate: string;
  targetGrade: string;
  topics: string;
  lectureIds: string[];
  documentIds: string[];
  includeDiagnostic: boolean;
  /** ساعات المذاكرة المتاحة يوميًا (اختياري) — بيضبط سعة توزيع المصادر على الأيام. */
  studyHoursPerDay?: number | null;
}

export type ExamPrepInputResult =
  | { ok: true; value: ExamPrepInput; daysCount: number }
  | { ok: false; error: string };

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uuidList(value: unknown, error: string): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, ids: [] };
  if (!Array.isArray(value)) return { ok: false, error };
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !UUID_RE.test(item)) return { ok: false, error };
    if (!ids.includes(item)) ids.push(item);
    if (ids.length > MAX_SOURCE_REFS) return { ok: false, error };
  }
  return { ok: true, ids };
}

/**
 * تحليل مدخلات بدء الرحلة. `today` يُمرَّر للاختبار — الافتراضي النهاردة.
 *
 * أفق الخطة = حتى `MAX_EXAM_DAYS` (٣٠) يوماً، نفس سقف مخطط الطوارئ:
 * `planShape` نفسه يقصّ عند ٣٠، فالتاريخ الأبعد يُرفض هنا بدل خطة
 * تغطي جزءاً صامتاً من الفترة.
 */
export function normalizeExamPrepInput(
  body: unknown,
  today: string = todayISO()
): ExamPrepInputResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "البيانات المبعوتة غير صالحة." };
  }
  const raw = body as Record<string, unknown>;

  const subject = str(raw.subject).slice(0, MAX_SUBJECT_CHARS);
  if (!subject) return { ok: false, error: "لازم تكتب اسم المادة." };

  const examDate = str(raw.exam_date);
  if (!DATE_RE.test(examDate)) {
    return { ok: false, error: "تاريخ الامتحان لازم يكون بصيغة YYYY-MM-DD." };
  }
  const diff = diffDaysISO(today, examDate);
  if (diff < 0) {
    return { ok: false, error: "تاريخ الامتحان فات — اختر تاريخ في المستقبل." };
  }
  if (diff >= MAX_EXAM_DAYS) {
    return {
      ok: false,
      error: `الخطة بتغطي حتى ${MAX_EXAM_DAYS} يوماً قبل الامتحان — اختر تاريخ أقرب.`,
    };
  }

  const targetGrade = str(raw.target_grade).slice(0, MAX_TARGET_GRADE_CHARS);
  if (!targetGrade) {
    return { ok: false, error: "حدّد الدرجة اللي مستهدفها." };
  }

  const topics = str(raw.topics).slice(0, MAX_TOPICS_CHARS);

  const lectures = uuidList(raw.lecture_ids, "معرّفات المحاضرات غير صالحة.");
  if (!lectures.ok) return { ok: false, error: lectures.error };
  const documents = uuidList(raw.document_ids, "معرّفات المستندات غير صالحة.");
  if (!documents.ok) return { ok: false, error: documents.error };

  // ساعات المذاكرة اليومية — اختياري، ١..١٦ ساعة. لو فات، التوزيع عادي بلا سعة.
  const rawHours = raw.study_hours_per_day;
  const studyHoursPerDay =
    typeof rawHours === "number" && Number.isFinite(rawHours) && rawHours >= 1 && rawHours <= 16
      ? Math.round(rawHours)
      : null;

  return {
    ok: true,
    daysCount: diff + 1,
    value: {
      subject,
      examDate,
      targetGrade,
      topics,
      lectureIds: lectures.ids,
      documentIds: documents.ids,
      includeDiagnostic: raw.include_diagnostic === true,
      studyHoursPerDay,
    },
  };
}

/* --------------------------------------------------------------------------
   أيام الرحلة — نفس شكل مخطط الطوارئ بالحرف
   -------------------------------------------------------------------------- */

export interface PrepDraftDay {
  dayNumber: number;
  kind: DayKind;
  title: string;
  description: string;
}

export function fallbackPrepTitle(kind: DayKind, dayNumber: number): string {
  if (kind === "quiz") return "اختبار شامل";
  if (kind === "review") return "مراجعة اللي فات";
  return `الجزء ${dayNumber}`;
}

export function fallbackPrepDescription(kind: DayKind, subject: string): string {
  if (kind === "quiz") return `حل أسئلة على كل منهج ${subject} وراجع غلطاتك.`;
  if (kind === "review") return "رجّع على نقط الأيام اللي فاتت بسرعة وثبّت اللي نسيته.";
  return `اذاكر الجزء ده من ${subject} وحل عليه أمثلة.`;
}

/** أدوار الأيام من الكود (آخر يوم كويز وما قبله مراجعة) — العناوين من الموديل. */
export function shapePrepDays(daysCount: number, subject: string): PrepDraftDay[] {
  return planShape(daysCount).map((kind, index) => ({
    dayNumber: index + 1,
    kind,
    title: fallbackPrepTitle(kind, index + 1),
    description: fallbackPrepDescription(kind, subject),
  }));
}

/* --------------------------------------------------------------------------
   تعديلات الطالب على المقترح (قبل الاعتماد)
   -------------------------------------------------------------------------- */

export interface DayEdit {
  day_number: number;
  title?: string;
  description?: string;
}

const MAX_DAY_TITLE_CHARS = 120;
const MAX_DAY_DESC_CHARS = 300;

/**
 * دمج تعديلات الطالب على الأيام — يعدّل العنوان/الوصف فقط.
 * ⚠️ الأدوار (kind) والأرقام **لا تُمسّ** من العميل إطلاقاً: شكل الخطة
 *    (اختبار أخير، مراجعة قبله) عقد يظهر للطالب كما هو.
 */
export function applyDayEdits(
  days: PrepDraftDay[],
  edits: unknown
): { ok: true; value: PrepDraftDay[] } | { ok: false; error: string } {
  if (edits === undefined || edits === null) return { ok: true, value: days };
  if (!Array.isArray(edits)) return { ok: false, error: "التعديلات لازم تكون قائمة." };
  if (edits.length > MAX_EXAM_DAYS) return { ok: false, error: "عدد التعديلات أكبر من عدد الأيام." };

  const byNumber = new Map(days.map((day) => [day.dayNumber, day]));
  for (const edit of edits) {
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) {
      return { ok: false, error: "تعديل يوم غير صالح." };
    }
    const record = edit as Record<string, unknown>;
    const dayNumber = Number(record.day_number);
    if (!Number.isInteger(dayNumber) || !byNumber.has(dayNumber)) {
      return { ok: false, error: `لازم يوم برقم بين ١ و${days.length}.` };
    }
    const title = str(record.title).slice(0, MAX_DAY_TITLE_CHARS);
    const description = str(record.description).slice(0, MAX_DAY_DESC_CHARS);
    if (!title && !description) {
      return { ok: false, error: "التعديل لازم يحتوي عنواناً أو وصفاً." };
    }
    const day = byNumber.get(dayNumber)!;
    byNumber.set(dayNumber, {
      ...day,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
    });
  }
  return { ok: true, value: days.map((day) => byNumber.get(day.dayNumber)!) };
}

/* --------------------------------------------------------------------------
   الحالة — انتقالات مسموحة فقط
   -------------------------------------------------------------------------- */

export type PrepStatus = "proposed" | "active" | "archived";

/** هل يُسمح بالانتقال؟ (اعتماد المقترح / أرشفة أي حالة) */
export function canTransition(from: PrepStatus, to: PrepStatus): boolean {
  if (from === to) return true; // idempotent
  if (from === "proposed" && to === "active") return true;
  if (to === "archived") return true;
  return false;
}

/* --------------------------------------------------------------------------
   الحفظ والقراءة — نفس أنماط lib/exam-plans.ts (Result + تنظيف عند الفشل)
   -------------------------------------------------------------------------- */

export type PrepResult<T> = { data: T; error: null } | { data: null; error: string };

/** صف `exam_plans` كما يقرؤه PostgREST بعد migration 171. */
export interface PrepPlanRow {
  id: string;
  user_id: string;
  subject: string;
  exam_date: string;
  source_text: string | null;
  status: PrepStatus;
  target_grade: string | null;
  journey: Record<string, unknown> | null;
  created_at: string;
  exam_plan_days?: Array<{
    id: string;
    day_number: number;
    study_date: string;
    kind: DayKind;
    title: string;
    description: string | null;
    is_done: boolean;
    lecture_ids?: string[] | null;
    document_ids?: string[] | null;
  }>;
}

const PLAN_COLUMNS =
  "id, subject, exam_date, source_text, status, target_grade, journey, created_at, exam_plan_days(id, day_number, study_date, kind, title, description, is_done, lecture_ids, document_ids)";

/**
 * توزيع مصادر الخطة على الأيام — **deterministic، pure** (db/172).
 *
 *   • المحاضرات تتوزع بالترتيب على أيام `content` بالتساوي تقريباً:
 *     المصدر k يذهب لليوم floor(k·m/n) — يحفظ الترتيب وبيوزع الفرق
 *     على الأيام الأولى (اليوم الأقرب للامتحان مش محمّل زيادة).
 *   • المستندات نفس المنطق بمحاضرتها.
 *   • مفيش أيام content (خطة قصيرة جداً) ⇒ الكل على أول يوم.
 *   • مفيش مصادر ⇒ كل الأيام `[]` — الكارت يخفي قسم المصادر.
 *
 * ليه سيرفري ولا يُقبل من العميل؟ نفس عقد planShape: أرقام الأدوار
 * لا تُقبل من العميل إطلاقاً — العميل يرسل المصادر مرة واحدة عند
 * التوليد، والخريطة يوم↔مصدر تُشتق هنا بقرار واحد قابل للاختبار.
 */
/** محاضرة ≈ ٣٠ دقيقة مذاكرة — يعني ساعتين ≈ محاضرتين في اليوم. */
export const LECTURES_PER_HOUR = 2;

export function distributeSourceRefs(
  days: PrepDraftDay[],
  lectureIds: string[],
  documentIds: string[],
  hoursPerDay?: number | null
): Array<{ lectureIds: string[]; documentIds: string[] }> {
  const contentIndexes = days
    .map((d, i) => (d.kind === "content" ? i : -1))
    .filter((i) => i >= 0);
  const targets = contentIndexes.length > 0 ? contentIndexes : days.length > 0 ? [0] : [];

  // السعة اليومية للمصادر — لو ساعات المذاكرة محدودة، اليوم مياخدش أكتر من كده.
  const capacity =
    typeof hoursPerDay === "number" && hoursPerDay > 0
      ? Math.max(1, Math.round(hoursPerDay * LECTURES_PER_HOUR))
      : Number.POSITIVE_INFINITY;

  const spread = (ids: string[]): string[][] => {
    const out: string[][] = days.map(() => []);
    // ⚠️ من غير ساعات محدودة — الخوارزمية القديمة بالحرف: كتل متتالية
    // والترتيب العام للمصادر محفوظ (عقد مختبر).
    if (!Number.isFinite(capacity)) {
      ids.forEach((id, k) => {
        if (targets.length > 0) out[targets[Math.floor((k * targets.length) / ids.length)]].push(id);
      });
      return out;
    }
    const load = days.map(() => 0);
    for (const id of ids) {
      // أقل يوم حمل عنده سعة فاضية — توزيع متساوي ومنضبط بالسعة.
      let best = -1;
      for (const t of targets) {
        if (load[t] >= capacity) continue;
        if (best === -1 || load[t] < load[best]) best = t;
      }
      if (best >= 0) {
        out[best].push(id);
        load[best] += 1;
        continue;
      }
      // ⚠️ السعة خلصت (محاضرات أكتر من الوقت) — بنقسّم المصدر على يومين
      // بأقل حمل (نفس المعرّف في يومين = تقسيم المحاضرة على يومين).
      // التحذير الصادق للطالب بيظهر في شاشة مراجعة الخطة.
      const sorted = targets.slice().sort((a, b) => load[a] - load[b]);
      const first = sorted[0];
      if (first === undefined) continue;
      out[first].push(id);
      load[first] += 1;
      if (sorted.length > 1) {
        out[sorted[1]].push(id);
        load[sorted[1]] += 1;
      }
    }
    return out;
  };

  const byLecture = spread(lectureIds);
  const byDocument = spread(documentIds);
  return days.map((_, i) => ({ lectureIds: byLecture[i], documentIds: byDocument[i] }));
}

/**
 * حفظ الرحلة **بحالة proposed** — الخطة المقترحة تُحفظ فوراً (الطالب
 * ممكن يقفل الصفحة)، ولا تظهر في كارت الخطط النشطة إلا بعد الاعتماد.
 *
 * ⚠️ مافيش transaction في PostgREST: لو حفظ الأيام فشل بعد الخطة، بنمسح
 *    الخطة (cascade للأيام) — نفس حماية `saveExamPlan`.
 */
export async function savePrepProposal(
  supabase: SupabaseClient,
  userId: string,
  input: ExamPrepInput,
  days: PrepDraftDay[]
): Promise<PrepResult<PrepPlanRow>> {
  let planId: string | null = null;
  try {
    const { data: plan, error: planError } = await supabase
      .from("exam_plans")
      .insert({
        user_id: userId,
        subject: input.subject,
        exam_date: input.examDate,
        source_text: input.topics || null,
        status: "proposed",
        target_grade: input.targetGrade,
        journey: {
          created_via: "exam-prep",
          lecture_ids: input.lectureIds,
          document_ids: input.documentIds,
          include_diagnostic: input.includeDiagnostic,
          study_hours_per_day: input.studyHoursPerDay,
        },
      })
      .select(PLAN_COLUMNS)
      .single();
    if (planError || !plan) {
      return { data: null, error: planError?.message ?? "فشل إنشاء الخطة." };
    }
    planId = (plan as PrepPlanRow).id;

    const start = todayISO();
    // توزيع المصادر على الأيام قبل الحفظ (db/172) — قرار سيرفري واحد،
    // ومنضبط بساعات المذاكرة اليومية لو الطالبحددها.
    const refs = distributeSourceRefs(days, input.lectureIds, input.documentIds, input.studyHoursPerDay);
    const rows = days.map((day, i) => ({
      plan_id: planId,
      user_id: userId,
      day_number: day.dayNumber,
      // اليوم الأول = النهاردة، والامتحان يوم `daysCount` — نفس دلالة الخطة القائمة.
      study_date: addDaysISO(start, day.dayNumber - 1),
      kind: day.kind,
      title: day.title,
      description: day.description,
      lecture_ids: refs[i].lectureIds,
      document_ids: refs[i].documentIds,
    }));
    const { data: savedDays, error: daysError } = await supabase
      .from("exam_plan_days")
      .insert(rows)
      .select("id, day_number, study_date, kind, title, description, is_done");
    if (daysError || !savedDays) {
      await supabase.from("exam_plans").delete().eq("id", planId).then(
        () => undefined,
        () => undefined
      );
      return { data: null, error: daysError?.message ?? "فشل حفظ أيام الخطة." };
    }
    return {
      data: { ...(plan as PrepPlanRow), exam_plan_days: savedDays },
      error: null,
    };
  } catch (error) {
    if (planId) {
      await supabase.from("exam_plans").delete().eq("id", planId).then(
        () => undefined,
        () => undefined
      );
    }
    return { data: null, error: error instanceof Error ? error.message : "خطأ غير متوقع." };
  }
}

/** مقترح الرحلة المعلّق لمستخدم — للاستئناف في الـwizard (أحدث واحد). */
export async function fetchProposedPrep(
  supabase: SupabaseClient,
  userId: string
): Promise<PrepResult<PrepPlanRow | null>> {
  try {
    const { data, error } = await supabase
      .from("exam_plans")
      .select(PLAN_COLUMNS)
      .eq("user_id", userId)
      .eq("status", "proposed")
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) return { data: null, error: error.message };
    const row = (data ?? [])[0] as PrepPlanRow | undefined;
    return { data: row ?? null, error: null };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "خطأ غير متوقع.",
    };
  }
}

/** قراءة الرحلة بملكيتها — بوابة الاعتماد (RLS + فلتر صريح). */
export async function fetchPrepForUser(
  supabase: SupabaseClient,
  userId: string,
  planId: string
): Promise<PrepResult<PrepPlanRow | null>> {
  try {
    const { data, error } = await supabase
      .from("exam_plans")
      .select(PLAN_COLUMNS)
      .eq("id", planId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { data: null, error: error.message };
    return { data: (data as PrepPlanRow | null) ?? null, error: null };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "خطأ غير متوقع.",
    };
  }
}

/**
 * اعتماد الخطة: تعديلات الطالب (اختيارية) ثم status='active'.
 *
 * ⚠️ كل الكتابة هنا عبر **عميل الطالب** (RLS مالك) — لا service-role:
 *    الرحلة لا تحتوي مفاتيح إجابات ولا بيانات عابرة للمستخدمين.
 */
export async function approvePrepPlan(
  supabase: SupabaseClient,
  userId: string,
  plan: PrepPlanRow,
  edits: DayEdit[] | null
): Promise<PrepResult<PrepPlanRow>> {
  if (plan.status === "active") {
    return { data: plan, error: null }; // idempotent
  }
  if (!canTransition(plan.status, "active")) {
    return { data: null, error: "الخطة مش في حالة تسمح بالاعتماد." };
  }

  try {
    const currentDays = (plan.exam_plan_days ?? []).map((day) => ({
      dayNumber: day.day_number,
      kind: day.kind,
      title: day.title,
      description: day.description ?? "",
    }));
    const merged = applyDayEdits(currentDays, edits);
    if (!merged.ok) return { data: null, error: merged.error };

    for (const day of merged.value) {
      const original = (plan.exam_plan_days ?? []).find((row) => row.day_number === day.dayNumber);
      if (!original) continue;
      if (original.title === day.title && (original.description ?? "") === day.description) continue;
      const { error: updateError } = await supabase
        .from("exam_plan_days")
        .update({ title: day.title, description: day.description })
        .eq("id", original.id)
        .eq("user_id", userId);
      if (updateError) return { data: null, error: updateError.message };
    }

    const { data: updated, error: statusError } = await supabase
      .from("exam_plans")
      .update({ status: "active" })
      .eq("id", plan.id)
      .eq("user_id", userId)
      .select(PLAN_COLUMNS)
      .single();
    if (statusError || !updated) {
      return { data: null, error: statusError?.message ?? "فشل اعتماد الخطة." };
    }
    return { data: updated as PrepPlanRow, error: null };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "خطأ غير متوقع.",
    };
  }
}

/** إلغاء المقترح (الطالب رفض الخطة) — حذف كامل، الأيام معه cascade. */
export async function discardPrepPlan(
  supabase: SupabaseClient,
  userId: string,
  planId: string
): Promise<PrepResult<true>> {
  try {
    const { error } = await supabase
      .from("exam_plans")
      .delete()
      .eq("id", planId)
      .eq("user_id", userId)
      .eq("status", "proposed");
    if (error) return { data: null, error: error.message };
    return { data: true, error: null };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "خطأ غير متوقع.",
    };
  }
}

/* ============================================================================
   ⚡ زنقة الفاينل — إنشاء مقترح من الوكيل (Onboarding هجين)
   ----------------------------------------------------------------------------
   أداة exam_prep في الوكيل (lib/agent/actions.ts) بتجمع البيانات محادثةً
   وبتنده هنا. **صفر كريدت**: شكل الأيام عقد `planShape` والعناوين من
   fallbackPrepTitle/fallbackPrepDescription — deterministic بلا نداء AI.
   نفس عقد /api/exam-prep بالظبط: normalize صارم + حفظ `proposed` —
   المقترح لا يتفعّل إلا باعتماد الطالب في /exams/prep.
   ============================================================================ */

export interface AgentPrepInput {
  subject: string;
  examDate: string;
  targetGrade?: string;
  topics?: string;
}

export type AgentPrepResult =
  | { ok: true; daysCount: number }
  | { ok: false; error: string };

export async function createAgentPrepProposal(
  supabase: SupabaseClient,
  userId: string,
  input: AgentPrepInput
): Promise<AgentPrepResult> {
  const normalized = normalizeExamPrepInput(
    {
      subject: input.subject,
      exam_date: input.examDate,
      target_grade: input.targetGrade,
      topics: input.topics,
      // الوكيل مش بيحدد مصادر — الطالب يضيفها من الـwizard بعد الاعتماد
      // (journey.lecture_ids يفضل فاضي والأيام بلا رقائق — سلوك صحيح).
      lecture_ids: [],
      document_ids: [],
      include_diagnostic: false,
    },
    todayISO()
  );
  if (!normalized.ok) return { ok: false, error: normalized.error };

  const days = shapePrepDays(normalized.daysCount, normalized.value.subject);
  const saved = await savePrepProposal(supabase, userId, normalized.value, days);
  if (saved.error) return { ok: false, error: saved.error };
  return { ok: true, daysCount: normalized.daysCount };
}
