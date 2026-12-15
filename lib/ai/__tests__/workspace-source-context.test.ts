import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildWorkspaceSourceContext } from "../workspace-source-context";
import { LECTURE_CONTEXT_MAX_CHARS } from "../lecture-chat-context";

type MockRow = Record<string, unknown>;

/**
 * نفس thenable mock بتاع workspace-source-resolver-mock — بيلبي نداءات
 * resolveWorkspaceSource + validateSourceOwnership + قراية transcript.
 */
function makeSupabase(tables: Record<string, MockRow[]>): SupabaseClient {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const chain = {
        select() { return chain; },
        eq(col: string, val: unknown) {
          rows = rows.filter((r) => r[col] === val);
          return chain;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          const asc = opts?.ascending !== false;
          rows.sort((a, b) => {
            const av = a[col];
            const bv = b[col];
            const cmp =
              typeof av === "number" && typeof bv === "number"
                ? av < bv ? -1 : av > bv ? 1 : 0
                : String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
            return asc ? cmp : -cmp;
          });
          return chain;
        },
        maybeSingle() {
          return Promise.resolve({ data: rows[0] ?? null, error: null });
        },
        then(resolve: (v: { data: MockRow[]; error: null }) => unknown) {
          return resolve({ data: rows, error: null });
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

const USER = "user-1";
/** محاضرة 20 ألف حرف — أطول من السقف القديم (8k) وأقصر من الجديد (48k). */
const LONG_TEXT = "شرح المعادلة التربيعية خطوة بخطوة بالتفصيل. ".repeat(450);

describe("buildWorkspaceSourceContext — سقف سياق المحاضرات في الشات الموحد", () => {
  it("محاضرة 20k حرف ⇒ السياق كامل (مش مقصوص عند 8k)", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: USER, title: "جبر", status: "completed", transcript_text: LONG_TEXT, created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await buildWorkspaceSourceContext({
      supabase,
      userId: USER,
      message: "اشرحلي المحاضرة",
      lectureId: "l1",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      // كان هيطلع 8000 بالظبط (السقف القديم) — دلوقتي النص كله لأنه < 48k.
      expect(res.context.length).toBe(LONG_TEXT.trim().length);
      expect(res.context.length).toBeGreaterThan(8000);
    }
  });

  it("محاضرة أطول من 48k ⇒ استرجاع ذكي بالكلمات المفتاحية بسقف 48k", async () => {
    const big = "الفصل الأول: المقادير الجبرية. ".repeat(100) + "موضوع نادر اسمه التكامل العددي بالتفصيل. ".repeat(1200);
    const supabase = makeSupabase({
      lectures: [
        { id: "l2", user_id: USER, title: "رياضة", status: "completed", transcript_text: big, created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await buildWorkspaceSourceContext({
      supabase,
      userId: USER,
      message: "اشرحلي التكامل العددي",
      lectureId: "l2",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.context.length).toBeLessThanOrEqual(LECTURE_CONTEXT_MAX_CHARS + 2000);
      // الاسترجاع بالكلمات المفتاحية جاب المقطع المرتبط بالسؤال فعلاً.
      expect(res.context).toContain("التكامل العددي");
    }
  });
});
