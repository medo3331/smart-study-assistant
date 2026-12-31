// lib/lab/exercises.ts
//
// Phase 8 — مساعدات تمارين المختبر (server-only).
//
// القاعدة الأمنية (نمط lesson_quiz_attempts): test cases والتلميحات
// **لا تغادر السيرفر أبدًا** — ما يُرسل للعميل هو `buildClientExercise`:
// حقول العرض فقط + عدد التلميحات (بدون نصوصها). الاستعلامات لا تختار
// test_cases/hints إطلاقًا إلا في مسارات السيرفر الداخلية (تشغيل/تلميح).

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LAB_LIMITS } from "./limits";
import { TEACHING_DOMAIN_IDS } from "@/lib/ai/teaching-domains";
import { LAB_LANGUAGES, type LabOpenedArtifact } from "@/lib/agent/actions";

/* -------------------------------------------------------------------------- */
/* الأنواع                                                                     */
/* -------------------------------------------------------------------------- */

export interface LabTestCaseRow {
  name: string;
  stdin?: string;
  expectedStdout?: string;
  expectExitCode?: number;
  hidden?: boolean;
}

export interface LabExerciseRow {
  id: string;
  /** null للتمارين العامة، وuser_id للتمارين المولّدة لحساب معين. */
  user_id?: string | null;
  domain_id: string | null;
  topic_name: string | null;
  difficulty: number | null;
  language: string | null;
  title: string;
  brief: string | null;
  starter_code: string | null;
  /** JSONB سيرفر-فقط — غائب في صفوف الأعمدة الآمنة (getLabExerciseSafe). */
  test_cases?: LabTestCaseRow[] | null;
  /** JSONB متدرجة سيرفر-فقط — غائب في صفوف الأعمدة الآمنة. */
  hints?: string[] | null;
  /** عدّادات آمنة للعميل (أعمدة مستقلة عن JSONB — قابلة للقراءة بصلاحية عمودية). */
  tests_count?: number | null;
  hints_count?: number | null;
  source: string | null;
  version: number | null;
}

/** ما يُرسل للعميل — بلا test_cases وبلا نصوص تلميحات. */
export interface ClientSafeLabExercise {
  id: string;
  domainId: string | null;
  topic: string | null;
  difficulty: number | null;
  language: string | null;
  title: string;
  brief: string | null;
  starterCode: string | null;
  /** عدد الاختبارات — الرقم فقط، بلا أي محتوى منها. */
  testsCount: number;
  /** عدد التلميحات المتاحة — بدون محتواها. */
  hintsCount: number;
  source: string | null;
  version: number | null;
}

/* -------------------------------------------------------------------------- */
/* تحقق المدخلات                                                               */
/* -------------------------------------------------------------------------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidExerciseId(id: unknown): id is string {
  return typeof id === "string" && UUID_RE.test(id);
}

export function isValidDomain(domain: unknown): domain is string {
  return typeof domain === "string" && (TEACHING_DOMAIN_IDS as readonly string[]).includes(domain);
}

export function isValidLanguage(language: unknown): language is string {
  return typeof language === "string" && (LAB_LANGUAGES as readonly string[]).includes(language);
}

export function clampDifficulty(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : typeof value === "number" ? value : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

/* -------------------------------------------------------------------------- */
/* التحويل الآمن للعميل                                                        */
/* -------------------------------------------------------------------------- */

/**
 * قصّ عميل آمن — يستقبل صفًا كاملًا (من استعلام سيرفر) ويرجّع حقول العرض فقط.
 * اختبار عدم التسريب يعتمد على هذه الدالة: لا test_cases، لا hints نصًا.
 * العدّادات تُقرأ من الأعمدة الآمنة tests_count/hints_count أولًا، وبالFallback
 * من أطوال الـ JSONB للصفوف الكاملة (مسارات السيرفر فقط).
 */
export function buildClientExercise(row: LabExerciseRow): ClientSafeLabExercise {
  return {
    id: row.id,
    domainId: row.domain_id,
    topic: row.topic_name,
    difficulty: row.difficulty,
    language: row.language,
    title: row.title,
    brief: row.brief,
    starterCode: row.starter_code,
    testsCount:
      typeof row.tests_count === "number"
        ? row.tests_count
        : Array.isArray(row.test_cases)
          ? row.test_cases.length
          : 0,
    hintsCount:
      typeof row.hints_count === "number"
        ? row.hints_count
        : Array.isArray(row.hints)
          ? row.hints.length
          : 0,
    source: row.source,
    version: row.version,
  };
}

/* -------------------------------------------------------------------------- */
/* الاستعلامات                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * الأعمدة الآمنة للعميل — **لا test_cases ولا hints إطلاقًا** (Phase 4 M1):
 * جدول lab_exercises لا يمنح authenticated SELECT على مستوى الجدول، بل منحًا
 * عموديًا على هذه الأعمدة فقط (مigration 20261225000000_phase4_lab_academy).
 * العدّادات tests_count/hints_count بديل آمن عن أطوال JSONB.
 */
export const LAB_SAFE_CLIENT_COLUMNS =
  "id, domain_id, topic_name, difficulty, language, title, brief, starter_code, tests_count, hints_count, source, version, created_at";

export interface LabExerciseFilters {
  domain?: string | null;
  topic?: string | null;
  difficulty?: number | null;
  language?: string | null;
  /** كلمة مفتاحية في العنوان (search مقيّد). */
  q?: string | null;
}

/**
 * قائمة تمارين مطابقة للفلاتر — بلا test_cases في النتيجة أصلًا (الأعمدة
 * المختارة لا تتضمنها)، والتلميحات تُسقط قبل الإرجاع (يُكتفى بعددها).
 */
export async function listLabExercises(
  supabase: SupabaseClient,
  filters: LabExerciseFilters,
): Promise<ClientSafeLabExercise[]> {
  let query = supabase
    .from("lab_exercises")
    .select(LAB_SAFE_CLIENT_COLUMNS)
    .order("difficulty", { ascending: true })
    .limit(LAB_LIMITS.maxListSize);

  if (filters.domain) query = query.eq("domain_id", filters.domain);
  if (filters.language) query = query.eq("language", filters.language);
  if (typeof filters.difficulty === "number") query = query.eq("difficulty", filters.difficulty);
  if (filters.topic) query = query.ilike("topic_name", `%${filters.topic.slice(0, 100)}%`);
  if (filters.q) query = query.ilike("title", `%${filters.q.slice(0, 100)}%`);

  const { data, error } = await query;
  if (error) return [];
  return ((data ?? []) as LabExerciseRow[]).map((row) => ({
    ...buildClientExercise(row),
    // لا نرسل النصوص — hintsCount فقط (buildClientExercise يحسب العدد).
  }));
}

/**
 * جلب تمرين واحد بالأعمدة الآمنة فقط — للعميل (user client) مع صلاحيات عمودية.
 * لا يقرأ test_cases/hints أبدًا.
 */
export async function getLabExerciseSafe(
  supabase: SupabaseClient,
  exerciseId: string,
): Promise<LabExerciseRow | null> {
  const { data, error } = await supabase
    .from("lab_exercises")
    .select(LAB_SAFE_CLIENT_COLUMNS)
    .eq("id", exerciseId)
    .maybeSingle();
  if (error || !data) return null;
  return data as LabExerciseRow;
}

/**
 * جلب تمرين واحد بكل حقوله السيرفرية (test_cases/hints) — **service role فقط**.
 * ⚠️ Phase 4 M1: بعد المنح العمودي، عميل المستخدم لا يملك صلاحية قراءة هذين
 * العمودين — مسارات التشغيل/التلميح يجب أن تمرّر createServiceClient() فقط.
 */
export async function getLabExerciseForRun(
  supabase: SupabaseClient,
  exerciseId: string,
): Promise<LabExerciseRow | null> {
  // اقرأ الأعمدة القديمة أولًا عشان مسار Run يفضل شغال حتى قبل تطبيق
  // مايجريشن user_id. التمارين المولّدة (source=llm) بتقرأ مالكها في خطوة
  // ثانية، ولو العمود مش موجود نفشل قفل بدل السماح بوصول غير مصرح.
  const { data, error } = await supabase
    .from("lab_exercises")
    .select("id, domain_id, topic_name, difficulty, language, title, brief, starter_code, test_cases, hints, source, version")
    .eq("id", exerciseId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as LabExerciseRow;
  if (row.source === "llm") {
    const { data: owner, error: ownerError } = await supabase
      .from("lab_exercises")
      .select("user_id")
      .eq("id", exerciseId)
      .maybeSingle();
    const ownerId = (owner as { user_id?: string | null } | null)?.user_id;
    if (ownerError || typeof ownerId !== "string" || !ownerId) return null;
    row.user_id = ownerId;
  }
  return row;
}

/** تلميح المستوى المطلوب — null لو غير موجود (لا يفضح مستويات لاحقة). */
export function getHintAtLevel(row: LabExerciseRow, level: number): string | null {
  if (!Array.isArray(row.hints)) return null;
  const idx = Math.floor(level) - 1;
  if (idx < 0 || idx >= row.hints.length || idx >= LAB_LIMITS.maxHints) return null;
  const hint = row.hints[idx];
  return typeof hint === "string" && hint.trim() ? hint.trim() : null;
}

/* -------------------------------------------------------------------------- */
/* فتح تمرين من منفذ المختبر (Phase 10 — unified-ai agentContext)              */
/* -------------------------------------------------------------------------- */

/**
 * Phase 10 — فتح تمرين مختبر عبر منفذ `lab.open` في agentContext (unified-ai
 * route). قراءة حصرًا عبر عميل الطالب نفسه (RLS) — نفس نمط /api/lab/exercises
 * الذي يقرأ التمارين بعميل المسجّل (أعمدة آمنة فقط). بلا تنفيذ ولا كتابة: التحرير والتشغيل
 * يبقيان عبر /api/lab/run (مزود خارجي mock/piston) — لا شيء هنا ينفّذ كودًا.
 *
 * المنطق محافظ:
 *   1) exerciseId صريح (UUID) ⇒ جلب مباشر بـ getLabExerciseSafe (أعمدة آمنة فقط).
 *   2) لا صف ⇒ بحث بالموضوع/اللغة عبر listLabExercises (أول تمرين مطابق).
 *   3) لا شيء مطابق ⇒ artifact بخطأ لطيف (لا يكسر رد المساعد أبدًا).
 *
 * الـ artifact بنفس شكل runLabOpen (kind lab_open) — وtest cases/hints لا
 * تدخل الأصل أصلًا: المصدر صف/ClientSafe فقط (نفس قاعدة عدم التسريب).
 */
export async function openLabExercise(
  supabase: SupabaseClient,
  input: { exerciseId?: string; topic?: string; language?: string },
): Promise<LabOpenedArtifact> {
  const base = {
    kind: "lab_open" as const,
    exerciseId: input.exerciseId,
    topic: input.topic,
    language: input.language,
  };
  // 1) معرّف صريح (UUID) — جلب مباشر بالأعمدة الآمنة فقط.
  if (input.exerciseId && isValidExerciseId(input.exerciseId)) {
    const row = await getLabExerciseSafe(supabase, input.exerciseId);
    if (row) {
      return {
        ...base,
        title: row.title,
        exerciseId: row.id,
        topic: row.topic_name ?? input.topic,
        language: row.language ?? input.language,
        brief: row.brief ?? undefined,
        starterCode: row.starter_code ?? undefined,
      };
    }
  }
  // 2) بحث بالموضوع/اللغة — أول تمرين مطابق (الترتيب: الأصعب الأخير بعد
  //    order ascending على difficulty — أي الأسهل أولًا، الأنسب لبدء تمرين).
  const matches = await listLabExercises(supabase, {
    topic: input.topic ?? null,
    language: input.language ?? null,
  });
  const match = matches[0];
  if (match) {
    return {
      ...base,
      title: match.title,
      exerciseId: match.id,
      topic: match.topic ?? input.topic,
      language: match.language ?? input.language,
      brief: match.brief ?? undefined,
      starterCode: match.starterCode ?? undefined,
    };
  }
  // 3) لا شيء مطابق — خطأ لطيف (نفس نمط runLabOpen: فشل لا يكسر الرد).
  return {
    ...base,
    title: input.exerciseId ? `تمرين ${input.exerciseId}` : `تمرين: ${input.topic || "برمجة"}`,
    error: input.exerciseId
      ? "التمرين مش موجود حاليًا — جرّب تمرينًا آخر أو اطلب فتح تمرين بالموضوع."
      : "مافيش تمرين مطابق في المختبر حاليًا — جرّب موضوعًا آخر أو لغة مختلفة.",
  };
}

/* -------------------------------------------------------------------------- */
/* السقوف اليومية — بعدّ lab_attempts (بلا بنية جديدة)                          */
/* -------------------------------------------------------------------------- */

/** عدد تشغيلات الطالب اليوم (UTC) — من lab_attempts نفسها، بلا عدّاد خارجي. */
export async function dailyRunCount(supabase: SupabaseClient, userId: string): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  try {
    const { count, error } = await supabase
      .from("lab_attempts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", startOfDay.toISOString());
    if (error) return Number.MAX_SAFE_INTEGER; // فشل القراءة ⇒ أقفل لا أنفتح
    return count ?? 0;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}
