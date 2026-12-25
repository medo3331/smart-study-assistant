/**
 * 🗂️ اختبارات ذاكرة المرفقات — قائمة «من ملفاتي» + الربط بلا معالجة
 *   · listPreviousAttachments: dedupe بالـchecksum وdocument_id، الحالة
 *     الحقيقية من documents، وfail-soft.
 *   · linkPreviousAttachment: تحقق ملكية مزدوج، dedupe داخل المحادثة،
 *     partial عند وجود صفحات متعذرة، وفشل غير مملوك ⇒ رفض.
 */

import { describe, it, expect } from "vitest";

import { listPreviousAttachments, linkPreviousAttachment } from "../attachment-library";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;

/** mock Supabase بجداول مرن: from(name) يرجّع صفوفها في كل select. */
function makeClient(tables: Partial<Record<string, Row[]>>, opts: { failTables?: string[] } = {}) {
  const updates: Array<{ table: string; payload: Row }> = [];
  const inserts: Array<{ table: string; payload: Row }> = [];
  const client = {
    from: (name: string) => {
      const fails = opts.failTables?.includes(name) ?? false;
      const b: Record<string, unknown> = {
        select: () => b,
        delete: () => b,
        update: (payload: Row) => {
          updates.push({ table: name, payload });
          return b;
        },
        insert: (payload: Row) => {
          inserts.push({ table: name, payload });
          return b;
        },
        eq: () => b,
        not: () => b,
        order: () => b,
        limit: () => b,
        maybeSingle: async () => {
          const rows = fails ? null : (tables[name] ?? []);
          const row = rows && rows.length > 0 ? rows[0] : null;
          return { data: row, error: fails ? { message: "no table" } : null };
        },
        single: async () => {
          if (name === "conversation_attachments" && inserts.length > 0) {
            return { data: { id: "new-link-1" }, error: null };
          }
          return { data: null, error: fails ? { message: "no table" } : null };
        },
      };
      (b as unknown as { then: (cb: (r: unknown) => unknown) => unknown }).then = (cb) => {
        let rows = fails ? null : (tables[name] ?? []);
        // محاكاة order(last_used_at, desc) — القائمة الحقيقية مرتبة من القاعدة.
        if (Array.isArray(rows) && rows.some((r) => "last_used_at" in r)) {
          rows = [...rows].sort((a, b) => String(b.last_used_at).localeCompare(String(a.last_used_at)));
        }
        return Promise.resolve(cb({ data: rows, error: fails ? { message: "no table" } : null }));
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return { client, updates, inserts };
}

describe("listPreviousAttachments", () => {
  it("dedupe: نفس الـchecksum باسم مختلف ⇒ صف واحد (الأحدث أولًا)", async () => {
    const { client } = makeClient({
      conversation_attachments: [
        { document_id: "d2", original_name: "نسخة ب.pdf", checksum: "same", status: "ready", last_used_at: "2025-01-02", document: { status: "ready" } },
        { document_id: "d1", original_name: "نسخة أ.pdf", checksum: "same", status: "ready", last_used_at: "2025-01-01", document: { status: "ready" } },
        { document_id: "d3", original_name: "آخر.pdf", checksum: "other", status: "ready", last_used_at: "2025-01-03", document: { status: "partial" } },
      ],
    });
    const list = await listPreviousAttachments(client, "u1");
    expect(list.map((a) => a.documentId)).toEqual(["d3", "d2"]); // الأحدث أولًا، d1 dedupe
  });

  it("الحالة من documents (المصدر الموثوق) لا من الرابط القديم", async () => {
    const { client } = makeClient({
      conversation_attachments: [
        { document_id: "d1", original_name: "f.pdf", checksum: "c1", status: "ready", last_used_at: "2025-01-01", document: { status: "partial" } },
      ],
    });
    const list = await listPreviousAttachments(client, "u1");
    expect(list[0].status).toBe("partial");
  });

  it("غياب الجدول ⇒ قائمة فاضية (fail-soft)", async () => {
    const { client } = makeClient({}, { failTables: ["conversation_attachments"] });
    expect(await listPreviousAttachments(client, "u1")).toEqual([]);
  });
});

describe("linkPreviousAttachment", () => {
  const ARGS = { userId: "u1", conversationId: "c1", documentId: "d1" };

  it("ربط ناجح: صف جديد بحالة documents + unread ⇒ partial", async () => {
    const { client, inserts } = makeClient({
      documents: [{ id: "d1", title: "كريبتو.pdf", status: "ready", unread_pages: [7], checksum: "c1" }],
      chat_conversations: [{ id: "c1" }],
      conversation_attachments: [],
    });
    const res = await linkPreviousAttachment(client, ARGS);
    expect(res).toMatchObject({ ok: true, attachmentId: "new-link-1", status: "partial", originalName: "كريبتو.pdf" });
    expect(inserts[0].payload).toMatchObject({
      user_id: "u1",
      conversation_id: "c1",
      document_id: "d1",
      status: "partial",
    });
  });

  it("الربط المتكرر لنفس المستند ⇒ لمسة last_used_at فقط بلا إدراج", async () => {
    const { client, inserts, updates } = makeClient({
      documents: [{ id: "d1", title: "f.pdf", status: "ready", unread_pages: [], checksum: "c1" }],
      chat_conversations: [{ id: "c1" }],
      conversation_attachments: [{ id: "att-9" }],
    });
    const res = await linkPreviousAttachment(client, ARGS);
    expect(res).toMatchObject({ ok: true, attachmentId: "att-9" });
    expect(inserts).toHaveLength(0);
    expect(updates).toHaveLength(1);
    expect(updates[0].payload).toHaveProperty("last_used_at");
  });

  it("مستند غير مملوك/غير موجود ⇒ رفض بلا إدراج", async () => {
    const { client, inserts } = makeClient({
      documents: [],
      chat_conversations: [{ id: "c1" }],
    });
    const res = await linkPreviousAttachment(client, ARGS);
    expect(res.ok).toBe(false);
    expect(inserts).toHaveLength(0);
  });

  it("محادثة غير مملوكة ⇒ رفض (تحقق ملكية مزدوج)", async () => {
    const { client, inserts } = makeClient({
      documents: [{ id: "d1", title: "f.pdf", status: "ready", unread_pages: [], checksum: "c1" }],
      chat_conversations: [],
    });
    const res = await linkPreviousAttachment(client, ARGS);
    expect(res.ok).toBe(false);
    expect(inserts).toHaveLength(0);
  });
});
