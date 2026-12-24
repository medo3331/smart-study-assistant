import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createServiceClient: h.createServiceClient,
}));

import { GET } from "../route";

function request(authorization?: string) {
  return new Request("http://localhost/api/cron/downgrade-expired", {
    headers: authorization ? { authorization } : undefined,
  });
}

describe("downgrade-expired cron authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("fails closed when CRON_SECRET is missing", async () => {
    const response = await GET(request("Bearer anything"));

    expect(response.status).toBe(401);
    expect(h.createServiceClient).not.toHaveBeenCalled();
  });

  it("rejects an invalid token before touching the database", async () => {
    vi.stubEnv("CRON_SECRET", "expected-secret");

    const response = await GET(request("Bearer wrong-secret"));

    expect(response.status).toBe(401);
    expect(h.createServiceClient).not.toHaveBeenCalled();
  });

  it("allows the valid cron token", async () => {
    vi.stubEnv("CRON_SECRET", "expected-secret");
    const select = vi.fn().mockResolvedValue({ data: [], error: null });
    const lt = vi.fn().mockReturnValue({ select });
    const inValues = vi.fn().mockReturnValue({ lt });
    const eq = vi.fn().mockReturnValue({ in: inValues });
    const update = vi.fn().mockReturnValue({ eq });
    h.createServiceClient.mockReturnValue({
      from: vi.fn().mockReturnValue({ update }),
    });

    const response = await GET(request("Bearer expected-secret"));

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ value: "free" });
  });
});
