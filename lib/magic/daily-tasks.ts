// lib/magic/daily-tasks.ts
//
// 📅 مهام اليوم (نمط Duolingo) — 3 مهام بتتولد كل يوم على مقاس الطالب.
//
// المصادر (كلها بيانات موجودة — بدون AI):
//   1) مهمة محتوى: من الخطة النشطة أو أول مهمة مفتوحة في المخطط.
//   2) مهمة تثبيت: اختبار سريع — العدد بيزيد مع مستوى الطالب.
//   3) مهمة سلسلة: خطوة حفظ السلسلة — وصياغة الرجوع لو غايب.
//
// المهام بتتسجل في planner_goals بعنوان مسبوق بـ [يومي] وتاريخ استحقاق النهارده
// — يعني بتظهر في المخطط وبتكسب كوينز مع أي مسار إنهاء موجود (goal_done).
//
// التوليد **محدد بالبذرة** (userId + اليوم): نفس المهام طول اليوم، ومختلفة
// في صياغتها يوم ورا يوم. Pure — بدون شبكة وبدون Math.random.

export const DAILY_MISSION_PREFIX = "[يومي]";
export const DAILY_MISSIONS_COUNT = 3;

export interface DailyMission {
  /** العنوان الكامل كما يتسجل في المخطط — مسبوق بـ [يومي]. */
  title: string;
  /** ليه المهمة دي؟ — سطر يظهر للطالب. */
  reason: string;
  /** 1 عادي / 2 مهم — نفس ترميز planner_goals. */
  priority: 1 | 2;
}

export interface DailyMissionsInput {
  today: string;
  /** بذرة الصياغة — userId. */
  seed: string;
  /** مادة الخطة النشطة — null لو مفيش خطة. */
  subject?: string | null;
  /** مهمة النهارده من الخطة — null لو خلصت أو مفيش خطة. */
  planTodayTask?: string | null;
  /** عناوين المهام المفتوحة (المتأخرة الأول). */
  openTaskTitles?: string[];
  /** مستوى الطالب (من XP) — بيظبط صعوبة مهمة التثبيت. */
  level?: number;
  /** أيام الغياب عن المذاكرة — null لو مفيش دليل. */
  missedDays?: number | null;
}

/* -------------------------------------------------------------------------- */
/* أدوات صياغة صغيرة                                                            */
/* -------------------------------------------------------------------------- */

function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function pick<T>(pool: readonly T[], seed: string): T {
  return pool[hashSeed(seed) % pool.length];
}

/** قص العنوان لطول معقول — عناوين المخطط ما بتتطولش. */
function clip(s: string, max = 90): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/* -------------------------------------------------------------------------- */
/* المولد                                                                       */
/* -------------------------------------------------------------------------- */

/** عدد أسئلة مهمة التثبيت — بيزيد مع المستوى. */
export function quizQuestionCount(level: number): number {
  if (level >= 6) return 10;
  if (level >= 3) return 8;
  return 5;
}

/**
 * مهام اليوم الثلاثة — مرتبة: محتوى ← تثبيت ← سلسلة.
 * لو مفيش أي محتوى (مفيش خطة ولا مهام) = طالب جديد: مهمة البداية هي رفع محاضرة.
 */
export function buildDailyMissions(input: DailyMissionsInput): DailyMission[] {
  const seed = input.seed || "daily";
  const content = (input.planTodayTask || input.openTaskTitles?.[0] || "").trim();
  const subject = (input.subject || "").trim();
  const level = Math.max(1, Math.floor(input.level ?? 1));
  const missed = input.missedDays ?? null;

  // ١) مهمة المحتوى — من الخطة أو المخطط.
  let contentMission: DailyMission;
  if (content) {
    const verb = pick(["راجع", "كمّل", "اشتغل على"], `${seed}|c1`);
    const reason = pick(
      [
        subject ? `من خطة ${subject} — خطوة النهارده اللي بتوصلك للامتحان` : "أول مهمة مفتوحة عندك — البداية بتكسر الحاجز",
        "أهم خطوة النهارده — خلّصها وحس إنك قدّمت",
        "دي اللي محددة عليك النهارده — ركز فيها وقفلها",
      ],
      `${seed}|c2`,
    );
    contentMission = {
      title: clip(`${DAILY_MISSION_PREFIX} ${verb}: ${content}`),
      reason,
      priority: 2,
    };
  } else {
    contentMission = {
      title: `${DAILY_MISSION_PREFIX} ارفع محاضرة أو ملف وابدأ أول درس`,
      reason: "محتواك فاضي لسه — أول ملف هيفتحلك كل حاجة: ملخصات واختبارات ومسارات",
      priority: 2,
    };
  }

  // ٢) مهمة التثبيت — اختبار سريع على المحتوى أو المادة.
  const topic = content || subject || "اللي ذاكرته";
  const qCount = quizQuestionCount(level);
  const quizFlavor = pick(
    [
      `اختبر نفسك: ${qCount} أسئلة على ${clip(topic, 50)}`,
      `${qCount} أسئلة سريعة على ${clip(topic, 50)} — شوف مستواك`,
      `تحدي ${qCount} أسئلة على ${clip(topic, 50)}`,
    ],
    `${seed}|q1`,
  );
  const quizMission: DailyMission = {
    title: clip(`${DAILY_MISSION_PREFIX} ${quizFlavor}`),
    reason: pick(
      [
        level >= 3 ? "على مستواك — أسئلة أشد شوية تحسّنك أسرع" : "اختبار قصير بيثبّت المعلومة أكتر من إعادة القراءة",
        "التثبيت اليومي هو الفرق بين الفهم والنسيان",
        "٥ دقايق اختبار = ساعة مراجعة بكرة",
      ],
      `${seed}|q2`,
    ),
    priority: 1,
  };

  // ٣) مهمة السلسلة — حرسها أو رجّعها بلطف.
  const streakMission: DailyMission =
    missed !== null && missed >= 2
      ? {
          title: `${DAILY_MISSION_PREFIX} رجّع السلسلة: ١٥ دقيقة مذاكرة النهارده`,
          reason: `${missed} أيام وقفة — ١٥ دقيقة بس والسلسلة بترجع تعدّي 🔥`,
          priority: 1,
        }
      : {
          title: pick(
            [
              `${DAILY_MISSION_PREFIX} حرس السلسلة: ١٥ دقيقة تركيز مذاكرة`,
              `${DAILY_MISSION_PREFIX} ١٥ دقيقة مذاكرة تركيز — خطوة السلسلة`,
              `${DAILY_MISSION_PREFIX} خطوة السلسلة: ربع ساعة مذاكرة بس`,
            ],
            `${seed}|s1`,
          ),
          reason: pick(
            [
              "أصغر خطوة بتحافظ على السلسلة 🔥 — والعادة بتكبر لوحدها",
              "السلسلة بتتعمد على الاستمرار مش الكم — ربع ساعة كفاية",
              "ربع ساعة بس وعلّمت يومك إنك مذاكرت 🔥",
            ],
            `${seed}|s2`,
          ),
          priority: 1,
        };

  return [contentMission, quizMission, streakMission];
}

/** هل المهمة دي من مهام اليوم المولدة؟ (بتتستخدم في الفلترة والإحصاء) */
export function isDailyMissionTitle(title: string): boolean {
  return title.trim().startsWith(DAILY_MISSION_PREFIX);
}
