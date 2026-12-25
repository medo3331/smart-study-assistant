import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFileSync } from "node:fs";
import { AGENT_ACTION_INSTRUCTIONS } from "@/lib/agent/actions";
import { EXAM_REQUEST_PROMPT_RULES } from "@/lib/exam-request";
import { EXAM_ACTION_DIRECTIVE } from "@/lib/agent/actions";
import { DIAGRAM_GUIDELINES } from "@/lib/ai/prompt-engine";
import type { StudentContext } from "@/lib/magicly-ai";
import {
  buildDomainDirectiveFromStudentContext,
  buildMagiclySystemPrompt,
  FALLBACK_LESSON,
  FALLBACK_SUBJECT,
  type MagiclySystemExtras,
} from "@/lib/magicly-ai";
import {
  DATA_ZONE_HEADER,
  DOMAIN_DIRECTIVE_FRAME,
  INSTRUCTIONS_ZONE_HEADER,
  TRUST_RULES,
  untrustedEnvelope,
} from "@/lib/ai/prompt-architecture";
import { DOMAIN_TEACHING_PROFILES } from "@/lib/ai/teaching-domains";

const ctx: StudentContext = {
  subject: "الشبكات",
  lesson: "DHCP",
  learningStyle: "practical",
  stage: "university",
  grade: "الثاني",
  progress: { completed: 3, total: 10 },
  memories: [{ kind: "weak_topic", value: "Subnetting" }],
  studyField: "حاسبات",
  learningGoal: "التخرج بامتياز",
};

function count(haystack: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    n += 1;
    i = haystack.indexOf(needle, i + 1);
  }
  return n;
}

describe("buildMagiclySystemPrompt — مسار التجميع الموحد (2.3/2.4)", () => {
  const prompt = buildMagiclySystemPrompt(ctx, "explain", ["نتيجة أداة"], "ملخص مساحة العمل", ["سؤال قديم؟"]);

  it("يرفع هوية Magic مرة واحدة من persona-prompt", () => {
    expect(count(prompt, "أنت Magic Agent (ماجيك)")).toBe(1);
    expect(prompt).not.toContain("ماجيكلي");
    expect(prompt).not.toContain("منسق تعلّم");
  });

  it("هرم الثقة موجود مرة واحدة وبترتيب صحيح", () => {
    expect(count(prompt, TRUST_RULES)).toBe(1);
    expect(prompt.indexOf(INSTRUCTIONS_ZONE_HEADER)).toBeLessThan(prompt.indexOf(DATA_ZONE_HEADER));
  });

  it("بيانات السياق والذاكرة والأدوات والـdigest والأسئلة في Zone 2 بأغلفة", () => {
    expect(prompt).toContain(untrustedEnvelope("سياق المنصة (بيانات حساب الطالب)"));
    expect(prompt).toContain("- المادة: الشبكات");
    expect(prompt).toContain("- التقدم: 3/10 دروس مكتملة");
    expect(prompt).toContain(untrustedEnvelope("الذاكرة الدائمة عن الطالب"));
    expect(prompt).toContain("[weak_topic] Subnetting");
    expect(prompt).toContain(untrustedEnvelope("نتائج الأدوات السابقة"));
    expect(prompt).toContain("نتيجة أداة");
    expect(prompt).toContain(untrustedEnvelope("ملخص مساحة عمل الطالب"));
    expect(prompt).toContain("ملخص مساحة العمل");
    expect(prompt).toContain(untrustedEnvelope("أسئلة سألها الطالب في محادثات سابقة"));
    expect(prompt).toContain("- سؤال قديم؟");
  });

  it("MODE_GUIDE و STYLE_GUIDE في منطقة التعليمات (قبل البيانات)", () => {
    expect(prompt).toContain("Teaching Flow");
    expect(prompt).toContain("مثالًا عمليًا قريبًا من حياة الطالب");
    const dataHeader = prompt.indexOf(DATA_ZONE_HEADER);
    expect(prompt.indexOf("Teaching Flow")).toBeLessThan(dataHeader);
    expect(prompt.indexOf("مثالًا عمليًا قريبًا من حياة الطالب")).toBeLessThan(dataHeader);
  });

  it("إرشادات المخططات مرة واحدة فقط (إزالة التكرار)", () => {
    expect(count(prompt, DIAGRAM_GUIDELINES)).toBe(1);
  });

  it("بدون أدوات وبدون قواعد امتحان افتراضيًا (الافتراضيات محفوظة لمسار /api/chat)", () => {
    expect(prompt).not.toContain(AGENT_ACTION_INSTRUCTIONS);
    expect(prompt).not.toContain(EXAM_REQUEST_PROMPT_RULES);
  });
});

describe("buildMagiclySystemPrompt — الخيارات الإضافية (extras)", () => {
  it("agentTools=true يحقن تعليمات الأدوات حرفيًا وبكل المخططات العشر في منطقة التعليمات", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], { agentTools: true });
    expect(prompt).toContain(AGENT_ACTION_INSTRUCTIONS);
    const dataHeader = prompt.indexOf(DATA_ZONE_HEADER);
    expect(prompt.indexOf(AGENT_ACTION_INSTRUCTIONS)).toBeLessThan(dataHeader);
    for (const tool of [
      "web_search", "diagram", "image", "file", "quiz",
      "add_task", "list_tasks", "complete_task", "save_memory", "create_path",
    ]) {
      expect(prompt).toContain(`{"tool":"${tool}"`);
    }
  });

  it("examRequestRules=true يحقن قواعد طلب الامتحان مرة واحدة في منطقة التعليمات", () => {
    const withRules = buildMagiclySystemPrompt(ctx, "explain", [], null, [], { examRequestRules: true });
    expect(count(withRules, EXAM_REQUEST_PROMPT_RULES)).toBe(1);
    expect(withRules.indexOf(EXAM_REQUEST_PROMPT_RULES)).toBeLessThan(withRules.indexOf(DATA_ZONE_HEADER));
    const withoutRules = buildMagiclySystemPrompt(ctx, "explain");
    expect(withoutRules).not.toContain(EXAM_REQUEST_PROMPT_RULES);
  });

  it("styleDirective (طباع الشخصية) تغلب STYLE_GUIDE الافتراضي", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      styleDirective: "استخدم القصص القصيرة في الشرح.",
    });
    expect(prompt).toContain("استخدم القصص القصيرة في الشرح.");
    expect(prompt).not.toContain("مثالًا عمليًا قريبًا من حياة الطالب");
  });

  it("knowYou و planToolDirective يدخلون منطقة التعليمات قبل البيانات", () => {
    const extras: MagiclySystemExtras = {
      knowYou: "لو نسيت بيانات مهمة اسأل سؤال واحد محدد.",
      planToolDirective: "أداة اعتماد الخطة: أضف كتلة ```plan عند اكتمال الخطة.",
      dataBlocks: [{ label: "بيانات إضافية", content: "قيمة تجريبية" }],
    };
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], extras);
    const dataHeader = prompt.indexOf(DATA_ZONE_HEADER);
    expect(prompt.indexOf("لو نسيت بيانات مهمة اسأل سؤال واحد محدد")).toBeLessThan(dataHeader);
    expect(prompt.indexOf("أداة اعتماد الخطة")).toBeLessThan(dataHeader);
    expect(prompt).toContain(untrustedEnvelope("بيانات إضافية"));
    expect(prompt.indexOf("قيمة تجريبية")).toBeGreaterThan(dataHeader);
  });

  it("نقاط الضعف ككتلة بيانات تصل Zone 2", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      dataBlocks: [{ label: "نقاط ضعفه الفعلية (من امتحاناته الحقيقية)", content: "- Subnetting (غلط فيه 4 مرة — إتقانه 40%)" }],
    });
    expect(prompt).toContain(untrustedEnvelope("نقاط ضعفه الفعلية (من امتحاناته الحقيقية)"));
    expect(prompt).toContain("- Subnetting (غلط فيه 4 مرة — إتقانه 40%)");
  });

  it("extraInstructions (توجيهات التحكم الديناميكية) تدخل Zone 1 قبل البيانات", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      extraInstructions: ["--- مكان الطالب في الموقع الآن ---\n/lectures — وجّه الطالب."],
      dataBlocks: [{ label: "ملخص المحادثة", content: "نص الملخص" }],
    });
    const dataHeader = prompt.indexOf(DATA_ZONE_HEADER);
    expect(prompt.indexOf("مكان الطالب في الموقع الآن")).toBeLessThan(dataHeader);
    expect(prompt.indexOf("نص الملخص")).toBeGreaterThan(dataHeader);
  });

  it("domainDirective (Phase 3.6.2) يصل Zone 1 عبر extras، وغيابه ⇒ لا تعليمات مجال", () => {
    const directive = DOMAIN_TEACHING_PROFILES.find((p) => p.id === "networking")!.directive;
    const withDomain = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      domainDirective: directive,
      dataBlocks: [{ label: "ملخص المحادثة", content: "نص الملخص" }],
    });
    const dataHeader = withDomain.indexOf(DATA_ZONE_HEADER);
    expect(withDomain.indexOf(directive)).toBeGreaterThan(-1);
    expect(withDomain.indexOf(directive)).toBeLessThan(dataHeader);
    expect(count(withDomain, DOMAIN_DIRECTIVE_FRAME)).toBe(1);

    const withoutDomain = buildMagiclySystemPrompt(ctx, "explain", [], null, []);
    expect(withoutDomain).not.toContain(DOMAIN_DIRECTIVE_FRAME);
  });

  it("buildDomainDirectiveFromStudentContext — بيانات سيرفر فقط: الدرس يغلب المادة، والـ fallback يستبعد", () => {    // الدرس الحالي (networking) يغلب مادة الطالب (طب) — هو السياق اللحظي.
    const fromLesson = buildDomainDirectiveFromStudentContext(
      { subject: "طب بشري", lesson: "Subnetting & VLSM", studyField: "" },
      "اشرحلي",
    );
    expect(fromLesson).toContain("تدريس الشبكات");

    // قيم الـ fallback ليست بيانات حقيقية ⇒ تُستبعد، ويبقى كشف الرسالة فقط.
    expect(
      buildDomainDirectiveFromStudentContext(
        { subject: FALLBACK_SUBJECT, lesson: FALLBACK_LESSON, studyField: "" },
        "اشرحلي الفرق بين tcp و udp",
      ),
    ).toContain("تدريس الشبكات");
    expect(
      buildDomainDirectiveFromStudentContext(
        { subject: FALLBACK_SUBJECT, lesson: FALLBACK_LESSON, studyField: "" },
        "اشرحلي الدرس",
      ),
    ).toBeNull();
  });

  it("levelDirective (Phase 3.6.3) يصل Zone 1 عبر extras، وغيابه ⇒ لا توجيه مستوى", () => {
    const level = "📚 عندك ضعف مسجل في «Subnetting» (إتقان 40%): ابدأ من الأساس.";
    const withLevel = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      levelDirective: level,
    });
    const dataHeader = withLevel.indexOf(DATA_ZONE_HEADER);
    expect(withLevel.indexOf(level)).toBeGreaterThan(-1);
    expect(withLevel.indexOf(level)).toBeLessThan(dataHeader);

    const withoutLevel = buildMagiclySystemPrompt(ctx, "explain", [], null, []);
    expect(withoutLevel).not.toContain("ابدأ من الأساس");
  });
});

describe("حارس ثابت — مسار unified-ai بعد المراجعة النهائية", () => {
  const route = readFileSync(path.resolve(process.cwd(), "app/api/unified-ai/route.ts"), "utf8");

  it("مفيش لصق توجيهات امتحان/مكان/تكملة/أسلوب بعد التجميع — كله عبر lateDirectives", () => {
    // التجميع (buildMagiclySystemPrompt) لازم يكون آخر تعيين كامل لـ input.system.
    const assemblyIndex = route.indexOf("input.system = buildMagiclySystemPrompt");
    expect(assemblyIndex).toBeGreaterThan(0);
    for (const bannedAfterAssembly of [
      'input.system = `${input.system || ""}\\n\\n--- طلب امتحان صريح ---',
      'input.system = `${input.system || ""}\\n\\n--- مكان الطالب في الموقع الآن ---',
      'input.system = `${input.system || ""}\\n\\n--- تكملة إجابة مقسّمة ---',
      'input.system = `${input.system || ""}\\n\\n--- أسلوب الشرح المطلوب ---',
    ]) {
      const idx = route.indexOf(bannedAfterAssembly);
      expect(idx === -1 || idx < assemblyIndex).toBe(true);
    }
    // التوجيهات بتتحسب مبكرًا وتتوصل بالتجميع.
    expect(route).toContain("const lateDirectives: string[] = []");
    expect(route).toContain("magiclySystemExtras.extraInstructions = lateDirectives");
    expect(route).toContain("EXAM_ACTION_DIRECTIVE");
  });

  it("البيانات المتأخرة (ويب/أدوات) بتفضل بلا framing تعليمي موثوق", () => {
    // Phase 4.1 (F5): نتائج الويب نتائج أداة خارجية — بتدخل Zone 2 عبر dataBlocks
    //    قبل التجميع، والاستشهاد تعليمة موثوقة منفصلة (WEB_CITATION_DIRECTIVE) في Zone 1.
    expect(route).toContain('label: "نتائج بحث الويب — مصدر خارجي"');
    expect(route).toContain("WEB_CITATION_DIRECTIVE");
    expect(route).not.toContain("🌐 نتائج بحث الويب (مصدر خارجي");
    // نتائج تنفيذ الأدوات داخل حلقة الـ agent — بتتحقق بعد كل جولة (ديناميكية بطبيعتها).
    // Phase 4.2: النتائج تُعقَّم (sanitizeUntrustedContent) وتدخل untrustedEnvelope،
    //    والتوجيه الموثوق يُقدَّم قبل الغلاف — لا تعليمات بعد البيانات.
    expect(route).toContain('untrustedEnvelope("نتائج تنفيذ أدواتك — بيانات غير موثوقة")');
    expect(route).toContain("sanitizeUntrustedContent(toolFacts");
    expect(route).not.toContain("🛠️ نتائج تنفيذ أدواتك (حقيقية)");
  });
});

describe("Understanding Engine → استراتيجية التدريس (أولوية الاختيار الصريح)", () => {
  it("الوضع الصريح للطالب يغلب على نية الفهم حتى لو كانت بحث في الملفات", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      chatIntent: "WORKSPACE_SEARCH",
      modeIsExplicit: true,
    });
    expect(prompt).toContain("وضع الشرح");
    expect(prompt).not.toContain("وضع تحليل المصدر");
  });

  it("وضع مستنتج + نية بحث في الملفات ⇒ تحليل مصدر (اعتماد على المحاضرة)", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      chatIntent: "WORKSPACE_SEARCH",
      modeIsExplicit: false,
    });
    expect(prompt).toContain("وضع تحليل المصدر");
    expect(prompt).not.toContain("وضع الشرح");
    // دليل الوضع (MODE_GUIDE) يظل حاضرًا لأن الوضع يحدد شكل التفاعل.
    expect(prompt).toContain("Teaching Flow");
  });

  it("وضع مستنتج بدون نية بحث ⇒ الشرح العادي زي الأول (بدون تغيير سلوك)", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "explain", [], null, [], {
      modeIsExplicit: false,
      chatIntent: null,
    });
    expect(prompt).toContain("وضع الشرح");
  });
});

describe("توجيه الامتحان الصريح — يظل حقنًا مشروطًا منفصلًا", () => {
  it("EXAM_ACTION_DIRECTIVE مش موجود في التجميع الأساسي (الـ route يحقنه عند الكشف فقط)", () => {
    const prompt = buildMagiclySystemPrompt(ctx, "quiz", [], null, [], { agentTools: true, examRequestRules: true });
    expect(prompt).not.toContain(EXAM_ACTION_DIRECTIVE);
  });
});
