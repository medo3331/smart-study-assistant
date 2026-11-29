// lib/magic/proactive.ts
//
// 🔔 المرحلة 4 — الاستباقية الحقيقية: Magic مش بس بيرد، بيبعت رسايل لحظه.
//
// محرك قرار **pure** — بياخد لقطة من حالة الطالب (سلسلة، غياب، خطة امتحان،
// مهام مخطط) وآخر ما اتبعت له من كل نوع، ويقرر: يبعت إيه النهارده ولا
// مفيش حاجة. نفس روح Duolingo: رسايل قليلة، في وقتها، بلطف — مش سبام.
//
// القواعد:
//   - لكل نوع cooldown بالأيام (آخر إرسال لازم يكون أقدم من كده).
//   - الأولوية بتحدد الترتيب، والسقف 2 رسالة في الإرسال الواحد.
//   - مفيش دليل = مفيش رسالة (بيانات ناقصة ما بتحرّشش الطالب).

/** أنواع الرسايل الاستباقية — كل نوع له قاعدة وcooldown مستقل. */
export const PROACTIVE_KINDS = ["exam_countdown", "task_overdue", "streak_rescue", "absence_comeback", "daily_plan"] as const;

export type ProactiveKind = (typeof PROACTIVE_KINDS)[number];

export interface ProactiveSnapshot {
  /** يوم القاهرة YYYY-MM-DD — نفس cairo_day في الداتابيز. */
  today: string;
  /** السلسلة الحالية (0 لو مفيش بيانات). */
  streak: number;
  /** أيام الغياب عن المذاكرة — null لو مفيش دليل (last_study_day فاضي). */
  daysSinceStudy: number | null;
  /** الخطة النشطة — null لو مفيش. */
  activePlan: { subject: string; daysLeft: number; todayTaskTitle: string | null } | null;
  /** مهام planner_goals المفتوحة (بأهميتها). */
  openTasks: { title: string; dueDate: string | null; priority: number }[];
}

export interface ProactiveNudge {
  kind: ProactiveKind;
  title: string;
  body: string;
  href: string;
}

/** آخر يوم اتبعت فيه كل نوع — من magic_proactive_log. */
export type LastSentDays = Partial<Record<ProactiveKind, string>>;

/** cooldown لكل نوع بالأيام — آخر إرسال لازم يكون أقدم من كده. */
const COOLDOWN_DAYS: Record<ProactiveKind, number> = {
  exam_countdown: 1,
  task_overdue: 1,
  streak_rescue: 1,
  absence_comeback: 3,
  daily_plan: 1,
};

/** السقف الأقصى للرسايل في الإرسال الواحد — الاستباقية مش سبام. */
export const PROACTIVE_MAX_PER_SEND = 2;

function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${String(to).slice(0, 10)}T12:00:00Z`) - Date.parse(`${String(from).slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : Number.MAX_SAFE_INTEGER;
}

/** الـ cooldown خلص؟ (مفيش سجل قبل كده = أول إرسال مسموح) */
function cooldownPassed(kind: ProactiveKind, lastSentDays: LastSentDays, today: string): boolean {
  const last = lastSentDays[kind];
  if (!last) return true;
  return daysBetween(last, today) >= COOLDOWN_DAYS[kind];
}

function daysToDate(date: string | null, today: string): number | null {
  if (!date) return null;
  const d = daysBetween(today, date);
  return Number.isFinite(d) ? d : null;
}

/**
 * قواعد الرسايل — بترجّع كل النهارده الممكنة (الشروط + cooldown)،
 * مرتبة بالأولوية. من غير السقف — السقف بيتهيأ في buildProactiveNudges.
 */
function candidateNudges(s: ProactiveSnapshot): Array<ProactiveNudge & { priority: number }> {
  const out: Array<ProactiveNudge & { priority: number }> = [];

  // 🎯 امتحان قريب — أغلى رسالة وقتًا (1–3 أيام).
  if (s.activePlan && s.activePlan.daysLeft >= 1 && s.activePlan.daysLeft <= 3) {
    const p = s.activePlan;
    out.push({
      kind: "exam_countdown",
      priority: 5,
      title: `امتحان ${p.subject} قرب! 🎯`,
      body: `فاضل ${p.daysLeft} ${p.daysLeft === 1 ? "يوم" : "أيام"} — راجع النقاط اللي بتحس إنها صعبة، ولو عايز أعملك اختبار سريع قولّي.`,
      href: "/dashboard/planner",
    });
  }

  // 📋 مهمة عدّى ميعادها — تذكير إيجابي مش لوم.
  const overdue = s.openTasks.filter((t) => {
    const d = daysToDate(t.dueDate, s.today);
    return d !== null && d < 0;
  });
  if (overdue.length > 0) {
    out.push({
      kind: "task_overdue",
      priority: 4,
      title: "فيه مهمة عدّى ميعادها ⏰",
      body: `«${overdue[0].title}» مستنياك من يومين قريبين — خلّصها النهارده وياخدك كوينز 🪙، أو ننقلها لبكرة؟`,
      href: "/dashboard/planner",
    });
  }

  // 🔥 سلسلة في خطر — نفس شرط streak-reminder (≥ 3 وغايب).
  if (s.streak >= 3 && s.daysSinceStudy !== null && s.daysSinceStudy >= 1) {
    out.push({
      kind: "streak_rescue",
      priority: 4,
      title: "سلسلتك في خطر! 🔥",
      body: `سلسلة ${s.streak} يوم واقفة — ١٥ دقيقة مذاكرة دلوقتي وتحفظها.`,
      href: "/dashboard/planner",
    });
  }

  // 📉 غياب طويل — رجوع بلطف (كل 3 أيام كحد أقصى).
  if (s.daysSinceStudy !== null && s.daysSinceStudy >= 4) {
    out.push({
      kind: "absence_comeback",
      priority: 3,
      title: "نورت تاني 👋",
      body: `طولت غايب ${s.daysSinceStudy} أيام — مفيش مشكلة خالص. تحب نبدأ النهارده بخطوة صغيرة؟ اقترحلك حاجة من مستواك.`,
      href: "/dashboard/planner",
    });
  }

  // 🌱 اليوم بدون أي تنبيه — اقتراح مهمة (الأدنى أولوية).
  if (out.length === 0) {
    const task = s.activePlan?.todayTaskTitle ?? s.openTasks[0]?.title ?? null;
    if (task) {
      out.push({
        kind: "daily_plan",
        priority: 1,
        title: "مهمة النهارده 🌱",
        body: `اقتراحي النهارده: «${task}» — خطوة صغيرة تخلّصها وترتاح.`,
        href: "/dashboard/planner",
      });
    }
  }

  return out;
}

/**
 * قرار الاستباقية — القواعد الممكنة اليوم بعد الـ cooldowns، مرتبة
 * بالأولوية ومسقوفة بـ PROACTIVE_MAX_PER_SEND.
 */
export function buildProactiveNudges(s: ProactiveSnapshot, lastSentDays: LastSentDays): ProactiveNudge[] {
  return candidateNudges(s)
    .filter((n) => cooldownPassed(n.kind, lastSentDays, s.today))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, PROACTIVE_MAX_PER_SEND)
    .map(({ kind, title, body, href }) => ({ kind, title, body, href }));
}
