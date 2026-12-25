/**
 * 🗂️helpers لسجل إصدارات سبورة الدرس (whiteboard versions history).
 *
 * دوال نقية (pure) بدون أي side effects — للتحقق من الـ label والـ lesson
 * و mapping صفوف الدATABASE ل شكل الـ API.
 */

import { readWhiteboardLesson, type WhiteboardLesson } from "./types";

/** أقصى طول لليبل (label) — نفس سقف عناوين الفصول. */
export const MAX_VERSION_LABEL_CHARS = 80;

/** أقصى عدد إصدارات بترجع في قائمة واحدة. */
export const MAX_VERSIONS_IN_LIST = 50;

/** شكل صف من جدول whiteboard_versions كما بيرجّعه Supabase. */
export type WhiteboardVersionRow = {
  id: string;
  user_id: string;
  day_id: string;
  label: string | null;
  lesson: unknown;
  created_at: string;
};

/** شكل إصدار مبسّط بيرجّعه الـ API في القوائم (من غير الـ lesson الكامل). */
export type WhiteboardVersionSummary = {
  id: string;
  label: string | null;
  created_at: string;
  chapterCount: number;
};

/** شكل إصدار كامل بيرجّعه الـ API بعد الحفظ. */
export type WhiteboardVersionDetail = {
  id: string;
  label: string | null;
  created_at: string;
  lesson: WhiteboardLesson;
};

/**
 * تحقق من الـ label القادم من الكلاينت.
 * بيرجّع النص المنقّح (trim + slice) أو null لو مش صالح.
 */
export function readVersionLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_VERSION_LABEL_CHARS);
}

/**
 * تحقق من الـ lesson القادم من الكلاينت عبر البوابة الموحّدة.
 * بيرجّع الـ lesson المنقّح أو null لو غير صالح.
 */
export function readVersionLesson(raw: unknown): WhiteboardLesson | null {
  const lesson = readWhiteboardLesson(raw);
  if (!lesson || !lesson.chapters.length) return null;
  return lesson;
}

/**
 * mapping صف من الدATABASE ل شكل الملخّص (summary) للـ API.
 * بيحسب عدد الفصول من الـ lesson JSONB.
 */
export function rowToSummary(row: WhiteboardVersionRow): WhiteboardVersionSummary {
  const lesson = readWhiteboardLesson(row.lesson);
  return {
    id: row.id,
    label: row.label,
    created_at: row.created_at,
    chapterCount: lesson?.chapters.length ?? 0,
  };
}

/**
 * mapping صف من الدATABASE ل شكل الإصدار الكامل (detail) للـ API.
 * بيرجّع null لو الـ lesson جوه الصف تالف.
 */
export function rowToDetail(row: WhiteboardVersionRow): WhiteboardVersionDetail | null {
  const lesson = readWhiteboardLesson(row.lesson);
  if (!lesson) return null;
  return {
    id: row.id,
    label: row.label,
    created_at: row.created_at,
    lesson,
  };
}

/**
 * يبني جسم INSERT لجدول whiteboard_versions.
 * بيرجّع null لو أي حقل أساسي غير صالح.
 */
export function buildVersionInsert(input: {
  userId: string;
  dayId: string;
  label: string | null;
  lesson: WhiteboardLesson;
}): { user_id: string; day_id: string; label: string | null; lesson: WhiteboardLesson } | null {
  if (!input.userId || !input.dayId) return null;
  if (!input.lesson.chapters.length) return null;
  return {
    user_id: input.userId,
    day_id: input.dayId,
    label: input.label,
    lesson: input.lesson,
  };
}
