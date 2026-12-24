import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireUser: vi.fn(),
  resolveActor: vi.fn(),
  createServiceClient: vi.fn(),
  approve: vi.fn(),
  ensureEmbedding: vi.fn(),
  after: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: h.after };
});
vi.mock("@/lib/api-guard", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/policy", () => ({ resolveActor: h.resolveActor }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: h.createServiceClient }));
vi.mock("@/lib/ai/knowledge/kb-admin-actions", () => ({
  approveKnowledgeItem: h.approve,
  isValidKnowledgeId: (id: unknown) => typeof id === "string" && id.length > 0,
}));
vi.mock("@/lib/ai/knowledge/kb-embeddings", () => ({
  ensureKnowledgeItemEmbedding: h.ensureEmbedding,
}));

import { POST } from "../route";

const id = "123e4567-e89b-12d3-a456-426614174000";
const service = { service: true };
let scheduled: (() => Promise<void>) | null = null;

function callRoute() {
  return POST(
    new Request(`http://localhost/api/admin/knowledge/${id}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes: "reviewed" }),
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("knowledge approval background embedding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scheduled = null;
    h.requireUser.mockResolvedValue({
      user: { id: "reviewer-1", email: "reviewer@example.com" },
      supabase: {},
      response: null,
    });
    h.resolveActor.mockResolvedValue({ isOwner: true, role: "admin" });
    h.createServiceClient.mockReturnValue(service);
    h.approve.mockResolvedValue({ ok: true, id, status: "approved" });
    h.ensureEmbedding.mockResolvedValue({ ok: true, id, action: "embedded" });
    h.after.mockImplementation((callback: () => Promise<void>) => {
      scheduled = callback;
    });
  });

  it("approves first and schedules embedding with the approved id", async () => {
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(h.approve).toHaveBeenCalledWith(service, id, "reviewer-1", "reviewed");
    expect(h.after).toHaveBeenCalledTimes(1);
    expect(scheduled).not.toBeNull();
    await scheduled!();
    expect(h.ensureEmbedding).toHaveBeenCalledWith(service, id);
  });

  it("keeps approval successful if the runtime cannot schedule after()", async () => {
    h.after.mockImplementation(() => {
      throw new Error("no request scope");
    });

    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, id });
  });

  it("contains background provider failures so they cannot fail the approval response", async () => {
    h.ensureEmbedding.mockRejectedValue(new Error("provider unavailable"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const response = await callRoute();
    expect(response.status).toBe(200);
    await expect(scheduled!()).resolves.toBeUndefined();

    warning.mockRestore();
  });

  it("does not approve for a non-admin actor", async () => {
    h.resolveActor.mockResolvedValue({ isOwner: false, role: "student" });

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(h.approve).not.toHaveBeenCalled();
    expect(h.after).not.toHaveBeenCalled();
  });
});
