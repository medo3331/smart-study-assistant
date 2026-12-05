// Centralized AI credit pricing (cost per operation).
// Server is the only authority for cost; client must never send cost.

export const CREDIT_COSTS = {
  chat: 1,
  explain: 1,
  tutor: 1,
  summarize: 1,
  quiz: 1,
  flashcards: 1,
  "generate-plan": 5,
  "generate-slides": 5,
  "generate-day": 2,
  "add-day": 2,
  diagram: 2,
  mindmap: 2,
  "image-gen": 1,
  "image-gen-sd": 3,
  "image-gen-premium": 5,
  /**
   * Phase 7 (V6) — توليد صورة عبر أداة الـ magic-action داخل الشات
   * (lib/agent/action-runner.ts runImage). الثابت مسعّر هنا وموثق؛
   * الخصم الفعلي يعمل عبر guardAiAccessAndReserve (نمط /api/ai/image-gen)
   * فقط عند وجود منفذ الكريدت في سياق الـ agent (تسجيل محلي — لا دفع/نشر).
   * 2 كريدت: أعلى من "image-gen" (1) لأن الصورة داخل محادثة مدفوعة أصلًا
   * بأقل من المسار المستقل، وأقل من "image-gen-sd" (3).
   */
  "image-gen-chat": 2,
  "file-generate": 2,
  "file-analysis": 2,
  "image-analysis": 2,
  "exam-plan": 3,
  "generate-game-questions": 2,
  "agents-generate": 3,
  "unified-ai": 1,
  /** أساس تسعير Curriculum Builder — التكلفة النهائية حسب عدد الدروس. */
  "curriculum-generate": 1,
  /**
   * Phase 6 — البحث العميق (deep research: حتى 3 استعلامات Tavily).
   * ثابت توثيقي فقط هذه الجولة: الخصم الفعلي يتبع الأنماط الموجودة
   * (ai-credit-guard: reserve/refund + unified-ai-billing idempotency)
   * ويُوصَل عند دمج S5 في unified-ai route — لا خصم إلا عند استخدام
   * فعلي في تطبيق محلي. البحث basic ضمن "unified-ai" بلا خصم إضافي،
   * وcache-hit (web_search_cache) صفر تكلفة إطلاقًا.
   */
  "web-research": 2,
  /**
   * Phase 8 Coding Lab — تشغيل كود معزول واحد (كل اختبارات التمرين في نفس
   * التشغيل = كريدت واحد، نمط refId الموحد). المسار: app/api/lab/run عبر
   * guardAiAccessAndReserve({ cost: getCreditCost("lab-run") }).
   * في هذه الجولة مزود التنفيذ mock فقط — الخصم يعمل عند الاستخدام الفعلي
   * في تطبيق محلي، ولا دفع ولا نشر.
   */
  "lab-run": 1,
  /**
   * Phase 8 — تلميح عبر LLM fallback بعد نفاد القوالب المخزنة (مسار مؤجل
   * وموثق). تلميحات القوالب من lab_exercises.hints **مجانية** — الراوت
   * الحالي لا يخصم شيئًا؛ الثابت محجوز لمسار LLM عند تفعيله.
   */
  "lab-hint": 1,
  /**
   * Phase 8 — توليد تمرين جديد بالـ LLM عند فشل القوالب/البنك (مسار مؤجل —
   * test cases الناتجة تُخزَّن سيرفر-فقط لحظة التوليد، نمط lesson_quiz_attempts).
   */
  "lab-exercise-generate": 2,
} as const;

export type CreditAction = keyof typeof CREDIT_COSTS;

export function getCreditCost(action: string): number {
  const cost = (CREDIT_COSTS as Record<string, number>)[action];
  return typeof cost === "number" && cost > 0 ? cost : 1;
}

/* --------------------------------------------------------------------------
   تسعير منشئ المناهج

   التكلفة = سعر الوحدة × عدد الدفعات، وكل دفعة 10 دروس:
     10 دروس = 1 كريدت، 11–20 = 2، 21–30 = 3، 31–40 = 4، 41–50 = 5.

   ⚠️ الحد الأدنى كريدت واحد حتى لو العدد صفر — الطلب نفسه بيتحاسب.
   الحساب هنا مش في الكلاينت: السيرفر هو مصدر التكلفة الوحيد.
   -------------------------------------------------------------------------- */

export const CURRICULUM_LESSONS_PER_CREDIT = 10;

export function curriculumCreditCost(lessonCount: number): number {
  const lessons = Number.isFinite(lessonCount) ? Math.max(0, Math.floor(lessonCount)) : 0;
  const batches = Math.max(1, Math.ceil(lessons / CURRICULUM_LESSONS_PER_CREDIT));
  return batches * getCreditCost("curriculum-generate");
}
