/**
 * 🎯 تحديد الامتحان بالكلام الحر — زنقة الفاينل (Final Survival 2.0)
 * ═══════════════════════════════════════════════════════════════════
 * الطالب يكتب أي كلام: «امتحان تحليل عند دكتور حامد يوم 15 يناير عايز 85%
عندي 12 محاضرة» — والنظام يستخرج الحقول المنظمة منه.
 *
 * القواعد الحاكمة:
 *   • **ممنوع التخمين**: حقل مش مكتوب صراحةً في النص ⇒ null. تاريخ
 *     مش واضح سنةً أو بصيغة غير مفهومة ⇒ null (المعالج/الوكيل بيسأل بعدها).
 *   • الـ LLM بيرجّع JSON فقط — والتحقق النهائي هنا في الكود (parseExamFields)
 *     لأن ناتج الموديل بيانات دخول، مش نص يُعرض.
 *   • Pure — دالة التحقق بلا I/O ⇒ قابلة للاختبار مباشرة.
 */

export interface ParsedExamFields {
  /** اسم المادة — null لو النص ماذكرش مادة واضحة. */
  subject: string | null;
  /** YYYY-MM-DD — null لو التاريخ مش مكتوب أو مش مفهوم. */
  examDate: string | null;
  /** الدرجة المستهدفة زي ما الطالب كتبها — null لو مفيش. */
  targetGrade: string | null;
  /** المواضيع المذكورة — مفصولة بفواصل، null لو مفيش. */
  topics: string | null;
  /** عدد المحاضرات المذكور — null لو مفيش. */
  lectureCount: number | null;
}

/** الـ JSON schema المطلوب من الموديل — للـ response_format. */
export const EXAM_PARSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    subject: { type: ["string", "null"], description: "اسم المادة كما ورد في النص، أو null" },
    examDate: {
      type: ["string", "null"],
      description: "تاريخ الامتحان بصيغة YYYY-MM-DD. لو السنة مش مذكورة استنتجها من السياق (أقرب تاريخ قادم). لو التاريخ مش مكتوب صراحةً رجّع null.",
    },
    targetGrade: { type: ["string", "null"], description: "الدرجة المستهدفة كما وردت (مثال: 85%) أو null" },
    topics: { type: ["string", "null"], description: "المواضيع المذكورة مفصولة بفواصل، أو null" },
    lectureCount: { type: ["integer", "null"], description: "عدد المحاضرات المذكور، أو null" },
  },
  required: ["subject", "examDate", "targetGrade", "topics", "lectureCount"],
} as const;

/** تعليمات الموديل — عربية، صارمة في عدم التخمين. */
export const EXAM_PARSE_SYSTEM_PROMPT = `أنت مستخرج بيانات امتحان. الطالب هيكتب وصفًا حراً عن امتحانه بالعامية المصرية.
مهمتك تستخرج الحقول فقط، **بدون أي تخمين**:
- الحقل غير مذكور صراحةً في النص ⇒ null.
- التاريخ: لو مذكور يوم وشهر من غير سنة، استنتج أقرب سنة تجعل التاريخ قادماً من اليوم. لو التاريخ غير مذكور أو غامض ⇒ null.
- الاسم: اسم المادة كما كتبه الطالب (نظّف كلمات الزيادة زي "امتحان" و"مادة" فقط لو تصعب القراءة).
- ممنوع تختلق مواضيع أو درجات أو محاضرات مش في النص.
رجّع JSON فقط.`;

/**
 * التحقق النهائي من ناتج الموديل — الحقيقة هنا مش في الموديل:
 *   • كل حقل لازم يكون من النوع الصحيح، وإلا null.
 *   • examDate لازم يكون YYYY-MM-DD حقيقي، وإلا null.
 *   • strings بتتقص لحدود آمنة.
 */
export function parseExamFields(raw: unknown): ParsedExamFields {
  const out: ParsedExamFields = {
    subject: null,
    examDate: null,
    targetGrade: null,
    topics: null,
    lectureCount: null,
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.subject === "string" && obj.subject.trim()) {
    out.subject = obj.subject.trim().slice(0, 120);
  }
  if (typeof obj.examDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.examDate.trim())) {
    const d = new Date(`${obj.examDate.trim()}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) out.examDate = obj.examDate.trim();
  }
  if (typeof obj.targetGrade === "string" && obj.targetGrade.trim()) {
    out.targetGrade = obj.targetGrade.trim().slice(0, 30);
  }
  if (typeof obj.topics === "string" && obj.topics.trim()) {
    out.topics = obj.topics.trim().slice(0, 600);
  }
  if (typeof obj.lectureCount === "number" && Number.isInteger(obj.lectureCount) && obj.lectureCount > 0 && obj.lectureCount <= 500) {
    out.lectureCount = obj.lectureCount;
  }
  return out;
}

/** الحقول اللي لسه ناقصة — لرسالة المتابعة في المعالج/الوكيل. */
export function missingExamFields(p: ParsedExamFields): string[] {
  const missing: string[] = [];
  if (!p.subject) missing.push("اسم المادة");
  if (!p.examDate) missing.push("تاريخ الامتحان");
  return missing;
}
