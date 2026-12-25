/* ═══════════════════════════════════════════════════════════════════════════
   🔎 التقاط الأخطاء العالمي — instrumentation.ts

   `onRequestError` بتتنادى من Next.js لكل خطأ سيرفور غير ممسك (Unhandled)
   في **أي راوت أو صفحة** — بتسجّله في جدول `runtime_error_events` فيظهر
   فورًا في تقرير «أخطاء Runtime» جوه صفحة الأدمن (/admin/ai?tab=errors).

   ⚠️ الأخطاء **الممسوك** (زي 429/502 اللي الراوت بيرد عليها برد منسّق)
   مش بتعدي من هنا — دول بتتسجل يدويًا عبر `alertOwnerOfError()` من
   `lib/owner/error-alerts.ts` (سجل + إيميل مخنوق).

   Import ديناميكي جوه الدالة عشان ما نربطش Supabase بـ runtime الـEdge.
   ═══════════════════════════════════════════════════════════════════════════ */

export async function register(): Promise<void> {
  // مفيش تهيئة حاليًا — الخدمات بتهيّئ نفسها عند أول استخدام.
}

export async function onRequestError(
  err: unknown,
  request: { path?: string; method?: string; headers?: unknown } & Record<string, unknown>,
  context: { routerKind?: string; routePath?: string; routeType?: string } & Record<string, unknown>,
): Promise<void> {
  try {
    const { recordRuntimeError, classifyError } = await import("@/lib/runtime-errors");
    const message = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err);
    const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest?: unknown }).digest) : null;

    await recordRuntimeError({
      route: (typeof request.path === "string" && request.path) || (typeof context.routePath === "string" && context.routePath) || "unknown",
      feature: typeof context.routerKind === "string" ? `${context.routerKind}${context.routeType ? `/${context.routeType}` : ""}` : null,
      errorType: err instanceof Error ? err.name : "Error",
      category: classifyError(err),
      outcome: "unhandled",
      message,
      metadata: {
        method: typeof request.method === "string" ? request.method : null,
        digest,
        source: "instrumentation",
      },
    });
  } catch (logError) {
    // أبدًا ما نكسّرش السيرفر بسبب السجل.
    console.warn("instrumentation.onRequestError: فشل تسجيل الخطأ:", logError);
  }
}
