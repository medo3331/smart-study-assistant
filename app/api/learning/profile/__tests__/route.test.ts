import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const h = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createServiceClient: vi.fn(),
  getProfile: vi.fn(),
  getEvents: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/api-guard", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: h.createServiceClient }));
vi.mock("@/lib/ai/learning-memory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/learning-memory")>();
  return {
    ...actual,
    getStudentLearningProfile: h.getProfile,
    getLearningMemoryEvents: h.getEvents,
    updateStudentLearningProfile: h.update,
  };
});

import { GET, PATCH } from "../route";

const profile = {
  goal: "Pass the exam",
  subject: "Physics",
  lesson: "Waves",
  studyField: "Computing",
  stage: null,
  grade: null,
  preferredStyle: null,
  firstName: "Ahmed",
  progress: { completed: 1, total: 2 },
  memories: [],
  weaknesses: [],
};
const supabase = { userClient: true };
const service = { serviceClient: true };

function request(body: unknown) {
  return new Request("http://localhost/api/learning/profile", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("learning profile API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.requireUser.mockResolvedValue({ user: { id: "owner-1" }, supabase, response: null });
    h.createServiceClient.mockReturnValue(service);
    h.getProfile.mockResolvedValue(profile);
    h.getEvents.mockResolvedValue([]);
    h.update.mockResolvedValue({ ok: true });
  });

  it("returns the authenticated student's learning snapshot", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(h.getProfile).toHaveBeenCalledWith(supabase, "owner-1");
    expect(h.getEvents).toHaveBeenCalledWith(supabase, "owner-1");
    expect(await response.json()).toMatchObject({ profile, memories: [], weaknesses: [] });
  });

  it("returns the auth response without reading data", async () => {
    h.requireUser.mockResolvedValue({
      response: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
    });

    const response = await GET();

    expect(response.status).toBe(401);
    expect(h.getProfile).not.toHaveBeenCalled();
  });

  it("uses the authenticated id for updates and ignores client ownership fields", async () => {
    const response = await PATCH(request({ goal: "Master programming", user_id: "attacker" }));

    expect(response.status).toBe(200);
    expect(h.update).toHaveBeenCalledWith(service, "owner-1", { goal: "Master programming" });
  });

  it("rejects sensitive values before any write", async () => {
    const response = await PATCH(request({ goal: "قضيتي في المحكمة" }));

    expect(response.status).toBe(400);
    expect(h.update).not.toHaveBeenCalled();
    expect(h.createServiceClient).not.toHaveBeenCalled();
  });

  it("returns a controlled error when the update fails", async () => {
    h.update.mockResolvedValue({ ok: false, error: "database unavailable" });

    const response = await PATCH(request({ goal: "Master programming" }));

    expect(response.status).toBe(500);
  });
});
