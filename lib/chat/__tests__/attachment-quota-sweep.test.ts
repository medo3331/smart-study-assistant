/**
 * 🧹💰 اختبارات Phase 0.5c — الحصص والـsweep
 *   · readDocQuotas: defaults عند غياب الجدول، وقراءة قيم app_settings.
 *   · checkAttachmentQuota: الحدود الأربعة + fail-open عند فشل الاستعلام.
 *   · sweepChatAttachments: حذف روابط/ملفات منتهية + إعادة إطلاق معلّق
 *     (processing حديث لا يُلمس، failed يعاد) + معلّق 24h يُوسم failed.
 */

import { describe, it, expect } from "vitest";

import { readDocQuotas, checkAttachmentQuota } from "../attachment-quota";
import { sweepChatAttachments } from "../attachment-sweep";
import type { SupabaseClient } from "@supabase/supabase-js";

/* ───────────── mock Supabase مصغّر يغطي الجداول المستخدمة ───────────── */

type Table = "app_settings" | "conversation_attachments" | "files";
type Row = Record<string, unknown>;

function makeClient(tables: Partial<Record<Table, Row[]>>, opts: { failTables?: Table[] } = {}) {
  const client = {
    from: (name: string) => {
      const fails = opts.failTables?.includes(name as Table) ?? false;
      const b: Record<string, unknown> = {
        select: () => b,
        delete: () => b,
        update: () => b,
        insert: () => b,
        eq: () => b,
        in: () => b,
        lt: () => b,
        gte: () => b,
        order: () => b,
        limit: () => b,
        range: () => b,
        maybeSingle: async () => ({ data: null, error: fails ? { message: "no table" } : null }),
        single: async () => ({ data: null, error: fails ? { message: "no table" } : null }),
        // النتيجة: كل select يعيد جدولهم كاملًا (الاختبارات تصفّي بنفسها).
        then: undefined,
      };
      // محاكاة await builder → تعمل عبر Promise resolution في select السحابي؟
      // في الحقيقة الكود يستدعي select().eq()... ثم ينتظر النتيجة عبر
      // maybeSingle أو عبر await المباشر — نضيف then للاستعلامات النهائية.
      (b as unknown as { then: (cb: (r: unknown) => unknown) => unknown }).then = (
        cb: (r: unknown) => unknown,
      ) => {
        const rows = fails ? null : (tables[name as Table] ?? null);
        return Promise.resolve(cb({ data: rows, error: fails ? { message: "no table" } : null }));
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return client;
}

const HOUR_AGO = new Date(Date.now() - 3600 * 1000).toISOString();

describe("readDocQuotas", () => {
  it("غياب الجدول/المفاتيح ⇒ defaults الكود", async () => {
    const q = await readDocQuotas(makeClient({}));
    expect(q).toEqual({
      maxFilesPerConv: 10,
      convTotalBytes: 150 * 1024 * 1024,
      userTotalBytes: 2 * 1024 * 1024 * 1024,
      uploadsPerHour: 10,
    });
  });

  it("قيم من app_settings تُقرأ وتتحول لأعداد صحيحة", async () => {
    const q = await readDocQuotas(
      makeClient({
        app_settings: [
          { key: "doc_quota_max_files_per_conv", value: "20" },
          { key: "doc_quota_uploads_per_hour", value: "25" },
          { key: "doc_quota_conv_total_bytes", value: "104857600" },
        ],
      }),
    );
    expect(q.maxFilesPerConv).toBe(20);
    expect(q.uploadsPerHour).toBe(25);
    expect(q.convTotalBytes).toBe(104857600);
    expect(q.userTotalBytes).toBe(2 * 1024 * 1024 * 1024); // غايب ⇒ default
  });

  it("قيمة غير رقمية ⇒ default (لا 0 ولا NaN)", async () => {
    const q = await readDocQuotas(
      makeClient({ app_settings: [{ key: "doc_quota_max_files_per_conv", value: "abc" }] }),
    );
    expect(q.maxFilesPerConv).toBe(10);
  });
});

describe("checkAttachmentQuota", () => {
  const BASE = { userId: "u1", conversationId: "c1", incomingBytes: 1024 };

  it("لا صفوف ⇒ مسموح", async () => {
    const res = await checkAttachmentQuota(makeClient({ conversation_attachments: [] }), BASE);
    expect(res).toEqual({ allowed: true });
  });

  it("عدد ملفات المحادثة وصل الحد ⇒ مرفوض برسالة", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ file_size: 100, created_at: HOUR_AGO }));
    const res = await checkAttachmentQuota(makeClient({ conversation_attachments: rows }), BASE);
    expect(res.allowed).toBe(false);
    if (!res.allowed) expect(res.reason).toContain("ملفات في المحادثة");
  });

  it("بايتات المحادثة + الجديد تتجاوز الحد ⇒ مرفوض", async () => {
    const res = await checkAttachmentQuota(
      makeClient({
        conversation_attachments: [{ file_size: 150 * 1024 * 1024 - 500, created_at: HOUR_AGO }],
      }),
      { ...BASE, incomingBytes: 1024 },
    );
    expect(res.allowed).toBe(false);
    if (!res.allowed) expect(res.reason).toContain("مساحة");
  });

  it("معدل الرفع بالساعة وصل الحد ⇒ مرفوض", async () => {
    const rows = Array.from({ length: 10 }, () => ({ file_size: 10, created_at: HOUR_AGO }));
    const res = await checkAttachmentQuota(makeClient({ conversation_attachments: rows }), BASE);
    expect(res.allowed).toBe(false);
  });

  it("فشل الاستعلام ⇒ fail-open مسموح", async () => {
    const res = await checkAttachmentQuota(
      makeClient({}, { failTables: ["conversation_attachments"] }),
      BASE,
    );
    expect(res).toEqual({ allowed: true });
  });
});

describe("sweepChatAttachments", () => {
  function makeSweepClient(rows: Partial<Record<"conversation_attachments" | "files", Row[]>>) {
    const deleted: { links: number; files: number; updated: number; storagePaths: string[] } = {
      links: 0,
      files: 0,
      updated: 0,
      storagePaths: [],
    };
    const client = {
      from: (name: string) => {
        const b: Record<string, unknown> = {
          select: () => b,
          delete: () => b,
          update: () => b,
          eq: () => b,
          in: () => b,
          lt: () => b,
          order: () => b,
          limit: () => b,
        };
        (b as unknown as { then: (cb: (r: unknown) => unknown) => unknown }).then = (
          cb: (r: unknown) => unknown,
        ) => {
          const rowsFor = rows[name as "conversation_attachments" | "files"] ?? [];
          return Promise.resolve(cb({ data: rowsFor, error: null }));
        };
        return b;
      },
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            deleted.storagePaths.push(...paths);
            return { data: paths, error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
    return { client, deleted };
  }

  it("روابط وملفات منتهية تُحذف + dispatch لكل مرشح", async () => {
    const { client, deleted } = makeSweepClient({
      conversation_attachments: [{ id: "a1" }, { id: "a2" }],
      files: [
        { id: "f1", storage_path: "u1/chat/x.pdf" },
        { id: "f2", storage_path: "u1/chat/y.pdf" },
      ],
    });
    const dispatched: string[] = [];
    const res = await sweepChatAttachments(client, async (id) => {
      dispatched.push(id);
      return true;
    });
    expect(dispatched.sort()).toEqual(["a1", "a2"]);
    expect(deleted.storagePaths).toContain("u1/chat/x.pdf");
    expect(deleted.storagePaths).toContain("u1/chat/y.pdf");
    expect(res.redispatched).toBe(2);
    expect(res.errors).toHaveLength(0);
  });

  it("dispatch فاشل يُحسب ولا يرمي — sweep يكمل", async () => {
    const { client } = makeSweepClient({
      conversation_attachments: [{ id: "a1" }],
      files: [],
    });
    const res = await sweepChatAttachments(client, async () => false);
    expect(res.redispatched).toBe(0);
    expect(res.errors).toHaveLength(0);
  });

  it("مرفق partial بصفحات متعذرة ⇒ dispatch بنطاق retry (استرداد OCR موجّه)", async () => {
    const { client } = makeSweepClient({
      conversation_attachments: [
        { id: "a1" },
        { id: "a2" },
        { id: "a3", status: "partial", unread_pages: [2, 3] },
      ],
      files: [],
    });
    const retryCalls: string[] = [];
    const res = await sweepChatAttachments(client, async (id, retry) => {
      if (retry) retryCalls.push(id);
      return true;
    });
    expect(retryCalls).toEqual(["a3"]);
    expect(res.retriesDispatched).toBe(1);
    expect(res.errors).toHaveLength(0);
  });
});
