// lib/lab/execution-provider.ts
//
// Phase 8 — Coding Lab: واجهة مزود التنفيذ المعزول.
//
// القاعدة الصارمة (قرار المستخدم): **لا تنفيذ كود على سيرفر تطبيق Next.js
// أبدًا** — كل تنفيذ يمر عبر مزود معزول خارجي عبر fetch سيرفر-سايد، بنفس
// نمط lib/ai/web-search.ts (مفتاح env + isConfigured + timeout + فشل لطيف).
//
// المزودات المدعومة (بموافقة المستخدم الصريحة — Phase 4):
//   • "mock"     — تنفيذ وهمي حتمي للاختبارات والتطوير المحلي.
//   • "piston"   — مزود Piston API v2 خارجي (POST /execute + GET /runtimes).
//                  يحتاج LAB_EXECUTION_PROVIDER=piston + PISTON_API_URL
//                  (رابط قاعدة مزود Piston، مثل https://host/api/v2).
//                  إصدارات اللغات: تجاوز اختياري عبر PISTON_VERSION_<LANG>
//                  (مثال PISTON_VERSION_PYTHON)، وإلا يُكتشف من /runtimes
//                  مع كاش — لا تُخترع إصدارات أبدًا.
//                  ⚠️ لا يوجد افتراضي مخفي لرابط Piston العام — القناة العامة
//                  لم تعد متاحة مجانًا، فالإعداد المطلوب وصريح.
//
// عقد النتيجة: stdout/stderr نصوص خام من المزود — هي بيانات غير موثوقة
// دائمًا (قد يكتبها كود الطالب). تدخل البرومبت — إن دخل — داخل
// untrustedEnvelope فقط (Phase 4.1)، ولا يُثق بها كتعليمات أبدًا.
//
// الأمان: لا يُسجَّل كود الطالب ولا مخرجات المزود في أي log — المزود لا
// يكتب console أبدًا. حدود الحجم والمهلة تُفرض سيرفر-سايد دائمًا.

export interface LabExecutionRequest {
  language: string;
  code: string;
  /** مدخل قياسي للاختبار الواحد — كل اختبار = تنفيذ مستقل. */
  stdin?: string;
  /** سقف زمن التشغيل — يفرضه السيرفر أيًا كان المزود. */
  timeoutMs: number;
}

export interface LabExecutionResult {
  /** exitCode === 0 ولم تنتهِ المهلة ولا أخطاء بنية. */
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  /** طور الفشل عندما يميزه المزود (ترجمة قبل التشغيل مثلًا). */
  failurePhase?: "compile" | "runtime" | null;
  /** أخطاء بنية — ليست من كود الطالب: مزود غير مضبوط/فشل نداء/كود أكبر من الحد. */
  error?: "EXECUTION_NOT_CONFIGURED" | "PROVIDER_FAILED" | "CODE_TOO_LARGE";
}

export interface LabExecutionProvider {
  /** اسم المزود — للتسجيل والتشخيص فقط. */
  readonly name: string;
  execute(req: LabExecutionRequest): Promise<LabExecutionResult>;
}

/* -------------------------------------------------------------------------- */
/* حدود الكود — من مصدر الحدود الموحد                                          */
/* -------------------------------------------------------------------------- */

import { MAGIC_ACTION_LIMITS } from "@/lib/agent/actions";
import { LAB_LIMITS } from "./limits";

/** حجم الكود بالبايت (لا بالحروف) — الحد من MAGIC_ACTION_LIMITS.maxLabCodeBytes. */
export function codeByteLength(code: string): number {
  try {
    return new TextEncoder().encode(code).length;
  } catch {
    // TextEncoder متاح في Node 18+ والمتصفح — fallback نظيف فقط.
    return code.length;
  }
}

export function isCodeWithinLimits(code: string): boolean {
  return codeByteLength(code) > 0 && codeByteLength(code) <= MAGIC_ACTION_LIMITS.maxLabCodeBytes;
}

/* -------------------------------------------------------------------------- */
/* مزود mock — تنفيذ وهمي حتمي (للتطوير والاختبارات فقط)                      */
/* -------------------------------------------------------------------------- */

export type MockExecutionHandler = (req: LabExecutionRequest) => Partial<LabExecutionResult> | null;

/**
 * مزود mock حتمي — **لا ينفّذ الكود إطلاقًا**. يعيد مخرجات ثابتة أو ما يعيده
 * handler الاختبار (لنجعل المزود يرجع أي stderr نريده في اختبارات العزل).
 * استخدام التطبيق المحلي: LAB_EXECUTION_PROVIDER=mock — والنتيجة موسومة
 * MOCK لكي لا تُخطئ أي واجهة فتعاملها كتشغيل حقيقي.
 */
export function createMockExecutionProvider(handler?: MockExecutionHandler): LabExecutionProvider {
  return {
    name: "mock",
    async execute(req: LabExecutionRequest): Promise<LabExecutionResult> {
      if (!isCodeWithinLimits(req.code)) {
        return { ok: false, stdout: "", stderr: "", exitCode: null, timedOut: false, error: "CODE_TOO_LARGE" };
      }
      const override = handler ? handler(req) : null;
      if (override) {
        return {
          ok: override.ok ?? true,
          stdout: override.stdout ?? "",
          stderr: override.stderr ?? "",
          exitCode: override.exitCode ?? 0,
          timedOut: override.timedOut ?? false,
          failurePhase: override.failurePhase ?? null,
          error: override.error,
        };
      }
      return {
        ok: true,
        stdout: "MOCK_EXECUTION_OUTPUT",
        stderr: "",
        exitCode: 0,
        timedOut: false,
        failurePhase: null,
      };
    },
  };
}

/* -------------------------------------------------------------------------- */
/* مزود Piston API v2 — تنفيذ معزول خارجي (بموافقة المستخدم Phase 4)            */
/* -------------------------------------------------------------------------- */

/** عقد Piston API v2 — https://piston.readthedocs.io/en/latest/api-v2/ */
export interface PistonRuntimeInfo {
  language: string;
  version: string;
  aliases?: string[];
}

interface PistonStageResult {
  stdout?: unknown;
  stderr?: unknown;
  code?: unknown;
  signal?: unknown;
  output?: unknown;
}

interface PistonExecuteResponse {
  run?: PistonStageResult;
  compile?: PistonStageResult;
}

/** ترجمة لغة المختبر إلى لغة Piston + اسم ملف الدخول. */
const PISTON_LANGUAGES: Readonly<Record<string, { language: string; fileName: string; envKey: string }>> = {
  python: { language: "python", fileName: "main.py", envKey: "PISTON_VERSION_PYTHON" },
  javascript: { language: "javascript", fileName: "main.js", envKey: "PISTON_VERSION_JAVASCRIPT" },
  java: { language: "java", fileName: "Main.java", envKey: "PISTON_VERSION_JAVA" },
  cpp: { language: "c++", fileName: "main.cpp", envKey: "PISTON_VERSION_CPP" },
  c: { language: "c", fileName: "main.c", envKey: "PISTON_VERSION_C" },
};

/** سقف حجم استجابة المزود — فوقه فشل بنية (حماية من فيضان الذاكرة). */
const PISTON_MAX_RESPONSE_BYTES = 512 * 1024;
/** عمر كاش اكتشاف الرuntimes. */
const PISTON_RUNTIMES_TTL_MS = 10 * 60_000;
/** مهلة النداء لاكتشاف /runtimes — bounded مثل باقي النداءات. */
const PISTON_RUNTIMES_TIMEOUT_MS = 10_000;
/** هامش مهلة النداء فوق مجموع مهل المزود (compile + run). */
const PISTON_FETCH_GRACE_MS = 5_000;

export type PistonFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface PistonProviderOptions {
  /** قاعدة API v2 — من PISTON_API_URL، بلا أي افتراضي مخفي. */
  baseUrl: string;
  /** حقن fetch للاختبارات (mocked network) — الافتراضي fetch العالمي. */
  fetchImpl?: PistonFetch;
}

function providerFailedResult(): LabExecutionResult {
  return { ok: false, stdout: "", stderr: "", exitCode: null, timedOut: false, error: "PROVIDER_FAILED" };
}

/** مقارنة إصدارات شبه دلالية بأرقامها — "3.12.0" > "3.9.1". */
export function comparePistonVersions(a: string, b: string): number {
  const pa = a.match(/\d+/g)?.map(Number) ?? [];
  const pb = b.match(/\d+/g)?.map(Number) ?? [];
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return a.localeCompare(b);
}

/**
 * حل إصدار اللغة من قائمة /runtimes — أعلى إصدار مطابق، أو null لو لا يوجد.
 * envVersion (تجاوز PISTON_VERSION_<LANG>) يغلب الاكتشاف — قرار المشغّل.
 * **لا يُخترع أي إصدار**: القيمة دائمًا من /runtimes أو من env الصريح.
 */
export function resolvePistonVersion(
  pistonLanguage: string,
  runtimes: readonly PistonRuntimeInfo[],
  envVersion?: string | null,
): string | null {
  if (envVersion && envVersion.trim()) return envVersion.trim();
  const candidates = runtimes.filter(
    (r) =>
      r.language === pistonLanguage ||
      (Array.isArray(r.aliases) && r.aliases.includes(pistonLanguage)),
  );
  if (candidates.length === 0) return null;
  return [...candidates].sort((x, y) => comparePistonVersions(y.version, x.version))[0].version;
}

/** تحويل مرحلة Piston (run/compile) إلى حقول آمنة — النصوص مقصوصة. */
function stageText(value: unknown, maxChars: number): string {
  if (typeof value !== "string") return "";
  return value.length > maxChars ? value.slice(0, maxChars) : value;
}

/**
 * خرائط استجابة Piston /execute إلى عقد LabExecutionResult.
 * نقي وحتمي — قابل للاختبار بلا شبكة.
 *
 *   • compile فاشل (code ≠ 0 أو signal) ⇒ failurePhase "compile".
 *   • run انتهى بـ SIGKILL ⇒ timedOut (Piston يقتل processes المنتهية
 *     مهلتها بـ SIGKILL — تقريب موثق، وليس علامة صريحة في API v2).
 *   • run فاشل ⇒ failurePhase "runtime" مع exitCode الحقيقي.
 *   • استجابة مشوهة (بلا run أو code غير رقمي) ⇒ PROVIDER_FAILED.
 */
export function mapPistonExecuteResponse(json: unknown): LabExecutionResult {
  const res = json as PistonExecuteResponse | null;
  const run = res?.run;
  if (!run || typeof run !== "object") return providerFailedResult();

  const runCode = typeof run.code === "number" ? run.code : null;
  const runSignal = typeof run.signal === "string" ? run.signal : null;
  if (runCode === null && runSignal === null) return providerFailedResult();

  const compile = res?.compile && typeof res.compile === "object" ? res.compile : null;
  const compileFailed =
    compile !== null &&
    ((typeof compile.code === "number" && compile.code !== 0) ||
      (typeof compile.signal === "string" && compile.signal !== null));

  const timedOut = runSignal === "SIGKILL";
  const runFailed = !timedOut && (runCode !== 0 || runSignal !== null);

  const ok = !timedOut && !compileFailed && !runFailed;
  const failurePhase = compileFailed ? "compile" : runFailed ? "runtime" : null;

  // عند فشل الترجمة نعرض مخرجات مرحلة compile؛ وإلا مخرجات run.
  const stage = compileFailed && compile ? compile : run;
  return {
    ok,
    stdout: stageText(stage.stdout, LAB_LIMITS.maxStdoutChars),
    stderr: stageText(stage.stderr, LAB_LIMITS.maxStderrChars),
    exitCode: compileFailed && compile && typeof compile.code === "number" ? compile.code : runCode,
    timedOut,
    failurePhase,
  };
}

/**
 * كاش /runtimes **مشترك على مستوى الوحدة** — getExecutionProvider ينشئ مزودًا
 * جديدًا في كل طلب، والكاش داخل instance كان سيُفقد فورًا. الكاش يحوي بيانات
 * عامة من المزود فقط (أسماء/إصدارات لغات) — لا بيانات مستخدمين، فلا تسريب
 * بين المستخدمين. مفصول بحسب baseUrl حتى لا يخدمhost مختلف قائمة host آخر.
 */
interface RuntimesCacheEntry {
  at: number;
  baseUrl: string;
  list: PistonRuntimeInfo[];
}
let sharedRuntimesCache: RuntimesCacheEntry | null = null;

/** لإعادة التهيئة في الاختبارات فقط — ليس جزءًا من عقد التشغيل. */
export function resetPistonRuntimesCacheForTests(): void {
  sharedRuntimesCache = null;
}

/** هل نص الاستجابة داخل سقف الحجم — بالمحارف **وبالبايت** معًا. */
function withinResponseCap(text: string): boolean {
  return (
    text.length <= PISTON_MAX_RESPONSE_BYTES &&
    codeByteLength(text) <= PISTON_MAX_RESPONSE_BYTES
  );
}

/**
 * اكتشاف /runtimes مع مهلة bounded وكاش مشترك — فشل لطيف (null) عند أي
 * انقطاع أو مهلة أو استجابة غير صالحة ⇒ PROVIDER_FAILED في execute.
 */
async function fetchSharedRuntimes(
  baseUrl: string,
  fetchImpl: PistonFetch,
): Promise<PistonRuntimeInfo[] | null> {
  if (
    sharedRuntimesCache &&
    sharedRuntimesCache.baseUrl === baseUrl &&
    Date.now() - sharedRuntimesCache.at < PISTON_RUNTIMES_TTL_MS
  ) {
    return sharedRuntimesCache.list;
  }
  try {
    const res = await fetchImpl(`${baseUrl}/runtimes`, {
      method: "GET",
      signal: AbortSignal.timeout(PISTON_RUNTIMES_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!withinResponseCap(text)) return null;
    const json: unknown = JSON.parse(text);
    if (!Array.isArray(json)) return null;
    const list = json.filter(
      (r): r is PistonRuntimeInfo =>
        typeof r === "object" && r !== null &&
        typeof (r as PistonRuntimeInfo).language === "string" &&
        typeof (r as PistonRuntimeInfo).version === "string",
    );
    sharedRuntimesCache = { at: Date.now(), baseUrl, list };
    return list;
  } catch {
    return null;
  }
}

/**
 * مزود Piston حقيقي — كل التنفيذ خارج سيرفر Next.js عبر HTTP.
 *   • مهلة النداء = compile_timeout + run_timeout + grace (يفرضه السيرفر).
 *   • حجم الاستجابة مقيد بالمحارف وبالبايت؛ كود الطالب ومخرجات المزود لا
 *     تُسجَّل أبدًا.
 *   • أي فشل بنية (شبكة/HTTP/استجابة مشوهة/إصدار غير محلول) ⇒
 *     PROVIDER_FAILED ⇒ الراوت يعمل refund ويعيد 502 لطيفًا.
 */
export function createPistonExecutionProvider(options: PistonProviderOptions): LabExecutionProvider {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl: PistonFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));

  async function resolveVersion(language: string): Promise<string | null> {
    const mapping = PISTON_LANGUAGES[language];
    if (!mapping) return null;
    // تجاوز المشغّل أولًا — قرار صريح من env.
    const envVersion = process.env[mapping.envKey];
    if (envVersion && envVersion.trim()) return envVersion.trim();
    const runtimes = await fetchSharedRuntimes(baseUrl, fetchImpl);
    if (!runtimes) return null;
    return resolvePistonVersion(mapping.language, runtimes, null);
  }

  return {
    name: "piston",
    async execute(req: LabExecutionRequest): Promise<LabExecutionResult> {
      if (!isCodeWithinLimits(req.code)) {
        return { ok: false, stdout: "", stderr: "", exitCode: null, timedOut: false, error: "CODE_TOO_LARGE" };
      }
      const mapping = PISTON_LANGUAGES[req.language];
      if (!mapping) return providerFailedResult();

      const version = await resolveVersion(req.language);
      if (!version) return providerFailedResult();

      const runTimeout = Math.max(1, Math.trunc(req.timeoutMs));
      const compileTimeout = LAB_LIMITS.compileTimeoutMs;
      // مهلة النداء الخاصة بالمزود — فوق مهل Piston بهامش ثابت.
      const fetchTimeoutMs = compileTimeout + runTimeout + PISTON_FETCH_GRACE_MS;

      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            language: mapping.language,
            version,
            files: [{ name: mapping.fileName, content: req.code }],
            stdin: typeof req.stdin === "string" ? req.stdin : "",
            run_timeout: runTimeout,
            compile_timeout: compileTimeout,
          }),
          signal: AbortSignal.timeout(fetchTimeoutMs),
        });
      } catch {
        // انقطاع/مهلة النداء ⇒ فشل بنية (refund + 502)، لا اتهام لكود الطالب.
        return providerFailedResult();
      }

      if (!res.ok) return providerFailedResult();
      const contentLength = Number(res.headers.get("content-length") ?? 0);
      if (contentLength > PISTON_MAX_RESPONSE_BYTES) return providerFailedResult();

      let json: unknown;
      try {
        const text = await res.text();
        if (!withinResponseCap(text)) return providerFailedResult();
        json = JSON.parse(text);
      } catch {
        return providerFailedResult();
      }
      return mapPistonExecuteResponse(json);
    },
  };
}

/* -------------------------------------------------------------------------- */
/* اختيار المزود — env فقط                                                     */
/* -------------------------------------------------------------------------- */

/**
 * هل بيئة التنفيذ مضبوطة؟ (نمط isWebSearchConfigured).
 *   • "mock" — دائمًا مضبوط.
 *   • "piston" — مضبوط فقط مع PISTON_API_URL صريح.
 */
export function isExecutionConfigured(): boolean {
  const kind = process.env.LAB_EXECUTION_PROVIDER?.trim();
  if (kind === "mock") return true;
  if (kind === "piston") return Boolean(process.env.PISTON_API_URL?.trim());
  return false;
}

/** المزود النشط أو null — null يعني «غير مضبوط» والراوت يرجع فشلًا لطيفًا (503 + refund). */
export function getExecutionProvider(): LabExecutionProvider | null {
  const kind = process.env.LAB_EXECUTION_PROVIDER?.trim();
  if (!kind) return null;
  if (kind === "mock") return createMockExecutionProvider();
  if (kind === "piston") {
    const baseUrl = process.env.PISTON_API_URL?.trim();
    if (!baseUrl) return null;
    return createPistonExecutionProvider({ baseUrl });
  }
  return null;
}

/** نتيجة جاهزة لغياب المزود — تُستخدم في الراوت ومسار action-runner. */
export function executionNotConfiguredResult(): LabExecutionResult {
  return { ok: false, stdout: "", stderr: "", exitCode: null, timedOut: false, error: "EXECUTION_NOT_CONFIGURED" };
}
