import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20261223200000_content_cloud_foundation.sql"),
  "utf8",
);
const tables = [
  "knowledge_sources",
  "knowledge_items",
  "knowledge_item_versions",
  "knowledge_verifications",
  "knowledge_use_stats",
];

describe("Content Cloud Foundation migration contract", () => {
  it("creates the curated content, version, verification, and usage tables", () => {
    for (const table of tables) {
      expect(sql).toContain(`create table if not exists public.${table}`);
      expect(sql).toContain(`alter table public.${table} enable row level security`);
    }
  });

  it("separates private drafts from public approved content", () => {
    expect(sql).toContain("visibility text not null default 'private'");
    expect(sql).toContain("set visibility = 'public'");
    expect(sql).toContain("check (visibility in ('public', 'private'))");
    expect(sql).toContain("ki.status = 'approved'");
    expect(sql).toContain("ki.visibility = 'public'");
  });

  it("revokes client table privileges including PUBLIC and TRUNCATE", () => {
    for (const table of tables) {
      expect(sql).toContain(`revoke all on public.${table} from public;`);
      expect(sql).toContain(`revoke all on public.${table} from anon;`);
      expect(sql).toContain(`revoke all on public.${table} from authenticated;`);
      expect(sql).toContain(`grant select on public.${table} to authenticated;`);
      expect(sql).toContain(`grant all on public.${table} to service_role;`);
    }
    expect(sql).not.toMatch(/grant\s+(insert|update|delete|truncate)\b[^;]*\bauthenticated\b/i);
  });

  it("locks semantic retrieval to service_role and approved public rows", () => {
    expect(sql).toContain("create or replace function public.match_knowledge_items");
    expect(sql).toContain("set search_path = public, extensions, pg_temp");
    expect(sql).toContain("grant execute on function public.match_knowledge_items(vector, integer, text, text) to service_role;");
    expect(sql).toContain("revoke all on function public.match_knowledge_items(vector, integer, text, text) from public;");
    expect(sql).toContain("revoke all on function public.match_knowledge_items(vector, integer, text, text) from anon, authenticated;");
    expect(sql).not.toContain("USING (true)");
  });
});
