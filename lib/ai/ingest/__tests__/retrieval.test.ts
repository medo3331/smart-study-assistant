/**
 * 🔎 اختبارات الاسترجاع الموحّد — lib/ai/ingest/retrieval.ts
 * سلوك فعلي: ترتيب حقيقي، فلاتر النطاق، الاستشهادات، وحدة بالضبط،
 * وتغطية مستند كامل (بما فيها الصفحات غير المقروءة).
 */

import { describe, it, expect } from "vitest";

import {
  extractRetrievalTerms,
  rankCandidates,
  getDocumentUnit,
  getDocumentUnits,
} from "../retrieval";

describe("extractRetrievalTerms", () => {
  it("كلمات صافية بلا stopwords وكلمات قصيرة", () => {
    const terms = extractRetrievalTerms("اشرحلي كيف يعمل TCP والـ subnet في الشبكات");
    expect(terms).toContain("tcp");
    expect(terms).toContain("subnet");
    expect(terms).not.toContain("اشرحلي");
    expect(terms.length).toBeLessThanOrEqual(8);
  });

  it("تشكيل عربي لا يعيق المطابقة", () => {
    expect(extractRetrievalTerms("مُتَعَدِّدَات")).toContain("متعددات");
  });
});

describe("rankCandidates — ترتيب فعلي", () => {
  const terms = ["tcp", "subnet"];

  it("الصف اللي فيه كل الكلمات يتفوق على صف بكلمة واحدة", () => {
    const rows = [
      { id: "r1", content: "طبقة الشبكة وعناوين subnet قديمة", source_name: "محاضرة" },
      { id: "r2", content: "بروتوكول TCP يتعامل مع subnet mask وعناوين subnet", source_name: "شبكات" },
      { id: "r3", content: "نص لا علاقة له بالسؤال تمامًا", source_name: "أخرى" },
    ];
    const ranked = rankCandidates(rows as Array<Record<string, unknown>>, terms);
    expect(ranked).toHaveLength(2); // r3 مُستبعد (لا صلة)
    expect(ranked[0].row.id).toBe("r2");
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });

  it("مكافأة العنوان: تطابق في source_name يرفع الدرجة فوق محتوى مساوٍ", () => {
    const rows = [
      { id: "a", content: "شرح TCP مرة واحدة", source_name: "نص" },
      { id: "b", content: "شرح TCP مرة واحدة", source_name: "tcp-lecture" },
    ];
    const ranked = rankCandidates(rows as Array<Record<string, unknown>>, ["tcp"]);
    // محتوى متطابق تمامًا ⇒ مكافأة العنوان هي الفارق الحاسم
    expect(ranked[0].row.id).toBe("b");
    expect(ranked[1].row.id).toBe("a");
  });
});

describe("getDocumentUnit — وحدة بالضبط", () => {
  it("يرجّع الصفحة المطلوبة بمرجعها، مع فرض الملكية (user_id + source_id)", async () => {
    const calls: Array<[string, unknown]> = [];
    const supabase = {
      from: (t: string) => {
        expect(t).toBe("knowledge_base");
        return {
          select: () => ({
            eq: (c: string, v: unknown) => {
              calls.push([c, v]);
              return {
                eq: (c2: string, v2: unknown) => {
                  calls.push([c2, v2]);
                  return {
                    eq: (c3: string, v3: unknown) => {
                      calls.push([c3, v3]);
                      return {
                        limit: () => ({
                          maybeSingle: async () => ({
                            data: {
                              id: "kb1", source_id: "doc-1", source_name: "محاضرة.pdf",
                              source_page: "35", chunk_index: 34, subject: "شبكات",
                              content: "نص صفحة 35",
                            },
                            error: null,
                          }),
                        }),
                      };
                    },
                  };
                },
              };
            },
          }),
        };
      },
    } as unknown as import("@supabase/supabase-js").SupabaseClient;

    const hit = await getDocumentUnit(supabase, "user-1", "doc-1", 35);
    expect(hit?.sourcePage).toBe("35");
    expect(hit?.snippet).toBe("نص صفحة 35");
    // الملكية مفروضة في الاستعلام نفسه — ليست ثقة بالعميل
    expect(calls[0]).toEqual(["user_id", "user-1"]);
    expect(calls[1]).toEqual(["source_id", "doc-1"]);
    expect(calls[2]).toEqual(["source_page", "35"]);
  });

  it("مدخلات غير صالحة ⇒ null بلا استعلام", async () => {
    const supabase = { from: () => { throw new Error("should not be called"); } } as unknown as import("@supabase/supabase-js").SupabaseClient;
    expect(await getDocumentUnit(supabase, "", "doc-1", 1)).toBeNull();
    expect(await getDocumentUnit(supabase, "u", "doc-1", Number.NaN)).toBeNull();
  });
});

describe("getDocumentUnits — تغطية مستند كامل", () => {
  it("يبني كل الصفحات من page_count ويعلّم الفارغة من unread_pages", async () => {
    const kbPages: Array<{ source_page: string; content: string }> = [
      { source_page: "1", content: "أول" },
      { source_page: "3", content: "ثالث" },
    ];
    const supabase = {
      from: (t: string) => {
        if (t === "documents") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { page_count: 3, unread_pages: [2] },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: kbPages, error: null }),
              }),
            }),
          }),
        };
      },
    } as unknown as import("@supabase/supabase-js").SupabaseClient;

    const units = await getDocumentUnits(supabase, "user-1", "doc-1");
    expect(units).toHaveLength(3);
    expect(units[0].text).toBe("أول");
    expect(units[1].empty).toBe(true); // صفحة 2 غير مقروءة
    expect(units[2].text).toBe("ثالث");
  });
});
