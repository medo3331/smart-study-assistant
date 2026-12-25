/**
 * 🛡️ اختبار هجرة 168 — حراسة محتوى SQL الأمني (ملف فقط، لا تنفيذ)
 * يضمن أن الهجرة لا تُشحن يومًا بدون: إغلاق القراءة العامة على knowledge_base،
 * سياسة المالك، فلتر المالك في match_knowledge، وأعمدة الفهم على documents.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

const SQL = readFileSync(
  path.resolve(__dirname, "../../../../db/168-academic-intelligence-foundation.sql"),
  "utf8",
);

describe("db/168 — محتوى أمني إلزامي", () => {
  it("يُسقط سياسة القراءة العامة على knowledge_base", () => {
    expect(SQL).toMatch(/drop policy if exists "Allow public read access" on public\.knowledge_base/);
  });

  it("يُسقط سياسة القراءة القديمة kb_read_samples_and_own (سياسات متسامحة تتجمع بـ OR)", () => {
    expect(SQL).toMatch(/drop policy if exists "kb_read_samples_and_own" on public\.knowledge_base/);
  });

  it("لا يبقي أي USING (true) في السياسات", () => {
    expect(SQL).not.toMatch(/for select\s+using \(true\)/i);
  });

  it("القراءة: مالك فقط + عيّنات مقصودة (user_id null و source_type sample/null)", () => {
    expect(SQL).toMatch(/user_id = auth\.uid\(\)/);
    expect(SQL).toMatch(/user_id is null and \(source_type = 'sample' or source_type is null\)/);
  });

  it("الكتابة: سياسات مالك للـ authenticated — بلا REVOKE insert من authenticated (يكسر الـ ingestion)", () => {
    expect(SQL).toMatch(/for insert to authenticated/);
    expect(SQL).toMatch(/with check \(auth\.uid\(\) = user_id\)/);
    // anon فقط من يُسقاط له حق الكتابة (insert/update/delete)
    expect(SQL).toMatch(/revoke insert, update, delete on public\.knowledge_base from anon;/);
    expect(SQL).not.toMatch(/revoke insert, update, delete on public\.knowledge_base from anon, authenticated/);
  });

  it("يُسقط التوقيع القديم لـ match_knowledge (CREATE OR REPLACE بتوقيع مختلف = overload مش استبدال)", () => {
    expect(SQL).toMatch(/drop function if exists public\.match_knowledge\(vector, integer, text\);/);
    // التوقيع القديم (بلا فلتر مالك) لازم يتساقط *قبل* إنشاء النسخة الجديدة
    expect(SQL.indexOf("drop function if exists public.match_knowledge(vector, integer, text)"))
      .toBeLessThan(SQL.indexOf("create or replace function public.match_knowledge("));
  });

  it("يُسقط صلاحية TRUNCATE من anon وauthenticated (TRUNCATE لا يخضع لـ RLS)", () => {
    expect(SQL).toMatch(/revoke truncate on public\.knowledge_base from anon, authenticated;/);
  });

  it("match_knowledge يفرض المالك (coalesce مع auth.uid)", () => {
    expect(SQL).toMatch(/kb\.user_id = coalesce\(filter_user_id, auth\.uid\(\)\)/);
    expect(SQL).toMatch(/security invoker/i);
    // ليست IMMUTABLE (تقرأ جدولًا) — السمة نفسها، لا التعليق
    expect(SQL).not.toMatch(/^\s*immutable\b/im);
    expect(SQL).toMatch(/^\s*stable\b/im);
    // سقف على match_count ضد limit ضخم
    expect(SQL).toMatch(/least\(greatest\(match_count, 1\), 50\)/);
  });

  it("صلاحيات التنفيذ: anon/public ممنوع من match_knowledge — authenticated وservice_role فقط", () => {
    expect(SQL).toMatch(
      /revoke execute on function public\.match_knowledge\(vector, integer, text, uuid, uuid\) from anon, public;/,
    );
    expect(SQL).toMatch(
      /grant execute on function public\.match_knowledge\(vector, integer, text, uuid, uuid\)\s*\n\s*to authenticated, service_role;/,
    );
  });

  it("search_path يشمل extensions (معاملات pgvector داخل الدالة)", () => {
    expect(SQL).toMatch(/set search_path = public, extensions/);
  });

  it("امتداد vector يُثبَّت في schema extensions صريحًا", () => {
    expect(SQL).toMatch(/create extension if not exists vector with schema extensions;/);
  });

  it("يضيف أعمدة الفهم على documents (checksum/classification/class_confirmed)", () => {
    expect(SQL).toMatch(/add column if not exists checksum/);
    expect(SQL).toMatch(/add column if not exists classification jsonb/);
    expect(SQL).toMatch(/add column if not exists class_confirmed/);
  });

  it("يُنشئ فهرس dedupe الفريد على (user_id, checksum)", () => {
    expect(SQL).toMatch(/create unique index if not exists documents_user_checksum_uq/);
  });

  it("يُنشئ امتداد vector (كان مفقودًا من كل الهجرات)", () => {
    expect(SQL).toMatch(/create extension if not exists vector/);
  });
});
