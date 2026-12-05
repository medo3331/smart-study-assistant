// lib/ai/knowledge/__tests__/phase5-knowledge-rls.test.ts
// Phase 5 — RLS probe (مراجعة SQL ثابتة على نمط write-lockdown):
// إثبات أن العملاء لا يكتبون، وأن الاسترجاع server-side فقط، وأن الاعتماد
// مرتبط بمراجع وسجل تحقق. المرجعان: supabase/migrations/20260426_incidents.sql
// (نمط magicly_incidents) وdb/phase4-diagnostic-answers-write-lockdown.sql
// (درس TRUNCATE: الصلاحية وحدها هي الفحص — لا تقيّمها سياسات RLS).

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const sqlPath = path.join(process.cwd(), "db", "162-phase5-knowledge-intelligence.sql");
const sql = fs.readFileSync(sqlPath, "utf8");

const TABLES = [
  "knowledge_sources",
  "knowledge_items",
  "knowledge_item_versions",
  "knowledge_verifications",
  "knowledge_use_stats",
];

function countMatches(needle: string): number {
  return sql.split(needle).length - 1;
}

describe("Phase 5 knowledge intelligence schema (static SQL review)", () => {
  it("ينشئ الجداول الخمسة بشكل idempotent", () => {
    for (const table of TABLES) {
      expect(sql).toContain(`create table if not exists public.${table}`);
    }
  });

  it("حالات knowledge_items السبع كاملة وبافتراضي draft", () => {
    expect(sql).toContain(
      "'draft', 'in_review', 'verified', 'approved', 'rejected', 'archived', 'superseded'",
    );
    expect(sql).toContain("status text not null default 'draft'");
  });

  it("الاعتماد بلا مراجع بشري محظور بقيد مستوى الصف", () => {
    expect(sql).toContain("knowledge_items_approved_requires_reviewer");
    expect(sql).toContain(
      "check (status <> 'approved' or (reviewed_by is not null and reviewed_at is not null))",
    );
  });

  it("التفرد على (topic_key, version) يمنع ازدواج الترقيم", () => {
    expect(sql).toContain("knowledge_items_topic_version_uq");
    expect(sql).toContain("on public.knowledge_items (topic_key, version)");
  });

  it("knowledge_use_stats أرقام مجمعة بلا أي عمود معرف طالب", () => {
    const start = sql.indexOf("create table if not exists public.knowledge_use_stats");
    const end = sql.indexOf(");", start);
    const tableDef = sql.slice(start, end);
    expect(tableDef).not.toContain("user_id");
    expect(tableDef).toContain("retrievals integer not null default 0");
    expect(tableDef).toContain("citations integer not null default 0");
    expect(tableDef).toContain("unique (item_id, day)");
  });

  it("knowledge_sources مراجع مجردة — لا عمود لنص محادثة", () => {
    const start = sql.indexOf("create table if not exists public.knowledge_sources");
    const end = sql.indexOf(");", start);
    const tableDef = sql.slice(start, end);
    expect(tableDef).toContain("ref_id text");
    expect(tableDef).not.toContain("message_content");
    expect(tableDef).not.toContain("transcript");
  });

  it("RLS مفعّل على الجداول الخمسة", () => {
    expect(countMatches("enable row level security")).toBeGreaterThanOrEqual(5);
  });

  // ── نمط write-lockdown: REVOKE صريح قبل أي اعتماد على RLS ──
  it("كل الصلاحيات مسحوبة من anon وauthenticated على الجداول الخمسة", () => {
    expect(countMatches("revoke all on public.")).toBeGreaterThanOrEqual(10); // 5 جداول × دورين
    for (const table of TABLES) {
      expect(sql).toContain(`revoke all on public.${table} from anon;`);
      expect(sql).toContain(`revoke all on public.${table} from authenticated;`);
    }
  });

  it("TRUNCATE مسحوب صراحة — الدرس المثبت من Phase 4.4-B", () => {
    // 5 جداول × دورين (anon + authenticated)
    expect(countMatches("truncate, trigger, references")).toBeGreaterThanOrEqual(10);
  });

  it("لا يوجد أي GRANT كتابة لـ authenticated أو anon — SELECT فقط", () => {
    // المنح الوحيد للعملاء: select (للسياسة الإدارية) — 5 مرات.
    expect(countMatches("grant select on public.")).toBe(5);
    expect(sql).not.toContain("grant insert");
    expect(sql).not.toContain("grant update");
    expect(sql).not.toContain("grant delete");
  });

  it("service_role يملك الكتابة حصرًا (نمط magicly_incidents)", () => {
    expect(countMatches("grant all on public.")).toBe(5);
    for (const table of TABLES) {
      expect(sql).toContain(`grant all on public.${table} to service_role;`);
    }
  });

  it("لا يوجد أي INSERT/UPDATE/DELETE policy للعملاء — سياسات القراءة الإدارية فقط", () => {
    expect(sql).not.toMatch(/for insert/i);
    expect(sql).not.toMatch(/for update/i);
    expect(sql).not.toMatch(/for delete/i);
    expect(sql).not.toMatch(/for all/i);
    expect(countMatches("for select")).toBe(5);
  });

  it("القراءة الإدارية عبر site_admins على الجداول الخمسة (نمط admin_read_incidents)", () => {
    expect(countMatches("from public.site_admins")).toBeGreaterThanOrEqual(5);
    expect(countMatches("to authenticated")).toBeGreaterThanOrEqual(5);
    const policyByTable: Record<string, string> = {
      knowledge_sources: "sources",
      knowledge_items: "items",
      knowledge_item_versions: "versions",
      knowledge_verifications: "verifications",
      knowledge_use_stats: "use stats",
    };
    for (const [table, policyName] of Object.entries(policyByTable)) {
      expect(sql).toContain(
        `drop policy if exists "phase5 knowledge: admins read ${policyName}" on public.${table}`,
      );
    }
  });

  it("لا سياسة عامة تتيح للعملاء قراءة حتى العناصر المعتمدة (الاسترجاع server-side فقط)", () => {
    // لا USING (true) ولا سياسة read عامة — الاسترجاع عبر service role في
    // app/api/knowledge/search الذي يفلتر approved في الكود.
    expect(sql).not.toContain("USING (true)");
    expect(sql).not.toContain("using (true)");
    expect(sql).not.toContain("status = 'approved'"); // لا سياسة RLS مشروطة بـ approved — الحجب كلي
  });

  it("Retention وROLLBACK موثقان (لا تنفيذ آلي)", () => {
    expect(sql).toContain("PROPOSED, NOT APPLIED");
    expect(sql).toContain("REVIEW BEFORE RUNNING");
    expect(sql).toContain("ROLLBACK");
    expect(sql).toContain("90 days");
  });
});
