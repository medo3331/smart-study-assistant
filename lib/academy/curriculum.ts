// lib/academy/curriculum.ts
//
// Phase 4 — أكاديمية البرمجة: المنهج التمهيدي لـ Python (محتوى حتمي محلي).
//
// القواعد:
//   - نقي 100%: بلا DB، بلا I/O، بلا Date.now، بلا LLM — نفس المحتوى دايمًا
//     في السيرفر والعميل والاختبارات.
//   - الدروس متسلسلة من الصفر: variables/types ← input/output ← conditions ←
//     loops ← functions ← lists/dicts ← مشاريع صغيرة.
//   - `labTopic` يطابق topic_name في lab_exercises (seed 165: loops-*) حتى
//     ي reused مختبر الكود الحالي عبر LabPanel (بحث بالموضوع + language=python).
//   - لا نسب تقدم مخترَعة: حالة الدرس تُشتق من أدلة الإتقان الحقيقية فقط
//     (user_weaknesses عبر refresh_user_skill_mastery) — انظر buildAcademyRoadmap.

export type AcademyLessonKind = "lesson" | "project";

export interface AcademyLesson {
  /** معرّف ثابت ومستقر — يُستخدم في الروابط والحالة. */
  id: string;
  /** ترتيب الدرس في المسار (1-based، حتمي). */
  seq: number;
  kind: AcademyLessonKind;
  title: string;
  summary: string;
  /** مفتاح الموضوع المستخدم لمطابقة أدلة الإتقان (user_weaknesses.topic_name). */
  topicKey: string;
  /**
   * Phase 4 — قائمة **صريحة** بأسماء موضوعات التمارين (topic_name في البذور)
   * التي تُغذي إتقان هذا الدرس. المطابقة **تطابق نصيnormalized دقيق** ضد هذه
   * القائمة فقط — لا `includes` فضفاض (Phase 4: منع False matches القصيرة/
   * عبر المجالات).
   */
  evidenceTopics: readonly string[];
  /** موضوع البحث في مختبر الكود (ilike على topic_name) + language=python. */
  labTopic: string;
  language: "python";
  objectives: string[];
  /** محتوى الدرس القصير (فقرات تعليمية حتمية). */
  content: string[];
}

export const ACADEMY_LESSONS: readonly AcademyLesson[] = [
  {
    id: "variables-types",
    seq: 1,
    kind: "lesson",
    title: "المتغيرات وأنواع البيانات",
    summary: "كيف تخزّن قيمًا (نصوص، أرقام، منطق) في متغيرات بايثون.",
    topicKey: "variables",
    evidenceTopics: ["variables-sum"],
    labTopic: "variables",
    language: "python",
    objectives: [
      "تفهم الفرق بين int و float و str و bool",
      "تعرف كيف تسند قيمة لمتغير وكيف تغيّرها",
    ],
    content: [
      "المتغير في بايثون هو اسم تربطه بقيمة: score = 10. لا تحتاج تصريحًا بنوع المتغير — بايثون تستنتجه من القيمة.",
      "الأنواع الأساسية: int للأعداد الصحيحة، float للأعداد العشرية، str للنصوص (داخل علامات اقتباس)، و bool لقيم.True/False.",
      "جرّب في المختبر: اكتب كود يطبع نوع أي قيمة باستخدام دالة type().",
    ],
  },
  {
    id: "input-output",
    seq: 2,
    kind: "lesson",
    title: "المدخلات والمخرجات",
    summary: "قراءة بيانات من الطالب بinput() وطباعة النتائج بprint().",
    topicKey: "input",
    evidenceTopics: ["input-greeting"],
    labTopic: "input",
    language: "python",
    objectives: [
      "تقرأ قيمة من المدخل وتحوّلها للنوع المناسب (int/input)",
      "تطبع مخرجات بالصيغة المطلوبة",
    ],
    content: [
      "input() تقرأ سطرًا من المدخل كنص دائمًا. لو احتجت رقمًا: n = int(input()).",
      "print() تطبع القيم في المخرجات، وكل استدعاء لها starts سطرًا جديدًا.",
      "جرّب في المختبر: اقرأ عمر الطالب واطبع رسالة ترحيب باسمه.",
    ],
  },
  {
    id: "conditions",
    seq: 3,
    kind: "lesson",
    title: "الشرطيات (if / else)",
    summary: "اتخاذ قرار في الكود حسب تحقق شرط.",
    topicKey: "conditions",
    evidenceTopics: ["conditions-even-odd"],
    labTopic: "conditions",
    language: "python",
    objectives: [
      "تكتب شرط if/elif/else صحيح",
      "تستخدم مشغّلات المقارنة == و != و < و >",
    ],
    content: [
      "الشرط if ينفّذ كتلة كود فقط عندما تكون النتيجة True.",
      "قارن بالقيمة بـ == (وليس = التي للإسناد)، واستخدم elif للحالات المتعددة وelse للبديل.",
      "جرّب في المختبر: اقرأ درجة طالب واطبع «ناجح» إذا كانت >= 50 وإلا «راسب».",
    ],
  },
  {
    id: "loops",
    seq: 4,
    kind: "lesson",
    title: "التكرارات (loops)",
    summary: "تكرار كود عدة مرات بـ for و while.",
    topicKey: "loops",
    evidenceTopics: [
      "loops-basics",
      "loops-sum",
      "loops-multiplication-table",
      "loops-while-sum",
      "loops-triangle-pattern",
    ],
    labTopic: "loops",
    language: "python",
    objectives: [
      "تستخدم for i in range(a, b) — تذكر أن النهاية غير شاملة",
      "تكتب while وتتجنب الحلقات التي لا تنتهي",
    ],
    content: [
      "range(1, 6) تنتج 1..5 — الرقم الأخير غير شامل، فعشان تطلع 1..5 لازم b = 6.",
      "while تستمر ما دام الشرط True — تأكد دائمًا من شرط خروج (break أو تحديث المتغير).",
      "جرّب في المختبر: تمارين loops-basics و loops-sum في مختبر الكود.",
    ],
  },
  {
    id: "functions",
    seq: 5,
    kind: "lesson",
    title: "الدوال (functions)",
    summary: "تغليف الكود في دوال قابلة لإعادة الاستخدام.",
    topicKey: "functions",
    evidenceTopics: ["functions-double"],
    labTopic: "functions",
    language: "python",
    objectives: [
      "تعرف def لكتابة دالة مع parameters و return",
      "تستدعي الدالة وتستخدم قيمتها الراجعة",
    ],
    content: [
      "الدالة تُعرّف بـ def اسم_الدالة(المعاملات): ثم كتلة الكود، وتنهي بـ return القيمة.",
      "الدوال تمنع تكرار الكود وتجعله قابلًا للاختبار والفهم.",
      "جرّب في المختبر: اكتب دالة تجمع رقمين وترجع ناتج جمعهما.",
    ],
  },
  {
    id: "lists-dicts",
    seq: 6,
    kind: "lesson",
    title: "القوائم والقاموس",
    summary: "تخزين مجموعات بيانات: lists و dictionaries.",
    topicKey: "lists",
    evidenceTopics: ["lists-max"],
    labTopic: "lists",
    language: "python",
    objectives: [
      "تنشئ قائمة وتقرأ عناصرها بالفهارس",
      "تستخدم dict لتخزين بيانات مفتاح-قيمة",
    ],
    content: [
      "القائمة list ترتيبية: fruits = ['apple', 'banana']، وتصل للعنصر بـ fruits[0].",
      "القاموس dict يخزّن أزواج مفتاح-قيمة: student = {'name': 'Ahmed', 'score': 90}.",
      "جرّب في المختبر: اقرأ قائمة أرقام واطبع أكبرها.",
    ],
  },
  {
    id: "project-calculator",
    seq: 7,
    kind: "project",
    title: "المشروع الأول: الآلة الحاسبة",
    summary: "تجمع كل ما تعلمته في برنامج صغير ينفّذ عمليات حسابية.",
    topicKey: "project-calculator",
    evidenceTopics: ["project-calculator-basic"],
    labTopic: "conditions",
    language: "python",
    objectives: [
      "تقرأ عمليتين ورمز عملية من المدخل",
      "تنفّذ العملية بif/elif وتطبع النتيجة",
    ],
    content: [
      "المشروع يدمج المدخلات والشرطيات: اقرأ num1 و num2 ورمز العملية (+ - * /).",
      "استخدم if/elif لكل عملية، وhandle حالة القسمة على صفر.",
      "اختبر حلّك في مختبر الكود بتمارين الشرطيات ثم وسّع الحل بنفسك.",
    ],
  },
  {
    id: "project-todo",
    seq: 8,
    kind: "project",
    title: "المشروع الثاني: مدير مهام",
    summary: "قائمة مهام باستخدام lists و loops و functions.",
    topicKey: "project-todo",
    evidenceTopics: ["project-todo-basic"],
    labTopic: "lists",
    language: "python",
    objectives: [
      "تخزين المهام في قائمة",
      "إضافة مهمة وعرض كل المهام في حلقة",
    ],
    content: [
      "ابدأ بقائمة فارغة tasks = []، وأضف مهامًا جديدة ب append().",
      "افصل الكود في دوال: add_task وقائمة المهام.",
      "جرّب التوسعات: حذف مهمة، أو عدّ المهام.",
    ],
  },
] as const;

/* -------------------------------------------------------------------------- */
/* الاستعلامات الحتمية                                                        */
/* -------------------------------------------------------------------------- */

export function getAcademyLesson(id: string): AcademyLesson | null {
  return ACADEMY_LESSONS.find((l) => l.id === id) ?? null;
}

/** الدروس مرتبة بالتسلسل (نسخة مصفوفة قابلة للتعديل من الثابت). */
export function listAcademyLessons(): AcademyLesson[] {
  return [...ACADEMY_LESSONS].sort((a, b) => a.seq - b.seq);
}

/** الدروس من نوع مشروع/تحدٍّ فقط (للعرض في قسم المشاريع). */
export function listAcademyProjects(): AcademyLesson[] {
  return listAcademyLessons().filter((l) => l.kind === "project");
}

/**
 * المستوى بعد اختبار تحديد المستوى — نفس التسميات في placement.ts.
 * beginner ⇒ من الدرس الأول، elementary ⇒ من الشرطيات، intermediate ⇒ من الدوال.
 */
export type AcademyLevel = "beginner" | "elementary" | "intermediate";

export const ACADEMY_LEVEL_LABELS: Record<AcademyLevel, string> = {
  beginner: "مبتدئ تمامًا",
  elementary: "أساسي",
  intermediate: "متوسط",
};

/** أول درس في المسار حسب المستوى — حتمي. */
export function startingLessonIdForLevel(level: AcademyLevel): string {
  switch (level) {
    case "elementary":
      return "conditions";
    case "intermediate":
      return "functions";
    default:
      return "variables-types";
  }
}

/**
 * يبني roadmap الأكاديمية من أدلة الإتقان الحقيقية فقط.
 *
 * القواعد (حتمية، بلا تخمين):
 *   - درس «مكتمل» فقط عندما يوجد دليل إتقان مطابق بband reinforce أو challenge
 *     (≥75% من correct/attempts الحقيقية) — لا شيء غيره يكمل درسًا.
 *   - «الحالي» = أول درس غير مكتمل في التسلسل، starting من درس مستوى
 *     التحديد إن وُجد (بدون أدلة سابقة).
 *   - الباقي «قادم». masteryPercent يعرض فقط من بيانات حقيقية (null otherwise).
 */
export interface AcademyMasteryItem {
  topic: string;
  band: string;
  percent: number | null;
  /** الحقول الوصفية الاختيارية — تُستخدم لتصفية الأدلة عبر المجالات عند توافرها. */
  subjectId?: string | null;
  domain?: string | null;
}

export type AcademyLessonStatus = "completed" | "current" | "upcoming";

export interface AcademyRoadmapLesson extends AcademyLesson {
  status: AcademyLessonStatus;
  /** نسبة الإتقان الحقيقية للموضوع المطابق — null عند عدم كفاية البيانات. */
  masteryPercent: number | null;
}

export interface AcademyRoadmap {
  lessons: AcademyRoadmapLesson[];
  currentLessonId: string;
  masteryItems: AcademyMasteryItem[];
}

const MASTERED_BANDS: ReadonlySet<string> = new Set(["reinforce", "challenge"]);

/** تطبيع الموضوع للمطابقة الدقيقة ( lowercase + تقليم). */
export function normalizeTopic(topic: string): string {
  return topic.trim().toLowerCase();
}

/**
 * Phase 4 — مطابقة **دقيقة وصريحة**: موضوع الدليل يطابق الدرس فقط عندما
 * يكون (بعد التطبيع) عضوًا في `evidenceTopics` الصريح للدرس — قائمة أسماء
 * تمارين البذور. **لا `includes` فضفاض**: النصوص القصيرة («lo», «in») أو
 * موضوعات غير مترابطة («math-algebra») لا تُطابق الدرس إطلاقًا.
 */
export function lessonMatchesMastery(lesson: AcademyLesson, topic: string): boolean {
  const t = normalizeTopic(topic);
  if (!t) return false;
  return lesson.evidenceTopics.some((alias) => normalizeTopic(alias) === t);
}

/**
 * Phase 4 — تصفية الأدلة عبر المجالات عند توافر الحقل: أي دليل يحمل `domain`
 * مختلف عن "programming" يُستبعد (cross-domain false matches). الأدلة بلا
 * domain (مثل user_weaknesses) تمر كما هي — التصفية «where available» فقط.
 */
export function isProgrammingEvidence(item: AcademyMasteryItem): boolean {
  if (item.domain) return item.domain === "programming";
  if (item.subjectId) return item.subjectId === "programming";
  // الأدلة القديمة بلا مجال تُقبل فقط عندما لا يوجد أي مؤشر مجال آخر.
  return true;
}

/**
 * Phase 4 — تحقّق محايد: أي درس في المنهج **لا يطابقه** أي موضوع تمارين بذور؟
 * القاعدة: كل درس أكاديمية يجب أن يستطيع الاكتمال من أدلة مختبر حقيقية،
 * فيطابقه على الأقل موضوع تمرين واحد في البذور (topic_name).
 * تُمرّر قائمة موضوعات البذور (تُقرأ من migration أو مصدر آخر) — نقي وحتمي.
 */
export function lessonsWithoutSeedMatch(seedTopics: readonly string[]): AcademyLesson[] {
  return listAcademyLessons().filter(
    (lesson) => !seedTopics.some((topic) => lessonMatchesMastery(lesson, topic)),
  );
}

/**
 * يبني roadmap الأكاديمية من أدلة الإتقان الحقيقية فقط (Phase 4 hardening):
 *   - تصفية عبر المجالات عند توافر `domain`: أدلة غير programming تُستبعد.
 *   - المطابقة الدقيقة الصريحة ضد `evidenceTopics` (بلا includes فضفاض).
 *   - درس «مكتمل» عندما **ANY** موضوع مطابقة له band reinforce/challenge
 *     (≥75% من correct/attempts الحقيقية) — ليس أول مطابقة فقط.
 *   - «الحالي» = أول درس غير مكتمل في التسلسل، starting من درس مستوى
 *     التحديد إن وُجد. الباقي «قادم». masteryPercent من بيانات حقيقية فقط.
 */
export function buildAcademyRoadmap(
  masteryItems: readonly AcademyMasteryItem[],
  placementLevel: AcademyLevel | null = null,
): AcademyRoadmap {
  const lessons = listAcademyLessons();
  const startId = startingLessonIdForLevel(placementLevel ?? "beginner");
  const startSeq = lessons.find((l) => l.id === startId)?.seq ?? 1;

  // تصفية cross-domain عند توافر حقل domain.
  const programmingItems = masteryItems.filter(isProgrammingEvidence);

  // 1) حالة كل درس: مكتمل إذا ANY من الموضوعات المطابقة له band متقن.
  const roadmap: AcademyRoadmapLesson[] = lessons.map((lesson) => {
    const matches = programmingItems.filter((m) => lessonMatchesMastery(lesson, m.topic));
    const masteredMatch = matches.find((m) => MASTERED_BANDS.has(m.band));
    const mastered = Boolean(masteredMatch);
    return {
      ...lesson,
      status: mastered ? ("completed" as AcademyLessonStatus) : ("upcoming" as AcademyLessonStatus),
      // النسبة من الدليل المتقن المطابق إن وُجد، وإلا أول مطابقة — بيانات حقيقية فقط.
      masteryPercent: (masteredMatch ?? matches[0])?.percent ?? null,
    };
  });

  // 2) «الحالي» = أول درس غير مكتمل في التسلسل، starting من درس مستوى التحديد.
  const afterStart = roadmap.filter((l) => l.seq >= startSeq);
  const firstIncomplete = afterStart.find((l) => l.status !== "completed");
  const currentLessonId =
    firstIncomplete?.id ?? roadmap.find((l) => l.status !== "completed")?.id ?? roadmap[0].id;
  for (const item of roadmap) {
    // كل الدروس مكتملة ⇒ لا درس «حالي» جديد — الحالة تظل completed.
    if (item.id === currentLessonId && item.status !== "completed") item.status = "current";
    else if (item.status !== "completed") item.status = "upcoming";
  }

  return { lessons: roadmap, currentLessonId, masteryItems: [...programmingItems] };
}
