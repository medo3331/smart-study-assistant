import { describe, it, expect } from "vitest";

import {
  AI_PROVIDER_BY_TASK,
  TASK_MODEL_PREFERENCE,
  capabilitiesForTask,
  preferenceForTask,
  primaryProviderForTask,
} from "../routing";
import type { AiTaskType } from "../types";
import { MODEL_REGISTRY, getModel } from "../models";

/**
 * 🔥 **تخصيص موديل لكل ميزة (Task-Specific Models)**.
 *
 * ⚠️ **اللي بنثبته**: كل مهمة ليها موديلاتها، ومفيش مهمة واحدة بتفرض
 *    «غالبًاReasoning» على كل حاجة.
 *
 *    - `exam_generation` ⇒ **سريع** (مش استدلال) — لأن التوليد نداءات
 *      JSON طويلة متتابعة، والموديل الاستدلالي بيحرق الوقت ⇒ 502/503.
 *    - `explain` ⇒ **قوي/استدلال** (محتاج تفكير).
 *    - `chat` ⇒ **سريع** (المحادثة العادية مش محتاجة تفكير عميق).
 */
describe("خريطة توجيه الموديلات حسب المهمة", () => {
  it("مهمة جديدة موجودة في العقد", () => {
    expect(AI_PROVIDER_BY_TASK.exam_generation).toBeDefined();
    expect(TASK_MODEL_PREFERENCE.exam_generation?.length ?? 0).toBeGreaterThan(0);
  });

  it("توليد الامتحانات: الأساسي **من غير استدلال**", () => {
    const first = getModel(TASK_MODEL_PREFERENCE.exam_generation![0]);
    expect(first.provider).toBe("groq");
    // ⚠️ الموديل الأساسي ما يكونش reasoning ⇒ سرعة + توكنز أقل.
    expect(first.capabilities).not.toContain("reasoning");
    // ⚠️ لازم يدعم إخراج JSON منظّم (المحرك بيتوقع JSON).
    expect(first.capabilities).toContain("structured_output");
  });

  it("توليد الامتحانات: فيه **بديل** بعد الأساسي (fallback لكل موديل)", () => {
    const list = TASK_MODEL_PREFERENCE.exam_generation!;
    expect(list.length).toBeGreaterThanOrEqual(3);
    // ⚠️ كل معرّف في السجل (وإلا الراوتر هيتجاهله في صمت).
    for (const id of list) {
      expect(() => getModel(id)).not.toThrow();
    }
  });

  it("الشرح: القوي (استدلال) هو الأساسي", () => {
    const first = getModel(TASK_MODEL_PREFERENCE.explain![0]);
    expect(first.capabilities).toContain("reasoning");
  });

  it("الدردشة: 120b هو الأساسي (قياس حي 2026-12-23) و20b بديل", () => {
    const list = TASK_MODEL_PREFERENCE.chat!;
    expect(list[0]).toBe("openai/gpt-oss-120b");
    // ⚠️ موديلات التفكير الـ NVIDIA (nemotron) ممنوعة من chat — content فاضي.
    for (const id of list) {
      expect(id).not.toContain("nemotron");
    }
    // ⚠️ Gemini ممنوع في chat بقرار كوتة 2026-12-18.
    expect(list.some((id) => id.startsWith("gemini"))).toBe(false);
  });

  it("كل معرّفات التفضيلات مسجّلة في MODEL_REGISTRY", () => {
    const ids = new Set(MODEL_REGISTRY.map((m) => m.id));
    for (const [task, list] of Object.entries(TASK_MODEL_PREFERENCE)) {
      for (const id of list ?? []) {
        expect(ids.has(id), `${task} → ${id}`).toBe(true);
      }
    }
  });

  it("الموديل الأساسي لكل مهمة مفعّل فعلاً (مش معطّل في السجل)", () => {
    // ⚠️ موديل `enabled: false` = محجوب ⇒ لو كان الأساسي، كل نداءات
    //    المهمة دي هتروح لموديل تاني (أو نتيجة فاضية).
    for (const [task, list] of Object.entries(TASK_MODEL_PREFERENCE)) {
      const primary = getModel(list![0]);
      expect(primary.enabled, `${task} → ${primary.id} must be enabled`).toBe(true);
    }
  });
});

describe("عقد الترتيب المجاني — مفيش موديل معطّل في أي مصفوفة", () => {
  it("مفيش موديل `enabled: false` مرشّح في أي مهمة (المعطّل مكانُه مش في المصفوفات)", () => {
    // ⚠️ الراوتر بيتخطّى المعطّل ديناميكيًا — وجوده هنا = محاولة فاشلة مضمونة
    //    قبل المرشّح التاني. لو موديل اتعطّل، يتشال من المصفوفة في نفس الوقت.
    for (const [task, list] of Object.entries(TASK_MODEL_PREFERENCE)) {
      for (const id of list ?? []) {
        expect(getModel(id).enabled, `${task} → ${id} معطّل في السجل`).toBe(true);
      }
    }
  });

  it("deepseek-v4-flash المعطّل (404 ×2) مش مرشّح في أي مهمة", () => {
    for (const [task, list] of Object.entries(TASK_MODEL_PREFERENCE)) {
      expect(list ?? [], task).not.toContain("deepseek-ai/deepseek-v4-flash-0731");
    }
  });

  it("كل مرشّح بيحقق قدرات مهمته — المصفوفة ما بتعدّيش بوابة القدرات", () => {
    for (const [task, list] of Object.entries(TASK_MODEL_PREFERENCE)) {
      const required = capabilitiesForTask(task as AiTaskType);
      for (const id of list ?? []) {
        const model = getModel(id);
        for (const capability of required) {
          expect(model.capabilities, `${task} → ${id} ناقصه ${capability}`).toContain(capability);
        }
      }
    }
  });

  it("مهام structured_output الضيقة ليها 3 مرشّحين متحقّقين (عمق fallback كافٍ)", () => {
    for (const task of ["quiz", "flashcards", "mind_map", "data_analysis"] as const) {
      const list = TASK_MODEL_PREFERENCE[task]!;
      expect(list.length, `${task}: ${list.length} مرشّحين بس`).toBeGreaterThanOrEqual(3);
    }
  });

  it("nemotron-3-ultra (المتحقّق 2026-11-06) احتياطي في quiz/flashcards/agent/study_plan — مش في chat (قياس 2026-12-23)", () => {
    for (const task of ["quiz", "flashcards", "agent", "study_plan"] as const) {
      expect(TASK_MODEL_PREFERENCE[task], task).toContain("nvidia/nemotron-3-ultra-550b-a55b");
    }
    expect(TASK_MODEL_PREFERENCE.chat ?? []).not.toContain("nvidia/nemotron-3-ultra-550b-a55b");
  });

  it("nemotron-3-super (المؤكد اختفاؤه من الحساب) مش مرشّح ولا مفعّل", () => {
    for (const [task, list] of Object.entries(TASK_MODEL_PREFERENCE)) {
      expect(list ?? [], task).not.toContain("nvidia/nemotron-3-super-120b-a12b");
    }
    expect(getModel("nvidia/nemotron-3-super-120b-a12b").enabled).toBe(false);
  });

  it("embed-1b القديم معطّل والبديل 3.5 مسجّل — ومفيش مصفوفة تفضيل للـ RAG لحين البروب", () => {
    expect(getModel("nvidia/nemotron-3-embed-1b").enabled).toBe(false);
    expect(getModel("nvidia/nemotron-3.5-embed-1b").capabilities).toContain("embeddings");
    expect(TASK_MODEL_PREFERENCE.rag_embeddings).toBeUndefined();
  });

  it("الشرح والخطط بتبدأ بالموديل القوي (استدلال) — الشات بـ120b السريع حسب القياس الحي", () => {
    expect(getModel(TASK_MODEL_PREFERENCE.explain![0]).capabilities).toContain("reasoning");
    expect(getModel(TASK_MODEL_PREFERENCE.study_plan![0]).capabilities).toContain("reasoning");
    expect(TASK_MODEL_PREFERENCE.chat![0]).toBe("openai/gpt-oss-120b");
  });
});

describe("التجاوز البيئي لموديلات/مزوّد التوليد", () => {
  it("من غير متغير ⇒ التفضيل الافتراضي", () => {
    delete process.env.EXAM_GENERATION_MODELS;
    expect(preferenceForTask("exam_generation")).toEqual(
      TASK_MODEL_PREFERENCE.exam_generation
    );
    expect(primaryProviderForTask("exam_generation", false)).toBe("groq");
  });

  it("`EXAM_GENERATION_MODELS` بيسبق الافتراضي (قرار تشغيلي)", () => {
    process.env.EXAM_GENERATION_MODELS = "openai/gpt-oss-120b,nvidia/nemotron-3-super-120b-a12b";
    try {
      expect(preferenceForTask("exam_generation")).toEqual([
        "openai/gpt-oss-120b",
        "nvidia/nemotron-3-super-120b-a12b",
      ]);
    } finally {
      delete process.env.EXAM_GENERATION_MODELS;
    }
  });

  it("`EXAM_GENERATION_PROVIDER` بيغيّر المزوّد الأساسي", () => {
    process.env.EXAM_GENERATION_PROVIDER = "openrouter";
    try {
      expect(primaryProviderForTask("exam_generation", false)).toBe("openrouter");
      // ⚠️ ت等其他 المهام غير متأثرة.
      expect(primaryProviderForTask("chat", false)).toBe("groq");
    } finally {
      delete process.env.EXAM_GENERATION_PROVIDER;
    }
  });

  it("قيمة غلط ما بتغيّرش حاجة", () => {
    process.env.EXAM_GENERATION_PROVIDER = "not-a-provider";
    try {
      expect(primaryProviderForTask("exam_generation", false)).toBe("groq");
    } finally {
      delete process.env.EXAM_GENERATION_PROVIDER;
    }
  });
});
