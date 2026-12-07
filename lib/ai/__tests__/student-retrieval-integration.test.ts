/**
 * 🔎 اختبارات تكامل الاسترجاع المركزي في مسار شات الطالب
 * — lib/ai/student-retrieval.ts (المستهلك: unified-ai عبر نفس الدالة)
 *
 * يثبت سلوكًا فعليًا:
 *   1) الشات بيستخدم المحرك المركزي (knowledge_base) بفلاتر الملكية.
 *   2) استشهاد الصفحة/الوحدة بيفضل موجود في العنوان بعد التكامل.
 *   3) استرجاع فاضي/فاشل ⇒ سلوك fallback القديم محفوظ (fail-open).
 */

import { describe, it, expect } from "vitest";

import { retrieveStudentSnippets, extractQueryTerms } from "../student-retrieval";

type Row = Record<string, unknown>;

/** Supabase mock حقيقي الشكل — يسجّل الاستعلامات ويرجّع صفوفًا محكومة. */
function makeSupabase(opts: {
  materials?: Row[];
  lectures?: Row[];
  kbRows?: Row[];
  kbError?: boolean;
}) {
  const queries: Array<{ table: string; filters: Array<[string, unknown]> }> = [];

  const chain = (table: string, result: { data: unknown; error: unknown }) => {
    const state: { filters: Array<[string, unknown]> } = { filters: [] };
    queries.push({ table, filters: state.filters });
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => {
        state.filters.push([c, v]);
        return b;
      },
      or: () => b,
      limit: () => b,
      order: () => b,
      // thenable — كل استعلام ينتهي بـ await مباشر
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve(result).then(resolve),
    };
    return b;
  };

  const kbResult = opts.kbError
    ? { data: null, error: { message: "boom" } }
    : { data: opts.kbRows ?? [], error: null };

  return {
    queries,
    from: (table: string) => {
      if (table === "materials") return chain(table, { data: opts.materials ?? [], error: null });
      if (table === "lectures") return chain(table, { data: opts.lectures ?? [], error: null });
      if (table === "knowledge_base") return chain(table, kbResult);
      return chain(table, { data: [], error: null });
    },
  } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

const MESSAGE = "اشرحلي اللي اتقال عن TCP في الملفات";

describe("retrieveStudentSnippets — تكامل المحرك المركزي", () => {
  it("يضيف نتائج المحرك المركزي باستشهاد الوحدة (صفحة/شريحة) في العنوان", async () => {
    const supabase = makeSupabase({
      materials: [],
      lectures: [],
      kbRows: [
        {
          id: "kb-1",
          source_id: "doc-1",
          source_name: "شبكات - محاضرة 3.pdf",
          source_page: "7",
          chunk_index: 6,
          subject: "شبكات",
          content: "بروتوكول TCP يوفر اتصالاً موثوقاً بين الأطراف عبر الشبكة مع تحكم في التدفق",
        },
      ],
    });

    const hits = await retrieveStudentSnippets(supabase, "user-1", MESSAGE);
    const central = hits.find((h) => h.title.includes("شبكات - محاضرة 3.pdf"));
    expect(central).toBeTruthy();
    expect(central!.title).toContain("وحدة 7");
    expect(central!.snippet).toContain("TCP");
    expect(central!.family).toBe("material");
  });

  it("الملكية مفروضة في استعلام knowledge_base (user_id من الجلسة)", async () => {
    const supabase = makeSupabase({ kbRows: [] });
    await retrieveStudentSnippets(supabase, "user-1", MESSAGE);
    // استعلام المحرك المركزي وجّه بفلتر المالك
    const kbQuery = (supabase as unknown as { queries: Array<{ table: string; filters: Array<[string, unknown]> }> })
      .queries.find((q) => q.table === "knowledge_base");
    expect(kbQuery?.filters).toContainEqual(["user_id", "user-1"]);
  });

  it("فشل المحرك المركزي ⇒ fail-open: مقتطفات materials/lectures تعمل كما كانت", async () => {
    const supabase = makeSupabase({
      materials: [
        { title: "ملف مهم", content: "شرح تفصيلي طويل عن TCP في الشبكات وإدارة الاتصالات بين الأجهزة المختلفة في الشبكة", summary: null },
      ],
      lectures: [],
      kbError: true,
    });

    const hits = await retrieveStudentSnippets(supabase, "user-1", MESSAGE);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].family).toBe("material");
    expect(hits[0].title).toBe("ملف مهم");
  });

  it("لا نتائج في أي مصدر ⇒ [] (سلوك الشات القديم محفوظ)", async () => {
    const supabase = makeSupabase({ materials: [], lectures: [], kbRows: [] });
    expect(await retrieveStudentSnippets(supabase, "user-1", MESSAGE)).toEqual([]);
  });

  it("extractQueryTerms يبقى يعمل بعد التكامل (المنطق القديم لم يُمس)", () => {
    const terms = extractQueryTerms(MESSAGE);
    expect(terms).toContain("tcp");
  });
});
