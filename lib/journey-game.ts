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
  /** عدد المحاولات الفاشلة على اختبار اليوم (<60%) — 0 = مفيش فشل مسجل. */
  failedAttempts?: number;
  /** نسبة آخر محاولة فاشلة — للعرض الصادق «آخر محاولة N%». */
  lastFailedPct?: number | null;
}

export type GameLevelStatus = "done" | "current" | "locked";

export interface GameLevel extends GameLevelInput {
  status: GameLevelStatus;
  stars: 0 | 1 | 2 | 3;
  /** رقم المستوى (1-based). */
  number: number;
  /**
   * حلقة الفشل: في محاولات فاشلة والمستوى لسه متعدّيش.
   * الكورة بتتحول «محتاج مراجعة» — بلا عقاب وبلا خسارة: المستوى مفتوح
   * والطالب يرجع للتدريب المركّز جوه الدرس ويحاول تاني.
   */
  needsReview: boolean;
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
      // حلقة الفشل: فشل بلا نجاح لسه ⇒ المحتاج مراجعة (المكتمل متأثرش).
      needsReview: (input.failedAttempts ?? 0) > 0 && status === "current",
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

/* ═══════════════════════════════════════════════════════════════════════
   حلقة التشخيص — قرار ماجيك لكل محاضرة من نتيجة تشخيص حقيقية
   ---------------------------------------------------------------------------
   التشخيص مش اختبار بنعمله وننساه: نتيجته بتتحول لقرار تعليمي لكل محاضرة
   (مراجعة سريعة · ركّز على الضعف · أولوية عالية) — نفس عتبات قرار ماجيك.
   مفيش أسئلة على محاضرة = مفيش قياس = مفيش قرار (ممنوع ادعاء ضعف بلا دليل).
   ═══════════════════════════════════════════════════════════════════════ */

/** صف breakdown من ai_diagnostic_sessions.result مربوط بمحاضرة سؤاله. */
export interface DiagnosticAnswerRow {
  lectureId: string | null;
  isCorrect: boolean;
}

export type MagicDecision = "priority" | "focused" | "quick_review";

export interface LectureDiagnostic {
  /** دقة الطالب على أسئلة المحاضرة دي — 0..100. */
  pct: number;
  decision: MagicDecision;
}

export interface DiagnosticVerdict {
  /** نسبة الجلسة الإجمالية — null لو مفيش إجابات. */
  overallPct: number | null;
  /** قرار لكل محاضرة عليها أسئلة — المفتاح lectureId. */
  byLecture: Record<string, LectureDiagnostic>;
  /** عدد المحاضرات تحت عتبة الضعف (أولوية عالية). */
  weakCount: number;
}

/** عتبات قرار ماجيك: ≥85 مراجعة سريعة · 60–84 ركّز على الضعف · <60 أولوية عالية. */
export const DECISION_SOLID = 85;
export const DECISION_WEAK = 60;

/** قرار ماجيك لنسبة واحدة — pure. */
export function decisionForPct(pct: number): MagicDecision {
  if (pct >= DECISION_SOLID) return "quick_review";
  if (pct >= DECISION_WEAK) return "focused";
  return "priority";
}

/** نص ورمز القرار للواجهة — ما هي حكم: بيتنقل زي ما هو. */
export function magicDecisionMeta(d: MagicDecision): { label: string; emoji: string; cls: string } {
  switch (d) {
    case "priority":
      return { label: "أولوية عالية", emoji: "🔴", cls: "text-red-600 dark:text-red-400" };
    case "focused":
      return { label: "ركّز على الضعف", emoji: "🟡", cls: "text-amber-600 dark:text-amber-400" };
    case "quick_review":
      return { label: "مراجعة سريعة", emoji: "🔵", cls: "text-sky-600 dark:text-sky-400" };
  }
}

/**
 * يحول إجابات التشخيص لقرار لكل محاضرة — pure وصادق.
 * الأسئلة بدون محاضرة مصدر بتتشال (مفيش إيه يتعلق بيها في الخريطة)،
 * والمحاضرة اللي مفيش عليها أسئلة مش هتظهر خالص.
 */
export function diagnosticVerdict(rows: DiagnosticAnswerRow[]): DiagnosticVerdict {
  const correct = new Map<string, number>();
  const total = new Map<string, number>();
  let answered = 0;
  let isCorrect = 0;
  for (const r of rows) {
    answered += 1;
    if (r.isCorrect) isCorrect += 1;
    if (!r.lectureId) continue;
    total.set(r.lectureId, (total.get(r.lectureId) ?? 0) + 1);
    if (r.isCorrect) correct.set(r.lectureId, (correct.get(r.lectureId) ?? 0) + 1);
  }
  const byLecture: Record<string, LectureDiagnostic> = {};
  let weakCount = 0;
  for (const [lectureId, t] of total) {
    if (t <= 0) continue;
    const pct = Math.round(((correct.get(lectureId) ?? 0) / t) * 100);
    const decision = decisionForPct(pct);
    if (decision === "priority") weakCount += 1;
    byLecture[lectureId] = { pct, decision };
  }
  return {
    overallPct: answered > 0 ? Math.round((isCorrect / answered) * 100) : null,
    byLecture,
    weakCount,
  };
}

/* ═══════════════════════════════════════════════════════════════════════
   Blueprint الفاينل — الطالب يوصف شكل امتحانه الحقيقي
   ---------------------------------------------------------------------------
   المرحلة 1 (MCQ): المحاكاة تولّد عدد الـMCQ المُعلن بالظبط. المقالي
   والمسائل بيتسجلوا للعرض والتدريب في معمل التدريب — المحاكاة مش بتدّعي
   إنها بتحاكيهم (صدق قبل كل حاجة). بيتخزن في exam_plans.journey jsonb.
   ═══════════════════════════════════════════════════════════════════════ */

/** وصف الطالب لشكل الفاينل الحقيقي — أرقام من دماغه، مش من عندنا. */
export interface JourneyBlueprint {
  /** عدد أسئلة الاختيار من متعدد — 1..40 (المحاكاة بتبني عليه). */
  mcq: number;
  /** عدد الأسئلة المقالية — 0..20 (تدريب في معمل التدريب). */
  essay: number;
  /** عدد المسائل — 0..20 (تدريب في معمل التدريب). */
  problems: number;
}

/** حدود منطقية ضد القيم العشوائية/الضخمة. */
export const BLUEPRINT_MCQ_MAX = 40;
export const BLUEPRINT_PART_MAX = 20;

/**
 * يقرأ Blueprint من jsonb خام — pure. أي شكل تاني ⇒ null (مفيش تخمين).
 * يقبل الأرقام كنصوص رقمية من نماذج HTML ويستبعد أي حاجة غير صالحة.
 */
export function parseBlueprint(raw: unknown): JourneyBlueprint | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const toInt = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isInteger(v)) return v;
    if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return Number(v.trim());
    return null;
  };
  const mcq = toInt(rec.mcq);
  if (mcq === null || mcq < 1 || mcq > BLUEPRINT_MCQ_MAX) return null;
  const essay = toInt(rec.essay) ?? 0;
  const problems = toInt(rec.problems) ?? 0;
  if (essay < 0 || essay > BLUEPRINT_PART_MAX) return null;
  if (problems < 0 || problems > BLUEPRINT_PART_MAX) return null;
  return { mcq, essay, problems };
}

/** سطر الوصف المقروء: «15 MCQ + 5 مقالي + 2 مسألة». */
export function blueprintLine(b: JourneyBlueprint): string {
  const parts = [`${b.mcq} MCQ`];
  if (b.essay > 0) parts.push(`${b.essay} مقالي`);
  if (b.problems > 0) parts.push(`${b.problems} مسألة`);
  return parts.join(" + ");
}
