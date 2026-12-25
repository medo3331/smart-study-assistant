/* ==========================================================================
   اشتقاقات التحليلات — دوال نقية مشتركة بين الداشبورد وصفحة التقدم

   المصدر: activity_log (focusMinutes / tasksCompleted لكل يوم).
   نفس المنطق اللي كان inline في app/dashboard/page.tsx — اتنقل هنا
   عشان صفحة التقدم تستخدم نفس الحسابات بالظبط من غير تكرار.
   ========================================================================== */

export interface AnalyticsActivityEntry {
  focusMinutes: number;
  tasksCompleted: number;
}

/** key: "YYYY-MM-DD" */
export type AnalyticsActivityLog = Record<string, AnalyticsActivityEntry | undefined>;

export interface ChartPoint {
  label: string;
  minutes: number;
  tasks: number;
}

export interface HeatmapCell {
  key: string;
  level: number;
  minutes: number;
  tasks: number;
  dateLabel: string;
}

const ARABIC_WEEKDAYS = ["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"];

function dateKeyDaysAgo(daysAgo: number, ref: Date): string {
  const d = new Date(ref);
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/** آخر ٧ أيام — نقطة لكل يوم */
export function buildWeeklyChartData(
  log: AnalyticsActivityLog,
  ref: Date = new Date(),
): ChartPoint[] {
  return Array.from({ length: 7 }, (_, idx) => {
    const daysAgo = 6 - idx;
    const key = dateKeyDaysAgo(daysAgo, ref);
    const entry = log[key];
    const date = new Date(ref);
    date.setDate(date.getDate() - daysAgo);
    return {
      label: ARABIC_WEEKDAYS[date.getDay()],
      minutes: entry?.focusMinutes || 0,
      tasks: entry?.tasksCompleted || 0,
    };
  });
}

/** آخر ٤ أسابيع — مجمعة أسبوعًا بأسبوع */
export function buildMonthlyChartData(
  log: AnalyticsActivityLog,
  ref: Date = new Date(),
): ChartPoint[] {
  return Array.from({ length: 4 }, (_, idx) => {
    const weeksAgo = 3 - idx;
    let minutes = 0;
    let tasks = 0;
    for (let d = 0; d < 7; d++) {
      const key = dateKeyDaysAgo(weeksAgo * 7 + d, ref);
      const entry = log[key];
      if (entry) {
        minutes += entry.focusMinutes;
        tasks += entry.tasksCompleted;
      }
    }
    return { label: weeksAgo === 0 ? "هذا الأسبوع" : `قبل ${weeksAgo} أسبوع`, minutes, tasks };
  });
}

/** خريطة حرارية ٧٠ يوم — مستوى 0-4 حسب النشاط */
export function buildHeatmapCells(
  log: AnalyticsActivityLog,
  ref: Date = new Date(),
): HeatmapCell[] {
  return Array.from({ length: 70 }, (_, idx) => {
    const daysAgo = 69 - idx;
    const key = dateKeyDaysAgo(daysAgo, ref);
    const entry = log[key];
    const score = (entry?.focusMinutes || 0) + (entry?.tasksCompleted || 0) * 15;
    let level = 0;
    if (score > 0) level = 1;
    if (score >= 20) level = 2;
    if (score >= 45) level = 3;
    if (score >= 70) level = 4;
    const date = new Date(ref);
    date.setDate(date.getDate() - daysAgo);
    return {
      key,
      level,
      minutes: entry?.focusMinutes || 0,
      tasks: entry?.tasksCompleted || 0,
      dateLabel: date.toLocaleDateString("ar-EG", { day: "numeric", month: "short" }),
    };
  });
}

/** «٥س ٣٠د» من نقاط الأسبوع */
export function buildWeeklyFocusHoursLabel(weekly: ChartPoint[]): string {
  const total = weekly.reduce((sum, d) => sum + d.minutes, 0);
  return `${Math.floor(total / 60)}س ${total % 60}د`;
}
