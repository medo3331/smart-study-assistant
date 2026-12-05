import { describe, expect, it } from "vitest";
import {
  detectDomain,
  DOMAIN_DIRECTIVE_MAX_CHARS,
  DOMAIN_TEACHING_PROFILES,
  getDomainProfile,
  MESSAGE_OVERRIDE_WEIGHT,
  TEACHING_DOMAIN_IDS,
  type DomainResolution,
} from "@/lib/ai/teaching-domains";

function resolve(msg: string, extra: Partial<Parameters<typeof detectDomain>[0]> = {}): DomainResolution {
  return detectDomain({ message: msg, ...extra });
}

describe("السجل — سلامة بنيوية", () => {
  it("المعرفات فريدة والتوجيهات ضمن الحد الأقصى", () => {
    expect(new Set(TEACHING_DOMAIN_IDS).size).toBe(TEACHING_DOMAIN_IDS.length);
    for (const p of DOMAIN_TEACHING_PROFILES) {
      expect(p.signals.length).toBeGreaterThanOrEqual(5);
      expect(p.directive.length).toBeLessThanOrEqual(DOMAIN_DIRECTIVE_MAX_CHARS);
      expect(p.directive.trim().length).toBeGreaterThan(50);
    }
  });

  it("getDomainProfile يرجع المطلوب و null للمجهول", () => {
    expect(getDomainProfile("programming")?.id).toBe("programming");
    expect(getDomainProfile("nonexistent")).toBeNull();
  });
});

describe("explicitDomain — بيانات المادة/الدرس الصريحة", () => {
  it("مادة صريحة تكفي بدون أي إشارات في الرسالة (شرط المستخدم #1)", () => {
    const r = resolve("اشرحلي الدرس", { explicitSubjects: ["Computer Networks"] });
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("explicit_subject");
    expect(r.confidence).toBe("high");
    expect(r.messageDomain).toBeNull();
  });

  it("الدرس الحالي مصدر صريح أيضًا", () => {
    const r = resolve("مش فاهم الجزئية دي", { lessonContext: "Subnetting & VLSM" });
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("lesson_context");
    expect(r.explicitDomain).toBe("networking");
  });

  it("الدرس الحالي يغلب المادة عند التعارض — هو السياق اللحظي للسؤال", () => {
    const r = resolve("اشرحلي", {
      explicitSubjects: ["طب بشري"],
      lessonContext: "Subnetting",
    });
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("lesson_context");
    expect(r.reason).toContain("الدرس الحالي");
  });

  it("مادة لا تطابق أي سجل ⇒ explicitDomain = null", () => {
    const r = resolve("اشرحلي الدرس", { explicitSubjects: ["فنون جميلة"] });
    expect(r.domain).toBeNull();
    expect(r.explicitDomain).toBeNull();
    expect(r.source).toBe("none");
  });
});

// ═══════════════ F2 (Golden Phase 10) — مرادفات المواد العربية ═══════════════

describe("F2 — مرادفات عربية للمواد (حالات فشلت في Golden Evaluation)", () => {
  it("مادة «علم المناعة» ⇒ طب (explicit_subject)", () => {
    const r = resolve("اشرحلي كيف بيشتغل الـ Vaccine", {
      explicitSubjects: ["علم المناعة"],
    });
    expect(r.domain).toBe("medicine");
    expect(r.source).toBe("explicit_subject");
  });

  it("درس «Vaccines and Immunity» ⇒ طب (lesson_context)", () => {
    const r = resolve("اشرحلي الدرس", { lessonContext: "Vaccines and Immunity" });
    expect(r.domain).toBe("medicine");
    expect(r.source).toBe("lesson_context");
  });

  it("مادة «هياكل بيانات» ⇒ برمجة (explicit_subject)", () => {
    const r = resolve("اشرحلي الـ Recursion", {
      explicitSubjects: ["هياكل بيانات"],
    });
    expect(r.domain).toBe("programming");
    expect(r.source).toBe("explicit_subject");
  });

  it("حماية من التخمين: «الـ Recursion» وحدها في الرسالة ⇒ null (إشارة واحدة لا تكفي)", () => {
    const r = resolve("اشرحلي الـ Recursion");
    expect(r.domain).toBeNull();
    expect(r.source).toBe("none");
  });

  it("حماية من التخمين: «برمجة» وحدها في الرسالة ⇒ null", () => {
    const r = resolve("عايز أفهم البرمجة");
    expect(r.domain).toBeNull();
  });

  it("حماية من التخمين: «اللقاح» وحدها في الرسالة ⇒ null", () => {
    const r = resolve("اشرحلي اللقاح");
    expect(r.domain).toBeNull();
  });

  it("إشارتان طبيتان مستقلتان في الرسالة ⇒ طب (مناعة + لقاح)", () => {
    const r = resolve("المناعة بتشتغل إزاي بعد أخذ اللقاح؟");
    expect(r.domain).toBe("medicine");
    expect(r.source).toBe("message_signals");
  });

  it("«خوارزميات» لا تُصنّف مجالًا آخر خطأً — وإشارتان برمجيتان ⇒ برمجة", () => {
    const r = resolve("خوارزميات الترتيب مع كود تطبيقي");
    expect(r.domain).toBe("programming");
  });
});

describe("messageDomain — كشف الرسالة بحد الإشارتين", () => {
  it("إشارتان مستقلتان ⇒ كشف متوسط الثقة", () => {
    const r = resolve("اشرحلي الفرق بين TCP و UDP");
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("message_signals");
    expect(r.confidence).toBe("medium");
    expect(r.matchedSignals.length).toBeGreaterThanOrEqual(2);
  });

  it("إشارة متعددة الكلمات وزنها 2 ⇒ ثقة عالية وحدها مع إشارة أخرى", () => {
    const r = resolve("اشرحلي subnetting في Cisco Packet Tracer");
    expect(r.domain).toBe("networking");
    expect(r.confidence).toBe("high");
    expect(r.matchedSignals).toContain("packet tracer");
  });

  it("كلمة واحدة وحيدة ⇒ null (ممنوع التخمين من كلمة)", () => {
    expect(resolve("اشرحلي الـ DNS").domain).toBeNull();
    expect(resolve("اشرحلي المعادلة").domain).toBeNull();
    expect(resolve("التاريخ ده مش واضح").domain).toBeNull();
  });

  it("«الـ/ال» التعريف لا تمنع المطابقة", () => {
    const r = resolve("اشرحلي الفرق بين الـ subnetting والـ routing");
    expect(r.domain).toBe("networking");
  });

  it("البرمجة: إشارتان لاتينيتان", () => {
    const r = resolve("عندي syntax error في كود البايثون");
    expect(r.domain).toBe("programming");
  });

  it("رسالة فارغة أو بدون إشارات ⇒ none", () => {
    const r = resolve("مش عايز أحفظ، عايز أفهم");
    expect(r.domain).toBeNull();
    expect(r.source).toBe("none");
    expect(r.matchedSignals).toEqual([]);
  });
});

describe("التعارض — رسالة قوية تغلب المادة المختلفة، والضعيفة لا تتجاوزها", () => {
  it("رسالة قوية (وزن ≥3) تغلب مادة الطالب المختلفة (شرط المستخدم #1)", () => {
    const r = resolve("اشرحلي subnetting في Cisco Packet Tracer", {
      explicitSubjects: ["طب بشري"],
    });
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("message_signals");
    expect(r.explicitDomain).toBe("medicine");
    expect(r.messageDomain).toBe("networking");
    expect(r.reason).toContain("تغلب");
  });

  it("إشارتان ضعيفتان (وزن 2) لا تتجاوزا المادة الصريحة المختلفة", () => {
    const r = resolve("اشرحلي الفرق بين TCP و UDP", { explicitSubjects: ["طب بشري"] });
    expect(r.domain).toBe("medicine");
    expect(r.source).toBe("explicit_subject");
    expect(r.messageDomain).toBe("networking");
    expect(r.reason).toContain("لا تتجاوزها");
  });

  it("رسالة تتفق مع المادة الصريحة ⇒ ثقة عالية بمصدر المادة", () => {
    const r = resolve("اشرحلي الـ subnetting خطوة بخطوة", { explicitSubjects: ["Computer Networks"] });
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("explicit_subject");
    expect(r.confidence).toBe("high");
  });
});

describe("المجال ≠ التخصص — studyField لا يفرض طريقة تدريس (شرط المستخدم #2)", () => {
  it("تخصص سيبراني + سؤال رياضيات ⇒ رياضيات لا سيبراني", () => {
    const r = resolve("حل معادلة التكامل دي خطوة بخطوة", { studyField: "الأمن السيبراني" });
    expect(r.domain).toBe("math");
    expect(r.domain).not.toBe("cybersecurity");
  });

  it("studyField يؤكد فقط مجالًا اكتُشف من الرسالة (يرفع الثقة)", () => {
    const r = resolve("اشرحلي الفرق بين التشفير والـ hashing", { studyField: "الأمن السيبراني" });
    expect(r.domain).toBe("cybersecurity");
    expect(r.confidence).toBe("high");
    expect(r.reason).toContain("تأكيد تخصص");
  });

  it("studyField وحده لا يُنشئ مجالًا أبدًا", () => {
    const r = resolve("اشرحلي الدرس", { studyField: "الأمن السيبراني" });
    expect(r.domain).toBeNull();
  });
});

describe("الغموض والكلمات الملتبسة (شرط المستخدم: اختبار الملتبس)", () => {
  it("تعادل وزن مجالين ⇒ null (لا تخمين)", () => {
    // packet tracer (وزن 2) مقابل حرب+ثورة (وزن 2) — تعادل تام.
    const r = resolve("اشرحلي packet tracer والحرب والثورة");
    expect(r.domain).toBeNull();
  });

  it("كلمات ملتبسة وحيدة لا تصنّف («تاريخ» بمعنى التاريخ الزمني، «طب» داخل كلمات أخرى، OSI وحيدة)", () => {
    expect(resolve("اكتبلي تاريخ اليوم بصيغة صحيحة").domain).toBeNull();
    expect(resolve("اشرحلي الطباعة ثلاثية الأبعاد").domain).toBeNull();
    expect(resolve("إيه الفرق بين الطبقة الثانية والثالثة؟").domain).toBeNull();
    expect(resolve("اشرحلي الـ OSI").domain).toBeNull(); // إشارة واحدة صافية
  });

  it("حدود الكلمات العربية: سوابق الوص (و/ال) تُقبل، والكلمة المركبة تُرفض", () => {
    const r = resolve("اشرحلي التفاعلات والأحماض العضوية");
    expect(r.domain).toBe("chemistry");
    // «كيمياء» لا تطابق داخل «البيوكيمياء» (سابقة بحرف عربي) — وحدها لا تكفي.
    expect(resolve("اشرحلي البيوكيمياء").domain).toBeNull();
  });

  it("سابقة «بالـ» مع التطويل تُقبل بلا مطابقة خاطئة لكلمات أخرى", () => {
    // إيجابي صحيح: «بالـشبكات» + «routing» ⇒ إشارتان مستقلتان.
    expect(resolve("اشرحلي بالـشبكات إزاي الـ routing بيشتغل").domain).toBe("networking");
    // سلبي: «بالحطب» لا تطابق «طب» (سابقة عربية قبل الجذر).
    expect(resolve("واحد بيبيع بالحطب كل يوم وبيشتكي").domain).toBeNull();
  });

  it("إشارة متعددة الكلمات لا تُضخّم مجالًا آخر عبر تداخلها (sql injection)", () => {
    // «sql injection» (سيبراني، وزن 2) تحتوي «sql» (برمجة، وزن 1) —
    // البرمجة تحت الحد فلا تُكتشف، والسيبراني يُكتشف بإشارته وحدها.
    const r = resolve("اشرحلي sql injection بالتفصيل");
    expect(r.domain).toBe("cybersecurity");
    expect(r.matchedSignals).toContain("sql injection");
  });
});

describe("النقاء والحتمية", () => {
  it("نفس المدخلات ⇒ نفس المخرجات (بلا حالة)", () => {
    const a = resolve("حل معادلة التكامل", { explicitSubjects: ["رياضيات"] });
    const b = resolve("حل معادلة التكامل", { explicitSubjects: ["رياضيات"] });
    expect(a).toEqual(b);
  });

  it("حد الثابت التجاوزي منطقي (> حد الكشف)", () => {
    expect(MESSAGE_OVERRIDE_WEIGHT).toBeGreaterThan(2);
  });
});
