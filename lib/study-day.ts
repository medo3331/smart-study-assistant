/* ============================================================================
   ⏱️ My Study Day — Phase 2: Study Execution (pure)
   ----------------------------------------------------------------------------
   رياضيات جلسة المذاكرة — مفيش Supabase ولا Date.now هنا: `now` مدخل صريح
   في كل دالة عشان نفس المدخلات تدي نفس النتيجة (نفس عقد الـreplanner).
   الحقيقة الوحيدة للوقت: سيرفر — الكلاينت بيبعت نبضات بس.
   ========================================================================== */

/** سقف النبضة الواحدة بالثواني — تاب منسي مفتوح مايضخّمش الوقت. */
export const HEARTBEAT_CAP_SECONDS = 120;

/** اقتراح الاستراحة: بعد 50 دقيقة تركيز → 5 دقايق راحة. */
export const FOCUS_MINUTES = 50;
export const BREAK_MINUTES = 5;

/**
 * ثواني النبضة الفعلية — من فروق تواريخ السيرفر بس.
 * سالب (ساعة كلاينت متأخرة) ⇒ 0. أكبر من السقف ⇒ السقف.
 */
export function heartbeatDeltaSeconds(
  lastActiveMs: number,
  nowMs: number,
  capSeconds: number = HEARTBEAT_CAP_SECONDS
): number {
  if (!Number.isFinite(lastActiveMs) || !Number.isFinite(nowMs)) return 0;
  const delta = Math.floor((nowMs - lastActiveMs) / 1000);
  if (delta <= 0) return 0;
  return Math.min(delta, capSeconds);
}

/** عرض مدة — «٠٢:١٥:٣٠» بالأرقام العربية، أو «٤٥ د». */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export interface BreakSuggestion {
  /** عدّاد التركيز عدّى الهدف؟ */
  due: boolean;
  /** عدد دقايق التركيز من آخر استراحة. */
  focusMinutes: number;
}

/** الاستراحة مقترحة مش مفروضة — الطالب يقرر. */
export function suggestBreak(
  sessionActiveSeconds: number,
  focusMinutes: number = FOCUS_MINUTES,
  breakMinutes: number = BREAK_MINUTES
): BreakSuggestion {
  void breakMinutes; // جزء من العقد — الرسالة في الواجهة
  const focus = Math.floor(sessionActiveSeconds / 60);
  return {
    due: focus > 0 && focus >= focusMinutes && focus % focusMinutes < 5,
    focusMinutes: focus,
  };
}

/* ---------------------------------------------------------------------------
   مهام اليوم — من أيام الخطة
   ------------------------------------------------------------------------- */

export interface StudyTask {
  dayId: string;
  title: string;
  description: string;
  lectureIds: string[];
  isDone: boolean;
  /** overdue | today | upcoming — مهام اليوم الأولى. */
  bucket: "overdue" | "today" | "upcoming";
  studyDate: string;
}

/** يبني قائمة المهام المرتبة: overdue (الأقدم أولًا) ثم today ثم upcoming. */
export function buildStudyTasks(
  days: Array<{
    id: string;
    title: string;
    description: string;
    lectureIds: string[];
    isDone: boolean;
    studyDate: string;
    kind?: string;
  }>,
  today: string
): StudyTask[] {
  const bucketOf = (studyDate: string): StudyTask["bucket"] =>
    studyDate < today ? "overdue" : studyDate === today ? "today" : "upcoming";
  const rank: Record<StudyTask["bucket"], number> = {
    overdue: 0,
    today: 1,
    upcoming: 2,
  };
  return days
    .filter((d) => d.kind === undefined || d.kind !== "quiz")
    .map((d) => ({ ...d, bucket: bucketOf(d.studyDate) }))
    .sort(
      (a, b) =>
        rank[a.bucket] - rank[b.bucket] ||
        a.studyDate.localeCompare(b.studyDate)
    )
    .map(({ id, ...rest }) => {
      // الـquiz مش مهمة مذاكرة (اتفلتر فوق) — kind بيتشال هنا عشان الشكل النهائي.
      void rest.kind;
      return { ...rest, dayId: id };
    });
}

/* ---------------------------------------------------------------------------
   ملخص اليوم — أرقام صادقة من الجلسات الفعلية
   ------------------------------------------------------------------------- */

export interface SessionRow {
  id: string;
  dayId: string;
  status: "active" | "completed" | "abandoned";
  activeSeconds: number;
  /** يوم الجلسة (التاريخ) — للفلتر. */
  sessionDate: string;
}

export interface DaySummary {
  /** مجموع الوقت الفعلي النهاردة بالثواني. */
  totalSeconds: number;
  sessions: number;
  /** جلسة لسه شغالة — للاستئناف. */
  activeSession: SessionRow | null;
}

export function daySummary(sessions: SessionRow[], today: string): DaySummary {
  const todays = sessions.filter((s) => s.sessionDate === today);
  const active =
    todays.find((s) => s.status === "active") ??
    // جلسة نشطة بتاعت مبارح (الطالب سابها مفتوحة) بتستأنف برضه — الوقت
    // محسوب سيرفرًا فلن يُخترع.
    sessions.find((s) => s.status === "active") ??
    null;
  return {
    totalSeconds: todays.reduce((sum, s) => sum + s.activeSeconds, 0),
    sessions: todays.length,
    activeSession: active,
  };
}
