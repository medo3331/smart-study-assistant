/**
 * 📥 اختبارات خط المعالجة الموحّد — lib/ai/ingest/document-pipeline.ts
 * سلوك فعلي بمحاكاة Supabase حقيقية الشكل: idempotency، dedupe بالـ checksum
 * (اسم متكرر بمحتوى مختلف ⇒ مستندان)، حالة الفشل، مراجع الصفحات الأصلية،
 * وحماية تصحيح الطالب أثناء إعادة المعالجة.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("../embeddings", () => ({
  embedIndexedRows: async () => null,
  embedTexts: async () => null,
  embeddingsEnabled: () => false,
}));

import {
  ingestExtractedDocument,
  computeChecksum,
  type IngestInput,
} from "../document-pipeline";
import type { ExtractedDocument } from "../../../extract-text";

/* ─────────────── Supabase mock حقيقي الشكل (stateful) ─────────────── */

type DocRow = Record<string, unknown>;

function makeSupabase(opts?: { kbInsertError?: { message: string; code: string } }) {
  const docs: DocRow[] = [];
  const kbRows: Array<Record<string, unknown>> = [];
  let docSeq = 0;
  let kbSeq = 0;
  const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];

  const thenable = (result: unknown) => ({
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
  });

  const selectBuilder = (tableName: string) => {
    const state: { filters: Array<[string, unknown]> } = { filters: [] };
    const b: Record<string, unknown> = {
      eq: (col: string, val: unknown) => {
        state.filters.push([col, val]);
        return b;
      },
      limit: () => b,
      order: () => b,
      maybeSingle: async () => {
        if (tableName !== "documents") return { data: null, error: null };
        const row = docs.find((d) =>
          state.filters.every(([col, val]) => d[col] === val),
        );
        return { data: row ? { ...row } : null, error: null };
      },
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return b;
  };

  return {
    __docs: docs,
    __kbRows: kbRows,
    __updates: updates,
    from: (table: string) => {
      if (table === "documents") {
        return {
          select: () => selectBuilder(table),
          eq: () => ({ eq: () => ({ error: null }) }),
          update: (patch: Record<string, unknown>) => {
            updates.push({ table, patch });
            return { eq: () => ({ error: null }) };
          },
          insert: (values: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                if ((values as { checksum?: string }).checksum && docs.some((d) => d.checksum === values.checksum)) {
                  return { data: null, error: { code: "23505", message: "duplicate" } };
                }
                const row = { ...values, id: `doc-${++docSeq}` };
                docs.push(row);
                return { data: { id: row.id }, error: null };
              },
            }),
          }),
        };
      }
      if (table === "knowledge_base") {
        return {
          insert: (rows: Array<Record<string, unknown>>) => {
            if (opts?.kbInsertError) return { select: () => ({ data: [], error: opts.kbInsertError }) };
            for (const r of rows) kbRows.push({ ...r, id: `kb-${++kbSeq}` });
            return {
              select: () => ({ data: rows.map((r, i) => ({ id: `kb-${kbSeq - rows.length + i + 1}`, content: r.content })), error: null }),
            };
          },
          delete: () => ({ eq: () => ({ error: null }) }),
          update: (patch: Record<string, unknown>) => {
            updates.push({ table, patch });
            return { eq: () => ({ error: null }) };
          },
        };
      }
      if (table === "workspace_subjects") {
        return thenable({
          data: [{ id: "s1", name: "شبكات الحاسب" }],
          error: null,
        });
      }
      return selectBuilder(table);
    },
  } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

/* ─────────────── مدخلات ─────────────── */

function makeExtracted(overrides?: Partial<ExtractedDocument>): ExtractedDocument {
  return {
    text: "طبقة النقل TCP بروتوكول موثوق\n\nعناوين ip و subnet",
    pages: [
      { index: 0, number: 1, text: "طبقة النقل TCP بروتوكول موثوق", kind: "page", viaOcr: false, empty: false },
      { index: 1, number: 2, text: "عناوين ip و subnet", kind: "page", viaOcr: false, empty: false },
      { index: 2, number: 3, text: "", kind: "page", viaOcr: true, empty: true },
    ],
    pageCount: 3,
    kind: "pdf",
    unread: [3],
    ...overrides,
  };
}

function makeInput(
  supabase: ReturnType<typeof makeSupabase>,
  overrides?: Partial<IngestInput>,
): IngestInput {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  return {
    userId: "user-1",
    title: "محاضرة شبكات.pdf",
    fileType: "application/pdf",
    fileSize: 4,
    fileKind: "pdf",
    bytes,
    extracted: makeExtracted(),
    subjects: [{ id: "s1", name: "شبكات الحاسب" }],
    ...overrides,
  };
}

describe("computeChecksum", () => {
  it("sha256 hex من 64 حرفًا", () => {
    const c = computeChecksum(new Uint8Array([1, 2, 3]));
    expect(c).toMatch(/^[0-9a-f]{64}$/);
  });

  it("محتوى مختلف ⇒ checksum مختلف (اسم متكرر بمحتوى مختلف)", () => {
    expect(computeChecksum(new Uint8Array([1]))).not.toBe(computeChecksum(new Uint8Array([2])));
  });
});

describe("ingestExtractedDocument — السلوك الأساسي", () => {
  it("يُنشئ مستندًا بحالة partial (صفحة فارغة) ويخزّن الصفحات غير الفارغة فقط بمرجع أصلي", async () => {
    const supabase = makeSupabase();
    const result = await ingestExtractedDocument(supabase, makeInput(supabase));

    expect(result.deduplicated).toBe(false);
    expect(result.status).toBe("partial");
    expect(result.unreadPages).toEqual([3]);
    expect(result.pagesIndexed).toBe(2);
    expect(result.classification?.subjectName).toBe("شبكات الحاسب");
    expect(result.classification?.source).toBe("auto");

    const kb = (supabase as unknown as { __kbRows: Array<Record<string, unknown>> }).__kbRows;
    expect(kb.length).toBe(2);
    expect(kb.map((r) => r.source_page).sort()).toEqual(["1", "2"]);
    expect(kb.every((r) => r.user_id === "user-1")).toBe(true);
    expect(kb.every((r) => r.source_type === "user" && r.source_kind === "material")).toBe(true);
  });

  it("idempotent: نفس المحتوى مرة ثانية ⇒ deduplicated بلا فهرسة جديدة", async () => {
    const supabase = makeSupabase();
    const first = await ingestExtractedDocument(supabase, makeInput(supabase));
    const second = await ingestExtractedDocument(supabase, makeInput(supabase));

    expect(second.deduplicated).toBe(true);
    expect(second.documentId).toBe(first.documentId);
    expect(second.pagesIndexed).toBe(0);
    const kb = (supabase as unknown as { __kbRows: Array<Record<string, unknown>> }).__kbRows;
    expect(kb.length).toBe(2); // ما زالت صفحتا الاستدعاء الأول فقط
  });

  it("اسم متكرر بمحتوى مختلف ⇒ مستند جديد (checksum يفرّق)", async () => {
    const supabase = makeSupabase();
    const a = await ingestExtractedDocument(supabase, makeInput(supabase));
    const b = await ingestExtractedDocument(
      supabase,
      makeInput(supabase, { bytes: new Uint8Array([9, 9, 9]) }),
    );
    expect(b.deduplicated).toBe(false);
    expect(b.documentId).not.toBe(a.documentId);
  });

  it("فشل إدراج الصفحات ⇒ غير قاتل مع processing_error مسجّل", async () => {
    const supabase = makeSupabase({ kbInsertError: { message: "boom", code: "XX" } });
    const result = await ingestExtractedDocument(supabase, makeInput(supabase));

    expect(result.indexingError).toBe("boom");
    expect(result.pagesIndexed).toBe(0);
    const updates = (supabase as unknown as { __updates: Array<{ patch: Record<string, unknown> }> }).__updates;
    expect(updates.some((u) => u.patch.processing_error === "boom")).toBe(true);
  });

  it("status=ready عندما كل الصفحات مقروءة", async () => {
    const supabase = makeSupabase();
    const result = await ingestExtractedDocument(
      supabase,
      makeInput(supabase, { extracted: makeExtracted({ unread: [], pages: makeExtracted().pages.slice(0, 2) }) }),
    );
    expect(result.status).toBe("ready");
  });
});

describe("ingestExtractedDocument — رابط التخزين (P4b)", () => {
  it("storagePath ⇒ يُخزَّن في صف المستند", async () => {
    const supabase = makeSupabase();
    await ingestExtractedDocument(
      supabase,
      makeInput(supabase, { storagePath: "user-1/lecture.pdf" }),
    );
    const docs = (supabase as unknown as { __docs: DocRow[] }).__docs;
    expect(docs[0].storage_path).toBe("user-1/lecture.pdf");
  });

  it("بدون storagePath ⇒ لا رابط ولا تحديث (المستندات النصية تعمل زي ما هي)", async () => {
    const supabase = makeSupabase();
    await ingestExtractedDocument(supabase, makeInput(supabase));
    const docs = (supabase as unknown as { __docs: DocRow[] }).__docs;
    expect(docs[0].storage_path).toBeUndefined();
  });

  it("dedupe مع storagePath ⇒ backfill تحديث على المستند الموجود", async () => {
    const supabase = makeSupabase();
    const first = await ingestExtractedDocument(supabase, makeInput(supabase));
    // نفس المحتوى مرة ثانية — بس المرة دي معرفنا وين الملف في التخزين.
    const second = await ingestExtractedDocument(
      supabase,
      makeInput(supabase, { storagePath: "user-1/lecture.pdf" }),
    );
    expect(second.deduplicated).toBe(true);
    expect(second.documentId).toBe(first.documentId);
    const updates = (supabase as unknown as { __updates: Array<{ patch: Record<string, unknown> }> }).__updates;
    expect(updates.some((u) => u.patch.storage_path === "user-1/lecture.pdf")).toBe(true);
  });
});
