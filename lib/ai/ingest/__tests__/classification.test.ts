/**
 * 🏷️ اختبارات التصنيف الأكاديمي — lib/ai/ingest/classification.ts
 * سلوك فعلي: لغة، مجال، موضوعات، نوع مستند، مطابقة مادة، وثقة/سؤال الطالب.
 */

import { describe, it, expect } from "vitest";

import {
  detectLanguage,
  inferDomain,
  extractTopics,
  inferDocumentType,
  matchWorkspaceSubject,
  classifyDocument,
  LOW_CONFIDENCE_THRESHOLD,
} from "../classification";

const NETWORKING_TEXT = `
شبكات الحاسب — المحاضرة الثالثة
طبقة النقل TCP
بروتوكول TCP يوفر اتصالاً موثوقاً بين الجهازين عبر شبكة الإنترنت.
يتم التحكم في الإرسال باستخدام آلية window control و congestion control.
عنوان ip address يتكون من 32 بت في الإصدار ipv4، والـ subnet mask يحدد جزء الشبكة.
`;

const MATH_TEXT = `
رياضيات متقطعة
المشتقة والتفاضل
قانون المشتقة: نهاية الفرق مقسوماً على الزمن.
مثال: احسب مشتقة الدالة x^2 عند النقطة 3.
`;

describe("detectLanguage", () => {
  it("عربي صافٍ ⇒ ar", () => {
    expect(detectLanguage("هذا نص عربي خالص جدًا للاختبار، في محاضرة عن الشبكات")).toBe("ar");
  });

  it("إنجليزي صافٍ ⇒ en", () => {
    expect(
      detectLanguage("The transmission control protocol provides reliable communication between hosts on the internet")
    ).toBe("en");
  });

  it("عربي بمصطلحات إنجليزية كثيرة ⇒ mixed", () => {
    expect(detectLanguage(NETWORKING_TEXT)).toBe("mixed");
  });
});

describe("inferDomain", () => {
  it("نص شبكات ⇒ networking بثقة فوق العتبة", () => {
    const r = inferDomain(NETWORKING_TEXT);
    expect(r.domain).toBe("networking");
    expect(r.confidence).toBeGreaterThan(0.45);
    expect(r.matched.length).toBeGreaterThan(0);
  });

  it("نص رياضيات ⇒ math", () => {
    expect(inferDomain(MATH_TEXT).domain).toBe("math");
  });

  it("نص بلا إشارات ⇒ null (لا تخمين)", () => {
    const r = inferDomain("كلام عام عن الحياة والدراسة والامتحانات النهائية");
    expect(r.domain).toBeNull();
  });
});

describe("extractTopics", () => {
  it("العناوين القصيرة ⇒ main + subtopics بترتيب الظهور", () => {
    const text = [
      "طبقة النقل",
      "بروتوكول TCP يوفر اتصالاً موثوقاً بين الأطراف في الشبكة وإدارة الاتصال بين الأجهزة المختلفة عبر قنوات النقل المتعددة.",
      "التحكم في التدفق",
      "تفاصيل إضافية عن النافذة المنزلقة وكيفية عمل آلية التحكم في معدل الإرسال بين الطرفين المرسل والمستقبل عبر الشبكة.",
      "الإصدار الرابع من عناوين",
      "شرح تفصيلي طويل نسبيًا عن بنية العنوان والأقنعة والتقسيم إلى شبكات فرعية وأمثلة تطبيقية متنوعة على الحساب.",
    ].join("\n");
    const r = extractTopics(text);
    expect(r.main).toBe("طبقة النقل");
    expect(r.sub.length).toBeGreaterThanOrEqual(2);
    expect(r.sub[0]).toBe("التحكم في التدفق");
  });

  it("لا عناوين ⇒ main من أول سطر معنوي أو null", () => {
    const r = extractTopics("سطر طويل بما يكفي ليكون عنوانًا معنويًا هنا\nوتتمة نص طويلة جدًا لا تصلح عنوانًا لأنها طويلة جدًا فعلًا ولا تتوقف عند حد قصير");
    expect(r.main).toBeTruthy();
  });
});

describe("inferDocumentType", () => {
  it("pptx ⇒ slides", () => {
    expect(inferDocumentType("pptx", "عرض.pptx", "محتوى")).toBe("slides");
  });
  it("عنوان فيه امتحان ⇒ exam", () => {
    expect(inferDocumentType("pdf", "امتحان نصف العام.pdf", "أسئلة")).toBe("exam");
  });
  it("عنوان فيه ملخص ⇒ summary", () => {
    expect(inferDocumentType("pdf", "ملخص الفصل الأول.pdf", "نص")).toBe("summary");
  });
});

describe("matchWorkspaceSubject", () => {
  const subjects = [
    { id: "s1", name: "شبكات الحاسب" },
    { id: "s2", name: "رياضيات متقطعة" },
  ];

  it("عنوان يحمل اسم المادة ⇒ مطابقة بثقة عالية", () => {
    const r = matchWorkspaceSubject("محاضرة شبكات الحاسب - 3.pdf", NETWORKING_TEXT, subjects);
    expect(r?.subject.id).toBe("s1");
    expect(r?.confidence).toBeGreaterThan(0.5);
  });

  it("مادة غير مرتبطة بالنص ⇒ null (نسأل الطالب)", () => {
    expect(matchWorkspaceSubject("ملف عشوائي.pdf", NETWORKING_TEXT, [])).toBeNull();
  });

  it("نفس الاسم بمحتوى مختلف يبقى يطابق (الاسم مصدر قوي)", () => {
    const r = matchWorkspaceSubject("رياضيات.pdf", MATH_TEXT, subjects);
    expect(r?.subject.id).toBe("s2");
  });
});

describe("classifyDocument", () => {
  it("مستند شبكات مع مادة مطابقة ⇒ ثقة عالية بلا سؤال", () => {
    const c = classifyDocument({
      fileKind: "pdf",
      title: "شبكات - محاضرة 3.pdf",
      text: NETWORKING_TEXT,
      subjects: [{ id: "s1", name: "شبكات الحاسب" }],
    });
    expect(c.domain).toBe("networking");
    expect(c.subjectId).toBe("s1");
    expect(c.needsConfirmation).toBe(false);
    expect(c.confidence).toBeGreaterThanOrEqual(LOW_CONFIDENCE_THRESHOLD);
    expect(c.evidence.length).toBeGreaterThan(0);
  });

  it("نص غامض بلا مواد ⇒ needsConfirmation (نسأل بدل الاختراع)", () => {
    const c = classifyDocument({
      fileKind: "text",
      title: "document.txt",
      text: "كلام عام غير أكاديمي لا يحمل أي إشارة مجال معروفة في أي مكان",
      subjects: [],
    });
    expect(c.needsConfirmation).toBe(true);
    expect(c.subjectId).toBeNull();
  });

  it("تصنيف يحمل أدلة مختصرة دائمًا", () => {
    const c = classifyDocument({ fileKind: "pdf", title: "t.pdf", text: MATH_TEXT });
    expect(c.evidence.length).toBeGreaterThan(0);
    expect(c.evidence.length).toBeLessThanOrEqual(6);
  });
});
