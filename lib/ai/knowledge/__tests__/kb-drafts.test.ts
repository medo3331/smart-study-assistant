import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ingestKnowledgeDrafts } from "../kb-drafts";

type Row = Record<string, unknown>;
type DbResult = { data: unknown; error: unknown };

interface FakeOptions {
  existing?: DbResult[];
  sourceInsert?: DbResult;
  itemInsert?: DbResult;
}

function fakeService(options: FakeOptions = {}) {
  const calls = {
    sourceInserts: [] as Row[],
    itemInserts: [] as Row[],
    sourceDeletes: [] as Array<{ column: string; value: string }>,
    itemDeletes: [] as Array<{ column: string; value: string }>,
  };
  const existing = options.existing ?? [{ data: null, error: null }];
  let existingCall = 0;

  const service = {
    from: vi.fn((table: string) => {
      if (table === "knowledge_items") {
        return {
          select: () => {
            const query = {
              eq: () => query,
              maybeSingle: async () =>
                existing[Math.min(existingCall++, existing.length - 1)] ?? { data: null, error: null },
            };
            return query;
          },
          insert: (row: Row) => {
            calls.itemInserts.push(row);
            return {
              select: () => ({
                single: async () => options.itemInsert ?? { data: null, error: null },
              }),
            };
          },
          delete: () => ({
            eq: (column: string, value: string) => {
              calls.itemDeletes.push({ column, value });
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      if (table === "knowledge_sources") {
        return {
          insert: (row: Row) => {
            calls.sourceInserts.push(row);
            return {
              select: () => ({
                single: async () => options.sourceInsert ?? { data: { id: "source-1" }, error: null },
              }),
            };
          },
          delete: () => ({
            eq: (column: string, value: string) => {
              calls.sourceDeletes.push({ column, value });
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  } as unknown as SupabaseClient;

  return { service, calls };
}

function payload(item: Row = {}, extraItems: unknown[] = []) {
  return {
    items: [
      {
        topic: "Photosynthesis basics",
        content: "Photosynthesis converts light into chemical energy.",
        ...item,
      },
      ...extraItems,
    ],
  };
}

function insertedRow(overrides: Row = {}): Row {
  return {
    id: "item-1",
    topic_key: "photosynthesis-basics",
    version: 1,
    status: "draft",
    visibility: "private",
    ...overrides,
  };
}

describe("private knowledge draft ingestion", () => {
  it("forces draft + private and derives ownership from the authenticated server context", async () => {
    const { service, calls } = fakeService({ itemInsert: { data: insertedRow(), error: null } });

    const result = await ingestKnowledgeDrafts(
      service,
      payload({
        status: "approved",
        visibility: "public",
        createdBy: "attacker",
        reviewedBy: "attacker",
        version: 99,
        embedding: [0.1],
      }),
      { createdBy: "owner-1" },
    );

    expect(result.created).toEqual([{ id: "item-1", topicKey: "photosynthesis-basics" }]);
    expect(calls.itemInserts).toHaveLength(1);
    expect(calls.itemInserts[0]).toMatchObject({
      status: "draft",
      visibility: "private",
      version: 1,
      created_by: "owner-1",
    });
    expect(calls.itemInserts[0]).not.toHaveProperty("embedding");
    expect(calls.itemInserts[0]).not.toHaveProperty("reviewed_by");
  });

  it("stores an abstract source with server ownership and links it to the draft", async () => {
    const { service, calls } = fakeService({ itemInsert: { data: insertedRow(), error: null } });

    const result = await ingestKnowledgeDrafts(
      service,
      payload({
        sourceKind: "web",
        sourceLabel: "Course lecture",
        sourceUrl: "https://example.com/lecture",
        refType: "lecture",
        refId: "lecture-123",
      }),
      { createdBy: "owner-1" },
    );

    expect(result.ok).toBe(true);
    expect(calls.sourceInserts[0]).toMatchObject({
      kind: "web",
      ref_type: "lecture",
      ref_id: "lecture-123",
      url: "https://example.com/lecture",
      title: "Course lecture",
      created_by: "owner-1",
    });
    expect(calls.itemInserts[0].primary_source_id).toBe("source-1");
  });

  it("returns an existing topic/version as a duplicate without inserting public content", async () => {
    const existing = insertedRow({ id: "existing-item", status: "approved", visibility: "public" });
    const { service, calls } = fakeService({ existing: [{ data: existing, error: null }] });

    const result = await ingestKnowledgeDrafts(service, payload(), { createdBy: "owner-1" });

    expect(result.duplicates).toEqual([{ id: "existing-item", topicKey: "photosynthesis-basics" }]);
    expect(result.created).toEqual([]);
    expect(calls.itemInserts).toHaveLength(0);
  });

  it("treats a concurrent unique violation as a duplicate", async () => {
    const existing = insertedRow({ id: "concurrent-item" });
    const { service, calls } = fakeService({
      existing: [
        { data: null, error: null },
        { data: existing, error: null },
      ],
      itemInsert: { data: null, error: { code: "23505", message: "duplicate" } },
    });

    const result = await ingestKnowledgeDrafts(service, payload(), { createdBy: "owner-1" });

    expect(result.duplicates).toEqual([{ id: "concurrent-item", topicKey: "photosynthesis-basics" }]);
    expect(result.errors).toEqual([]);
    expect(calls.itemInserts).toHaveLength(1);
  });

  it("cleans up a newly inserted row if the database returns an unsafe state", async () => {
    const { service, calls } = fakeService({
      itemInsert: {
        data: insertedRow({ status: "approved", visibility: "public" }),
        error: null,
      },
    });

    const result = await ingestKnowledgeDrafts(
      service,
      payload({ sourceKind: "admin_provided", sourceLabel: "Reviewed source" }),
      { createdBy: "owner-1" },
    );

    expect(result.created).toEqual([]);
    expect(result.errors[0]?.reason).toBe("db_error");
    expect(calls.itemDeletes).toContainEqual({ column: "id", value: "item-1" });
    expect(calls.sourceDeletes).toContainEqual({ column: "id", value: "source-1" });
  });

  it("reports malformed candidates individually while preserving valid private drafts", async () => {
    const { service } = fakeService({ itemInsert: { data: insertedRow(), error: null } });

    const result = await ingestKnowledgeDrafts(
      service,
      payload({}, [{ topic: "", content: "missing topic" }, "not-an-object"]),
      { createdBy: "owner-1" },
    );

    expect(result.created).toHaveLength(1);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.every((error) => error.reason === "invalid_input")).toBe(true);
    expect(result.ok).toBe(false);
  });
});
