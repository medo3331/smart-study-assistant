// lib/lab/__tests__/paiza-provider.test.ts
//
// اختبارات مزود Paiza.io (mocked fetch — صفر شبكة حقيقية):
//   • تخطيط الطلب: POST /runners/create ثم poll get_status ثم get_details.
//   • خرائط النتائج: نجاح / خطأ تشغيل / timeout / خطأ ترجمة / استجابة مشوهة.
//   • حدود الحجم والمهلة، وغياب اللغة، وفشل البنية ⇒ PROVIDER_FAILED.
//   • اختيار المزود من env (paiza) والافتراضيات الموثقة (baseUrl/api_key).
//   • عدم تسجيل كود الطالب أو مخرجاته في أي log.

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createPaizaExecutionProvider,
  getExecutionProvider,
  isExecutionConfigured,
  mapPaizaDetails,
  PAIZA_DEFAULT_BASE_URL,
  type PistonFetch,
} from "../execution-provider";

interface CapturedCall {
  url: string;
  init?: RequestInit;
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { fetchImpl: PistonFetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fetchImpl: PistonFetch = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const OK_DETAILS = {
  id: "sess-1",
  status: "completed",
  build_result: null,
  build_stdout: null,
  build_stderr: null,
  build_exit_code: "0",
  result: "success",
  exit_code: "0",
  stdout: "42\n",
  stderr: "",
};

function paizaHandler(
  details: unknown,
  opts?: { runningPolls?: number; statusHttp?: number },
) {
  let statusCalls = 0;
  return (url: string): Response => {
    if (url.includes("/runners/create")) {
      return jsonResponse({ id: "sess-1", status: "running" });
    }
    if (url.includes("/runners/get_status")) {
      if (opts?.statusHttp) return jsonResponse({ error: "boom" }, opts.statusHttp);
      statusCalls++;
      const running = opts?.runningPolls ?? 0;
      return jsonResponse({
        id: "sess-1",
        status: statusCalls > running ? "completed" : "running",
      });
    }
    if (url.includes("/runners/get_details")) return jsonResponse(details);
    return jsonResponse({ error: "not found" }, 404);
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.LAB_EXECUTION_PROVIDER;
  delete process.env.PAIZA_API_URL;
  delete process.env.PAIZA_API_KEY;
});

describe("تخطيط الطلب إلى Paiza.io API", () => {
  it("POST /runners/create ثم poll ثم get_details — النجاح مع stdin", async () => {
    const { fetchImpl, calls } = mockFetch(paizaHandler(OK_DETAILS, { runningPolls: 1 }));
    const provider = createPaizaExecutionProvider({
      fetchImpl,
      pollIntervalMs: 1,
      pollDeadlineMs: 500,
    });

    const result = await provider.execute({
      language: "python",
      code: "a=int(input())\nprint(a+41)",
      stdin: "1\n",
      timeoutMs: 5_000,
    });

    expect(result).toEqual({
      ok: true,
      stdout: "42\n",
      stderr: "",
      exitCode: 0,
      timedOut: false,
      failurePhase: null,
    });

    const createCall = calls.find((c) => c.url.endsWith("/runners/create"))!;
    expect(createCall.url).toBe(`${PAIZA_DEFAULT_BASE_URL}/runners/create`);
    expect(createCall.init?.method).toBe("POST");
    expect(JSON.parse(createCall.init?.body as string)).toEqual({
      source_code: "a=int(input())\nprint(a+41)",
      language: "python3",
      input: "1\n",
      api_key: "guest",
    });

    // poll: get_status (2 نداءات: running ثم completed) ثم get_details.
    const statusCalls = calls.filter((c) => c.url.includes("/runners/get_status"));
    expect(statusCalls).toHaveLength(2);
    expect(statusCalls[0].url).toContain("id=sess-1");
    expect(statusCalls[0].url).toContain("api_key=guest");
    expect(calls.some((c) => c.url.includes("/runners/get_details"))).toBe(true);
    expect(provider.name).toBe("paiza");
  });

  it("يلغي trailing slash ويستخدم baseUrl/apiKey المخصصين", async () => {
    process.env.LAB_EXECUTION_PROVIDER = "paiza";
    process.env.PAIZA_API_URL = "https://paiza.internal/api/";
    process.env.PAIZA_API_KEY = "custom-key";
    // getExecutionProvider يقرأ env — نتحقق من القيم عبر اعتراض fetch العالمي.
    const calls: string[] = [];
    const bodies: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/runners/create")) {
        bodies.push(String(init?.body ?? ""));
        return jsonResponse({ id: "s", status: "completed" });
      }
      if (url.includes("/runners/get_details")) return jsonResponse(OK_DETAILS);
      return jsonResponse({ error: "unexpected" }, 404);
    });

    const provider = getExecutionProvider();
    expect(provider?.name).toBe("paiza");
    const result = await provider!.execute({ language: "python", code: "print(42)", timeoutMs: 1_000 });
    expect(result.ok).toBe(true);
    expect(calls[0]).toBe("https://paiza.internal/api/runners/create");
    expect(JSON.parse(bodies[0]).api_key).toBe("custom-key");
    expect(calls.some((u) => u.includes("/runners/get_details") && u.includes("api_key=custom-key"))).toBe(true);
  });

  it("لغات المختبر تُترجم لمعرفات Paiza الصحيحة", async () => {
    const expected: Array<[string, string]> = [
      ["python", "python3"],
      ["javascript", "javascript"],
      ["java", "java"],
      ["cpp", "cpp"],
      ["c", "c"],
    ];
    for (const [labLang, paizaLang] of expected) {
      const { fetchImpl, calls } = mockFetch(paizaHandler(OK_DETAILS));
      const provider = createPaizaExecutionProvider({ fetchImpl, pollIntervalMs: 1, pollDeadlineMs: 500 });
      const result = await provider.execute({ language: labLang, code: "x", timeoutMs: 1_000 });
      expect(result.error).toBeUndefined();
      const createCall = calls.find((c) => c.url.endsWith("/runners/create"))!;
      expect(JSON.parse(createCall.init?.body as string).language).toBe(paizaLang);
    }
  });
});

describe("خرائط نتائج Paiza", () => {
  it("خطأ تشغيل (exit_code غير صفري) ⇒ runtime مع exitCode الحقيقي", () => {
    const result = mapPaizaDetails({
      status: "completed",
      result: "failure",
      exit_code: "3",
      stdout: "bye\n",
      stderr: "boom\n",
      build_result: null,
    });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(3);
    expect(result.failurePhase).toBe("runtime");
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toBe("bye\n");
    expect(result.stderr).toBe("boom\n");
  });

  it("result=timeout ⇒ timedOut مع failurePhase runtime", () => {
    const result = mapPaizaDetails({
      status: "completed",
      result: "timeout",
      exit_code: null,
      stdout: "",
      stderr: "",
      time: "1.00",
    });
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(result.failurePhase).toBe("runtime");
  });

  it("build_result=failure ⇒ failurePhase compile مع build_stderr", () => {
    const result = mapPaizaDetails({
      status: "completed",
      result: null,
      exit_code: null,
      build_result: "failure",
      build_exit_code: "256",
      build_stdout: "",
      build_stderr: "Main.java:1: error: illegal start of expression\n",
    });
    expect(result.ok).toBe(false);
    expect(result.failurePhase).toBe("compile");
    expect(result.exitCode).toBe(256);
    expect(result.stderr).toContain("Main.java:1");
  });

  it("result=error أو استجابة مشوهة/غير مكتملة ⇒ PROVIDER_FAILED", () => {
    expect(mapPaizaDetails({ status: "completed", result: "error" }).error).toBe("PROVIDER_FAILED");
    expect(mapPaizaDetails({ status: "running", result: "success" }).error).toBe("PROVIDER_FAILED");
    expect(mapPaizaDetails(null).error).toBe("PROVIDER_FAILED");
    expect(mapPaizaDetails({ status: "completed" }).error).toBe("PROVIDER_FAILED");
  });

  it("أخطاء المزود (HTTP/شبكة/جلسة عالقة) ⇒ PROVIDER_FAILED", async () => {
    // HTTP 500 عند create
    const failing = createPaizaExecutionProvider({
      fetchImpl: async () => new Response("oops", { status: 500 }),
      pollIntervalMs: 1,
      pollDeadlineMs: 200,
    });
    expect((await failing.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 })).error).toBe(
      "PROVIDER_FAILED",
    );

    // get_status بيفضل running لحد المهلة
    const hanging = createPaizaExecutionProvider({
      fetchImpl: async () => jsonResponse({ id: "s", status: "running" }),
      pollIntervalMs: 5,
      pollDeadlineMs: 30,
    });
    expect((await hanging.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 })).error).toBe(
      "PROVIDER_FAILED",
    );

    // get_status HTTP 500
    const { fetchImpl } = mockFetch(paizaHandler(OK_DETAILS, { statusHttp: 500 }));
    const statusFail = createPaizaExecutionProvider({ fetchImpl, pollIntervalMs: 1, pollDeadlineMs: 300 });
    expect((await statusFail.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 })).error).toBe(
      "PROVIDER_FAILED",
    );

    // create بلا id
    const noId = createPaizaExecutionProvider({
      fetchImpl: async () => jsonResponse({ status: "running" }),
      pollIntervalMs: 1,
      pollDeadlineMs: 100,
    });
    expect((await noId.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 })).error).toBe(
      "PROVIDER_FAILED",
    );
  });

  it("كود أكبر من الحد ⇒ CODE_TOO_LARGE بدون أي نداء شبكة", async () => {
    let called = false;
    const provider = createPaizaExecutionProvider({
      fetchImpl: async () => {
        called = true;
        return jsonResponse({});
      },
    });
    const result = await provider.execute({
      language: "python",
      code: "x".repeat(25_000),
      timeoutMs: 1_000,
    });
    expect(result.error).toBe("CODE_TOO_LARGE");
    expect(called).toBe(false);
  });

  it("لغة غير مدعومة ⇒ PROVIDER_FAILED بدون شبكة", async () => {
    let called = false;
    const provider = createPaizaExecutionProvider({
      fetchImpl: async () => {
        called = true;
        return jsonResponse({});
      },
    });
    const result = await provider.execute({ language: "rust", code: "fn main(){}", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
    expect(called).toBe(false);
  });

  it("لا يُسجّل كود الطالب ولا مخرجاته في console", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const { fetchImpl } = mockFetch(
      paizaHandler({ ...OK_DETAILS, stdout: "SECRET_STDOUT_TOKEN\n" }),
    );
    const provider = createPaizaExecutionProvider({ fetchImpl, pollIntervalMs: 1, pollDeadlineMs: 500 });
    await provider.execute({ language: "python", code: "SECRET_CODE_TOKEN", timeoutMs: 1_000 });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("اختيار المزود — paiza", () => {
  it("LAB_EXECUTION_PROVIDER=paiza ⇒ مضبوط ويُرجع مزود paiza", () => {
    process.env.LAB_EXECUTION_PROVIDER = "paiza";
    expect(isExecutionConfigured()).toBe(true);
    expect(getExecutionProvider()?.name).toBe("paiza");
  });

  it("بدون env ⇒ paiza افتراضيًا (المختبر شغال فورًا بدون إعداد)", () => {
    expect(isExecutionConfigured()).toBe(true);
    expect(getExecutionProvider()?.name).toBe("paiza");
  });

  it("التعطيل الصريح (off/none/disabled/قيمة مجهولة) ⇒ غير مضبوط (الفشل اللطيف محفوظ)", () => {
    for (const value of ["off", "none", "disabled", "judge0"]) {
      process.env.LAB_EXECUTION_PROVIDER = value;
      expect(isExecutionConfigured()).toBe(false);
      expect(getExecutionProvider()).toBeNull();
    }
  });
});
