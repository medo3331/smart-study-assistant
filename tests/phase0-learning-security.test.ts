import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20261223194600_phase0_learning_security.sql"),
  "utf8",
);
const code = sql
  .split(/\r?\n/)
  .filter((line) => !/^\s*--/.test(line))
  .join("\n");

describe("Phase 0 learning security migration contract", () => {
  it("revokes anonymous and authenticated table writes, including TRUNCATE", () => {
    expect(code).toContain("revoke all on public.skill_evidence from public;");
    expect(code).toContain("revoke all on public.user_weaknesses from public;");
    expect(code).toContain("revoke all on public.skill_evidence from anon, authenticated;");
    expect(code).toContain("revoke all on public.user_weaknesses from anon, authenticated;");
    expect(code).toContain("grant select on public.skill_evidence to authenticated;");
    expect(code).toContain("grant select on public.user_weaknesses to authenticated;");
  });

  it("removes the unsafe weaknesses policy and locks server-only evidence writers", () => {
    expect(code).toContain('drop policy if exists "Users can manage their own weaknesses"');
    expect(code).toContain("revoke all on function public.record_skill_evidence(");
    expect(code).toContain("revoke all on function public.refresh_user_skill_mastery(uuid)");
    expect(code).toContain("revoke all on function public.refresh_topic_mastery(uuid) from public;");
    expect(code).toContain("revoke all on function public.refresh_topic_mastery(uuid) from anon;");
    expect(code).toContain("grant execute on function public.refresh_topic_mastery(uuid) to authenticated;");
    expect(code).toContain("revoke all on function public.submit_diagnostic_answers(uuid, jsonb) from public;");
    expect(code).toContain("revoke all on function public.submit_diagnostic_answers(uuid, jsonb) from anon;");
    expect(code).toContain("grant execute on function public.submit_diagnostic_answers(uuid, jsonb) to authenticated;");
  });

  it("does not grant write privileges back to authenticated users", () => {
    expect(code).not.toMatch(/grant\s+(insert|update|delete|truncate)\b[^;]*\bauthenticated\b/i);
  });
});
