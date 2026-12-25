// lib/lab/__tests__/lab-open-port.test.ts
//
// Phase 10 — منفذ مختبر الكود في agentContext (unified-ai route):
//   1. مسجّل ⇒ artifact حقيقي بتمرين موجود (بمعرّف صريح أو بالبحث بالموضوع).
//   2. تمرين غير موجود ⇒ خطأ لطيف (لا يكسر الرد).
//   3. زائر ⇒ بلا port ⇒ خطأ runLabOpen اللطيف EXECUTION_NOT_CONFIGURED
//      (وظيفيًا في lib/agent/__tests__/lab-action.test.ts — هنا عقد المصدر
//      أن الـ route يموّر الـ port للمسجّل حصرًا).
//   4. لا تسريب: test cases/hints لا تدخل الـ artifact أصلًا.
// المزود mock حصرًا — لا نداءات حقيقية ولا قاعدة.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { openLabExercise, type LabExerciseRow } from "../exercises";

/* -------------------------------------------------------------------------- */
/* عميل Supabase وهمي — سلسلة from/select/eq/ilike/order/limit فقط             */
/* -------------------------------------------------------------------------- */

function makeDb(rows: LabExerciseRow[]) {
  const state: { eq?: [string, unknown]; ilike?: [string, string] } = {};
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq(col: string, val: unknown) {
      state.eq = [col, val];
      return builder;
    },
    ilike(col: string, val: string) {
      state.ilike = [col, val];
      return builder;
    },
    maybeSingle: async () => {
      const eq = state.eq;
      return { data: eq ? rows.find((r) => (r as unknown as Record<string, unknown>)[eq[0]] === eq[1]) ?? null : null, error: null };
    },
    then: (onFulfilled?: (v: { data: LabExerciseRow[]; error: null }) => unknown, onRejected?: (e: unknown) => unknown) =>
      // نفس ترتيب الاستعلام الحقيقي: difficulty تصاعديًا (الأسهل أولًا).
      Promise.resolve({ data: [...rows].sort((a, b) => (a.difficulty ?? 0) - (b.difficulty ?? 0)), error: null as null }).then(onFulfilled, onRejected),
  };
  return {
    from: (table: string) => {
      if (table !== "lab_exercises") throw new Error(`unexpected table: ${table}`);
      return builder;
    },
  };
}

const ROW: LabExerciseRow = {
  id: "11111111-1111-1111-1111-111111111111",
  domain_id: "programming",
  topic_name: "حلقات التكرار",
  difficulty: 1,
  language: "python",
  title: "تمرين حلقة for",
  brief: "اطبع الأعداد من 1 إلى 5.",
  starter_code: "for i in range(1, 6):",
  test_cases: [{ name: "t1", expectedStdout: "12345" }],
  hints: ["استخدم range."],
  source: "seed",
  version: 1,
};

/* -------------------------------------------------------------------------- */
/* مسجّل — artifact حقيقي                                                      */
/* -------------------------------------------------------------------------- */

describe("openLabExercise — مسجّل (Phase 10)", () => {
  it("exerciseId صريح موجود ⇒ artifact حقيقي بحقول العرض وبلا خطأ", async () => {
    const db = makeDb([ROW]);
    const artifact = await openLabExercise(db as never, { exerciseId: ROW.id, language: "python" });
    expect(artifact).toMatchObject({
      kind: "lab_open",
      title: "تمرين حلقة for",
      exerciseId: ROW.id,
      topic: "حلقات التكرار",
      language: "python",
      starterCode: "for i in range(1, 6):",
    });
    expect(artifact.error).toBeUndefined();
  });

  it("بلا معرّف ⇒ بحث بالموضوع — أول تمرين مطابق (الأسهل أولًا)", async () => {
    const harder: LabExerciseRow = { ...ROW, id: "22222222-2222-2222-2222-222222222222", difficulty: 3 };
    const db = makeDb([harder, ROW]);
    const artifact = await openLabExercise(db as never, { topic: "حلقات", language: "python" });
    expect(artifact.kind).toBe("lab_open");
    expect(artifact.error).toBeUndefined();
    expect(artifact.exerciseId).toBe(ROW.id); // difficulty 1 قبل 3 (ترتيب listLabExercises)
    expect(artifact.title).toBe("تمرين حلقة for");
  });

  it("لا تسريب — test cases/التلميحات لا تظهر في الـ artifact إطلاقًا", async () => {
    const db = makeDb([ROW]);
    const artifact = await openLabExercise(db as never, { exerciseId: ROW.id });
    const json = JSON.stringify(artifact);
    expect(json).not.toContain("expectedStdout");
    expect(json).not.toContain("test_cases");
    expect(json).not.toContain("استخدم range");
  });

  /* ------------------------------------------------------------------------ */
  /* تمرين غير موجود — خطأ لطيف                                                */
  /* ------------------------------------------------------------------------ */

  it("تمرين غير موجود (بلا موضوع يبحث به) ⇒ خطأ لطيف لا يرمي", async () => {
    const db = makeDb([]);
    const artifact = await openLabExercise(db as never, { exerciseId: "33333333-3333-3333-3333-333333333333" });
    expect(artifact.kind).toBe("lab_open");
    expect(artifact.error).toBeTruthy();
    expect(artifact.error).toContain("مش موجود");
  });

  it("لا تمرين مطابق بالموضوع ⇒ خطأ لطيف", async () => {
    const db = makeDb([]);
    const artifact = await openLabExercise(db as never, { topic: "شبكات" });
    expect(artifact.kind).toBe("lab_open");
    expect(artifact.error).toBeTruthy();
  });

  it("معرّف غير UUID (نمط الموديل «loops-01») يتراجع للبحث بالموضوع، وإلا خطأ لطيف", async () => {
    const noRows = makeDb([]);
    const missed = await openLabExercise(noRows as never, { exerciseId: "loops-01" });
    expect(missed.error).toBeTruthy();
    const db = makeDb([ROW]);
    const found = await openLabExercise(db as never, { exerciseId: "loops-01", topic: "حلقات" });
    expect(found.error).toBeUndefined();
    expect(found.exerciseId).toBe(ROW.id);
  });
});

/* -------------------------------------------------------------------------- */
/* عقد المصدر — التموير في unified-ai route                                    */
/* -------------------------------------------------------------------------- */

describe("lab port في unified-ai route (عقد مصدر)", () => {
  const route = fs.readFileSync(path.resolve(process.cwd(), "app/api/unified-ai/route.ts"), "utf8");
  const pipelineStart = route.indexOf("const runAgentPipeline");
  const agentContext = route.slice(route.indexOf("const agentContext"), route.indexOf("try {", pipelineStart));

  it("الـ port موالّر داخل agentContext عبر openLabExercise", () => {
    expect(agentContext).toContain("lab:");
    expect(agentContext).toContain("openLabExercise");
  });

  it("الـ port للمسجّل حصرًا — نفس حراسة tasks/credits/memory (بلا is_anonymous)", () => {
    // الشرط نفسه المستخدم لبقية المنافذ — الزائر ⇒ undefined ⇒ خطأ لطيف.
    expect(agentContext).toMatch(/lab:\s*\n?\s*userId && supabase && !isAnonymous/);
  });

  it("لا تنفيذ كود في الـ port — القراءة فقط (openLabExercise بلا execute)", () => {
    const portBlock = agentContext.slice(agentContext.indexOf("lab:"), agentContext.indexOf("aiComplete:"));
    expect(portBlock).not.toContain("execute");
    expect(portBlock).not.toContain("createMockExecutionProvider");
  });
});
