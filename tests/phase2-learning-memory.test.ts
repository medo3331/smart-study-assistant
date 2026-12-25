import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const rawSql = readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/20261224000000_phase2_learning_memory.sql"),
  "utf8",
);

/** Strip `--` line comments so assertions cannot match comment text. */
const sql = rawSql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

/** Extract a SQL statement block starting at `startPattern` up to the next `;`. */
function extractBlock(startPattern: RegExp): string {
  const match = sql.match(startPattern);
  if (!match || match.index === undefined) return "";
  const rest = sql.slice(match.index);
  const end = rest.indexOf(";");
  return end === -1 ? rest : rest.slice(0, end + 1);
}

const KIND_LIST = [
  "weak_topic",
  "preferred_style",
  "recent_subject",
  "recent_lesson",
  "completed_topic",
  "common_mistake",
  "goal",
  "schedule",
  "strength",
  "fact",
] as const;

describe("Phase 2 learning memory migration contract", () => {
  it("accepts every memory kind already used by the application in the kind CHECK constraint", () => {
    const constraintBlock = extractBlock(/add constraint ai_memories_kind_check/i);
    expect(constraintBlock).toMatch(/add constraint ai_memories_kind_check/i);
    for (const kind of KIND_LIST) {
      expect(constraintBlock).toContain(`'${kind}'`);
    }
  });

  it("makes the kind CHECK NOT VALID so legacy rows are preserved", () => {
    const constraintBlock = extractBlock(/add constraint ai_memories_kind_check/i);
    expect(constraintBlock).toMatch(/not valid/i);
  });

  it("adds lifecycle metadata and an owner-readable event timeline", () => {
    expect(sql).toContain("add column if not exists layer");
    expect(sql).toContain("add column if not exists source");
    expect(sql).toContain("add column if not exists confidence");
    expect(sql).toContain("add column if not exists expires_at");
    expect(sql).toContain("create or replace function public.set_ai_memories_metadata");
    expect(sql).toContain("create trigger ai_memories_set_metadata");
    expect(sql).toContain("create table if not exists public.learning_memory_events");
  });

  it("creates (not just drops) the owner-readable event policy", () => {
    const policyBlock = extractBlock(
      /create policy "learning memory events: owner reads"/i,
    );
    expect(policyBlock).toMatch(/create policy "learning memory events: owner reads"/i);
    expect(policyBlock).toMatch(/for select using \(auth\.uid\(\) = user_id\)/i);
  });

  it("locks session replacement per user and checks JWT ownership", () => {
    expect(sql).toContain("create or replace function public.replace_session_memories");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("auth.uid() <> p_user_id");
    expect(sql).toContain("delete from public.ai_memories");
  });

  it("keeps event writes and expiration maintenance service-role only", () => {
    expect(sql).toContain("revoke all on public.learning_memory_events from public, anon, authenticated");
    expect(sql).toContain("grant all on public.learning_memory_events to service_role");
    expect(sql).toContain("revoke all on function public.expire_stale_memories() from public, anon, authenticated");
    expect(sql).toContain("grant execute on function public.expire_stale_memories() to service_role");
  });
});
