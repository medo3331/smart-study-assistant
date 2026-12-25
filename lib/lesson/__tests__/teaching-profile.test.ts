import { describe, expect, it } from "vitest";
import {
  CONTENT_TYPE_LABELS,
  TEACHING_PROFILES,
  detectContentType,
  detectTeachingProfile,
  teachingSystemPrompt,
  tutorTeachingLine,
  MIN_CONTENT_SAMPLE_CHARS,
} from "../teaching-profile";

/* ═════════════════ detectContentType — عينات حقيقية ═════════════════ */

describe("detectContentType", () => {
  it("معادلات: رموز رياضية ومعادلات فيزيائية", () => {
    const text =
      "قانون نيوتن الثاني: F = m × a، حيث التسارع a = dv/dt. ولو القوة = 0 نحصل على ∑F = 0 (الاتزان).";
    expect(detectContentType(text)).toBe("equations");
  });

  it("معادلات: صيغ لاتيه ودوال", () => {
    const text = "نحسب التكامل: \\int_0^1 x^2 dx = 1/3، وحد المقدار lim_{x→0} sin(x)/x = 1.";
    expect(detectContentType(text)).toBe("equations");
  });

  it("كود: دالة JavaScript", () => {
    const text =
      "لاحظ الفرق بين الطريقتين:\nfunction sum(arr) { let total = 0; for (const x of arr) total += x; return total; }\nهذه دالة تجمع عناصر المصفوفة.";
    expect(detectContentType(text)).toBe("code");
  });

  it("كود: استعلام SQL", () => {
    const text = "لجلب الطلبة المتفوقين نكتب: SELECT name, grade FROM students WHERE grade >= 85 ORDER BY grade DESC;";
    expect(detectContentType(text)).toBe("code");
  });

  it("طبي: أعراض وتشخيص سريري", () => {
    const text =
      "المريض يشكو من ألم صدري ضاغط وتعرق — التشخيص المبدئي احتشاء عضلة القلب، والعلاج الفوري جرعة أسبرين وتحليل ECG.";
    expect(detectContentType(text)).toBe("clinical");
  });

  it("أحداث وتواريخ: نص تاريخي", () => {
    const text =
      "في عام 1952 قامت ثورة يوليو بقيادة الضباط الأحرار، وأعلنت الجمهورية عام 1953 بعد إلغاء الملكية وعقد معاهدة الجلاء لاحقًا.";
    expect(detectContentType(text)).toBe("narrative-dates");
  });

  it("إشارات رسوم وجداول", () => {
    const text =
      "كما في الشكل 3، يتغير الجهد مع الزمن، والجدول التالي يلخص قيم المقاومة عند كل درجة حرارة الموضحة في الرسم البياني.";
    expect(detectContentType(text)).toBe("diagrams-references");
  });

  it("نص عادي بدون إشارات", () => {
    const text =
      "الإدارة هي عملية التخطيط والتنظيم والتوجيه والرقابة على الموارد البشرية والمادية لتحقيق أهداف المنظمة بكفاءة وفعالية.";
    expect(detectContentType(text)).toBe("plain");
  });

  it("نص قصير جدًا ⇒ null بصدق (مفيش إشارة كافية)", () => {
    expect(detectContentType("F = ma")).toBeNull();
    expect(detectContentType("مريض")).toBeNull();
    expect(detectContentType("")).toBeNull();
    expect(detectContentType(null)).toBeNull();
    expect(detectContentType(undefined)).toBeNull();
  });

  it("الحد الأدنى موثّق ومتسق", () => {
    expect(MIN_CONTENT_SAMPLE_CHARS).toBeGreaterThan(0);
    const short = "a".repeat(MIN_CONTENT_SAMPLE_CHARS - 1);
    expect(detectContentType(short)).toBeNull();
  });
});

/* ═════════════════ detectTeachingProfile — مادة + موضوع + عينة ═════════════════ */

describe("detectTeachingProfile", () => {
  it("مادة طبية ⇒ medical", () => {
    expect(detectTeachingProfile("الباطنة العامة", "أمراض القلب والجلطات")).toBe("medical");
    expect(detectTeachingProfile("Pharmacology", "Drug dosage and interactions")).toBe("medical");
  });

  it("مادة هندسية بموضوع دوائر ⇒ engineering", () => {
    expect(detectTeachingProfile("هندسة كهربية", "دوائر التيار المستمر وقوانين كيرشوف")).toBe("engineering");
  });

  it("مادة رياضيات بموضوع تفاضل ⇒ math", () => {
    expect(detectTeachingProfile("رياضيات", "التفاضل والتكامل")).toBe("math");
  });

  it("طالب هندسة في مادة رياضيات ⇒ math (الموضوع رياضي)", () => {
    // الكلية هندسة لكن المادة والموضوع رياضيان — ممنوع تخصص شكلي بالكلية.
    expect(detectTeachingProfile("هندسة", "نهايات ومشتقات الدوال")).toBe("math");
  });

  it("موضوع دوائر داخل مادة رياضيات (وزن الموضوع مضاعف) ⇒ engineering", () => {
    expect(detectTeachingProfile("رياضيات", "تحليل الدوائر الكهربية")).toBe("engineering");
  });

  it("كود ⇒ cs حتى بمادة محايدة", () => {
    const sample = "function factorial(n) { if (n <= 1) return 1; return n * factorial(n - 1); }";
    expect(detectTeachingProfile("مقرر دراسي", "الدرس الرابع", sample)).toBe("cs");
  });

  it("عينة سريرية تكسر جمود المادة ⇒ medical", () => {
    const sample =
      "المريض يعاني من ضيق تنفس وتورم في الساقين — التشخيص فشل القلب الاحتقاني، والعلاج مدرات بول وجرعة ديجيتال.";
    expect(detectTeachingProfile("علوم عامة", "الوحدة الثالثة", sample)).toBe("medical");
  });

  it("تاريخ وأدب ⇒ humanities", () => {
    expect(detectTeachingProfile("تاريخ", "الحضارة الإسلامية في العصر العباسي")).toBe("humanities");
    expect(detectTeachingProfile("الأدب العربي", "النقد الأدبي القديم")).toBe("humanities");
  });

  it("برمجة وحاسوب ⇒ cs بالمادة أو الموضوع", () => {
    expect(detectTeachingProfile("علوم الحاسب", "خوارزميات البحث والترتيب")).toBe("cs");
  });

  it("مادة وموضوع محايدان وعينة عادية ⇒ general بصدق", () => {
    expect(detectTeachingProfile("مادة عامة", "مقدمة", "هذا نص عادي عن تنظيم الوقت وإدارة اليوم الدراسي بوضوح.")).toBe("general");
    expect(detectTeachingProfile(null, null, null)).toBe("general");
  });
});

/* ═════════════════ تعليمات التدريس الحقيقية ═════════════════ */

describe("TEACHING_PROFILES + teachingSystemPrompt", () => {
  it("كل بروفايل له تعليمات فعلية (ممنوع تخصص شكلي)", () => {
    for (const id of Object.keys(TEACHING_PROFILES) as (keyof typeof TEACHING_PROFILES)[]) {
      expect(TEACHING_PROFILES[id].label.trim()).toBeTruthy();
      expect(TEACHING_PROFILES[id].instructions.length).toBeGreaterThanOrEqual(2);
      expect(TEACHING_PROFILES[id].instructions.every((i) => i.trim().length > 20)).toBe(true);
    }
  });

  it("تعليمات البروفايل الطبي فيها ربط تركيب بوظيفة + حالات سريرية + جداول مقارنة", () => {
    const text = TEACHING_PROFILES.medical.instructions.join(" ");
    expect(text).toMatch(/تركيب/);
    expect(text).toMatch(/سريري/);
    expect(text).toMatch(/جدول/);
  });

  it("تعليمات الهندسي فيها اشتقاق + خطوة بخطوة + وحدات وأبعاد", () => {
    const text = TEACHING_PROFILES.engineering.instructions.join(" ");
    expect(text).toMatch(/اشتقاق|مبدأ/);
    expect(text).toMatch(/وحدات/);
  });

  it("teachingSystemPrompt بيدمج البروفايل ونوع المحتوى فوق تعليمات اللغة", () => {
    const prompt = teachingSystemPrompt("math", "equations", "ar");
    expect(prompt).toBeTruthy();
    expect(prompt).toContain("رياضيات");
    expect(prompt).toContain("معادلات");
    // عربي: مفيش سطر إنجليزي إضافي.
    expect(prompt).not.toContain("fully in English");
  });

  it("teachingSystemPrompt بالإنجليزي بيضيف سطر إخراج إنجليزي", () => {
    const prompt = teachingSystemPrompt("cs", "code", "en");
    expect(prompt).toContain("fully in English");
  });

  it("general + نص عادي ⇒ null (من غير حشو بصدق)", () => {
    expect(teachingSystemPrompt("general", "plain", "ar")).toBeNull();
    expect(teachingSystemPrompt("general", null, "ar")).toBeNull();
    // لكن general بمحتوى متخصص بياخد سطر نوع المحتوى.
    const prompt = teachingSystemPrompt("general", "code", "ar");
    expect(prompt).toContain("code blocks");
  });

  it("tutorTeachingLine فيها «اشرح بطريقة تخصص {المادة}»", () => {
    const line = tutorTeachingLine("رياضيات", "math", "equations");
    expect(line).toContain("اشرح بطريقة تخصص رياضيات");
    expect(line).toContain(CONTENT_TYPE_LABELS.equations);
    expect(tutorTeachingLine("مادة", "general", "plain")).toBeNull();
  });
});
