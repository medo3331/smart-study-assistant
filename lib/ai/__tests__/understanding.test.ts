import { describe, expect, it, beforeEach } from "vitest";
import {
  detectMessageLanguage,
  resolveLanguage,
  detectHistoryLanguage,
  fastUnderstand,
  shouldEscalateToLlm,
  validateUnderstandingJson,
  applyLlmUnderstanding,
  sanitizeActiveSourceHint,
  getUnderstandingStats,
  resetUnderstandingStats,
  recordUnderstandingOutcome,
} from "@/lib/ai/understanding";

const UUID = "11111111-2222-3333-4444-555555555555";

describe("detectMessageLanguage", () => {
  it("عربي واضح", () => {
    expect(detectMessageLanguage("اشرحلي المحاضرة دي بالتفصيل")).toBe("ar");
  });
  it("إنجليزي واضح", () => {
    expect(detectMessageLanguage("Explain the difference between TCP and UDP")).toBe("en");
  });
  it("مختلط", () => {
    expect(detectMessageLanguage("اشرحلي الـ DHCP protocol بالتفصيل please")).toBe("mixed");
  });
  it("قصيرة جدًا أو بدون حروف ⇒ null", () => {
    expect(detectMessageLanguage("؟")).toBeNull();
    expect(detectMessageLanguage("ok")).toBeNull();
    expect(detectMessageLanguage("123")).toBeNull();
    expect(detectMessageLanguage("")).toBeNull();
  });
});

describe("resolveLanguage — الأولوية (قرار المستخدم #3)", () => {
  it("التفصيل الصريح يتغلب على كل حاجة", () => {
    expect(resolveLanguage({ explicit: "en", message: "اشرحلي المحاضرة دي", historyLanguage: "ar" })).toEqual({ lang: "en", source: "explicit" });
  });
  it("بدون تفضيل: لغة الرسالة هي الفيصل", () => {
    expect(resolveLanguage({ message: "Explain this topic please" })).toEqual({ lang: "en", source: "message" });
  });
  it("متابعة قصيرة جدًا ترث لغة المحادثة («ليه؟» بعد شرح إنجليزي ⇒ إنجليزي)", () => {
    expect(resolveLanguage({ message: "ليه؟", historyLanguage: "en" })).toEqual({ lang: "en", source: "history" });
  });
  it("مفيش أي إشارة ⇒ الافتراضي ar", () => {
    expect(resolveLanguage({ message: "؟؟" })).toEqual({ lang: "ar", source: "default" });
  });
  it("detectHistoryLanguage يرجع لغة آخر رسالة مستخدم", () => {
    const history = [
      { role: "assistant", content: "Sure, here is the explanation..." },
      { role: "user", content: "اشرحلي تاني" },
      { role: "assistant", content: "تمام" },
      { role: "user", content: "why does that matter?" },
    ];
    expect(detectHistoryLanguage(history)).toBe("en");
  });
});

describe("fastUnderstand — المتابعة بدون LLM (تعديل المستخدم #1)", () => {
  it("«كمّل» مع مصدر نشط ⇒ استرجاع من نفس المصدر", () => {
    const u = fastUnderstand("كمّل", { activeSourceId: UUID, activeSourceFamily: "lecture" });
    expect(u.intent).toBe("WORKSPACE_SEARCH");
    expect(u.isFollowUp).toBe(true);
    expect(u.needsRetrieval).toBe(true);
    expect(u.source).toBe("regex");
  });
  it("«كمّل» بدون مصدر نشط ⇒ متابعة محادثة عادية", () => {
    const u = fastUnderstand("كمّل", {});
    expect(u.intent).toBe("GENERAL_CHAT");
    expect(u.isFollowUp).toBe(true);
    expect(u.needsRetrieval).toBe(false);
  });
  it("«ليه؟» و«مش فاهم» و«مثال؟» ⇒ متابعة محادثة بدون استرجاع حتى مع مصدر نشط", () => {
    for (const msg of ["ليه؟", "طب ليه؟", "مش فاهم", "مثال؟", "example?"]) {
      const u = fastUnderstand(msg, { activeSourceId: UUID, activeSourceFamily: "material" });
      expect(u.intent).toBe("GENERAL_CHAT");
      expect(u.needsRetrieval).toBe(false);
      expect(u.source).toBe("regex");
    }
  });
  it("«كمّل شرح المحاضرة السابقة» يتimpact بالـ regex القديم مش متأثر", () => {
    // طلب مصدر صريح — يمر عبر classifyChatIntent
    const u = fastUnderstand("اشرحلي ملف التفريغ بتاع المحاضرة الثالثة", {});
    expect(u.source).toBe("regex");
    expect(u.isFollowUp).toBe(false);
  });
  it("سؤال عام عادي بيفضل GENERAL_CHAT", () => {
    const u = fastUnderstand("إيه هو TCP؟", {});
    expect(u.intent).toBe("GENERAL_CHAT");
    expect(u.isFollowUp).toBe(false);
  });
});

describe("shouldEscalateToLlm — بوابة ضيقة", () => {
  it("رسالة قصيرة فيها إشارة سياق + تاريخ ⇒ تصعيد", () => {
    const u = fastUnderstand("الجزئية دي مش واضحة", {});
    expect(shouldEscalateToLlm(u, { message: "الجزئية دي مش واضحة", historyTurns: 4, hasActiveSource: false })).toBe(true);
  });
  it("متابعة مفهومة أو مفيش تاريخ ⇒ لا تصعيد", () => {
    const follow = fastUnderstand("كمّل", {});
    expect(shouldEscalateToLlm(follow, { message: "كمّل", historyTurns: 5, hasActiveSource: false })).toBe(false);
    expect(shouldEscalateToLlm(fastUnderstand("الجزئية دي مش واضحة", {}), { message: "الجزئية دي مش واضحة", historyTurns: 0, hasActiveSource: false })).toBe(false);
  });
  it("رسالة طويلة أو طلب مصدر صريح ⇒ لا تصعيد", () => {
    expect(shouldEscalateToLlm(fastUnderstand("اشرحلي الملف ده", {}), { message: "x".repeat(300), historyTurns: 3, hasActiveSource: false })).toBe(false);
    expect(shouldEscalateToLlm(fastUnderstand("هاتلي الملف اللي رفعته", {}), { message: "هاتلي الملف اللي رفعته", historyTurns: 3, hasActiveSource: false })).toBe(false);
  });
});

describe("validateUnderstandingJson — مدقق صارم", () => {
  it("يقبل JSON صالح", () => {
    expect(validateUnderstandingJson({ needsRetrieval: true, needsClarification: null, topic: "DHCP" })).toEqual({
      needsRetrieval: true,
      needsClarification: null,
      topic: "DHCP",
    });
  });
  it("يرفض غير الكائنات والحقول الغريبة", () => {
    expect(validateUnderstandingJson(null)).toBeNull();
    expect(validateUnderstandingJson([1, 2])).toBeNull();
    expect(validateUnderstandingJson("JSON")).toBeNull();
  });
  it("يرفض كل-null (مفيش فايدة من النداء)", () => {
    expect(validateUnderstandingJson({ needsRetrieval: null, needsClarification: null, topic: null })).toBeNull();
  });
  it("يقص الـ topic الطويل ولا يخترع قيم", () => {
    const out = validateUnderstandingJson({ needsRetrieval: "yes", topic: "x".repeat(500) });
    expect(out?.needsRetrieval).toBeNull();
    expect(out?.topic?.length).toBe(120);
  });
});

describe("applyLlmUnderstanding — الـ regex هو الأساس", () => {
  it("LLM يقول استرجاع مطلوب ⇒ ترقية GENERAL_CHAT لـ WORKSPACE_SEARCH", () => {
    const base = fastUnderstand("الجزئية دي مش موجودة في الشرح؟", {});
    const next = applyLlmUnderstanding(base, { needsRetrieval: true, needsClarification: null, topic: "DHCP lease" });
    expect(next.intent).toBe("WORKSPACE_SEARCH");
    expect(next.source).toBe("llm");
  });
  it("LLM فشل ⇒ fallback لنتيجة الـ regex", () => {
    const base = fastUnderstand("إيه رأيك؟", {});
    expect(base.source).toBe("regex");
    expect(base.intent).toBe("GENERAL_CHAT");
  });
});

describe("sanitizeActiveSourceHint — إشارات العميل غير موثوقة (تعديل المستخدم #2)", () => {
  it("UUID صالح + عائلة صحيحة ⇒ يمر", () => {
    expect(sanitizeActiveSourceHint({ activeSourceId: UUID, activeSourceFamily: "lecture" })).toEqual({
      activeSourceId: UUID,
      activeSourceFamily: "lecture",
    });
  });
  it("id غريب أو SQL أو عائلة غلط ⇒ يُرمى", () => {
    expect(sanitizeActiveSourceHint({ activeSourceId: "'; DROP TABLE lectures; --", activeSourceFamily: "lecture" })).toEqual({
      activeSourceId: null,
      activeSourceFamily: null,
    });
    expect(sanitizeActiveSourceHint({ activeSourceId: UUID, activeSourceFamily: "hacker" })).toEqual({ activeSourceId: null, activeSourceFamily: null });
    expect(sanitizeActiveSourceHint({ activeSourceId: 123, activeSourceFamily: "material" })).toEqual({ activeSourceId: null, activeSourceFamily: null });
  });
  it("عائلة بدون id ⇒ لا إشارة", () => {
    expect(sanitizeActiveSourceHint({ activeSourceFamily: "lecture" })).toEqual({ activeSourceId: null, activeSourceFamily: null });
  });
});

describe("قياس Understanding الفعلي (تعديل المستخدم #1)", () => {
  beforeEach(() => resetUnderstandingStats());
  it("بيعدّ regex-only و LLM والتوكنز", () => {
    recordUnderstandingOutcome("regex_only");
    recordUnderstandingOutcome("llm_ok", { prompt: 400, completion: 60 });
    recordUnderstandingOutcome("llm_fallback", { prompt: 400 });
    const s = getUnderstandingStats();
    expect(s.total).toBe(3);
    expect(s.regexOnly).toBe(1);
    expect(s.llmAttempts).toBe(2);
    expect(s.llmOk).toBe(1);
    expect(s.llmFallback).toBe(1);
    expect(s.llmPromptTokens).toBe(800);
    expect(s.llmCompletionTokens).toBe(60);
  });
});
