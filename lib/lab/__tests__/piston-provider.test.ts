// lib/lab/__tests__/piston-provider.test.ts
//
// Phase 4 — اختبارات مزود Piston الحقيقي ( mocked fetch — صفر شبكة حقيقية):
//   • تخطيط الطلب إلى عقد Piston API v2 (/execute + /runtimes).
//   • حل الإصدارات: تجاوز env، اكتشاف /runtimes بأعلى إصدار، كاش، عدم اختراع.
//   • خرائط الفشل: compile / runtime / timeout (SIGKILL) / استجابة مشوهة.
//   • حدود الحجم والمهلة، وفشل بنية ⇒ PROVIDER_FAILED (refund + 502 في الراوت).
//   • عدم تسجيل كود الطالب أو مخرجات المزود في أي log.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createPistonExecutionProvider,
  getExecutionProvider,
  isExecutionConfigured,
  mapPistonExecuteResponse,
  resolvePistonVersion,
  comparePistonVersions,
  resetPistonRuntimesCacheForTests,
  type PistonFetch,
  type PistonRuntimeInfo,
} from "../execution-provider";
import { LAB_LIMITS } from "../limits";

const BASE = "https://piston.test/api/v2";

interface CapturedCall {
  url: string;
  init?: RequestInit;
}

/** مزود fetch مزيف يسجّل النداءات ويرد حسب handler. */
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

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const RUNTIMES: PistonRuntimeInfo[] = [
  { language: "python", version: "3.9.1", aliases: ["py"] },
  { language: "python", version: "3.12.0", aliases: ["py"] },
  { language: "javascript", version: "15.10.0", aliases: ["js", "node"] },
  { language: "c++", version: "10.2.0", aliases: ["cpp"] },
];

function pistonHandler(extra?: (url: string) => Response | null) {
  return (url: string): Response => {
    if (url.endsWith("/runtimes")) return jsonResponse(RUNTIMES);
    if (url.endsWith("/execute")) {
      return jsonResponse({
        language: "python",
        version: "3.12.0",
        run: { stdout: "1\n2\n", stderr: "", code: 0, signal: null, output: "1\n2\n" },
      });
    }
    return extra?.(url) ?? jsonResponse({ error: "not found" }, 404);
  };
}

beforeEach(() => {
  // الكاش أصبح مشتركًا على مستوى الوحدة — إعادة تهيئته بين الاختبارات.
  resetPistonRuntimesCacheForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.PISTON_VERSION_PYTHON;
  delete process.env.LAB_EXECUTION_PROVIDER;
  delete process.env.PISTON_API_URL;
});

describe("تخطيط الطلب إلى عقد Piston API v2", () => {
  it("POST /execute بـ language/version/files/stdin/وقت التشغيل", async () => {
    process.env.PISTON_VERSION_PYTHON = "3.12.0"; // تجنب نداء /runtimes
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });

    const result = await provider.execute({
      language: "python",
      code: "print(1)",
      stdin: "5\n",
      timeoutMs: 5_000,
    });

    expect(result.ok).toBe(true);
    const execCall = calls.find((c) => c.url.endsWith("/execute"))!;
    expect(execCall.init?.method).toBe("POST");
    const body = JSON.parse(execCall.init?.body as string);
    expect(body.language).toBe("python");
    expect(body.version).toBe("3.12.0");
    expect(body.files).toEqual([{ name: "main.py", content: "print(1)" }]);
    expect(body.stdin).toBe("5\n");
    expect(body.run_timeout).toBe(5_000);
    expect(body.compile_timeout).toBe(LAB_LIMITS.compileTimeoutMs);
  });

  it("يلغي trailing slash من قاعدة المزود", async () => {
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE + "///", fetchImpl });
    await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(calls[0].url).toBe(`${BASE}/execute`);
  });

  it("لغات المختبر تُترجم لأسماء Piston وملفات الدخول الصحيحة", async () => {
    process.env.PISTON_VERSION_JAVA = "17.0.0";
    const { fetchImpl, calls } = mockFetch(() =>
      jsonResponse({ run: { stdout: "", stderr: "", code: 0, signal: null } }),
    );
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await provider.execute({ language: "java", code: "class Main {}", timeoutMs: 1_000 });
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body.language).toBe("java");
    expect(body.files[0].name).toBe("Main.java");
  });
});

describe("حل إصدارات اللغات — لا اختراع أبدًا", () => {
  it("تجاوز env يغلب الاكتشاف ولا يستدعي /runtimes", async () => {
    process.env.PISTON_VERSION_PYTHON = "3.11.9";
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(calls.some((c) => c.url.endsWith("/runtimes"))).toBe(false);
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body.version).toBe("3.11.9");
  });

  it("اكتشاف /runtimes يختار أعلى إصدار مطابق", async () => {
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    const body = JSON.parse(calls.find((c) => c.url.endsWith("/execute"))!.init?.body as string);
    expect(body.version).toBe("3.12.0"); // أعلى من 3.9.1
  });

  it("الكاش يمنع نداء /runtimes متكررًا داخل نفس المزود", async () => {
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    await provider.execute({ language: "python", code: "print(2)", timeoutMs: 1_000 });
    expect(calls.filter((c) => c.url.endsWith("/runtimes")).length).toBe(1);
  });

  it("لغة غير موجودة في /runtimes ⇒ PROVIDER_FAILED (لا إصدار مخترع)", async () => {
    const { fetchImpl } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const result = await provider.execute({ language: "c", code: "int main(){}", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
    expect(result.ok).toBe(false);
  });

  it("نداء /runtimes له مهلة bounded (AbortSignal)", async () => {
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    const runtimesCall = calls.find((c) => c.url.endsWith("/runtimes"))!;
    expect(runtimesCall.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("فشل نداء /runtimes (انقطاع/مهلة) ⇒ PROVIDER_FAILED لطيف", async () => {
    const { fetchImpl } = mockFetch((url) => {
      if (url.endsWith("/runtimes")) return Promise.reject(new Error("network down"));
      return jsonResponse({ run: { stdout: "", stderr: "", code: 0, signal: null } });
    });
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
    expect(result.ok).toBe(false);
  });

  it("الكاش مشترك بين instances المزود (getExecutionProvider ينشئ instance لكل طلب)", async () => {
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    // محاكاة سلوك الإنتاج: instance جديد لكل تنفيذ.
    const providerA = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const providerB = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await providerA.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    await providerB.execute({ language: "python", code: "print(2)", timeoutMs: 1_000 });
    expect(calls.filter((c) => c.url.endsWith("/runtimes")).length).toBe(1);
  });

  it("سقف الحجم بالباايت: استجابة execute متعددة الباايتات فوق 512KB ⇒ PROVIDER_FAILED", async () => {
    // 300 ألف محرف عربي = ~600KB باايت، أقل من 512K محرف — يجب الرفض بالباايت.
    const bigText =
      '{"run":{"stdout":"' + "أ".repeat(300_000) + '","stderr":"","code":0,"signal":null}}';
    expect(bigText.length).toBeLessThan(512 * 1024); // المحارف داخل السقف
    const { fetchImpl } = mockFetch(
      () => new Response(bigText, { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
  });

  it("سقف الحجم بالباايت: استجابة /runtimes متعددة الباايتات فوق 512KB ⇒ PROVIDER_FAILED", async () => {
    const bigText =
      '[{"language":"python","version":"3.12.0","aliases":["' + "أ".repeat(300_000) + '"]}]';
    expect(bigText.length).toBeLessThan(512 * 1024);
    const { fetchImpl } = mockFetch(
      (url) =>
        url.endsWith("/runtimes")
          ? new Response(bigText, { status: 200, headers: { "Content-Type": "application/json" } })
          : jsonResponse({ run: { stdout: "", stderr: "", code: 0, signal: null } }),
    );
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
  });

  it("resolvePistonVersion نقي: أعلى إصدار + مطابقة aliases + env", () => {
    expect(resolvePistonVersion("python", RUNTIMES, null)).toBe("3.12.0");
    expect(resolvePistonVersion("py", RUNTIMES, null)).toBe("3.12.0"); // عبر alias
    expect(resolvePistonVersion("python", RUNTIMES, "3.10.4")).toBe("3.10.4");
    expect(resolvePistonVersion("rust", RUNTIMES, null)).toBeNull();
    expect(comparePistonVersions("3.12.0", "3.9.1")).toBeGreaterThan(0);
    expect(comparePistonVersions("10.2.0", "9.9.9")).toBeGreaterThan(0);
  });
});

describe("خرائط نتائج التنفيذ", () => {
  it("نجاح: run code 0 ⇒ ok true", () => {
    const result = mapPistonExecuteResponse({
      run: { stdout: "hello", stderr: "", code: 0, signal: null },
    });
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("hello");
    expect(result.failurePhase).toBeNull();
  });

  it("فشل ترجمة: compile code ≠ 0 ⇒ failurePhase compile ومخرجات compile", () => {
    const result = mapPistonExecuteResponse({
      compile: { stdout: "", stderr: "error: expected ';'", code: 1, signal: null },
      run: { stdout: "", stderr: "", code: 0, signal: null },
    });
    expect(result.ok).toBe(false);
    expect(result.failurePhase).toBe("compile");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("expected ';'");
  });

  it("فشل تشغيل: run code ≠ 0 ⇒ failurePhase runtime", () => {
    const result = mapPistonExecuteResponse({
      run: { stdout: "", stderr: "Traceback...", code: 1, signal: null },
    });
    expect(result.ok).toBe(false);
    expect(result.failurePhase).toBe("runtime");
    expect(result.exitCode).toBe(1);
  });

  it("مهلة المزود: signal SIGKILL ⇒ timedOut (تقريب Piston الموثق)", () => {
    const result = mapPistonExecuteResponse({
      run: { stdout: "", stderr: "", code: null, signal: "SIGKILL" },
    });
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.error).toBeUndefined();
  });

  it("استجابة مشوهة (بلا run أو code/signal) ⇒ PROVIDER_FAILED", () => {
    expect(mapPistonExecuteResponse({}).error).toBe("PROVIDER_FAILED");
    expect(mapPistonExecuteResponse({ run: { stdout: "x" } }).error).toBe("PROVIDER_FAILED");
    expect(mapPistonExecuteResponse(null).error).toBe("PROVIDER_FAILED");
  });

  it("مخرجات المزود تُقص عند حدود LAB_LIMITS", () => {
    const result = mapPistonExecuteResponse({
      run: { stdout: "a".repeat(LAB_LIMITS.maxStdoutChars + 100), stderr: "b".repeat(LAB_LIMITS.maxStderrChars + 100), code: 0, signal: null },
    });
    expect(result.stdout.length).toBe(LAB_LIMITS.maxStdoutChars);
    expect(result.stderr.length).toBe(LAB_LIMITS.maxStderrChars);
  });
});

describe("فشل بنية المزود ⇒ PROVIDER_FAILED (refund + 502 في الراوت)", () => {
  it("HTTP غير موفق ⇒ PROVIDER_FAILED", async () => {
    const { fetchImpl } = mockFetch(() => jsonResponse({ error: "boom" }, 500));
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
  });

  it("انقطاع الشبكة ⇒ PROVIDER_FAILED (لا رمي استثناء)", async () => {
    const { fetchImpl } = mockFetch(() => Promise.reject(new Error("network down")));
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
  });

  it("مهلة النداء (abort) ⇒ PROVIDER_FAILED وليس timeout زائف", async () => {
    const { fetchImpl } = mockFetch(() =>
      Promise.reject(new DOMException("The operation was aborted", "TimeoutError")),
    );
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
    expect(result.timedOut).toBe(false);
  });

  it("استجابة JSON مشوهة ⇒ PROVIDER_FAILED", async () => {
    const { fetchImpl } = mockFetch(() => new Response("<html>not json</html>", { status: 200 }));
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
  });

  it("استجابة ضخمة (content-length) ⇒ PROVIDER_FAILED", async () => {
    const { fetchImpl } = mockFetch(
      () => new Response("x", { status: 200, headers: { "content-length": String(1024 * 1024) } }),
    );
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
  });

  it("كود أكبر من الحد ⇒ CODE_TOO_LARGE بدون أي نداء شبكة", async () => {
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const result = await provider.execute({
      language: "python",
      code: "a".repeat(21 * 1024),
      timeoutMs: 1_000,
    });
    expect(result.error).toBe("CODE_TOO_LARGE");
    expect(calls.length).toBe(0);
  });

  it("لغة غير مدعومة في المختبر ⇒ PROVIDER_FAILED بدون نداء", async () => {
    const { fetchImpl, calls } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    const result = await provider.execute({ language: "ruby", code: "puts 1", timeoutMs: 1_000 });
    expect(result.error).toBe("PROVIDER_FAILED");
    expect(calls.length).toBe(0);
  });
});

describe("التكوين عبر env", () => {
  it("piston بدون PISTON_API_URL ⇒ غير مضبوط (503 + refund في الراوت)", () => {
    process.env.LAB_EXECUTION_PROVIDER = "piston";
    delete process.env.PISTON_API_URL;
    expect(isExecutionConfigured()).toBe(false);
    expect(getExecutionProvider()).toBeNull();
  });

  it("piston مع PISTON_API_URL ⇒ مزود piston", () => {
    process.env.LAB_EXECUTION_PROVIDER = "piston";
    process.env.PISTON_API_URL = BASE;
    expect(isExecutionConfigured()).toBe(true);
    expect(getExecutionProvider()?.name).toBe("piston");
  });

  it("mock ما زال يعمل كما كان", () => {
    process.env.LAB_EXECUTION_PROVIDER = "mock";
    expect(isExecutionConfigured()).toBe(true);
    expect(getExecutionProvider()?.name).toBe("mock");
  });

  it("قيمة مجهولة ⇒ null", () => {
    process.env.LAB_EXECUTION_PROVIDER = "judge0";
    expect(getExecutionProvider()).toBeNull();
    expect(isExecutionConfigured()).toBe(false);
  });
});

describe("خصوصية السجلات — لا كود ولا مخرجات في أي log", () => {
  it("النداء الناجح لا يستدعي أي دالة console", async () => {
    const spies = {
      log: vi.spyOn(console, "log").mockImplementation(() => {}),
      warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
      error: vi.spyOn(console, "error").mockImplementation(() => {}),
    };
    process.env.PISTON_VERSION_PYTHON = "3.12.0";
    const { fetchImpl } = mockFetch(pistonHandler());
    const provider = createPistonExecutionProvider({ baseUrl: BASE, fetchImpl });
    await provider.execute({ language: "python", code: "print('secret-student-code')", timeoutMs: 1_000 });
    expect(spies.log).not.toHaveBeenCalled();
    expect(spies.warn).not.toHaveBeenCalled();
    expect(spies.error).not.toHaveBeenCalled();
  });
});
