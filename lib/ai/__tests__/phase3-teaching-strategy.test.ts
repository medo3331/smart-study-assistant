import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildFeedbackDirective,
  detectTaskHint,
  fastUnderstand,
  isReExplainRequest,
  isThanksMessage,
  isUnderstoodMessage,
  getAdaptiveStats,
  recordAdaptiveOutcome,
  resetAdaptiveStats,
} from "@/lib/ai/understanding";
import {
  selectStrategy,
  temperatureForStrategy,
  STRATEGY_DIRECTIVES,
  TEACHING_STRATEGIES,
  assemblePromptV2,
  DATA_ZONE_HEADER,
} from "@/lib/ai/prompt-architecture";
import { buildMagiclySystemPrompt } from "@/lib/magicly-ai";
import { buildLevelDirective, LEVEL_DIRECTIVE_MAX_CHARS, type WeaknessSignal } from "@/lib/ai/teaching-domains";

// ═══════════════ Phase 3.2 — نية المهمة (regex صفري التكلفة) ═══════════════

describe("detectTaskHint — كشف نية المهمة", () => {
  it("مسألة رياضية ⇒ solving", () => {
    expect(detectTaskHint("حل المسألة دي خطوة بخطوة: 2x + 6 = 18")).toBe("solving");
    expect(detectTaskHint("احسب المشتقة للدالة دي")).toBe("solving");
    expect(detectTaskHint("solve this equation")).toBe("solving");
  });

  it("«تحليل» مش مسألة — حل جوه كلمة تانية لا تُحسب", () => {
    expect(detectTaskHint("اعمل تحليل للنص ده")).not.toBe("solving");
  });

  it("خطأ برمجي ⇒ code", () => {
    expect(detectTaskHint("عندي error في الكود ده صلحه")).toBe("code");
    expect(detectTaskHint("إيه المشكلة في كود البايثون ده؟")).toBe("code");
  });

  it("مقارنة ⇒ comparison", () => {
    expect(detectTaskHint("إيه الفرق بين TCP و UDP؟")).toBe("comparison");
    expect(detectTaskHint("قارن بين الـ IPv4 و IPv6")).toBe("comparison");
  });

  it("طلب شرح ⇒ teaching", () => {
    expect(detectTaskHint("اشرحلي الـ DHCP بالتفصيل")).toBe("teaching");
    expect(detectTaskHint("ليه بنستخدم الـ OSI Model؟")).toBe("teaching");
  });

  it("سؤال مباشر قصير بدون طلب شرح ⇒ direct", () => {
    expect(detectTaskHint("الـ HTTP شغال على أي port؟")).toBe("direct");
    expect(detectTaskHint("إيه هو TCP؟")).toBe("direct");
  });

  it("سؤال طويل بدون إشارة ⇒ null (يستحق شرحًا لا إجابة عابرة)", () => {
    const longQuestion = `${"الشبكات دي مشكلة معقدة ".repeat(8)}وإزاي نحلها؟`;
    expect(detectTaskHint(longQuestion)).toBeNull();
  });

  it("«كمّل» ومتابعات الكمال ⇒ null (ليست نية مهمة)", () => {
    expect(detectTaskHint("كمّل")).toBeNull();
    expect(detectTaskHint("من آخر نقطة")).toBeNull();
  });

  it("رسالة فاضية ⇒ null", () => {
    expect(detectTaskHint("")).toBeNull();
  });
});

describe("isReExplainRequest — تمييز إعادة الشرح عن المتابعة", () => {
  it("عدم الفهم ⇒ true", () => {
    expect(isReExplainRequest("لسه مش فاهم، اشرح بطريقة تانية")).toBe(true);
    expect(isReExplainRequest("مش فاهم")).toBe(true);
    expect(isReExplainRequest("ممكن تبسط أكتر؟")).toBe(true);
    expect(isReExplainRequest("الشرح اللي فات مش واضحة")).toBe(true);
  });

  it("«كمّل» = كمال الشرح وليس إعادة شرح (قرار المستخدم الصريح)", () => {
    expect(isReExplainRequest("كمّل")).toBe(false);
    expect(isReExplainRequest("من آخر نقطة")).toBe(false);
  });

  it("سؤال متابعة عادي («ليه؟»، «مثال؟») ليس إعادة شرح", () => {
    expect(isReExplainRequest("ليه؟")).toBe(false);
    expect(isReExplainRequest("مثال؟")).toBe(false);
  });
});

describe("fastUnderstand — يحمل إشارات المهمة الجديدة", () => {
  it("مسألة ⇒ taskHint=solving و isReExplain=false", () => {
    const u = fastUnderstand("حل المسألة دي: 2x + 6 = 18");
    expect(u.taskHint).toBe("solving");
    expect(u.isReExplain).toBe(false);
  });

  it("«مش فاهم» ⇒ isReExplain=true", () => {
    const u = fastUnderstand("مش فاهم");
    expect(u.isReExplain).toBe(true);
    expect(u.isFollowUp).toBe(true);
  });

  it("«كمّل» بدون مصدر ⇒ متابعة عادية بدون إعادة شرح", () => {
    const u = fastUnderstand("كمّل");
    expect(u.isFollowUp).toBe(true);
    expect(u.isReExplain).toBe(false);
    expect(u.taskHint).toBeNull();
  });
});

// ═══════════════ Phase 3.2 — اختيار الاستراتيجية بالأولوية الجديدة ═══════════════

describe("selectStrategy — أولويات Phase 3", () => {
  it("taskHint يفعّل الاستراتيجيات المعطلة سابقًا", () => {
    expect(selectStrategy({ taskHint: "solving" })).toBe("problem_solving");
    expect(selectStrategy({ taskHint: "code" })).toBe("code_analysis");
    expect(selectStrategy({ taskHint: "comparison" })).toBe("comparison");
    expect(selectStrategy({ taskHint: "direct" })).toBe("direct_answer");
    expect(selectStrategy({ taskHint: "teaching" })).toBe("teaching");
  });

  it("إعادة الشرح تغلب نية المهمة", () => {
    expect(selectStrategy({ taskHint: "solving", isReExplain: true })).toBe("re_explain");
  });

  it("الوضع الصريح للطالب يغلب إعادة الشرح ونية المهمة (الأولوية المحفوظة)", () => {
    expect(selectStrategy({ explicitMode: "quiz", taskHint: "solving", isReExplain: true })).toBe("assessment");
    expect(selectStrategy({ explicitMode: "explain", taskHint: "code" })).toBe("teaching");
  });

  it("re_explain و comparison مسجلان في الاستراتيجيات ولهم توجيهات", () => {
    expect(TEACHING_STRATEGIES).toContain("re_explain");
    expect(TEACHING_STRATEGIES).toContain("comparison");
    expect(STRATEGY_DIRECTIVES.re_explain).toContain("لا تكرّر نفس الطريقة");
    expect(STRATEGY_DIRECTIVES.comparison).toContain("معايير");
  });

  it("الاحتياط (fallback) يُستخدم عند غياب كل الإشارات", () => {
    expect(selectStrategy({ fallback: "teaching" })).toBe("teaching");
    expect(selectStrategy({})).toBe("direct_answer");
  });
});

// ═══════════════ Phase 3.3 — temperature و التحقق الذاتي ═══════════════

describe("temperatureForStrategy — قيم محافظة حسب المهمة", () => {
  it("الحساب والكود 0.25 والباقي 0.7", () => {
    expect(temperatureForStrategy("problem_solving")).toBe(0.25);
    expect(temperatureForStrategy("code_analysis")).toBe(0.25);
    expect(temperatureForStrategy("teaching")).toBe(0.7);
    expect(temperatureForStrategy("re_explain")).toBe(0.7);
    expect(temperatureForStrategy(null)).toBe(0.7);
    expect(temperatureForStrategy(undefined)).toBe(0.7);
  });

  it("تعليمات التحقق الذاتي موجودة في الحل والكود (بلا نداء LLM ثانٍ)", () => {
    expect(STRATEGY_DIRECTIVES.problem_solving).toMatch(/تحقق ذاتيًا/);
    expect(STRATEGY_DIRECTIVES.code_analysis).toMatch(/ذهنيًا/);
  });
});

// ═══════════════ التجميع — الاستراتيجية الجديدة تصل Zone 1 ═══════════════

describe("buildMagiclySystemPrompt — ربط Phase 3 بالتجميع الموحد", () => {
  const ctx = {
    subject: "شبكات",
    lesson: "IP Addressing",
    learningStyle: "practical" as const,
    progress: { completed: 1, total: 5 },
    memories: [],
    studyField: "",
    learningGoal: "",
  };

  it("taskHint=solving ⇒ توجيه حل المسائل في Zone 1 قبل البيانات", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      taskHint: "solving",
      modeIsExplicit: false,
    });
    const dataIdx = prompt.indexOf(DATA_ZONE_HEADER);
    const strategyIdx = prompt.indexOf("وضع حل المسائل");
    expect(strategyIdx).toBeGreaterThan(-1);
    expect(dataIdx).toBeGreaterThan(strategyIdx);
  });

  it("isReExplain ⇒ توجيه إعادة الشرح (مش تكرار نفس الشرح)", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      isReExplain: true,
      modeIsExplicit: false,
    });
    expect(prompt).toContain("وضع إعادة الشرح");
    expect(prompt).toContain("لا تكرّر نفس الطريقة");
  });

  it("«كمّل» بدون إشارات ⇒ الشرح العادي زي الأول (بدون تغيير سلوك)", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      modeIsExplicit: false,
    });
    expect(prompt).toContain("وضع الشرح");
  });

  it("strategy override من الـ route يحدد التوجيه (تطابق temperature والبرومبت)", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      strategy: "code_analysis",
      modeIsExplicit: false,
    });
    expect(prompt).toContain("وضع تحليل الكود");
  });

  it("segmentationDirective يُحقن في Zone 1 (قبل البيانات) عبر التجميع", () => {
    const prompt = assemblePromptV2(
      { segmentationDirective: "توجيه تقسيم تجريبي", dataBlocks: [{ label: "ملف", content: "محتوى" }] },
      {},
    );
    const dataIdx = prompt.indexOf(DATA_ZONE_HEADER);
    expect(prompt.indexOf("توجيه تقسيم تجريبي")).toBeGreaterThan(-1);
    expect(prompt.indexOf("توجيه تقسيم تجريبي")).toBeLessThan(dataIdx);
  });
});

// ═══════════════ حارس ثابت — المحرك والمسارات ═══════════════

// ═══════════════ Phase 3.6.3 — الشكر/تأكيد الفهم (Feedback) ═══════════════

describe("Phase 3.6.3 — جدول حالات Feedback", () => {
  it("«شكرًا» وحدها ⇒ إقرار قصير — لا تُصنّف كسؤال جديد", () => {
    const u = fastUnderstand("شكرًا");
    expect(u.thanks).toBe(true);
    expect(u.taskHint).toBeNull();
    expect(u.understood).toBe(false);
    const d = buildFeedbackDirective(u, "شكرًا");
    expect(d).toContain("إقرار قصير");
    expect(d).toContain("بدون شرح جديد");
  });

  it("«فهمت» ⇒ تأكيد مختصر، وليس إعادة شرح", () => {
    const u = fastUnderstand("فهمت");
    expect(u.understood).toBe(true);
    expect(u.isReExplain).toBe(false);
    const d = buildFeedbackDirective(u, "فهمت");
    expect(d).toContain("تأكيد مختصر");
    expect(d).toContain("لا تعِد الشرح");
  });

  it("«فهمت، كمّل» ⇒ الانتقال للخطوة التالية — وليس إعادة شرح", () => {
    const u = fastUnderstand("فهمت، كمّل");
    expect(u.understood).toBe(true);
    expect(u.isReExplain).toBe(false); // «كمّل» كمال شرح لا إعادة
    const d = buildFeedbackDirective(u, "فهمت، كمّل");
    expect(d).toContain("التالي");
    expect(d).toContain("لا تكرر");
  });

  it("«فهمت، بس مش عارف أحل» ⇒ مساعدة تطبيقية (solving) — الفهم ليس مثبتًا", () => {
    const u = fastUnderstand("فهمت، بس مش عارف أحل");
    expect(u.understood).toBe(true);
    expect(u.taskHint).toBe("solving"); // توسيع SOLVING_RE لـ«أحل»
    // طلب جديد له الأولوية ⇒ لا توجيه تأكيد — استراتيجية problem_solving هي الحاكمة.
    expect(buildFeedbackDirective(u, "فهمت، بس مش عارف أحل")).toBeNull();
    expect(selectStrategy({ taskHint: u.taskHint })).toBe("problem_solving");
  });

  it("«مش فاهم» ⇒ إعادة شرح — لا يختلط مع «كمّل» ولا يُعد تأكيد فهم", () => {
    const u = fastUnderstand("مش فاهم");
    expect(u.understood).toBe(false);
    expect(u.isReExplain).toBe(true);
    expect(isReExplainRequest("مش فاهم")).toBe(true);
    expect(buildFeedbackDirective(u, "مش فاهم")).toBeNull(); // re_explain يتصرف
  });

  it("«شكرًا، عندي سؤال تاني» + سؤال فعلي ⇒ السؤال الجديد يتصرف — لا توجيه شكر", () => {
    const u = fastUnderstand("شكرًا، إيه الفرق بين TCP و UDP؟");
    expect(u.thanks).toBe(true);
    expect(u.taskHint).toBe("comparison");
    expect(buildFeedbackDirective(u, "شكرًا، إيه الفرق بين TCP و UDP؟")).toBeNull();
  });

  it("النفي («ما فهمت»/«مفهمتش») ليس تأكيد فهم", () => {
    expect(isUnderstoodMessage("ما فهمت")).toBe(false);
    expect(isUnderstoodMessage("مفهمتش")).toBe(false);
    expect(isThanksMessage("شكراً جزيلاً")).toBe(true);
  });

  it("اكتشاف UNDERSTOOD لا يوقف فهم بقية الرسالة (الطلب الجديد أولوية)", () => {
    const u = fastUnderstand("فهمت. حل المعادلة دي خطوة بخطوة");
    expect(u.understood).toBe(true);
    expect(u.taskHint).toBe("solving");
    expect(buildFeedbackDirective(u, "فهمت. حل المعادلة دي خطوة بخطوة")).toBeNull();
  });
});

// ═══════════════ F4 (Golden Phase 10) — «كمّل» المجردة: استكمال لا فهم ═══════════════

describe("F4 — «كمّل» المجردة إشارة استكمال بشرط شرح سابق", () => {
  it("«كمّل» وحدها لا تُصنَّف تأكيد فهم — wantsContinue=true وunderstood=false", () => {
    const u = fastUnderstand("كمّل");
    expect(u.wantsContinue).toBe(true);
    expect(u.understood).toBe(false); // ليست فهمًا مثبتًا
    expect(u.isReExplain).toBe(false); // وليست إعادة شرح
    expect(u.taskHint).toBeNull(); // ولا طلب جديد
  });

  it("مع شرح سابق (hasPriorAssistant=true) ⇒ توجيه استكمال يمنع التكرار والبدء من الصفر", () => {
    const u = fastUnderstand("كمّل");
    const d = buildFeedbackDirective(u, "كمّل", { hasPriorAssistant: true });
    expect(d).not.toBeNull();
    expect(d).toContain("توقف"); // استكمال من حيث توقف الشرح
    expect(d).toContain("لا تُعِد شرح"); // منع إعادة شرح المغطى (إصلاح تكرار Discover/Offer)
    expect(d).toContain("لا تبدأ من البداية");
  });

  it("بدون شرح سابق (hasPriorAssistant=false) ⇒ لا توجيه استكمال (الافتراض المحافظ)", () => {
    const u = fastUnderstand("كمّل");
    expect(buildFeedbackDirective(u, "كمّل", { hasPriorAssistant: false })).toBeNull();
  });

  it("«كمّل من هنا» ⇒ استكمال مجرد أيضًا", () => {
    const u = fastUnderstand("كمّل من هنا");
    expect(u.wantsContinue).toBe(true);
    expect(u.understood).toBe(false);
  });

  it("«كمّل شرح المحاضرة السابقة» ليست استكمالًا مجردًا (الـ regex مُرسّاة)", () => {
    const u = fastUnderstand("كمّل شرح المحاضرة السابقة");
    expect(u.wantsContinue).toBe(false);
  });

  it("«فهمت، كمّل» يبقى تأكيد فهم + إكمال (لا يرتد لفرع wantsContinue)", () => {
    const u = fastUnderstand("فهمت، كمّل");
    expect(u.understood).toBe(true);
    expect(u.wantsContinue).toBe(false); // ليست رسالة استكمال صرفة
    const d = buildFeedbackDirective(u, "فهمت، كمّل");
    expect(d).toContain("التالي");
    expect(d).toContain("تمت تغطيته"); // نص F4 المحدّث يمنع إعادة شرح المغطى
  });
});

// ═══════════════ Phase 3.6.3 — Level Directive (بدليل موثوق فقط) ═══════════════

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 15);

function weakness(over: Partial<WeaknessSignal> = {}): WeaknessSignal {
  return { topic: "Subnetting", mastery: 0.4, updatedAt: new Date(NOW - 2 * DAY_MS).toISOString(), ...over };
}

describe("Phase 3.6.3 — buildLevelDirective", () => {
  it("لا بيانات ⇒ لا توجيه مستوى إطلاقًا", () => {
    expect(buildLevelDirective({ message: "اشرحلي subnetting", weaknesses: [] })).toBeNull();
    expect(buildLevelDirective({ message: "اشرحلي subnetting" })).toBeNull();
  });

  it("ضعف في موضوع آخر بنفس المادة ⇒ لا يُربط (لا تكييف لموضوع غير مرتبط)", () => {
    expect(
      buildLevelDirective({
        message: "اشرحلي الـ routing",
        weaknesses: [weakness({ topic: "Subnetting" })],
        now: NOW,
      }),
    ).toBeNull();
  });

  it("إتقان 49% (0.49) + موضوع مرتبط ⇒ توجيه «ابدأ من الأساس»", () => {
    const d = buildLevelDirective({
      message: "مش فاهم الـ subnetting ده",
      weaknesses: [weakness({ mastery: 0.49 })],
      now: NOW,
    });
    expect(d).toContain("ابدأ من الأساس");
    expect(d).toContain("Subnetting");
  });

  it("إتقان 50% (0.50) + موضوع مرتبط ⇒ لا توجيه (الحد المتفق عليه)", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم الـ subnetting ده",
        weaknesses: [weakness({ mastery: 0.5 })],
        now: NOW,
      }),
    ).toBeNull();
  });

  it("error_count وحده لا يكفي: mastery null ⇒ لا توجيه", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم الـ subnetting ده",
        weaknesses: [weakness({ mastery: null })],
        now: NOW,
      }),
    ).toBeNull();
  });

  it("بيانات قديمة (>90 يوم) أو بلا تاريخ ⇒ لا تُعتمد كحقيقة", () => {
    const base = { message: "مش فاهم الـ subnetting ده", now: NOW };
    expect(
      buildLevelDirective({ ...base, weaknesses: [weakness({ updatedAt: new Date(NOW - 91 * DAY_MS).toISOString() })] }),
    ).toBeNull();
    expect(buildLevelDirective({ ...base, weaknesses: [weakness({ updatedAt: null })] })).toBeNull();
  });

  it("المرحلة وحدها لا تغير المستوى (بلا ضعف مرتبط ⇒ لا توجيه)", () => {
    expect(
      buildLevelDirective({
        message: "اشرحلي subnetting",
        weaknesses: [],
        stage: "university",
        now: NOW,
      }),
    ).toBeNull();
  });

  it("المرحلة مع الضعف: إشارة عمق مصطلحات، والتوجيه ≤200 حرف", () => {
    const d = buildLevelDirective({
      message: "مش فاهم الـ subnetting ده",
      weaknesses: [weakness({ mastery: 0.3 })],
      stage: "الثانوية العامة",
      now: NOW,
    });
    expect(d).toBeTruthy();
    expect(d!.length).toBeLessThanOrEqual(LEVEL_DIRECTIVE_MAX_CHARS);
    expect(d).toContain("عمق المصطلحات");
    // بدون مرحلة: نفس التوجيه الأساسي بدون إشارة المرحلة.
    const plain = buildLevelDirective({
      message: "مش فاهم الـ subnetting ده",
      weaknesses: [weakness({ mastery: 0.3 })],
      now: NOW,
    });
    expect(plain).not.toContain("عمق المصطلحات");
  });
});

describe("Phase 3.6.4 — حدود ربط الموضوع (محافظ: الشك ⇒ لا تفعيل)", () => {
  const now = NOW;

  it("موضوع متعدد الكلمات: كلمة أطول بوضوح تكفي للربط (Subnetting في Subnetting VLSM)", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم الـ subnetting ده",
        weaknesses: [weakness({ topic: "Subnetting VLSM", mastery: 0.3 })],
        now,
      }),
    ).toContain("ابدأ من الأساس");
  });

  it("موضوع متعدد الكلمات متعادل الطول: العبارة كاملة تربط", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم المعادلات التفاضلية ده",
        weaknesses: [weakness({ topic: "المعادلات التفاضلية", mastery: 0.3 })],
        now,
      }),
    ).toContain("ابدأ من الأساس");
  });

  it("تعادل الطول: كلمة واحدة فقط من العبارة ⇒ لا ربط (محافظ)", () => {
    // «المعادلات» وحدها أو «التفاضلية» وحدها لا تثبتان السؤال عن «المعادلات التفاضلية».
    for (const word of ["المعادلات", "التفاضلية"]) {
      expect(
        buildLevelDirective({
          message: `مش فاهم ${word} ده`,
          weaknesses: [weakness({ topic: "المعادلات التفاضلية", mastery: 0.3 })],
          now,
        }),
      ).toBeNull();
    }
  });

  it("تصريف إنجليزي مختلف (subnets ≠ subnetting) ⇒ لا ربط — لا تخمين صرفي", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم الـ subnets دي",
        weaknesses: [weakness({ topic: "Subnetting", mastery: 0.3 })],
        now,
      }),
    ).toBeNull();
  });

  it("التصريف الإنجليزي المطابق حرفيًا يُقبل (subnetting = subnetting)", () => {
    expect(
      buildLevelDirective({
        message: "اشرحلي subnetting من الأول",
        weaknesses: [weakness({ topic: "Subnetting", mastery: 0.3 })],
        now,
      }),
    ).toContain("ابدأ من الأساس");
  });

  it("تصريف عربي مختلف (المشتقة ≠ المشتقات) ⇒ لا ربط — الشك يمنع التفعيل", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم المشتقة ده",
        weaknesses: [weakness({ topic: "المشتقات", mastery: 0.3 })],
        now,
      }),
    ).toBeNull();
  });

  it("مرادف بلغة أخرى (heart ≠ القلب) ⇒ لا ربط — لا توسّع تخميني بالمرادفات", () => {
    expect(
      buildLevelDirective({
        message: "اشرحلي إزاي بيشتغل الـ heart",
        weaknesses: [weakness({ topic: "القلب", mastery: 0.3 })],
        now,
      }),
    ).toBeNull();
  });

  it("اسم موضوع قصير (أقل من 3 حرفًا معنوية) لا يُربط أصلًا", () => {
    expect(
      buildLevelDirective({
        message: "اشرحلي الـ IP",
        weaknesses: [weakness({ topic: "IP", mastery: 0.3 })],
        now,
      }),
    ).toBeNull();
  });

  it("سابقة التعريف العربية تُعالج: «الـ subnetting» تطابق topic «Subnetting»", () => {
    expect(
      buildLevelDirective({
        message: "مش فاهم الـ subnetting ده",
        weaknesses: [weakness({ topic: "Subnetting", mastery: 0.3 })],
        now,
      }),
    ).toContain("ابدأ من الأساس");
  });
});

// ═══════════════ Phase 3.6.4 — عدادات التفعيل (أرقام مجمعة فقط) ═══════════════

describe("Phase 3.6.4 — عدادات التكييف", () => {
  it("تسجل تفعيل المجال ومصدر الحسم والمستوى والتغذية — أرقامًا فقط", () => {
    resetAdaptiveStats();
    recordAdaptiveOutcome({ domain: "math", domainSource: "explicit_subject", levelDirective: true, feedbackDirective: false });
    recordAdaptiveOutcome({ domain: null, domainSource: "none", levelDirective: false, feedbackDirective: true });
    recordAdaptiveOutcome({ domain: "math", domainSource: "message_signals", levelDirective: false, feedbackDirective: false });
    const s = getAdaptiveStats();
    expect(s.total).toBe(3);
    expect(s.domainResolved).toBe(2);
    expect(s.domainNull).toBe(1);
    expect(s.domainActivations).toEqual({ math: 2 });
    expect(s.domainBySource).toEqual({ explicit_subject: 1, none: 1, message_signals: 1 });
    expect(s.levelDirectiveActive).toBe(1);
    expect(s.feedbackDirectiveActive).toBe(1);
  });

  it("العدادات أرقام ومعرفات فقط — لا نصوص رسائل (فحص بنيوي للبنية)", () => {
    resetAdaptiveStats();
    recordAdaptiveOutcome({ domain: "networking", domainSource: "lesson_context", levelDirective: false, feedbackDirective: false });
    const s = getAdaptiveStats() as unknown as Record<string, unknown>;
    for (const value of Object.values(s)) {
      const isPlainNumbers = (v: unknown) =>
        typeof v === "number" ||
        (typeof v === "object" && v !== null && Object.values(v).every((x) => typeof x === "number"));
      expect(isPlainNumbers(value)).toBe(true);
    }
  });
});

// ═══════════════ حارس ثابت — المحرك والمسارات ═══════════════

describe("حارس Phase 3 — المحرك والمسارات سلكت صح (ثابت)", () => {
  const engine = readFileSync(path.resolve(process.cwd(), "lib/unified-ai/unified-ai.ts"), "utf8");
  const unifiedRoute = readFileSync(path.resolve(process.cwd(), "app/api/unified-ai/route.ts"), "utf8");
  const chatRoute = readFileSync(path.resolve(process.cwd(), "app/api/chat/route.ts"), "utf8");

  it("المحرك يمنع تكرار DIAGRAM_GUIDELINES (يتحقق قبل الإلحاح)", () => {
    expect(engine).toMatch(/serverSystem\.includes\(DIAGRAM_GUIDELINES\)/);
  });

  it("المحرك يمنع تكرار SEGMENTATION_DIRECTIVE", () => {
    expect(engine).toMatch(/systemPrompt\.includes\(SEGMENTATION_DIRECTIVE\)/);
  });

  it("المحرك يستخدم temperature من input وليس ثابت 0.7", () => {
    expect(engine).toMatch(/input\.temperature \?\? 0\.7/);
    expect(engine).not.toMatch(/temperature: 0\.7,\s*\n\s*\/\/ 2048/);
  });

  it("مسار unified-ai يمرر الإشارات الجديدة والتقسيم عبر التجميع", () => {
    expect(unifiedRoute).toMatch(/magiclySystemExtras\.taskHint/);
    expect(unifiedRoute).toMatch(/magiclySystemExtras\.isReExplain/);
    expect(unifiedRoute).toMatch(/magiclySystemExtras\.segmentationDirective = SEGMENTATION_DIRECTIVE/);
    expect(unifiedRoute).toMatch(/input\.temperature = temperatureForStrategy/);
  });

  it("مسار chat يستخدم temperature حسب الاستراتيجية (بلا segmentation — لا علامة متابعة بلا معالج)", () => {
    expect(chatRoute).toMatch(/temperature: temperatureForStrategy\(strategyOverride\)/);
    expect(chatRoute).not.toMatch(/SEGMENTATION_DIRECTIVE/);
    expect(chatRoute).toMatch(/strategy: strategyOverride/);
  });

  it("ميزانية الإخراج ما زالت 2048 (قرار رفض رفع max_tokens في Phase 3)", () => {
    expect(engine).toMatch(/max_tokens: 2048/);
    expect(engine).not.toMatch(/max_tokens: 3000/);
  });

  it("المجال والمستوى (3.6.2/3.6.3) يُحسمان سيرفر-سايد فقط عبر buildAdaptiveDirectives", () => {
    // unified-ai: مسار الطالب من StudentContext، ومسار الزائر من الرسالة فقط.
    expect(unifiedRoute).toMatch(/const adaptive = buildAdaptiveDirectives\(studentContext, prompt, weaknesses\)/);
    expect(unifiedRoute).toMatch(/magiclySystemExtras\.domainDirective = adaptive\.domainDirective/);
    expect(unifiedRoute).toMatch(/magiclySystemExtras\.levelDirective = adaptive\.levelDirective/);
    expect(unifiedRoute).toMatch(/const guestDomainRes = detectDomain\(\{ message: prompt \}\)/);
    // chat: نفس الربط من بيانات السيرفر الموثوقة.
    expect(chatRoute).toMatch(/const adaptive = buildAdaptiveDirectives\(/);
    expect(chatRoute).toMatch(/domainDirective: adaptive\.domainDirective/);
    expect(chatRoute).toMatch(/levelDirective: adaptive\.levelDirective/);
    // لا مسار يقرأ مجالًا من input العميل.
    expect(unifiedRoute).not.toMatch(/input\??\.(resolvedDomain|domainDirective)/);
    expect(chatRoute).not.toMatch(/\bbody\??\.(resolvedDomain|domainDirective)/);
  });

  it("توجيه المستوى (3.6.3) من user_weaknesses فقط — لا error_count كدليل إتقان", () => {
    expect(unifiedRoute).toMatch(/getStudentWeaknesses\(supabase, userId\)/);
    expect(chatRoute).toMatch(/getStudentWeaknesses\(supabase, user\.id\)/);
  });

  it("عدادات التكييف (3.6.4) مسجلة في المسارين — أرقام مجمعة بلا محتوى", () => {
    expect(unifiedRoute).toMatch(/recordAdaptiveOutcome\(/);
    expect(chatRoute).toMatch(/recordAdaptiveOutcome\(/);
    // F4 — الاستدعاء يمرر hasPriorAssistant (شرط الشرح السابق لـ«كمّل» المجردة).
    expect(unifiedRoute).toMatch(/buildFeedbackDirective\(\s*intentResult,\s*prompt,\s*\{\s*hasPriorAssistant:/);
  });

  it("استنتاجات المحادثة لا تُكتب أبدًا في الذاكرة الدائمة — طبقات 3.6 نقية", () => {
    // understanding وteaching-domains طبقات فهم نقيّة: لا Supabase ولا ذاكرة.
    for (const pureFile of [
      readFileSync(path.resolve(process.cwd(), "lib/ai/understanding.ts"), "utf8"),
      readFileSync(path.resolve(process.cwd(), "lib/ai/teaching-domains.ts"), "utf8"),
    ]) {
      expect(pureFile).not.toMatch(/ai_memories|storeDurableMemories|rememberSessionContext|createClient|SupabaseClient/);
    }
  });
});
