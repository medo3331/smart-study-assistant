/**
 * 🔐 اختبار عقد ملف الهجرة db/chat-message-limits.sql + توصيل العدّاد المشترك
 *
 * يثبت (بدون تنفيذ أي SQL — قراءة ملفات فقط):
 *   1) الأربع دوال RPC موجودة بتوقيعاتها الدقيقة (consume/refund/bump/status).
 *   2) أذونات الدوال: REVOKE من public و anon + GRANT لـ authenticated و
 *      service_role فقط — لا استدعاء مجهول.
 *   3) SECURITY DEFINER + search_path آمن + تحقق هوية (auth.uid()).
 *   4) RLS مُفعّل على الجدولين chat_message_events و chat_usage_daily.
 *   5) قفل استشاري (pg_advisory_xact_lock) للذرية.
 *   6) العدّاد **مشترك فعلاً**: راوتات الشات الثلاثة (chat / ai / unified-ai)
 *      تستخدم consumeChatMessageSlot من lib/ai/chat-usage — عدّاد واحد،
 *      لا عدّاد مستقل لكل مدخل.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const sql = readFileSync(path.resolve("db/chat-message-limits.sql"), "utf8");

const FUNCTION_SIGNATURES = [
  "public.consume_chat_message_slot(uuid, text)",
  "public.refund_chat_message_slot(uuid, uuid)",
  "public.bump_chat_daily_usage(uuid, text, numeric, numeric, numeric, boolean, bigint, bigint)",
  "public.get_chat_usage_status(uuid)",
];

describe("هجرة حدود الرسائل — الأذونات والعقد الأمني", () => {
  it("الأربع دوال معرفة بـ create or replace function", () => {
    for (const fn of FUNCTION_SIGNATURES) {
      const name = fn.replace("public.", "").replace(/\(.*/, "");
      expect(sql).toMatch(new RegExp(`create or replace function\\s+public\\.${name}\\(`, "i"));
    }
  });

  it("REVOKE EXECUTE من public و anon لكل دالة — بالتوقيع الدقيق", () => {
    for (const fn of FUNCTION_SIGNATURES) {
      expect(sql.toLowerCase()).toContain(`revoke execute on function ${fn} from public, anon`);
    }
  });

  it("GRANT EXECUTE لـ authenticated و service_role فقط لكل دالة", () => {
    for (const fn of FUNCTION_SIGNATURES) {
      expect(sql.toLowerCase()).toContain(`grant execute on function ${fn} to authenticated, service_role`);
    }
  });

  it("SECURITY DEFINER مع search_path آمن (مؤهل — public ثم pg_temp)", () => {
    expect(sql).toMatch(/security definer/i);
    expect(sql).toMatch(/set\s+search_path\s*=\s*public,\s*pg_temp/i);
  });

  it("تحقق هوية المستخدم (auth.uid()) داخل الدوال", () => {
    expect(sql).toMatch(/auth\.uid\(\)/);
  });

  it("قفل استشاري على مستوى المعاملة للذرية", () => {
    expect(sql).toMatch(/pg_advisory_xact_lock/);
  });

  it("RLS مُفعّل على الجدولين وسياسة قارنة بهوية المستخدم", () => {
    expect(sql).toMatch(/enable row level security/i);
    expect(sql).toMatch(/create table[\s\S]*?chat_message_events[\s\S]*?\);/);
    expect(sql).toMatch(/chat_usage_daily/);
    expect(sql).toMatch(/auth\.uid\(\)\s*=\s*(p_)?user_id/i);
  });

  it("Idempotency — فريد على مفتاح الطلب لمنع الشغلل المزدوجة", () => {
    expect(sql).toMatch(/idempotency_key/i);
    expect(sql).toMatch(/unique/i);
  });
});

describe("العدّاد المشترك — راوت واحد لكل مداخل الشات", () => {
  const ROUTES = ["app/api/chat/route.ts", "app/api/ai/route.ts", "app/api/unified-ai/route.ts"];

  it("الثلاثة راوتات تستورد consumeChatMessageSlot من lib/ai/chat-usage", () => {
    for (const route of ROUTES) {
      const src = readFileSync(path.resolve(route), "utf8");
      expect(src, `${route} must consume the shared slot`).toContain("consumeChatMessageSlot");
      expect(src, `${route} must refund the shared slot`).toContain("refundChatMessageSlot");
      expect(src, `${route} must import from the shared module`).toContain('@/lib/ai/chat-usage');
    }
  });

  it("lib/ai/chat-usage يستدعي RPC العدّاد المشترك consume_chat_message_slot", () => {
    const src = readFileSync(path.resolve("lib/ai/chat-usage.ts"), "utf8");
    expect(src).toContain('"consume_chat_message_slot"');
    expect(src).toContain('"refund_chat_message_slot"');
    expect(src).toContain('"bump_chat_daily_usage"');
  });

  it("ثابت الحد 100/5h معرف مرة واحدة في الوحدة المشتركة", () => {
    const src = readFileSync(path.resolve("lib/ai/chat-usage.ts"), "utf8");
    expect(src).toContain("CHAT_ROLLING_LIMIT = 100");
    expect(src).toContain("CHAT_ROLLING_WINDOW_HOURS = 5");
  });

  it("مفتاح الـ idempotency يتولد في السيرفر (UUID لكل طلب) داخل الوحدة المشتركة", () => {
    const src = readFileSync(path.resolve("lib/ai/chat-usage.ts"), "utf8");
    expect(src).toMatch(/randomUUID/);
    expect(src).toMatch(/p_idempotency_key/);
  });
});
