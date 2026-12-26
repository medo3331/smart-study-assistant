/**
 * 🎯 اختبارات رحلة الاستعداد للامتحان (Phase 1 — Exam Preparation)
 *
 * يثبت:
 *   1) تحقق المدخلات الصارم (400 لا تخمين) — مادة/تاريخ/درجة مستهدفة/مصادر.
 *   2) شكل الأيام = عقد `planShape` (آخر يوم اختبار، ما قبله مراجعة).
 *   3) تعديلات الطالب تعدّل العنوان/الوصف فقط — الأدوار والأرقام لا تُقبل.
 *   4) دورة الحالة proposed → active (idempotent) — المقترح لا يتفعّل إلا باعتماد.
 *   5) الحفظ يكتب status='proposed' وينظّف عند فشل الأيام (بلا خطة يتيمة).
 *
 * المرجع: MAGICLY_ASSESSMENT_AUDIT_REPORT.md §3 (توسيع exam_plans لا استبداله).
 */

import { describe, it, expect, vi } from "vitest";

import {
  MAX_SOURCE_REFS,
  applyDayEdits,
  approvePrepPlan,
  canTransition,
  discardPrepPlan,
  distributeSourceRefs,
  fallbackPrepDescription,
  fallbackPrepTitle,
  fetchProposedPrep,
  normalizeExamPrepInput,
  savePrepProposal,
  shapePrepDays,
  type PrepDraftDay,
  type PrepPlanRow,
} from "../exam-prep";

const TODAY = "2026-06-01";

/* ═══════════════════ ١) تحقق المدخلات ═══════════════════ */

describe("normalizeExamPrepInput — تحقق صارم", () => {
  const valid = {
    subject: "الرياضيات",
    exam_date: "2026-06-08",
    target_grade: "95%",
  };

  it("يقبل مدخلات كاملة ويحسب عدد الأيام (شامل يوم الامتحان)", () => {
    const result = normalizeExamPrepInput(valid, TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.daysCount).toBe(8);
      expect(result.value.lectureIds).toEqual([]);
      expect(result.value.includeDiagnostic).toBe(false);
    }
  });

  it("بيرفض الجسم الفاضي/غير الصالح", () => {
    expect(normalizeExamPrepInput(null, TODAY).ok).toBe(false);
    expect(normalizePrepError("نص", TODAY)).toBe("البيانات المبعوتة غير صالحة.");
  });

  it("بيرفض مادة فاضية ودرجة مستهدفة فاضية", () => {
    expect(normalizePrepError({ ...valid, subject: "  " }, TODAY)).toContain("المادة");
    expect(normalizePrepError({ ...valid, target_grade: "" }, TODAY)).toContain("الدرجة");
  });

  it("بيرفض تاريخ بصيغة غلط أو فات أو أبعد من أفق ٣٠ يوم", () => {
    expect(normalizePrepError({ ...valid, exam_date: "08/06/2026" }, TODAY)).toContain("YYYY-MM-DD");
    expect(normalizePrepError({ ...valid, exam_date: "2026-05-30" }, TODAY)).toContain("فات");
    expect(normalizePrepError({ ...valid, exam_date: "2026-07-15" }, TODAY)).toContain("30");
  });

  it("بيقصّ النصوص الطويلة بدل الرفض (مادة/مستهدفة/مواضيع)", () => {
    const result = normalizeExamPrepInput(
      { ...valid, subject: "م".repeat(200), target_grade: "د".repeat(50), topics: "ت".repeat(2000) },
      TODAY
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.subject.length).toBeLessThanOrEqual(120);
      expect(result.value.targetGrade.length).toBeLessThanOrEqual(30);
      expect(result.value.topics.length).toBeLessThanOrEqual(1500);
    }
  });

  it("بيرفض معرّفات مصادر غير UUID أو فوق السقف أو مكررة", () => {
    const good = "123e4567-e89b-12d3-a456-426614174000";
    expect(normalizePrepError({ ...valid, lecture_ids: ["مش-uuid"] }, TODAY)).toContain("المحاضرات");
    // ١١ معرّفاً **مختلفاً** — السقف ١٠.
    const tooMany = Array.from({ length: MAX_SOURCE_REFS + 1 }, (_, i) =>
      `123e4567-e89b-12d3-a456-4266141740${i.toString().padStart(2, "0")}`
    );
    expect(normalizePrepError({ ...valid, document_ids: tooMany }, TODAY)).toContain("المستندات");
    const result = normalizeExamPrepInput({ ...valid, lecture_ids: [good, good] }, TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.lectureIds).toHaveLength(1); // التكرار يُسقط بصمت
  });

  it("include_diagnostic بيتقرأ boolean فقط", () => {
    const on = normalizeExamPrepInput({ ...valid, include_diagnostic: true }, TODAY);
    expect(on.ok && on.value.includeDiagnostic).toBe(true);
    const off = normalizeExamPrepInput({ ...valid, include_diagnostic: "نعم" }, TODAY);
    expect(off.ok && off.value.includeDiagnostic).toBe(false);
  });
});

function normalizePrepError(body: unknown, today: string): string {
  const result = normalizeExamPrepInput(body, today);
  return result.ok ? "" : result.error;
}

/* ═══════════════════ ٢) شكل الأيام ═══════════════════ */

describe("shapePrepDays — عقد الخطة (نفس planShape)", () => {
  it("آخر يوم اختبار شامل واليوم اللي قبله مراجعة", () => {
    const days = shapePrepDays(5, "الرياضيات");
    expect(days).toHaveLength(5);
    expect(days[4].kind).toBe("quiz");
    expect(days[3].kind).toBe("review");
    expect(days.map((d) => d.dayNumber)).toEqual([1, 2, 3, 4, 5]);
  });

  it("يوم واحد ⇒ اختبار شامل فقط (أقصر خطة صادقة)", () => {
    const days = shapePrepDays(1, "الرياضيات");
    expect(days).toHaveLength(1);
    expect(days[0].kind).toBe("quiz");
  });

  it("العناوين الاحتياطية كاملة دايماً (لو الموديل سقط)", () => {
    expect(fallbackPrepTitle("quiz", 3)).toBe("اختبار شامل");
    expect(fallbackPrepDescription("content", "فيزياء")).toContain("فيزياء");
  });
});

/* ═══════════════════ ٣) تعديلات الطالب ═══════════════════ */

describe("applyDayEdits — العنوان/الوصف فقط", () => {
  const days: PrepDraftDay[] = [
    { dayNumber: 1, kind: "content", title: "النهايات", description: "دراسة النهايات" },
    { dayNumber: 2, kind: "review", title: "مراجعة", description: "تثبيت" },
    { dayNumber: 3, kind: "quiz", title: "اختبار", description: "شامل" },
  ];

  it("بيعدّل العنوان ويحافظ على kind ورقم اليوم", () => {
    const result = applyDayEdits(days, [{ day_number: 1, title: "النهايات والاتصال" }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0].title).toBe("النهايات والاتصال");
      expect(result.value[0].kind).toBe("content");
      expect(result.value.map((d) => d.kind)).toEqual(["content", "review", "quiz"]);
    }
  });

  it("بيرفض تعديلاً ليوم غير موجود أو فارغاً", () => {
    expect(applyDayEdits(days, [{ day_number: 9, title: "x" }]).ok).toBe(false);
    expect(applyDayEdits(days, [{ day_number: 1 }]).ok).toBe(false);
    expect(applyDayEdits(days, "مش قائمة").ok).toBe(false);
  });

  it("لا تعديلات ⇒ نفس الأيام (مسار الاعتماد المباشر)", () => {
    const result = applyDayEdits(days, null);
    expect(result.ok && result.value).toEqual(days);
  });
});

/* ═══════════════════ ٤) دورة الحالة ═══════════════════ */

describe("canTransition — دورة الحالة", () => {
  it("proposed → active مسموح، والعكس والقفز مرفوض", () => {
    expect(canTransition("proposed", "active")).toBe(true);
    expect(canTransition("active", "proposed")).toBe(false);
    expect(canTransition("archived", "active")).toBe(false);
  });

  it("idempotent: نفس الحالة مسموح دايماً", () => {
    expect(canTransition("active", "active")).toBe(true);
    expect(canTransition("proposed", "proposed")).toBe(true);
  });

  it("الأرشفة مسموحة من أي حالة", () => {
    expect(canTransition("proposed", "archived")).toBe(true);
    expect(canTransition("active", "archived")).toBe(true);
  });
});

/* ═══════════════════ ٥) الحفظ والاعتماد — stub عميل Supabase ═══════════════════ */

/** عميل Supabase مصغّر بالسلاسل المطلوبة فقط — يسجّل الاستدعاءات. */
function makeSb() {
  const calls: Array<{ table: string; op: string; payload?: unknown }> = [];
  const tables: Record<string, Array<Record<string, unknown>>> = { exam_plans: [], exam_plan_days: [] };
  let nextId = 1;

  function builder(table: string) {
    const state: {
      op: string;
      payload?: unknown;
      filters: Array<[string, string, unknown]>;
      single: boolean;
    } = { op: "select", filters: [], single: false };

    const api = {
      insert(payload: unknown) {
        state.op = "insert";
        state.payload = payload;
        calls.push({ table, op: "insert", payload });
        return api;
      },
      update(payload: unknown) {
        state.op = "update";
        state.payload = payload;
        calls.push({ table, op: "update", payload });
        return api;
      },
      delete() {
        state.op = "delete";
        calls.push({ table, op: "delete" });
        return api;
      },
      select(_cols?: string) {
        return api;
      },
      eq(col: string, value: unknown) {
        state.filters.push([col, "eq", value]);
        return api;
      },
      neq(col: string, value: unknown) {
        state.filters.push([col, "neq", value]);
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      maybeSingle: async () => singleResult(),
      single: async () => {
        state.single = true;
        return singleResult();
      },
      then: undefined as never,
    };

    function matches(row: Record<string, unknown>): boolean {
      return state.filters.every(([col, op, value]) =>
        op === "eq" ? row[col] === value : row[col] !== value
      );
    }

    async function singleResult(): Promise<{ data: unknown; error: null }> {
      if (state.op === "insert") {
        const rows = (Array.isArray(state.payload) ? state.payload : [state.payload]) as Array<
          Record<string, unknown>
        >;
        const inserted = rows.map((row) => ({
          id: `row-${nextId++}`,
          created_at: "2026-06-01T00:00:00Z",
          ...row,
        }));
        tables[table].push(...inserted);
        return { data: state.single ? inserted[0] : inserted, error: null };
      }
      if (state.op === "update") {
        for (const row of tables[table]) {
          if (matches(row)) Object.assign(row, state.payload as Record<string, unknown>);
        }
        const updated = tables[table].filter((row) => matches(row));
        return { data: state.single ? updated[0] : updated, error: null };
      }
      if (state.op === "delete") {
        tables[table] = tables[table].filter((row) => !matches(row));
        return { data: null, error: null };
      }
      const found = tables[table].filter((row) => matches(row));
      return { data: state.single ? found[0] : found, error: null };
    }

    // دعم await المباشر (PostgREST style): supabase.from(..).select() awaits
    (api as unknown as { then: unknown }).then = (
      resolve: (value: { data: unknown; error: null }) => void
    ) => {
      void singleResult().then(resolve);
    };

    return api;
  }

  return {
    calls,
    tables,
    from(table: string) {
      calls.push({ table, op: "from" });
      if (!tables[table]) tables[table] = [];
      return builder(table);
    },
  };
}

describe("savePrepProposal — المقترح يُحفظ proposed ويُنظّف عند الفشل", () => {
  const input = {
    subject: "الرياضيات",
    examDate: "2026-06-08",
    targetGrade: "95%",
    topics: "النهايات",
    lectureIds: ["123e4567-e89b-12d3-a456-426614174000"],
    documentIds: [],
    includeDiagnostic: true,
  };

  it("بيكتب status='proposed' + target_grade + journey، وأيام study_date متتالية", async () => {
    const sb = makeSb();
    const days = shapePrepDays(3, "الرياضيات");
    const result = await savePrepProposal(sb as never, "user-1", input, days);
    expect(result.error).toBeNull();

    const plan = sb.tables.exam_plans[0] as Record<string, unknown>;
    expect(plan.status).toBe("proposed");
    expect(plan.target_grade).toBe("95%");
    expect((plan.journey as Record<string, unknown>).include_diagnostic).toBe(true);
    expect((plan.journey as Record<string, unknown>).created_via).toBe("exam-prep");
    expect(sb.tables.exam_plan_days).toHaveLength(3);
  });

  it("فشل حفظ الأيام ⇒ مسح الخطة (مافيش خطة يتيمة)", async () => {
    const sb = makeSb();
    // نجعل إدراج الأيام يفشل: نكسر قيد kind (محاكاة خطأ قاعدة).
    const originalFrom = sb.from.bind(sb);
    (sb as { from: unknown }).from = (table: string) => {
      const api = originalFrom(table) as unknown as {
        insert: (payload: unknown) => unknown;
      };
      if (table === "exam_plan_days") {
        const origInsert = api.insert.bind(api);
        api.insert = () => {
          throw new Error("days insert failed");
        };
      }
      return api;
    };
    const result = await savePrepProposal(sb as never, "user-1", input, shapePrepDays(2, "الرياضيات"));
    expect(result.data).toBeNull();
    // الخطة اتمسحت — مافيش صفوف متيمة.
    expect(sb.tables.exam_plans).toHaveLength(0);
  });
});

describe("approvePrepPlan — الاعتماد هو التفعيل الوحيد", () => {
  function proposedPlan(days: PrepDraftDay[]): PrepPlanRow {
    return {
      id: "plan-1",
      user_id: "user-1",
      subject: "الرياضيات",
      exam_date: "2026-06-08",
      source_text: null,
      status: "proposed",
      target_grade: "95%",
      journey: {},
      created_at: "2026-06-01T00:00:00Z",
      exam_plan_days: days.map((day, i) => ({
        id: `day-${i + 1}`,
        day_number: day.dayNumber,
        study_date: `2026-06-0${i + 1}`,
        kind: day.kind,
        title: day.title,
        description: day.description,
        is_done: false,
      })),
    };
  }

  it("بيعدّل العناوين المطلوبة فقط ويحوّل الحالة active", async () => {
    const sb = makeSb();
    // صف الخطة في القاعدة (كما يراه الـstub) — بلا أيام؛ تعديلات الأيام
    // تُتحقق من نداءات update لا من إعادة القراءة.
    sb.tables.exam_plans.push({ id: "plan-1", user_id: "user-1", status: "proposed" });
    const plan = proposedPlan(shapePrepDays(3, "الرياضيات"));
    const result = await approvePrepPlan(sb as never, "user-1", plan, [
      { day_number: 1, title: "بداية النهايات" },
    ]);
    expect(result.error).toBeNull();
    expect(result.data?.status).toBe("active");

    // تعديل اليوم 1 فقط — اليوم 3 (اختبار) لم يُلمس.
    const dayUpdates = sb.calls.filter(
      (c) => c.table === "exam_plan_days" && c.op === "update"
    ) as Array<{ payload: Record<string, unknown> }>;
    expect(dayUpdates).toHaveLength(1);
    expect(dayUpdates[0].payload.title).toBe("بداية النهايات");
    // الدور مااتغيرش — عقد planShape.
    expect(plan.exam_plan_days?.find((d) => d.day_number === 3)?.kind).toBe("quiz");
  });

  it("idempotent: خطة active بترجع كما هي بلا كتابة", async () => {
    const sb = makeSb();
    const plan = { ...proposedPlan(shapePrepDays(2, "س")), status: "active" as const };
    const result = await approvePrepPlan(sb as never, "user-1", plan, null);
    expect(result.error).toBeNull();
    expect(result.data?.status).toBe("active");
    expect(sb.calls.filter((c) => c.op === "update")).toHaveLength(0);
  });

  it("خطة مؤرشفة ⇒ رفض (مش في حالة تسمح بالاعتماد)", async () => {
    const sb = makeSb();
    const plan = { ...proposedPlan(shapePrepDays(2, "س")), status: "archived" as const };
    const result = await approvePrepPlan(sb as never, "user-1", plan, null);
    expect(result.data).toBeNull();
    expect(result.error).toContain("مش في حالة");
  });
});

describe("fetchProposedPrep + discardPrepPlan", () => {
  it("الاستئناف بيجيب مقترحاً فقط — لا يلمس الخطط النشطة", async () => {
    const sb = makeSb();
    sb.tables.exam_plans.push(
      { id: "p1", user_id: "user-1", status: "proposed", created_at: "2026-05-01T00:00:00Z" },
      { id: "p2", user_id: "user-1", status: "proposed", created_at: "2026-05-02T00:00:00Z" },
      { id: "p3", user_id: "user-1", status: "active", created_at: "2026-05-03T00:00:00Z" }
    );
    const result = await fetchProposedPrep(sb as never, "user-1");
    expect(result.error).toBeNull();
    // الفلتر status='proposed' هو العقد — الترتيب/الحد مسؤولية القاعدة،
    // والـstub يرجّع أول مطابق فنؤكد أنه من المقترحات لا النشطة.
    const id = (result.data as PrepPlanRow | null)?.id ?? "";
    expect(["p1", "p2"]).toContain(id);
  });

  it("الإلغاء بيحذف المقترح فقط — الخطة النشطة مايتمسش", async () => {
    const sb = makeSb();
    sb.tables.exam_plans.push(
      { id: "p1", user_id: "user-1", status: "proposed" },
      { id: "p2", user_id: "user-1", status: "active" }
    );
    await discardPrepPlan(sb as never, "user-1", "p1");
    expect(sb.tables.exam_plans.map((p) => p.id)).toEqual(["p2"]);
  });
});

/* ═══════════════════ ٦) توزيع المصادر على الأيام (db/172) ═══════════════════ */

describe("distributeSourceRefs — توزيع المحاضرات على أيام content", () => {
  const shape = (n: number): PrepDraftDay[] =>
    shapePrepDays(n, "فيزياء").map((d) => ({
      dayNumber: d.dayNumber,
      kind: d.kind,
      title: d.title,
      description: d.description,
    }));

  it("توزيع متساوٍ تقريباً بالترتيب — 6 محاضرات على 3 أيام content", () => {
    const days = shape(5); // آخر يوم quiz واللي قبله review ⇒ 3 أيام content
    const lectures = ["L1", "L2", "L3", "L4", "L5", "L6"];
    const refs = distributeSourceRefs(days, lectures, []);
    const contentRefs = refs.filter((_, i) => days[i].kind === "content");
    // كل يوم content بياخد محاضرتين بالظبط (6/3)
    expect(contentRefs.map((r) => r.lectureIds)).toEqual([
      ["L1", "L2"],
      ["L3", "L4"],
      ["L5", "L6"],
    ]);
    // أيام المراجعة والاختبار بلا محاضرات
    refs.forEach((r, i) => {
      if (days[i].kind !== "content") expect(r.lectureIds).toEqual([]);
    });
  });

  it("توزيع غير قابل للقسمة — 5 محاضرات على 3 أيام (2/2/1) والترتيب محفوظ", () => {
    const days = shape(5);
    const refs = distributeSourceRefs(days, ["L1", "L2", "L3", "L4", "L5"], []);
    const counts = refs.map((r) => r.lectureIds.length);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(5);
    expect(Math.max(...counts) - Math.min(...counts.filter((c) => c > 0))).toBeLessThanOrEqual(1);
    // الترتيب العام محفوظ
    const ordered = refs.flatMap((r) => r.lectureIds);
    expect(ordered).toEqual(["L1", "L2", "L3", "L4", "L5"]);
  });

  it("مفيش أيام content (خطة يوم واحد = quiz فقط) ⇒ الكل على أول يوم", () => {
    const days = shape(1);
    const refs = distributeSourceRefs(days, ["L1", "L2"], ["D1"]);
    expect(refs[0].lectureIds).toEqual(["L1", "L2"]);
    expect(refs[0].documentIds).toEqual(["D1"]);
  });

  it("مفيش مصادر ⇒ كل الأيام فارغة (الكارت يخفي القسم)", () => {
    const days = shape(5);
    const refs = distributeSourceRefs(days, [], []);
    expect(refs.every((r) => r.lectureIds.length === 0 && r.documentIds.length === 0)).toBe(true);
  });

  it("بساعات مذاكرة محدودة — السعة اليومية بتتقيد (١ ساعة = محاضرتين)", () => {
    const days = shape(6); // ٤ أيام content + review + quiz
    const refs = distributeSourceRefs(days, ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8"], [], 1);
    // السعة = ٢ في اليوم ⇒ ٨ مصادر على ٤ أيام content بالظبط من غير تقسيم
    const contentRefs = refs.filter((_, i) => days[i].kind === "content");
    expect(contentRefs.map((r) => r.lectureIds.length)).toEqual([2, 2, 2, 2]);
  });

  it("بساعات محدودة والمحاضرات أكتر من السعة ⇒ التقسيم على يومين", () => {
    const days = shape(4); // يومين content — سعتهم ٢×٢ = ٤ و٦ محاضرات فاضلة
    const refs = distributeSourceRefs(days, ["L1", "L2", "L3", "L4", "L5", "L6"], [], 1);
    // كل مصدر اترفع مرة على الأقل، والزايد اتقسم على يومين
    const all = refs.flatMap((r) => r.lectureIds);
    for (const id of ["L1", "L2", "L3", "L4", "L5", "L6"]) {
      expect(all).toContain(id);
    }
    expect(all.length).toBeGreaterThan(6); // في تقسيم على يومين
  });

  it("نفس المدخلات ⇒ نفس النتيجة دايماً (deterministic)", () => {
    const days = shape(7);
    const a = distributeSourceRefs(days, ["L1", "L2", "L3", "L4"], ["D1", "D2"]);
    const b = distributeSourceRefs(days, ["L1", "L2", "L3", "L4"], ["D1", "D2"]);
    expect(a).toEqual(b);
  });
});
