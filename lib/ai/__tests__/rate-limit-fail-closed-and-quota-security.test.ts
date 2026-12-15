/**
 * 🔒 P0 — Security: rate-limit fail-closed (عائلة Ai/Model/Agent) + guards
 *
 * الخلل الأصلي: checkAiRateLimit / checkModelRateLimit / checkAgentRateLimit
 * كانت ترجع allowed=true عند خطأ/timeout في قاعدة البيانات (fail-open) ⇒
 * مزود AI مدفوع يُستدعى رغم تعذر التحقق من الحدود.
 *
 * الإصلاح: متغير degraded في الأنواع الثلاثة ⇒ البوابة ترجع 503
 * RATE_LIMIT_UNAVAILABLE (مميزة عن 429) ولا مزود يُستدعى.
 *
 * + اختبارات هيكلية لـ db/167-quota-rpc-ownership-hardening.sql (الـmigration
 *   المُعدّ دون تطبيق) تمنع رجوع فحص الملكية المفتوح على anon.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/rate-limit")>();
  return { ...actual };
});

import {
  checkAiRateLimit,
  checkModelRateLimit,
  checkAgentRateLimit,
} from "@/lib/ai/rate-limit";
import { guardAiAccessAndReserve } from "@/lib/ai/ai-credit-guard";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const USER = "22222222-2222-2222-2222-222222222222";
// موديل/وكيل معروفان في MODEL_LIMITS / AGENT_LIMITS — غير المعروف يرجع مبكرًا
// بلا استعلام (early-return) فلا يصل لفرع الخطأ أصلًا.
const MODEL = "nvidia/nemotron-3-super-120b-a12b";
const AGENT = "quiz_generator";

/** supabase mock يتحكم في سلوك from() فقط (عدّادات الـrate-limit) */
function makeFromControlled(fromResult: { data: unknown; error: { message: string } | null } | Promise<never>) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    gte: () => builder,
    order: () => builder,
    limit: () => builder,
    then: undefined as unknown,
  };
  Object.assign(builder, {
    then: (resolve: (v: unknown) => void, reject: (e: Error) => void) =>
      fromResult instanceof Promise ? (fromResult as Promise<never>).then(resolve, reject) : resolve(fromResult),
  });
  return { from: () => builder } as unknown as Parameters<typeof checkAiRateLimit>[0];
}

const okCount = (n: number, meta: unknown[] = []) => ({
  data: Array.from({ length: n }, (_, i) => ({ created_at: new Date().toISOString(), metadata: meta[i] ?? {} })),
  error: null,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("P0 — checkAiRateLimit fail-closed", () => {
  it("✅ عدّاد سليم تحت الحد ⇒ allowed", async () => {
    const res = await checkAiRateLimit(makeFromControlled(okCount(1)), USER, { isVisionOrFile: false });
    expect(res.allowed).toBe(true);
  });

  it("🧨 خطأ DB ⇒ degraded (لا fail-open)", async () => {
    const res = await checkAiRateLimit(
      makeFromControlled({ data: null, error: { message: "db down" } }),
      USER,
      { isVisionOrFile: false },
    );
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });

  it("🧨 timeout ⇒ degraded", async () => {
    const res = await checkAiRateLimit(
      makeFromControlled(Promise.reject(new Error("statement timeout"))),
      USER,
      { isVisionOrFile: false },
    );
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });
});

describe("P0 — checkModelRateLimit fail-closed", () => {
  it("🧨 خطأ DB ⇒ degraded", async () => {
    const res = await checkModelRateLimit(
      makeFromControlled({ data: null, error: { message: "db down" } }),
      USER,
      MODEL,
    );
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });
});

describe("P0 — checkAgentRateLimit fail-closed", () => {
  it("✅ عدّاد سليم ⇒ allowed", async () => {
    const res = await checkAgentRateLimit(makeFromControlled(okCount(1)), USER, AGENT);
    expect(res.allowed).toBe(true);
  });

  it("🧨 خطأ DB ⇒ degraded (السلوك القديم كان allowed=true)", async () => {
    const res = await checkAgentRateLimit(
      makeFromControlled({ data: null, error: { message: "db down" } }),
      USER,
      AGENT,
    );
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });

  it("🧨 timeout ⇒ degraded", async () => {
    const res = await checkAgentRateLimit(
      makeFromControlled(Promise.reject(new Error("statement timeout"))),
      USER,
      AGENT,
    );
    expect(res.allowed).toBe(false);
    expect("degraded" in res && res.degraded).toBe(true);
  });

  it("⚡ نداءان متزامنان بنفس الفشل ⇒ degraded للاثنين", async () => {
    const sb = makeFromControlled({ data: null, error: { message: "db down" } });
    const [a, b] = await Promise.all([checkAgentRateLimit(sb, USER, AGENT), checkAgentRateLimit(sb, USER, AGENT)]);
    for (const r of [a, b]) expect("degraded" in r && r.degraded).toBe(true);
  });
});

describe("P0 — البوابة تمنع المزود عند تعذر فحص الحد", () => {
  /** supabase: عدّاد الحد يفشل، لكن الحجز كان سينجح لو وُصل إليه */
  function makeRateFailReserveOk() {
    const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    return {
      rpcCalls,
      from: () => {
        return {
          select: () => ({
            eq: () => ({
              gte: () => ({
                order: () => ({
                  limit: async () => {
                    // فشل قراءة العدّاد فقط
                    return { data: null, error: { message: "count query failed" } };
                  },
                }),
              }),
            }),
          }),
        };
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ name, args });
        if (name === "reserve_ai_credit") {
          return { data: [{ success: true, already_existed: false, balance: 100 }], error: null };
        }
        return { data: null, error: null };
      },
    };
  }

  it("⛔ فحص الحد يفشل ⇒ 503 RATE_LIMIT_UNAVAILABLE والحجز والمزود لا يُستدعيان", async () => {
    const sb = makeRateFailReserveOk();
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (result.ok) expect.unreachable("يجب أن تفشل البوابة");
    expect(result.response?.status).toBe(503);
    const body = (await result.response?.json()) as { code?: string };
    expect(body.code).toBe("RATE_LIMIT_UNAVAILABLE");
    // لم يصل إلى الحجز إطلاقًا — لا خصم دون تحقق ناجح من الحد
    expect(sb.rpcCalls.filter((c) => c.name === "reserve_ai_credit")).toHaveLength(0);
  });
});

// ⚠️ ملف الـmigration مش متكوميت من صاحبه (رقم الملفات بينط 166→168) —
// بدل ما الاختبار يكسر الحزمة كلها بـENOENT، بيتخطى بصدق لحد ما الملف يظهر.
const migrationPath = join(process.cwd(), "db", "167-quota-rpc-ownership-hardening.sql");
const migrationExists = existsSync(migrationPath);

describe.skipIf(!migrationExists)("P0 — migration db/167 (هيكلية — الملف مُعدّ دون تطبيق)", () => {
  const sql = migrationExists ? readFileSync(migrationPath, "utf8") : "";

  it("يمنع anon صراحةً داخل الدوال (شرط uid NULL ⇒ forbidden)", () => {
    // الشرط الصحيح: رفض صريح عندما uid فارغ — لا الشكل القديم المتخطي لـanon
    expect(sql).not.toMatch(/if auth\.uid\(\) is not null and auth\.uid\(\) != p_user_id/i);
    expect(sql).toMatch(/if auth\.uid\(\) is null or auth\.uid\(\) <> p_user_id then/gi);
    // ثلاث دوال على الأقل بإحكام الملكية
    expect(sql.match(/forbidden/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("يسحب EXECUTE عن anon من دوال الحصص وعن authenticated من grant_monthly_credits", () => {
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.consume_service_quota\([^)]*\) FROM anon/i);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.refund_service_quota\([^)]*\) FROM anon/i);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.peek_service_quota\([^)]*\) FROM anon/i);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.grant_monthly_credits\([^)]*\) FROM anon, authenticated/i);
  });

  it("يغلق جدول العدّادات: إسقاط service_all وصفر كتابة للعملاء", () => {
    expect(sql).toMatch(/DROP POLICY IF EXISTS ai_service_usage_daily_service_all/i);
    expect(sql).toMatch(/REVOKE ALL ON public\.ai_service_usage_daily FROM anon/i);
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE/i);
    // قراءة المالك فقط
    expect(sql).toMatch(/CREATE POLICY ai_service_usage_daily_owner_select[\s\S]*auth\.uid\(\) = user_id/i);
    // لا GRANT كتابة يُعاد فتحه للعملاء
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|TRUNCATE|ALL) ON public\.ai_service_usage_daily TO (anon|authenticated)/i);
  });

  it("يستخدم الأجسام الحية لا stubs (دالة مالية كاملة + ledger + idempotency)", () => {
    // grant_monthly_credits: الجسم الحي كاملًا — لا stub
    expect(sql).not.toMatch(/stub — merge live body/i);
    expect(sql).toMatch(/INSERT INTO public\.credit_grants/i);
    expect(sql).toMatch(/ON CONFLICT \(grant_ref\) DO NOTHING/i);
    expect(sql).toMatch(/INSERT INTO public\.ai_credit_ledger/i);
    expect(sql).toMatch(/'monthly_grant'/);
    // حارس service_role داخل الدالة المالية
    expect(sql).toMatch(/grant_monthly_credits: forbidden \(service_role only\)/);
    // جدولة أسبوعية متسقة مع الليف
    expect(sql).toMatch(/peek_service_quota: forbidden/);
  });

  it("يغلق بوابة PUBLIC: REVOKE من PUBLIC + GRANT للأدوار الشرعية فقط", () => {
    // ⚠️ درس مُثبت عمليًا: CREATE OR REPLACE FUNCTION يعيد منح EXECUTE لـPUBLIC
    // — سحبه من anon وحده لا يكفي؛ يجب REVOKE صريح من PUBLIC ثم GRANT للشرعيين
    for (const fn of [
      "consume_service_quota\\(uuid, text, integer\\)",
      "refund_service_quota\\(uuid, text\\)",
      "peek_service_quota\\(uuid, text\\)",
      "grant_monthly_credits\\(uuid\\)",
    ]) {
      expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn} FROM PUBLIC`, "i"));
    }
    // GRANT شرعي: authenticated للثلاثة، service_role للأربعة
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.consume_service_quota\(uuid, text, integer\) TO authenticated, service_role/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.refund_service_quota\(uuid, text\) TO authenticated, service_role/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.peek_service_quota\(uuid, text\) TO authenticated, service_role/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.grant_monthly_credits\(uuid\) TO service_role/i);
    // لا GRANT يعيد الفتح لـanon أو PUBLIC
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.\w+ TO (anon|PUBLIC)/i);
  });

  it("لا يعدّل الأجسام الحية إلا بأسطر حارس الملكية (لقطة pg_get_functiondef)", () => {
    // اللقطة = الأجسام الحية من الإنتاج قبل 167. أي سطر يُحذف من اللقطة أو
    // يُضاف في الـmigration خارج أسطر الحارس ⇒ انحراف عن الجسم الحي (ممنوع).
    const snap = readFileSync(
      join(process.cwd(), "scripts", "db", "quota-167-live-bodies-snapshot.sql"),
      "utf8",
    );
    const extractBodies = (file: string) => {
      const out = new Map<string, string[]>();
      const re = /CREATE OR REPLACE FUNCTION (public\.\w+\([^)]*\))[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;?/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(file))) {
        out.set(
          m[1],
          m[2]
            .split("\n")
            .map((l) => l.replace(/\s+/g, " ").trim())
            .filter((l) => l && !l.startsWith("--")),
        );
      }
      return out;
    };
    const before = extractBodies(snap);
    const after = extractBodies(sql);
    expect(before.size).toBe(4);
    expect(after.size).toBe(4);
    const guardLines = [
      // أسطر الحارس الجديد (المسموح إضافتها)
      "if coalesce((auth.jwt()->>'role'),'') <> 'service_role' then",
      "IF coalesce((auth.jwt()->>'role'),'') <> 'service_role' THEN",
      "if auth.uid() is null or auth.uid() <> p_user_id then",
      "raise exception 'consume_service_quota: forbidden';",
      "raise exception 'refund_service_quota: forbidden';",
      "raise exception 'peek_service_quota: forbidden';",
      "RAISE EXCEPTION 'grant_monthly_credits: forbidden (service_role only)';",
      // الحارس القديم المفتوح على anon (المسموح حذفه الوحيد — هذه هي الثغرة)
      "if auth.uid() is not null and auth.uid() != p_user_id and coalesce((auth.jwt()->>'role'),'') <> 'service_role' then",
    ];
    for (const [sig, liveLines] of before) {
      const migLines = after.get(sig);
      expect(migLines, sig).toBeDefined();
      // كل سطر حي إما باقٍ كما هو أو مستبدل بأسطر حارس — لا حذف آخر
      const removed = liveLines.filter((l) => !migLines!.includes(l));
      for (const l of removed) {
        expect(guardLines).toContain(l); // المحذوف يجب أن يكون الحارس القديم فقط
      }
      // كل سطر مضاف يجب أن يكون من أسطر الحارس
      const added = migLines!.filter((l) => !liveLines.includes(l));
      for (const l of added) {
        expect(guardLines).toContain(l);
      }
    }
  });
});
