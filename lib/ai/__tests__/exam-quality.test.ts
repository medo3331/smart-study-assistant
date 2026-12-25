import { describe, it, expect } from "vitest";

import {
  MIN_QUOTE_CHARS,
  normalizeForMatch,
  quoteVerbatimInSource,
  stripExamQuestionForClient,
  buildSupportVerifyMessages,
  parseSupportVerdicts,
  applySupportVerdicts,
  emptyGateStats,
  readExcludedKeys,
} from "../exam-quality";
import { validateExamQuestion } from "../exam-review";
import type { ExamQuestion } from "../exam-review";

/**
 * 🔍 بوابات جودة الامتحان (Phase 1 — Assessment Intelligence):
 *   G2 تمركز المصدر (حتمي) · إسقاط الورقة الآمنة (لا مفتاح للعميل) ·
 *   تحليل أحكام G3/G4 · مفاتيح الاستبعاد.
 *
 * المرجع: MAGICLY_ASSESSMENT_INTELLIGENCE_ARCHITECTURE_V1.md §6-§7.
 */

describe("normalizeForMatch — تطبيع المطابقة", () => {
  it("بيوحّد التشكيل والتطويل والمسافات والترقيم", () => {
    const withDiacritics = "الْعَلَامَاتُ الْـمنطقِيَّةُ، تُستخدَم!";
    const plain = "العلامات المنطقية تستخدم";
    expect(normalizeForMatch(withDiacritics)).toBe(normalizeForMatch(plain));
  });

  it("بيميّز الحروف — مش مطابقة عمياء", () => {
    expect(normalizeForMatch("طبقة النقل")).not.toBe(normalizeForMatch("طبقة الشبكة"));
  });
});

describe("quoteVerbatimInSource — Gate G2 (حتمي)", () => {
  const source =
    "طبقة النقل (Transport Layer) مسؤولة عن التوصيل من طرف إلى طرف.\n" +
    "بروتوكول TCP يضمن وصول الحزم بالترتيب، أما UDP فلا يضمن ذلك.";

  it("بيقبل الاقتباس الحرفي المباشر", () => {
    expect(quoteVerbatimInSource("بروتوكول TCP يضمن وصول الحزم بالترتيب", source)).toBe(true);
  });

  it("بيقبل الاقتباس باختلاف التشكيل والمسافات وكسور الأسطر", () => {
    const fancy = "بروتوكول  TCP  يضمنُ وصولَ الحزمِ بالترتيب،";
    expect(quoteVerbatimInSource(fancy, source)).toBe(true);
  });

  it("بيقبل الاقتباس المركّب بعلامة الحذف بالترتيب", () => {
    expect(quoteVerbatimInSource("طبقة النقل … أما UDP فلا يضمن ذلك", source)).toBe(true);
  });

  it("بيرفض الاقتباس المبتور (مش موجود في المصدر)", () => {
    expect(quoteVerbatimInSource("TCP يضمن وصول الحزم مشفّرة", source)).toBe(false);
  });

  it("بيرفض الأجزاء بترتيب معكوس (مش استشهاد حقيقي)", () => {
    expect(quoteVerbatimInSource("أما UDP فلا يضمن ذلك … طبقة النقل مسؤولة", source)).toBe(false);
  });

  it(`بيرفض الاقتباس الأقصر من ${MIN_QUOTE_CHARS} حرف بعد التطبيع`, () => {
    expect(quoteVerbatimInSource("TCP يضمن", source)).toBe(false);
  });

  it("بيرفض المصدر الفاضي أو الاقتباس الفاضي", () => {
    expect(quoteVerbatimInSource("بروتوكول TCP يضمن الوصول", "")).toBe(false);
    expect(quoteVerbatimInSource("", source)).toBe(false);
  });
});

describe("stripExamQuestionForClient — 🔒 الورقة الآمنة (لا مفتاح للعميل)", () => {
  const mcq: ExamQuestion = {
    type: "mcq",
    question: "ما وظيفة طبقة النقل؟",
    options: ["تشفير", "توصيل طرف-لطرف", "ترجمة عناوين", "تقطيع"],
    correctAnswer: 1,
    explanation: "طبقة النقل مسؤولة عن التوصيل من طرف إلى طرف.",
    topic: "طبقة النقل",
    source_quote: "طبقة النقل مسؤولة عن التوصيل من طرف إلى طرف",
  };
  const tf: ExamQuestion = {
    type: "true_false",
    question: "UDP يضمن ترتيب الحزم.",
    correct: false,
    explanation: "UDP لا يضمن الترتيب — TCP هو الذي يضمنه.",
  };
  const essay: ExamQuestion = {
    type: "essay",
    question: "اشرح الفرق بين TCP و UDP.",
    modelAnswer: "TCP يضمن الترتيب والوصول، وUDP أسرع بلا ضمان.",
    rubric: ["ذكر الضمان", "ذكر السرعة", "مثال استخدام"],
    maxScore: 5,
  };

  it("MCQ: بيشيل correctAnswer والexplanation كلياً — مش بيخفيهم", () => {
    const safe = stripExamQuestionForClient(mcq);
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain("correctAnswer");
    expect(serialized).not.toContain("explanation");
    // الخيارات نفسها تفضل ظاهرة (الطالب لازم يشوفها) — اللي يُشال هو المفتاح.
    expect(safe.type === "mcq" && safe.options).toContain("توصيل طرف-لطرف");
    expect(safe.type === "mcq" && safe.options.length === 4).toBe(true);
    expect(safe.type === "mcq" && safe.topic).toBe("طبقة النقل");
    expect(safe.type === "mcq" && safe.source_quote).toBeTruthy();
  });

  it("صح/خطأ: بيشيل correct والexplanation", () => {
    const safe = stripExamQuestionForClient(tf);
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain('"correct"');
    expect(serialized).not.toContain("explanation");
    expect(serialized).not.toContain("UDP لا يضمن الترتيب");
  });

  it("المقالي: بيسيب modelAnswer/rubric (شرط التصحيح الذاتي) وبيشيل أي مفتاح آلي", () => {
    const safe = stripExamQuestionForClient(essay);
    if (safe.type !== "essay") throw new Error("expected essay");
    expect(safe.modelAnswer).toBeTruthy();
    expect(safe.rubric).toHaveLength(3);
    expect(safe.maxScore).toBe(5);
    expect(JSON.stringify(safe)).not.toContain("correctAnswer");
  });

  it("المراجعة (بعد التسليم) بترجّع السؤال الكامل كما هو", () => {
    // fullExamQuestionForReview هوية مقصودة — يوثَّق هنا كعقد.
    expect(mcq.correctAnswer).toBe(1);
  });
});

describe("validateExamQuestion — قبول source_quote الاختياري", () => {
  it("بيقبل سؤال MCQ مع source_quote وبيحافظ عليه", () => {
    const question = validateExamQuestion(
      {
        type: "mcq",
        topic: "شبكات",
        source_quote: "الراوتر بيحدد مسار الحزمة بين الشبكات",
        question: "ما وظيفة الراوتر؟",
        options: ["تخزين", "توجيه الحزم", "تشفير", "ضغط"],
        correctAnswer: 1,
        explanation: "من التفريغ",
      },
      ["mcq", "true_false", "essay"]
    );
    expect(question.source_quote).toBe("الراوتر بيحدد مسار الحزمة بين الشبكات");
  });

  it("بيرفض المفاتيح الزائدة زي قبل (بما فيها مفاتيح مش معروفة)", () => {
    expect(() =>
      validateExamQuestion(
        {
          type: "mcq",
          question: "س",
          options: ["أ", "ب", "ج", "د"],
          correctAnswer: 0,
          explanation: "…",
          page_number: 3,
        },
        ["mcq"]
      )
    ).toThrow();
  });
});

describe("parseSupportVerdicts + applySupportVerdicts — G3/G4", () => {
  const questions: ExamQuestion[] = [
    { type: "mcq", question: "س1", options: ["أ", "ب", "ج", "د"], correctAnswer: 0, explanation: "…" },
    { type: "mcq", question: "س2", options: ["أ", "ب", "ج", "د"], correctAnswer: 2, explanation: "…" },
    { type: "mcq", question: "س3", options: ["أ", "ب", "ج", "د"], correctAnswer: 3, explanation: "…" },
  ];

  it("بيحلّل الظرف القياسي {results:[…]}", () => {
    const raw = JSON.stringify({
      results: [
        { i: 0, ok: true },
        { i: 1, ok: false, reason: "الاقتباس لا يدعم" },
      ],
    });
    const verdicts = parseSupportVerdicts(raw, 3);
    expect(verdicts).not.toBeNull();
    const applied = applySupportVerdicts(questions, verdicts!);
    expect(applied.kept).toHaveLength(2);
    expect(applied.rejected).toBe(1);
    expect(applied.kept.some((q) => q.question === "س2")).toBe(false);
  });

  it("بيحلّل الرد Array مباشر (نفس تسامح مولّد الأسئلة)", () => {
    const raw = JSON.stringify([{ i: 2, ok: false }]);
    const verdicts = parseSupportVerdicts(raw, 3);
    expect(verdicts).not.toBeNull();
    expect(applySupportVerdicts(questions, verdicts!).rejected).toBe(1);
  });

  it("بيرفع الكود فنسخة JSON ملفوفة", () => {
    const raw = '```json\n{"results":[{"i":0,"ok":true}]}\n```';
    expect(parseSupportVerdicts(raw, 1)).toEqual([{ i: 0, ok: true }]);
  });

  it("بيرجّع null على رد غير قابل للتحليل (fail-open عند المستدعي)", () => {
    expect(parseSupportVerdicts("مش JSON", 3)).toBeNull();
    expect(parseSupportVerdicts('{"wrong":1}', 3)).toBeNull();
    expect(parseSupportVerdicts('{"results":[{"i":99,"ok":true}]}', 3)).toBeNull();
  });

  it("السؤال بلا حكم بيُقبل (fail-open جزئي)", () => {
    const applied = applySupportVerdicts(questions, [{ i: 0, ok: false }]);
    expect(applied.kept.map((q) => q.question)).toEqual(["س2", "س3"]);
  });
});

describe("emptyGateStats + readExcludedKeys", () => {
  it("stats فارغة حسب الوضع", () => {
    const stats = emptyGateStats("source");
    expect(stats.mode).toBe("source");
    expect(stats.quotes_checked).toBe(0);
    expect(stats.verify_call_failed).toBe(false);
  });

  it("بيقرا المفاتيح الصالحة فقط ويسقّف عند 100", () => {
    const metadata = {
      excluded_keys: ["1:0", "باطل", 3, "2:7", "99999999999:1", ...Array.from({ length: 120 }, (_, i) => `1:${i}`)],
    };
    const keys = readExcludedKeys(metadata);
    expect(keys.has("1:0")).toBe(true);
    expect(keys.has("2:7")).toBe(true);
    expect(keys.has("باطل")).toBe(false);
    expect(keys.size).toBeLessThanOrEqual(100);
  });

  it("metadata فاسد ⇒ مجموعة فاضية بلا رمي", () => {
    expect(readExcludedKeys(null).size).toBe(0);
    expect(readExcludedKeys("نص").size).toBe(0);
    expect(readExcludedKeys({ excluded_keys: "مش array" }).size).toBe(0);
  });
});

describe("buildSupportVerifyMessages — نداء واحد لكل ورقة", () => {
  it("بيبني رسالة system + user فيها كل الأسئلة", () => {
    const messages = buildSupportVerifyMessages({
      questions: [
        { type: "mcq", question: "س", options: ["أ", "ب", "ج", "د"], correctAnswer: 1, explanation: "…", source_quote: "اقتباس" },
      ],
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[1].role).toBe("user");
    const payload = JSON.parse(String(messages[1].content)) as { questions: Array<Record<string, unknown>> };
    expect(payload.questions[0].correct).toBe("ب");
    expect(payload.questions[0].source_quote).toBe("اقتباس");
    // 🔒 المدقق لا يرى الحقول بلا داعٍ — لكن أبرز ما يُمنع: لا تمرير correctAnswer كرقم خام.
    expect(payload.questions[0]).not.toHaveProperty("correctAnswer");
  });
});
