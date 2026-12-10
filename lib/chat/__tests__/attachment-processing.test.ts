/**
 * ⚙️ اختبارات Phase 0.5b — معالجة مرفقات الشات الخلفية
 *   · التوكن الداخلي: HMAC صحيح / مزوّر / مفتاح غايب ⇒ مرفوض.
 *   · helpers نقية: brief + قواعد الحالة (ready/partial/failed).
 *   · orchestration بحقن اعتمادات: happy path، حاجز الحالة، سقف المحاولات،
 *     فشل التحميل/الاستخراج ⇒ failed + محاولة، جزئي ⇒ partial مع unread.
 */

import { describe, it, expect } from "vitest";

import {
  attachmentProcessSecret,
  signAttachmentToken,
  verifyAttachmentToken,
  computeAttachmentBrief,
  resolveAttachmentStatus,
  runAttachmentProcessing,
  type AttachmentProcessingDeps,
  type AttachmentRecord,
} from "../attachment-processing";
import { MAX_INGEST_ATTEMPTS } from "../attachments";

const SECRET = "test-secret-key";

const ROW: AttachmentRecord = {
  id: "att-1",
  user_id: "user-1",
  conversation_id: "conv-1",
  file_id: "file-1",
  material_id: "mat-1",
  document_id: null,
  original_name: "Cryptography_Sheet.pdf",
  file_type: "pdf",
  file_size: 1024,
  status: "processing",
  ingest_attempts: 0,
};

function makeDeps(overrides: Partial<AttachmentProcessingDeps> = {}) {
  const calls: { update: Array<Record<string, unknown>>; ingest: number; extract: number } = {
    update: [],
    ingest: 0,
    extract: 0,
  };
  const deps: AttachmentProcessingDeps = {
    getAttachment: async (id) => (id === "att-1" ? { ...ROW } : null),
    getStoragePath: async () => "u/att/file.pdf",
    downloadBytes: async () => new Uint8Array([1, 2, 3]),
    extract: async () => {
      calls.extract++;
      return {
        kind: "pdf",
        text: "السيبَر سبيس — تشفير المفتاح المتماثل. ".repeat(20),
        pageCount: 3,
        unread: [],
        pages: [
          { number: "1", index: 0, text: "صفحة أولى قابلة للفهرسة", empty: false },
          { number: "2", index: 1, text: "صفحة ثانية قابلة للفهرسة", empty: false },
          { number: "3", index: 2, text: "", empty: true },
        ],
      } as unknown as Awaited<ReturnType<AttachmentProcessingDeps["extract"]>>;
    },
    ingest: async () => {
      calls.ingest++;
      return {
        documentId: "doc-9",
        deduplicated: false,
        status: "ready",
        unreadPages: [],
        pageCount: 3,
        pagesIndexed: 2,
        indexingError: null,
        classification: null,
      };
    },
    updateStatus: async (_userId, _attachmentId, patch) => {
      calls.update.push(patch as Record<string, unknown>);
      return true;
    },
    ...overrides,
  };
  return { deps, calls };
}

describe("التوكن الداخلي (HMAC)", () => {
  it("توكن صحيح ⇒ مقبول، وتوكن مزوّر ⇒ مرفوض", () => {
    const token = signAttachmentToken("att-1", SECRET);
    expect(verifyAttachmentToken("att-1", token, SECRET)).toBe(true);
    expect(verifyAttachmentToken("att-2", token, SECRET)).toBe(false);
    expect(verifyAttachmentToken("att-1", token.slice(0, -2) + "zz", SECRET)).toBe(false);
  });

  it("مفتاح غايب أو توكن فاضي ⇒ الباب مقفول دائمًا", () => {
    const token = signAttachmentToken("att-1", SECRET);
    expect(verifyAttachmentToken("att-1", token, "")).toBe(false);
    expect(verifyAttachmentToken("att-1", "", SECRET)).toBe(false);
  });

  it("attachmentProcessSecret: يقرأ متغيّر الخدمة الموجود (إن توفر) — لا يرمي", () => {
    expect(typeof attachmentProcessSecret()).toBe("string");
  });
});

describe("helpers نقية", () => {
  it("brief: تنظيف مسافات + اقتطاع عند السقف مع علامة حذف", () => {
    expect(computeAttachmentBrief("   نص   متباعد   ")).toBe("نص متباعد");
    expect(computeAttachmentBrief(null)).toBeNull();
    expect(computeAttachmentBrief("   ")).toBeNull();
    const long = "أ".repeat(500);
    const brief = computeAttachmentBrief(long, 280);
    expect(brief!.length).toBe(280);
    expect(brief!.endsWith("…")).toBe(true);
  });

  it("قواعد الحالة: فشل فهرسة كامل ⇒ failed، صفحات ناقصة ⇒ partial، وإلا ready", () => {
    expect(resolveAttachmentStatus({ pagesIndexed: 0, unreadPages: [], indexingError: "boom" })).toBe("failed");
    expect(resolveAttachmentStatus({ pagesIndexed: 5, unreadPages: [7, 8], indexingError: null })).toBe("partial");
    expect(resolveAttachmentStatus({ pagesIndexed: 5, unreadPages: [], indexingError: "warn" })).toBe("partial");
    expect(resolveAttachmentStatus({ pagesIndexed: 5, unreadPages: [], indexingError: null })).toBe("ready");
  });
});

describe("orchestration — runAttachmentProcessing", () => {
  it("happy path ⇒ ready + documentId + brief + تحديث حالة واحد", async () => {
    const { deps, calls } = makeDeps();
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res.ok).toBe(true);
    expect(res.status).toBe("ready");
    expect(res.documentId).toBe("doc-9");
    expect(res.pagesIndexed).toBe(2);
    expect(calls.ingest).toBe(1);
    expect(calls.update).toHaveLength(1);
    expect(calls.update[0]).toMatchObject({ status: "ready", documentId: "doc-9" });
    expect(typeof (calls.update[0] as { brief?: string }).brief).toBe("string");
  });

  it("حاجز الحالة: مرفق ready ⇒ already بدون أي معالجة", async () => {
    const { deps, calls } = makeDeps({
      getAttachment: async () => ({ ...ROW, status: "ready", document_id: "doc-old" }),
    });
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res).toMatchObject({ ok: true, status: "ready", already: true, documentId: "doc-old" });
    expect(calls.ingest).toBe(0);
    expect(calls.update).toHaveLength(0);
  });

  it("سقف المحاولات ⇒ skipped بدون معالجة ولا تحديث", async () => {
    const { deps, calls } = makeDeps({
      getAttachment: async () => ({ ...ROW, ingest_attempts: MAX_INGEST_ATTEMPTS }),
    });
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res).toMatchObject({ ok: false, status: "skipped", reason: "max_attempts" });
    expect(calls.ingest).toBe(0);
    expect(calls.update).toHaveLength(0);
  });

  it("فشل التحميل ⇒ failed + incrementAttempts (إعادة ممكنة من الـsweep)", async () => {
    const { deps, calls } = makeDeps({ downloadBytes: async () => null });
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res).toMatchObject({ ok: false, status: "failed", reason: "download_failed" });
    expect(calls.update[0]).toMatchObject({ status: "failed", incrementAttempts: true });
  });

  it("استخراج غير مدعوم ⇒ failed + incrementAttempts", async () => {
    const { deps, calls } = makeDeps({ extract: async () => null });
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res).toMatchObject({ ok: false, status: "failed", reason: "unsupported_or_extract_failed" });
    expect(calls.update[0]).toMatchObject({ status: "failed", incrementAttempts: true });
  });

  it("استثناء الـpipeline ⇒ failed + incrementAttempts — بلا استثناء خارجي", async () => {
    const { deps, calls } = makeDeps({ ingest: async () => { throw new Error("INSERT_FAILED"); } });
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res.ok).toBe(false);
    expect(res.status).toBe("failed");
    expect(calls.update[0]).toMatchObject({ status: "failed", incrementAttempts: true });
  });

  it("صفحات متعذرة ⇒ partial + unread_pages تُحفظ (معالجة جزئية — شرط 4)", async () => {
    const { deps, calls } = makeDeps({
      ingest: async () => ({
        documentId: "doc-9",
        deduplicated: false,
        status: "partial",
        unreadPages: [2, 3],
        pageCount: 10,
        pagesIndexed: 8,
        indexingError: null,
        classification: null,
      }),
    });
    const res = await runAttachmentProcessing(deps, { attachmentId: "att-1" });
    expect(res.status).toBe("partial");
    expect(res.unreadPages).toEqual([2, 3]);
    expect(calls.update[0]).toMatchObject({ status: "partial", unreadPages: [2, 3] });
  });
});
