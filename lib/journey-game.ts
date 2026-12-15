/**
 * 🎮 نموذج لعبة الرحلة — Magicly Final Survival (Journey Game)
 * ═══════════════════════════════════════════════════════════════════
 * طبقة اللعبة فوق بيانات الإتمام الحقيقية — pure ومُختبَر، بلا أي I/O.
 *
 * مصادر الأرقام (كلها حقيقية، صفر بيانات وهمية):
 *   • النجوم    ← أفضل درجة اختبار درس ناجح (lesson_quiz_attempts.score/total).
 *   • الـ XP    ← study_days.xp_reward الفعلي اللي السيرفر منحه وقت الإكمال.
 *   • الـ Streak← أيام النشاط (activity_log) — سلسلة متتالية لحد النهاردة.
 *   • القفل    ← ترتيب المستويات: المستوى يفتح بعد اجتياز اللي قبله فقط.
 *
 * القواعد:
 *   • فتح المستوى ≠ إتمامه. الإتمام = نجاح اختبار ≥60% (السيرفر هو الحكم).
 *   • مفيش نظام قلوب ولا عقاب — القفل ترتيب تعليمي، ومفيش استرجاع خسارة.
 *   • نجوم 3 = إتقان (≥90%) — بتتحسب من أحسن محاولة، ومش شرط للفتح.
 */

/** النجوم حسب نسبة أفضل محاولة ناجحة: ≥90 → 3، ≥80 → 2، ≥60 (النجاح) → 1. */
export function starsForScore(pct: number): 0 | 1 | 2 | 3 {
  if (pct >= 90) return 3;
  if (pct >= 80) return 2;
  if (pct >= 60) return 1;
  return 0;
}

/** مدخل المستوى — بيانات حقيقية مجمّعة من الصفحة (بلا منطق). */
export interface GameLevelInput {
  /** معرف المحاضرة (لفتح مساحة الدرس عبر /workspace/lesson/[id]). */
  lectureId: string;
  /** يوم الدرس (study_days) — null لو الطالب مافتح المحاضرة قبل كده. */
  dayId: string | null;
  /** عنوان المحاضرة من السجل — null لو لسه بيتعالج. */
  title: string | null;
  /** أفضل نسبة مئوية في محاولة ناجحة (0-100) — null = مفيش محاولة ناجحة. */
  bestPct: number | null;
  /** XP الفعلي الممنوح لهذا اليوم من السيرفر — null = لسه مفيش إكمال. */
  xpEarned: number | null;
  /** إتمام مسجّل في الخطة (exam_plan_days.is_done) بلا درجة اختبار محفوظة — خطط قديمة. */
  doneByPlan?: boolean;
}

export type GameLevelStatus = "done" | "current" | "locked";

export interface GameLevel extends GameLevelInput {
  status: GameLevelStatus;
  stars: 0 | 1 | 2 | 3;
  /** رقم المستوى (1-based). */
  number: number;
}

/**
 * يبني مستويات اللعبة بالترتيب مع منطق القفل المتسلسل:
 * المكتمل (bestPct ≥ 60) → تم، أول غير مكتمل → الحالي (مفتوح)،
 * واللي بعده مقفول لحد ما يعدّي الحالي. المحاضرة اللي مالهاش يوم درس
 * (متفتحتش قبل كده) بتفتح يومها أول ما يوصل دورها — البوابة بتضمنه.
 */
export function buildGameLevels(inputs: GameLevelInput[]): GameLevel[] {
  let currentAssigned = false;
  return inputs.map((input, i) => {
    const done =
      (input.bestPct !== null && input.bestPct >= 60) || input.doneByPlan === true;
    let status: GameLevelStatus;
    if (done) status = "done";
    else if (!currentAssigned) {
      status = "current";
      currentAssigned = true;
    } else status = "locked";
    return {
      ...input,
      number: i + 1,
      status,
      // بلا درجة محفوظة ⇒ مفيش نجوم نعرضها (مفيش اختراع أرقام).
      stars: input.bestPct !== null && input.bestPct >= 60 ? starsForScore(input.bestPct) : 0,
    };
  });
}

/** مجموع XP الرحلة — من القيم الفعلية فقط (null بيتجاهل، مفيش تخمين). */
export function journeyXp(levels: Array<Pick<GameLevel, "xpEarned">>): number {
  return levels.reduce((sum, l) => sum + (l.xpEarned ?? 0), 0);
}

/* ═══════════════════════════════════════════════════════════════════════
   الشارات — مشتقة من تقدم الرحلة الفعلي (pure)
   ═══════════════════════════════════════════════════════════════════════ */

export interface GameBadge {
  key: string;
  label: string;
  emoji: string;
  earned: boolean;
}

export function journeyBadges(doneCount: number, total: number, bossDefeated: boolean): GameBadge[] {
  const t = Math.max(0, total);
  return [
    { key: "first", label: "أول مستوى", emoji: "🥇", earned: doneCount >= 1 },
    { key: "streak3", label: "٣ ورا بعض", emoji: "🔥", earned: doneCount >= 3 },
    { key: "half", label: "نص الرحلة", emoji: "🧭", earned: t > 0 && doneCount >= Math.ceil(t / 2) },
    { key: "clear", label: "المادة خلصت", emoji: "🎓", earned: t > 0 && doneCount >= t },
    { key: "boss", label: "قاتل الفاينل", emoji: "🏆", earned: bossDefeated },
  ];
}

/* ═══════════════════════════════════════════════════════════════════════
   Streak — سلسلة أيام النشاط المتتالية (pure)
   ═══════════════════════════════════════════════════════════════════════ */

/**
 * أطول سلسلة متتالية من أيام النشاط منتهية عند النهاردة (أو امبارح لو
 * لسه النهاردة فيه نشاط — زي Duolingo: اليوم الفاضي مش بيقص السلسلة
 * قبل ما يخلص). التواريخ بصيغة ISO (YYYY-MM-DD).
 */
export function streakFromDates(activeDates: Iterable<string>, today: string): number {
  const set = new Set(activeDates);
  const DAY_MS = 86400000;
  const toTime = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
  const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10);

  // لو النهاردة فيه نشاط نبدأ منه، وإلا نبدأ من آخر يوم نشاط (امبارح فأقل).
  let cursor = toTime(today);
  if (!set.has(isoOf(cursor))) cursor -= DAY_MS;

  let streak = 0;
  while (set.has(isoOf(cursor))) {
    streak += 1;
    cursor -= DAY_MS;
  }
  return streak;
}

/* ═══════════════════════════════════════════════════════════════════════
   حالة الـ Final Boss
   ═══════════════════════════════════════════════════════════════════════ */

export type BossState = "locked" | "unlocked" | "defeated";

/**
 * البوس مفتوح لما كل مستويات المحاضرات تخلص، ومهزوم لو المحاكاة النهائية
 * اتحسبت منجزة (يوم quiz في الخطة، أو جلسة final_sim مكتملة).
 */
export function bossState(allLevelsDone: boolean, simDone: boolean): BossState {
  if (simDone) return "defeated";
  return allLevelsDone ? "unlocked" : "locked";
}

/** سطر ماجيك تحت البوس حسب حالته — نفس شخصية ماجيك (فرح/تشجيع/تحدي). */
export function bossMagicLine(state: BossState): string {
  switch (state) {
    case "defeated":
      return "هزمت البوس! 🏆 المادة دي بقت في جيبك — كده أنت جاهز فعلًا للامتحان الحقيقي.";
    case "unlocked":
      return "البوس فتح! 🔥 آخر تحدي في الرحلة — امتحان شامل على كل المستويات. يلا بينا نكسّره!";
    case "locked":
      return "البوس مستنيك في آخر الرحلة 😏 — كمّل المستويات الأول، وأنا معاك مستوى بمستوى.";
  }
}
