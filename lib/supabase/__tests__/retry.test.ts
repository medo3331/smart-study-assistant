import { describe, expect, it, vi } from "vitest";
import { createSupabaseRetryFetch } from "../retry";

function futureJwtResponse(): Response {
  return new Response(
    JSON.stringify({ code: "PGRST303", message: "JWT issued at future" }),
    { status: 401, headers: { "content-type": "application/json" } },
  );
}

function okResponse(): Response {
  return new Response(JSON.stringify({ data: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function wrappedFetch(
  fetcher: ReturnType<typeof vi.fn>,
  sleep: ReturnType<typeof vi.fn> = vi.fn(async () => {}),
) {
  return {
    sleep,
    fetch: createSupabaseRetryFetch({
      fetcher: fetcher as unknown as typeof fetch,
      sleep: sleep as (milliseconds: number) => Promise<void>,
      retryDelaysMs: [0, 0],
    }),
  };
}

describe("Supabase PGRST303 retry fetch", () => {
  it("retries a GET with PGRST303 and returns the successful response", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(futureJwtResponse())
      .mockResolvedValueOnce(okResponse());
    const { fetch, sleep } = wrappedFetch(fetcher);

    const response = await fetch("https://example.supabase.co/rest/v1/profiles");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [] });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("detects the JWT message in a nested error field", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "JWT issued at future" }), { status: 401 }),
      )
      .mockResolvedValueOnce(okResponse());
    const { fetch } = wrappedFetch(fetcher);

    const response = await fetch("https://example.supabase.co/rest/v1/profiles");

    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("retries HEAD when the gateway exposes the JWT message", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("JWT issued at future", { status: 401 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const { fetch } = wrappedFetch(fetcher);

    const response = await fetch("https://example.supabase.co/rest/v1/profiles", {
      method: "HEAD",
    });

    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "does not retry %s requests",
    async (method) => {
      const fetcher = vi.fn().mockResolvedValue(futureJwtResponse());
      const { fetch, sleep } = wrappedFetch(fetcher);

      const response = await fetch("https://example.supabase.co/rest/v1/profiles", {
        method,
        body: method === "GET" || method === "HEAD" ? undefined : "{}",
      });

      expect(response.status).toBe(401);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it("does not retry unrelated HTTP or network errors", async () => {
    const httpFetcher = vi
      .fn()
      .mockResolvedValue(new Response("server error", { status: 500 }));
    const http = wrappedFetch(httpFetcher);

    const httpResponse = await http.fetch("https://example.supabase.co/rest/v1/profiles");
    expect(httpResponse.status).toBe(500);
    expect(httpFetcher).toHaveBeenCalledTimes(1);

    const networkFetcher = vi.fn().mockRejectedValue(new TypeError("network down"));
    const network = wrappedFetch(networkFetcher);
    await expect(
      network.fetch("https://example.supabase.co/rest/v1/profiles"),
    ).rejects.toThrow("network down");
    expect(networkFetcher).toHaveBeenCalledTimes(1);
    expect(network.sleep).not.toHaveBeenCalled();
  });

  it("stops after the bounded attempts and preserves the last response body", async () => {
    const fetcher = vi.fn().mockImplementation(async () => futureJwtResponse());
    const { fetch, sleep } = wrappedFetch(fetcher);

    const response = await fetch("https://example.supabase.co/rest/v1/profiles");

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "PGRST303" });
  });

  it("uses the Request method and allows an init method override", async () => {
    const fetcher = vi.fn().mockResolvedValue(futureJwtResponse());
    const { fetch } = wrappedFetch(fetcher);
    const postRequest = new Request("https://example.supabase.co/rest/v1/profiles", {
      method: "POST",
    });

    await fetch(postRequest);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await fetch(postRequest, { method: "GET" });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
