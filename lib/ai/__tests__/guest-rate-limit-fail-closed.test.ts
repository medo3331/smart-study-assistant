/**
 * 🚫 Task 1 — Guest Rate Limit fail-closed
 *
 * الخلل الأصلي: `checkGuestRateLimit` كان يرجع `allowed: true` عند خطأ DB أو
 * استثناء (timeout) ⇒ فشل التحقق يسمح باستدعاء مزود AI مدفوع بلا حد.
 *
 * الإصلاح: حالة `degraded` جديدة — فشل البنية التحتية ⇒ البوابة ترجع 503
 * (RATE_LIMIT_UNAVAILABLE) وليس 429، والمزود لا يُستدعى إطلاقًا. الأرقام
 * المعادة (used=0) ليست استهلاكًا ناجحًا بل "غير معروف".
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── supabase mock قابل للبرمجة لكل اختبار ──
type QueryResult = { data: unknown; error: { message: string } | null } | Promise<never>;

function makeSupabase(result: QueryResult) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    gte: () => builder,
    order: () => builder,
    limit: () => builder,
    then: undefined as unknown,
  };
  // كل استدعاء await على الـbuilder يحل النتيجة (أو يرمي للـtimeout)
  Object.assign(builder, {
    then: (resolve: (v: QueryResult) => void, reject: (e: Error) => void) =>
      typeof result === "object" && result instanceof Promise
        ? (result as Promise<never>).then(resolve, reject)
        : resolve(result as { data: unknown; error: { message: string } | null }),
  });
  return { from: () => builder } as unknown as Parameters<typeof checkGuestRateLimit>[0];
}

import { checkGuestRateLimit } from "@/lib/ai/rate-limit";
import { guardAiAccessAndReserve } from "@/lib/ai/ai-credit-guard";

vi.mock("@/lib/ai/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/rate-limit")>();
  return { ...actual };
});

// الـguard يستورد من rate-limit مباشرة — نحتاج التحكم في نتيجة checkGuestRateLimit
// عبر supabase mock، والدوال الأخرى نعيد توجيهها للواقعي مع supabase mock.
// أبسط: نعمل mock جزئي يحتفظ بالواقعي لكن مع supabase مزوّر مسبقًا لا يلزم —
// الـguard يستقبل supabase كمعامل، فنمرر الـmock مباشرة.

const rateLimitMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-guard", () => ({ checkRateLimit: rateLimitMock, requireUser: vi.fn() }));

const GUEST = "guest-11111111-1111-1111-1111-111111111111";
const MODEL = "openai/gpt-oss-120b";

beforeEach(() => {
  vi.clearAllMocks();
  rateLimitMock.mockResolvedValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Task 1 — checkGuestRateLimit (fail-closed)", () => {
  it("✅ DB success (استهلاك تحت الحد) ⇒ allowed: true", async () => {
    const sb = makeSupabase({ data: [{ created_at: new Date().toISOString() }], error: null });
    const res = await checkGuestRateLimit(sb, GUEST);
    expect(res.allowed).toBe(true);
    if (res.allowed) expect(res.used).toBe(1);
  });

  it("⛔ DB exceeded ⇒ allowed: false + retryAfter (429 من البوابة)", async () => {
    const rows = Array.from({ length: 5 }, () => ({ created_at: new Date().toISOString() }));
    const sb = makeSupabase({ data: rows, error: null });
    const res = await checkGuestRateLimit(sb, GUEST);
    expect(res.allowed).toBe(false);
    if (!res.allowed && !("degraded" in res)) {
      expect(res.retryAfter).toBeGreaterThan(0);
      expect(res.used).toBe(5);
    } else {
      expect.unreachable("يجب أن تكون نتيجة تجاوز لا degraded");
    }
  });

  it("🧨 DB error ⇒ degraded (allowed: false) — لا يُعد استهلاكًا ناجحًا", async () => {
    const sb = makeSupabase({ data: null, error: { message: "connection reset" } });
    const res = await checkGuestRateLimit(sb, GUEST);
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });

  it("🧨 DB timeout (استثناء) ⇒ degraded — لا تجاوز ولا فتح", async () => {
    const sb = makeSupabase(Promise.reject(new Error("statement timeout")));
    const res = await checkGuestRateLimit(sb, GUEST);
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });

  it("⚡ طلبان متزامنان بنفس الفشل ⇒ كلاهما degraded (لا فرق بالسلوك)", async () => {
    const sb = makeSupabase({ data: null, error: { message: "db down" } });
    const [a, b] = await Promise.all([checkGuestRateLimit(sb, GUEST), checkGuestRateLimit(sb, GUEST)]);
    for (const res of [a, b]) {
      expect(res.allowed).toBe(false);
      expect("degraded" in res && res.degraded).toBe(true);
    }
  });
});

describe("Task 1 — البوابة تمنع المزود عند تعذر التحقق", () => {
  it("⛔ degraded عبر guardAiAccessAndReserve ⇒ 503 RATE_LIMIT_UNAVAILABLE والمزود لا يُستدعى", async () => {
    // نجعل supabase يفشل في قراءة العدّاد فقط
    const sb = makeSupabase({ data: null, error: { message: "db down" } });
    // reserve لن يُستدعى أصلًا — لكن لو استُدعى يجب أن يفشل الاختبار
    const reserveSpy = vi.spyOn(
      await import("@/lib/ai/ai-credit-guard"),
      // interpretReserveResult ستُستخدم فقط لو وصل الحجز — نراقب عبر علامة
      "interpretReserveResult",
    );

    const result = await guardAiAccessAndReserve(sb as never, GUEST, MODEL, { isAnonymous: true });

    expect(result.ok).toBe(false);
    if (result.ok) expect.unreachable("يجب أن تفشل البوابة");
    expect(result.response?.status).toBe(503);
    const body = (await result.response?.json()) as { code?: string };
    expect(body.code).toBe("RATE_LIMIT_UNAVAILABLE");
    // الحجز لم يحدث — المفسّر لم يُستدعَ (لا وصول لمرحلة reserve)
    expect(reserveSpy).not.toHaveBeenCalled();
  });

  it("⛔ تجاوز الحد عبر البوابة يبقى 429 GUEST_RATE_LIMIT (لا خلط بين الحالتين)", async () => {
    const rows = Array.from({ length: 5 }, () => ({ created_at: new Date().toISOString() }));
    const sb = makeSupabase({ data: rows, error: null });

    const result = await guardAiAccessAndReserve(sb as never, GUEST, MODEL, { isAnonymous: true });

    expect(result.ok).toBe(false);
    if (result.ok) expect.unreachable("يجب أن تفشل البوابة");
    expect(result.response?.status).toBe(429);
    const body = (await result.response?.json()) as { code?: string };
    expect(body.code).toBe("GUEST_RATE_LIMIT");
  });
});
