// lib/lab/execution-provider.ts
//
// Phase 8 — Coding Lab: واجهة مزود التنفيذ المعزول.
//
// القاعدة الصارمة (قرار المستخدم): **لا تنفيذ كود على سيرفر تطبيق Next.js
// أبدًا** — كل تنفيذ يمر عبر مزود معزول خارجي عبر fetch سيرفر-سايد، بنفس
// نمط lib/ai/web-search.ts (مفتاح env + isConfigured + timeout + فشل لطيف).
//
// هذه الجولة (S3): **mock حصرًا** — القرار النهائي لبيئة التنفيذ
// (Piston / Judge0 / workers ذاتية الاستضافة) يحتاج موافقة المستخدم،
// ولا يُنفَّذ أي نداء حقيقي أو تشغيل كود فعلي هنا.
//
// عقد النتيجة: stdout/stderr نصوص خام من المزود — هي بيانات غير موثوقة
// دائمًا (قد يكتبها كود الطالب). تدخل البرومبت — إن دخل — داخل
// untrustedEnvelope فقط (Phase 4.1)، ولا يُثق بها كتعليمات أبدًا.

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
/* مزود mock — تنفيذ وهمي حتمي (ممنوع أي تشغيل حقيقي في هذه الجولة)            */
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
/* اختيار المزود — env فقط، وبلا أي نداء حقيقي في هذه الجولة                   */
/* -------------------------------------------------------------------------- */

/**
 * هل بيئة التنفيذ مضبوطة؟ (نمط isWebSearchConfigured).
 * القيم المدعومة حاليًا: "mock" فقط. "piston"/"judge0" **متعمدة التأجيل** —
 * إضافتها = محول جديد داخل هذا الملف بعد موافقة بيئة التنفيذ، دون تغيير
 * أي مستهلك لهذه الواجهة.
 */
export function isExecutionConfigured(): boolean {
  const kind = process.env.LAB_EXECUTION_PROVIDER?.trim();
  return Boolean(kind) && kind === "mock";
}

/** المزود النشط أو null — null يعني «غير مضبوط» والراوت يرجع فشلًا لطيفًا. */
export function getExecutionProvider(): LabExecutionProvider | null {
  const kind = process.env.LAB_EXECUTION_PROVIDER?.trim();
  if (!kind) return null;
  if (kind === "mock") return createMockExecutionProvider();
  // مزودات حقيقية غير مسموحة بعد — القرار يحتاج موافقة المستخدم.
  return null;
}

/** نتيجة جاهزة لغياب المزود — تُستخدم في الراوت ومسار action-runner. */
export function executionNotConfiguredResult(): LabExecutionResult {
  return { ok: false, stdout: "", stderr: "", exitCode: null, timedOut: false, error: "EXECUTION_NOT_CONFIGURED" };
}
