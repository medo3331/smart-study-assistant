export const SCHOOL_STAGE_CODES = ["PRIMARY", "PREPARATORY", "SECONDARY", "BACCALAUREATE"] as const;

export type SchoolStageCode = (typeof SCHOOL_STAGE_CODES)[number];
export type Locale = "ar" | "en";

export interface EducationStageLike {
  code: string;
  name: string;
}

export interface EducationGradeLike extends EducationStageLike {
  order_index?: number | null;
}

export interface EducationTrackLike extends EducationStageLike {
  grade_id?: string | null;
}

const STAGE_LABELS: Record<string, { ar: string; en: string }> = {
  PRIMARY: { ar: "الابتدائي", en: "Primary" },
  PREPARATORY: { ar: "الإعدادي", en: "Preparatory" },
  SECONDARY: { ar: "الثانوي", en: "Secondary" },
  BACCALAUREATE: { ar: "البكالوريا", en: "Baccalaureate" },
  UNIVERSITY: { ar: "الجامعة", en: "University" },
};

const GRADE_LABELS: Record<string, { ar: string; en: string }> = {
  P1: { ar: "الصف الأول الابتدائي", en: "Primary Grade 1" },
  P2: { ar: "الصف الثاني الابتدائي", en: "Primary Grade 2" },
  P3: { ar: "الصف الثالث الابتدائي", en: "Primary Grade 3" },
  P4: { ar: "الصف الرابع الابتدائي", en: "Primary Grade 4" },
  P5: { ar: "الصف الخامس الابتدائي", en: "Primary Grade 5" },
  P6: { ar: "الصف السادس الابتدائي", en: "Primary Grade 6" },
  PREP1: { ar: "الصف الأول الإعدادي", en: "Preparatory Grade 1" },
  PREP2: { ar: "الصف الثاني الإعدادي", en: "Preparatory Grade 2" },
  PREP3: { ar: "الصف الثالث الإعدادي", en: "Preparatory Grade 3" },
  SEC_GEN_1: { ar: "الصف الأول الثانوي", en: "Secondary Grade 1" },
  SEC_GEN_2: { ar: "الصف الثاني الثانوي", en: "Secondary Grade 2" },
  SEC_GEN_3: { ar: "الصف الثالث الثانوي", en: "Secondary Grade 3" },
  BACC_1: { ar: "الصف الأول البكالوريا", en: "Baccalaureate Grade 1" },
  BACC_2: { ar: "الصف الثاني البكالوريا", en: "Baccalaureate Grade 2" },
  BACC_3: { ar: "الصف الثالث البكالوريا", en: "Baccalaureate Grade 3" },
};

const TRACK_LABELS: Record<string, { ar: string; en: string }> = {
  SEC_SCI: { ar: "علمي علوم", en: "Science" },
  SEC_MATH: { ar: "علمي رياضة", en: "Mathematics" },
  SEC_LIT: { ar: "أدبي", en: "Literary" },
  MED: { ar: "طب وعلوم حياة", en: "Medicine & Life Sciences" },
  MED_Y2: { ar: "طب وعلوم حياة", en: "Medicine & Life Sciences" },
  ENG: { ar: "هندسة وعلوم حاسب", en: "Engineering & Computer Science" },
  ENG_Y2: { ar: "هندسة وعلوم حاسب", en: "Engineering & Computer Science" },
  BUS: { ar: "قطاع أعمال", en: "Business" },
  BUS_Y2: { ar: "قطاع أعمال", en: "Business" },
  HUM: { ar: "آداب وفنون", en: "Humanities / Arts" },
  HUM_Y2: { ar: "آداب وفنون", en: "Humanities / Arts" },
};

export function isSchoolStageCode(code: string | null | undefined): code is SchoolStageCode {
  return !!code && (SCHOOL_STAGE_CODES as readonly string[]).includes(code);
}

/**
 * يحدد سياق الجامعة بدون إجبار الحساب الجديد على كتابة education_stage_id.
 * المرحلة المدرسة الصريحة لها الأولوية على أي university_id قديم متبقي.
 */
export function isUniversityEducationContext({
  stageCode,
  stageId,
  universityId,
  customUniversity,
}: {
  stageCode?: string | null;
  stageId?: string | null;
  universityId?: string | null;
  customUniversity?: string | null;
}): boolean {
  if (stageCode === "UNIVERSITY") return true;
  return !stageId && Boolean(universityId || customUniversity?.trim());
}

export function isTrackStageCode(code: string | null | undefined): boolean {
  return code === "SECONDARY" || code === "BACCALAUREATE";
}

/** الشعبة/المسار مطلوبة في الصف الثاني والثالث فقط؛ الصف الأول عام. */
export function trackRequiredForGrade(stageCode: string | null | undefined, gradeOrderIndex: number | null | undefined): boolean {
  return isTrackStageCode(stageCode) && (gradeOrderIndex ?? 0) >= 2;
}

/**
 * الثانوية شعبتها على مستوى المرحلة (grade_id=null)، وبكالوريا مربوطة بالصف.
 * لو فيه صفوف مربوطة نستخدمها، وإلا نستخدم الصفوف العامة للمرحلة.
 */
export function tracksForGrade<T extends EducationTrackLike>(
  tracks: readonly T[],
  stageCode: string | null | undefined,
  gradeId: string | null | undefined,
  gradeOrderIndex: number | null | undefined,
): T[] {
  if (!gradeId || !trackRequiredForGrade(stageCode, gradeOrderIndex)) return [];
  const linked = tracks.filter((track) => track.grade_id === gradeId);
  if (linked.length > 0) return linked;
  return tracks.filter((track) => track.grade_id == null);
}

export function educationStageLabel(stage: EducationStageLike, locale: Locale): string {
  return STAGE_LABELS[stage.code]?.[locale] ?? stage.name;
}

export function educationGradeLabel(grade: EducationGradeLike, locale: Locale): string {
  return GRADE_LABELS[grade.code]?.[locale] ?? grade.name;
}

export function educationTrackLabel(track: EducationTrackLike, locale: Locale): string {
  return TRACK_LABELS[track.code]?.[locale] ?? track.name;
}
