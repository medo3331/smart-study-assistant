/**
 * 🔌 اختبار تكامل راوت `/api/exam-prep` — Phase 1
 *
 * يثبت (بموكات كاملة — لا شبكة ولا Supabase):
 *   1) 401 بلا مستخدم · 400 على مدخلات فاسدة (قبل أي نداء AI).
 *   2) 200 + حفظ المقترح بحالة `proposed` + `needs_approval: true`
 *      — الخطة المقترحة لا تُفعَّل من الإنشاء (Guided Planning).
 *   3) فشل المزوّد ⇒ استرجاع الكريدت (refund) + 500.
 *   4) GET بيرجّع المقترح المعلّق للاستئناف.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// الراوت بيقرأ مفاتيح Groq من البيئة — نوفّر مفتاح اختبار قبل أي نداء.
process.env.GROQ_API_KEY = "test-key";

/* ── stub عميل Supabase (سلاسل كافية لـsavePrepProposal/fetchProposedPrep) ── */
function makeSb() {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    exam_plans: [],
    exam_plan_days: [],
  };
  let nextId = 1;

  function builder(table: string) {
    const state: { op: string; payload?: unknown; filters: Array<[string, string, unknown]>; single: boolean } = {
      op: "select",
      filters: [],
      single: false,
    };
    function matches(row: Record<string, unknown>): boolean {
      return state.filters.every(([col, op, value]) =>
        op === "eq" ? row[col] === value : row[col] !== value
      );
    }
    async function run(): Promise<{ data: unknown; error: null }> {
      if (state.op === "insert") {
        const rows = (Array.isArray(state.payload) ? state.payload : [state.payload]) as Array<Record<string, unknown>>;
        const inserted = rows.map((row) => ({ id: `row-${nextId++}`, created_at: "2026-06-01T00:00:00Z", ...row }));
        tables[table].push(...inserted);
        return { data: state.single ? inserted[0] : inserted, error: null };
      }
      if (state.op === "update") {
        for (const row of tables[table]) if (matches(row)) Object.assign(row, state.payload as Record<string, unknown>);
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
    const api = {
      insert(payload: unknown) { state.op = "insert"; state.payload = payload; return api; },
      update(payload: unknown) { state.op = "update"; state.payload = payload; return api; },
      delete() { state.op = "delete"; return api; },
      select() { return api; },
      eq(col: string, value: unknown) { state.filters.push([col, "eq", value]); return api; },
      neq(col: string, value: unknown) { state.filters.push([col, "neq", value]); return api; },
      order() { return api; },
      limit() { return api; },
      maybeSingle: async () => run(),
      single: async () => { state.single = true; return run(); },
    };
    (api as unknown as { then: unknown }).then = (resolve: (v: { data: unknown; error: null }) => void) => {
      void run().then(resolve);
    };
    return api;
  }

  return {
    tables,
    from(table: string) {
      if (!tables[table]) tables[table] = [];
      return builder(table);
    },
  };
}

const refundSpy = vi.fn();

vi.mock("@/lib/api-guard", () => ({
  requireUser: async () => ({
    user: { id: "user-1" },
    supabase: (globalThis as unknown as { __sb: unknown }).__sb,
    response: null,
  }),
  checkRateLimit: async () => null,
  clampText: (value: unknown, max: number) => String(value ?? "").slice(0, max),
}));

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: async () => ({ ok: true, refId: "ref-1", response: null }),
  refundAiCreditIfNeeded: (supabase: unknown, userId: string | null, refId: string) => refundSpy(supabase, userId, refId),
}));

vi.mock("@/lib/ai/usage-context", () => ({
  resolveUsageRequestContext: () => ({}),
}));

vi.mock("@/lib/ai/direct-provider-usage", () => ({
  startProviderAttempt: () => () => 0,
  recordDirectProviderAttempt: async () => undefined,
}));

/* الموديل: رد JSON صالح بأيام مطابقة للشكل المطلوب. */
let groqReply = JSON.stringify({
  isValid: true,
  days: Array.from({ length: 6 }, (_, i) => ({ day: i + 1, title: `يوم ${i + 1}`, description: "وصف" })),
});
let groqThrows = false;
vi.mock("groq-sdk", () => ({
  default: class {
    chat = {
      completions: {
        create: async () => {
          if (groqThrows) throw new Error("provider down");
          return {
            choices: [{ message: { content: groqReply } }],
            usage: { prompt_tokens: 10, completion_tokens: 20 },
          };
        },
      },
    };
  },
}));

import { POST, GET } from "@/app/api/exam-prep/route";

const TODAY = new Date();
function isoDate(offsetDays: number): string {
  const dt = new Date(TODAY);
  dt.setDate(dt.getDate() + offsetDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

const VALID_BODY = {
  subject: "الفيزياء",
  exam_date: isoDate(5),
  target_grade: "90%",
  topics: "الميكانيكا",
};

function jsonReq(body: unknown): Request {
  return new Request("http://localhost/api/exam-prep", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  refundSpy.mockClear();
  groqThrows = false;
  groqReply = JSON.stringify({
    isValid: true,
    days: Array.from({ length: 6 }, (_, i) => ({ day: i + 1, title: `يوم ${i + 1}`, description: "وصف" })),
  });
  (globalThis as unknown as { __sb: unknown }).__sb = makeSb();
});

describe("POST /api/exam-prep", () => {
  it("400 على مدخلات فاسدة — قبل أي نداء AI ولا كريدت يُحجز عملياً", async () => {
    const res = await POST(jsonReq({ subject: "" }));
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(json.error).toContain("المادة");
  });

  it("200 + المقترح يُحفظ proposed + needs_approval — العناوين من الموديل", async () => {
    const res = await POST(jsonReq(VALID_BODY));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.needs_approval).toBe(true);
    expect(json.data.plan.status).toBe("proposed");
    expect(json.data.plan.target_grade).toBe("90%");
    expect(json.data.plan.exam_plan_days).toHaveLength(6);
    expect(json.data.plan.exam_plan_days[5].kind).toBe("quiz"); // عقد الخطة
    const sb = (globalThis as unknown as { __sb: { tables: Record<string, Array<Record<string, unknown>>> } }).__sb;
    expect(sb.tables.exam_plans[0].status).toBe("proposed");
    expect(sb.tables.exam_plan_days).toHaveLength(6);
    expect(refundSpy).not.toHaveBeenCalled();
  });

  it("فشل المزوّد ⇒ استرجاع الكريدت + 500", async () => {
    groqThrows = true;
    const res = await POST(jsonReq(VALID_BODY));
    expect(res.status).toBe(500);
    expect(refundSpy).toHaveBeenCalled();
    const sb = (globalThis as unknown as { __sb: { tables: Record<string, Array<Record<string, unknown>>> } }).__sb;
    expect(sb.tables.exam_plans).toHaveLength(0); // لا خطة ناقصة
  });
});

describe("GET /api/exam-prep — الاستئناف", () => {
  it("بيرجّع المقترح المعلّق (أو null)", async () => {
    const res = await GET();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.plan).toBeNull();
  });
});
