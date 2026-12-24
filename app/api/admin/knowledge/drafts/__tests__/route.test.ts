import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const h = vi.hoisted(() => ({
  requireUser: vi.fn(),
  resolveActor: vi.fn(),
  createServiceClient: vi.fn(),
  ingest: vi.fn(),
}));

vi.mock("@/lib/api-guard", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/policy", () => ({ resolveActor: h.resolveActor }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: h.createServiceClient }));
vi.mock("@/lib/ai/knowledge/kb-drafts", () => ({ ingestKnowledgeDrafts: h.ingest }));

import { POST } from "../route";

function request(body: unknown = { items: [] }) {
  return new Request("http://localhost/api/admin/knowledge/drafts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("admin knowledge drafts route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.requireUser.mockResolvedValue({
      user: { id: "owner-1", email: "owner@example.com" },
      supabase: {},
      response: null,
    });
    h.resolveActor.mockResolvedValue({ isOwner: true, role: "owner" });
    h.createServiceClient.mockReturnValue({ service: true });
    h.ingest.mockResolvedValue({ ok: true, created: [], duplicates: [], errors: [] });
  });

  it("returns the authentication response without touching ingestion", async () => {
    h.requireUser.mockResolvedValue({
      response: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
    });

    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(h.ingest).not.toHaveBeenCalled();
  });

  it("allows only owner/admin actors", async () => {
    h.resolveActor.mockResolvedValue({ isOwner: false, role: "student" });

    const response = await POST(request());

    expect(response.status).toBe(403);
    expect(h.ingest).not.toHaveBeenCalled();
  });

  it("uses the authenticated user as owner and never trusts client ownership fields", async () => {
    h.ingest.mockResolvedValue({
      ok: true,
      created: [{ id: "item-1", topicKey: "photosynthesis-basics" }],
      duplicates: [],
      errors: [],
    });
    const source = { kind: "web" };

    const response = await POST(
      request({
        items: [{ topic: "Photosynthesis basics", content: "A valid educational explanation." }],
        source,
        createdBy: "attacker",
        status: "approved",
        visibility: "public",
      }),
    );

    expect(response.status).toBe(201);
    expect(h.ingest).toHaveBeenCalledWith(
      { service: true },
      expect.objectContaining({ createdBy: "attacker", status: "approved", visibility: "public" }),
      { createdBy: "owner-1", source },
    );
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(request("{"));

    expect(response.status).toBe(400);
    expect(h.ingest).not.toHaveBeenCalled();
  });

  it("returns 207 for a partially successful batch", async () => {
    h.ingest.mockResolvedValue({
      ok: false,
      created: [{ id: "item-1", topicKey: "valid-topic" }],
      duplicates: [],
      errors: [{ reason: "invalid_input", message: "invalid item" }],
    });

    const response = await POST(request());

    expect(response.status).toBe(207);
  });

  it("turns an unexpected ingestion failure into a controlled 500", async () => {
    h.ingest.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { message: "تعذر حفظ مسودات المعرفة. حاول مرة أخرى." },
    });
  });
});
