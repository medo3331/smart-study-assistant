import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMockExecutionProvider,
  executeLabCode,
  type LabExecutionRequest,
  type LabExecutionProvider,
} from "../execution-provider";

const req: LabExecutionRequest = { language: "python", code: "print(42)", timeoutMs: 1_000 };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.restoreAllMocks());

describe("Fallback لمزود تنفيذ Coding Lab", () => {
  it("يعيد المحاولة عبر Paiza العام عندما يفشل المزود المختار بنيويًا", async () => {
    const primary: LabExecutionProvider = {
      name: "piston",
      execute: async () => ({
        ok: false,
        stdout: "",
        stderr: "",
        exitCode: null,
        timedOut: false,
        error: "PROVIDER_FAILED",
      }),
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/runners/create")) return json({ id: "fallback-1", status: "completed" });
      if (url.includes("/runners/get_details")) {
        return json({ status: "completed", result: "success", exit_code: "0", stdout: "42\n", stderr: "" });
      }
      return json({ error: "not found" }, 404);
    });

    const outcome = await executeLabCode(req, primary);
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.stdout).toBe("42\n");
    expect(outcome.provider?.name).toBe("paiza");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("لا يفعّل Fallback عند خطأ كود الطالب", async () => {
    const primary = createMockExecutionProvider(() => ({
      ok: false,
      stdout: "",
      stderr: "boom",
      exitCode: 1,
      timedOut: false,
      failurePhase: "runtime",
    }));
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const outcome = await executeLabCode(req, primary);
    expect(outcome.result.failurePhase).toBe("runtime");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
