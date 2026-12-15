import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveWorkspaceSource } from "../workspace-source-resolver";

type MockRow = Record<string, unknown>;

// A minimal thenable query-builder mock. It is structurally widened to
// SupabaseClient at the boundary because the real client type is not
// satisfiable by a hand-rolled builder; resolveWorkspaceSource only touches
// from/select/eq/order/maybeSingle/then on it.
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
const OTHER = "user-2";

describe("resolveWorkspaceSource — lectures", () => {
  it("resolves lecture ordinal 1 to newest eligible lecture", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l2", user_id: USER, title: "L2", status: "completed", transcript_text: "t2", created_at: "2024-02-01T00:00:00Z" },
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
        { id: "l0", user_id: USER, title: "empty", status: "completed", transcript_text: "   ", created_at: "2023-12-01T00:00:00Z" },
        { id: "lf", user_id: USER, title: "failed", status: "failed", transcript_text: "tf", created_at: "2023-11-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح المحاضرة رقم 1" });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") {
      // B4.0.2g-c: الترتيب تنازلي (مطابق للـ UI — الأحدث أولاً)، فـ «رقم 1» = الأحدث.
      expect(res.source.id).toBe("l2");
      expect(res.source.family).toBe("lecture");
    }
  });

  it("resolves 'last lecture' to the newest lecture (B4.0.2g-c)", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l2", user_id: USER, title: "L2", status: "completed", transcript_text: "t2", created_at: "2024-02-01T00:00:00Z" },
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرحلي آخر محاضرة" });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") expect(res.source.id).toBe("l2");
  });

  it("returns not_found for out-of-range ordinal", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح المحاضرة رقم 5" });
    expect(res.status).toBe("not_found");
  });

  it("returns ambiguous for duplicate titles", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "a", user_id: USER, title: "Lecture 1", status: "completed", transcript_text: "x", created_at: "2024-01-01T00:00:00Z" },
        { id: "b", user_id: USER, title: "Lecture 1", status: "completed", transcript_text: "y", created_at: "2024-02-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح محاضرة Lecture 1" });
    expect(res.status).toBe("ambiguous");
  });

  it("returns none when no sources", async () => {
    const supabase = makeSupabase({ lectures: [] });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح المحاضرة رقم 1" });
    expect(res.status).toBe("none");
  });
});

describe("resolveWorkspaceSource — materials", () => {
  it("resolves material ordinal 1 to newest material", async () => {
    const supabase = makeSupabase({
      materials: [
        { id: "m2", user_id: USER, title: "M2", content: "c2", created_at: "2024-02-01T00:00:00Z" },
        { id: "m1", user_id: USER, title: "M1", content: "c1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "افتح الملف رقم 1" });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") {
      // B4.0.2g-c: «رقم 1» = الأحدث (مطابق للـ UI).
      expect(res.source.id).toBe("m2");
      expect(res.source.family).toBe("material");
    }
  });

  it("does not mix lectures into material ordinal", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2023-01-01T00:00:00Z" },
      ],
      materials: [
        { id: "m1", user_id: USER, title: "M1", content: "c1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "افتح الملف رقم 1" });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") expect(res.source.id).toBe("m1");
  });
});

describe("resolveWorkspaceSource — security", () => {
  it("does not resolve another user's source", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: OTHER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح المحاضرة رقم 1" });
    expect(res.status).toBe("none");
  });

  it("invalid previous source returns not_found", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({
      supabase,
      userId: USER,
      message: "كمّل شرح المحاضرة السابقة",
      previousSourceId: "does-not-exist",
      previousSourceFamily: "lecture",
    });
    expect(res.status).toBe("not_found");
  });

  // Phase 1 (Understanding): «كمّل» لوحدها = متابعة على المصدر النشط.
  it("bare continuation 'كمّل' resolves to the previous source", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({
      supabase,
      userId: USER,
      message: "كمّل",
      previousSourceId: "l1",
      previousSourceFamily: "lecture",
    });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") {
      expect(res.source.id).toBe("l1");
      expect(res.source.family).toBe("lecture");
    }
  });

  // «كمّل» بدون previousSourceId ⇒ مش ممكن يحل مصدر من لا شيء.
  it("bare continuation without previous source does not invent one", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: USER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "كمّل" });
    expect(res.status).not.toBe("resolved");
  });

  // ملكية المصدر السابق بتتحقق — إشارة العميل غير موثوقة.
  it("bare continuation to a previous source owned by another user is rejected", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l1", user_id: OTHER, title: "L1", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({
      supabase,
      userId: USER,
      message: "كمّل",
      previousSourceId: "l1",
      previousSourceFamily: "lecture",
    });
    // «none» (لا مصادر مملوكة للطالب) = رفض — المصدر مايتحلّش أبدًا.
    expect(["not_found", "none"]).toContain(res.status);
  });
});

describe("resolveWorkspaceSource — direct id bypass", () => {
  // فتح محاضرة في الشات من مساحة العمل (?lectureId=) — مطابقة مباشرة بدون عنوان.
  it("lectureId bypass resolves by id with ownership check", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l9", user_id: OTHER, title: "Not mine", status: "completed", transcript_text: "x", created_at: "2024-01-01T00:00:00Z" },
        { id: "l1", user_id: USER, title: "Mine", status: "completed", transcript_text: "t1", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح سلايد 5", lectureId: "l1" });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") expect(res.source.id).toBe("l1");
  });

  it("lectureId bypass never resolves another user's lecture", async () => {
    const supabase = makeSupabase({
      lectures: [
        { id: "l9", user_id: OTHER, title: "Not mine", status: "completed", transcript_text: "x", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "اشرح", lectureId: "l9" });
    expect(res.status).not.toBe("resolved");
  });

  it("materialId bypass resolves by id with ownership check", async () => {
    const supabase = makeSupabase({
      materials: [
        { id: "m1", user_id: USER, title: "Assignment 3", content: "c1", created_at: "2024-01-01T00:00:00Z" },
        { id: "m9", user_id: OTHER, title: "Not mine", content: "x", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "لخّص الصفحة 3", materialId: "m1" });
    expect(res.status).toBe("resolved");
    if (res.status === "resolved") {
      expect(res.source.id).toBe("m1");
      expect(res.source.family).toBe("material");
    }
  });

  it("materialId bypass never resolves another user's material", async () => {
    const supabase = makeSupabase({
      materials: [
        { id: "m9", user_id: OTHER, title: "Not mine", content: "x", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "لخّص", materialId: "m9" });
    expect(res.status).not.toBe("resolved");
  });

  it("materialId with empty content returns empty_source", async () => {
    const supabase = makeSupabase({
      materials: [
        { id: "m2", user_id: USER, title: "Empty", content: "   ", created_at: "2024-01-01T00:00:00Z" },
      ],
    });
    const res = await resolveWorkspaceSource({ supabase, userId: USER, message: "لخّص", materialId: "m2" });
    expect(res.status).toBe("empty_source");
  });
});
