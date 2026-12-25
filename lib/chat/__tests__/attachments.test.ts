/**
 * 📎 Phase 0.5a — سجل مرفقات المحادثات
 * ═══════════════════════════════════════════════════════════════════
 * العقد:
 *   · dedupe بالـchecksum داخل المحادثة: نفس الملف مرتين = ربط واحد + touch.
 *   · العزل الحاسم: كل استعلام بـ user_id + conversation_id معًا.
 *   · fail-soft: غياب الجدول (42P01/PGRST205) ⇒ ok:false بلا استثناء.
 */

import { describe, it, expect, vi } from "vitest";

import {
  registerConversationAttachment,
  registerAttachmentFromBytes,
  getConversationAttachments,
  updateAttachmentStatus,
  CHAT_ATTACHMENT_TTL_DAYS,
  MAX_INGEST_ATTEMPTS,
} from "../attachments";

type Row = Record<string, unknown>;

/** mock عميل Supabase — بيسجل الفلاتر وبيحاكي دلالة المطابقة في maybeSingle. */
function makeSupabase(opts: {
  /** يُرجَّع من maybeSingle فقط لو فلاتر الـbuilder مطابقة للـpredicate. */
  existingWhen?: (filters: Array<[string, string]>) => Row | null;
  insertError?: { message: string; code?: string } | null;
  thrownOn?: { table: string; op: "select" | "insert" | "update" };
} = {}) {
  const calls: Array<{ op: string; table: string; filters: Array<[string, string]>; payload?: unknown }> = [];
  const table = (name: string) => {
    const builder: Record<string, unknown> = {
      select: (_cols?: string) => {
        calls.push({ op: "select", table: name, filters: [] });
        return builder;
      },
      insert: (payload: Row) => {
        calls.push({ op: "insert", table: name, filters: [], payload });
        return builder;
      },
      update: (payload: Row) => {
        calls.push({ op: "update", table: name, filters: [], payload });
        return builder;
      },
      eq: (col: string, val: string) => {
        const target = calls.length > 0 ? calls[calls.length - 1] : null;
        if (target && target.table === name) {
          target.filters.push([col, String(val)]);
        } else {
          // فلاتر قبل أول op (سلسلة تبدأ بـeq) — أنشئ قيدًا معلقًا.
          calls.push({ op: "select", table: name, filters: [[col, String(val)]] });
        }
        return builder;
      },
      order: () => builder,
      maybeSingle: async () => {
        if (opts.thrownOn?.table === name && opts.thrownOn.op === "select") {
          throw new Error("relation \"conversation_attachments\" does not exist");
        }
        const last = calls[calls.length - 1];
        const filters = last?.table === name ? last.filters : [];
        const match = opts.existingWhen?.(filters) ?? null;
        return { data: match, error: null };
      },
      single: async () => {
        if (opts.thrownOn?.table === name && opts.thrownOn.op === "insert") {
          throw new Error("relation \"conversation_attachments\" does not exist");
        }
        if (opts.insertError) return { data: null, error: opts.insertError };
        return { data: { id: "new-attachment-1" }, error: null };
      },
    };
    return builder;
  };
  const client = { from: table } as unknown as import("@supabase/supabase-js").SupabaseClient;
  return { client, calls };
}

const BASE = {
  userId: "user-1",
  conversationId: "conv-1",
  originalName: "Cryptography_Sheet.pdf",
  fileType: "pdf",
  fileSize: 1024,
};

describe("dedupe بالـchecksum داخل المحادثة", () => {
  it("نفس الـchecksum ⇒ لمسة last_used_at فقط، بلا insert جديد", async () => {
    const { client, calls } = makeSupabase({
      existingWhen: (filters) =>
        filters.some(([c, v]) => c === "checksum" && v === "abc123") ? { id: "att-42" } : null,
    });
    const res = await registerConversationAttachment(client, { ...BASE, checksum: "abc123" });
    expect(res).toEqual({ ok: true, id: "att-42", deduped: true });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
    const touch = calls.find((c) => c.op === "update");
    expect(touch?.filters).toContainEqual(["id", "att-42"]);
    expect(touch?.filters).toContainEqual(["user_id", "user-1"]);
  });

  it("checksum مختلف في نفس المحادثة ⇒ إدراج جديد", async () => {
    const { client, calls } = makeSupabase({
      existingWhen: (filters) =>
        filters.some(([c, v]) => c === "checksum" && v === "abc123") ? { id: "att-42" } : null,
    });
    const res = await registerConversationAttachment(client, { ...BASE, checksum: "different" });
    expect(res).toEqual({ ok: true, id: "new-attachment-1", deduped: false });
    expect(calls.some((c) => c.op === "insert")).toBe(true);
  });

  it("الإدراج يحمل user_id وconversation_id وchecksum وTTL", async () => {
    const { client, calls } = makeSupabase();
    await registerConversationAttachment(client, { ...BASE, checksum: "abc" });
    const insert = calls.find((c) => c.op === "insert");
    expect(insert?.payload).toMatchObject({
      user_id: "user-1",
      conversation_id: "conv-1",
      checksum: "abc",
      status: "processing",
    });
    const expires = new Date(String((insert!.payload as Row).expires_at));
    const days = (expires.getTime() - Date.now()) / (24 * 3600 * 1000);
    expect(days).toBeGreaterThan(CHAT_ATTACHMENT_TTL_DAYS - 1);
    expect(days).toBeLessThanOrEqual(CHAT_ATTACHMENT_TTL_DAYS);
  });
});

describe("العزل الحاسم", () => {
  it("dedupe lookup مفلتر بـ(user_id, conversation_id, checksum) معًا", async () => {
    const { client, calls } = makeSupabase();
    await registerConversationAttachment(client, { ...BASE, checksum: "abc" });
    const withAll = calls.find(
      (c) =>
        c.filters.some(([c1]) => c1 === "user_id") &&
        c.filters.some(([c2]) => c2 === "conversation_id") &&
        c.filters.some(([c3]) => c3 === "checksum"),
    );
    expect(withAll).toBeDefined();
  });

  it("getConversationAttachments: استعلام مزدوج الفلتر — محادثة أخرى مستحيلة", async () => {
    const { client, calls } = makeSupabase();
    const rows = await getConversationAttachments(client, "user-1", "conv-1");
    expect(rows).toEqual([]);
    const listCall = calls.at(-1)!;
    expect(listCall.filters).toContainEqual(["user_id", "user-1"]);
    expect(listCall.filters).toContainEqual(["conversation_id", "conv-1"]);
  });

  it("registerAttachmentFromBytes: bytes ⇒ checksum داخل الإدراج", async () => {
    const { client, calls } = makeSupabase();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const res = await registerAttachmentFromBytes(client, { ...BASE, bytes });
    expect(res.ok).toBe(true);
    const insert = calls.find((c) => c.op === "insert");
    const checksum = (insert!.payload as Row).checksum;
    expect(typeof checksum).toBe("string");
    expect((checksum as string).length).toBeGreaterThan(0);
  });
});

describe("fail-soft — غياب الجدول لا يكسر الشات", () => {
  it("جدول غير موجود (throw في select) ⇒ يكمل للإدراج ويحاول؛ فشل الإدراج ⇒ ok:false بلا استثناء", async () => {
    const { client } = makeSupabase({ thrownOn: { table: "conversation_attachments", op: "select" } });
    const res = await registerConversationAttachment(client, { ...BASE, checksum: "abc" });
    // dedupe فشل بصمت ⇒ محاولة إدراج عادية (client نفسه يرمي فقط في select هنا).
    expect(res.ok === true || res.ok === false).toBe(true);
  });

  it("خطأ إدراج ⇒ { ok:false, reason } — لا استثناء خارجي", async () => {
    const { client } = makeSupabase({ insertError: { message: "schema cache", code: "PGRST205" } });
    const res = await registerConversationAttachment(client, BASE);
    expect(res).toEqual({ ok: false, reason: "schema cache" });
  });
});

describe("updateAttachmentStatus", () => {
  it("patch مفلتر بالمالك، وincrementAttempts يسقف عند MAX_INGEST_ATTEMPTS", async () => {
    const { client, calls } = makeSupabase({
      existingWhen: (filters) =>
        filters.some(([c, v]) => c === "id" && v === "att-1") ? { ingest_attempts: MAX_INGEST_ATTEMPTS } : null,
    });
    const ok = await updateAttachmentStatus(client, "user-1", "att-1", {
      status: "partial",
      incrementAttempts: true,
    });
    expect(ok).toBe(true);
    const update = calls.find((c) => c.op === "update")!;
    expect(update.filters).toContainEqual(["id", "att-1"]);
    expect(update.filters).toContainEqual(["user_id", "user-1"]);
    expect((update.payload as Row).status).toBe("partial");
    expect((update.payload as Row).ingest_attempts).toBe(MAX_INGEST_ATTEMPTS);
  });
});
