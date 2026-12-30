/**
 * Phase H.2 + Phase B + Phase C — AI Rate Limit Engine
 *
 * Phase A (H.2) — Per-User Windowed Limits (FOUNDATION - لا تغير منطقها):
 *   - Text (chat/tutor/explain...): 10 طلبات / 3 ساعات (sliding window)
 *   - Vision/Files (OCR/Vision/Files): 6 طلبات / 5 ساعات (sliding window)
 *   - Premium: غير محدود (1000) — has_entitlement
 *
 * Phase B — Per-Model + Per-Agent Limits (فوق Phase A):
 *   - Model: super 5/24h, ultra 3/24h — فقط لهذين الموديلين
 *   - Agent: quiz 8/3h, research 6/5h, doc 6/5h, image 4/5h — abstraction آمنة
 *
 * Phase C — Guest/Visitor Limits:
 *   - Anonymous Guest: 5 طلبات / 24 ساعة (منفصل عن User limits)
 *   - المفتاح: Supabase Anonymous User ID (is_anonymous)
 *   - Server-side فقط، لا localStorage، لا refresh farming
 *
 * القاعدة الذهبية:
 *   - Server-side فقط — لا ثقة بالكلاينت
 *   - يفحص قبل reserve_ai_credit — فلو 429 لا يستهلك Credit
 *   - Sliding window: العد من ai_credit_ledger (reason='ai_reserve')
 *   - Fail-open على خطأ DB مؤقت مع log (لا نعطل الخدمة)
 */

import type { SupabaseClient } from "@supabase/supabase-js";

// ── حدود الخطة المجانية — Phase A ──
export const FREE_TEXT_LIMIT = 30;
export const FREE_TEXT_WINDOW_HOURS = 2;
export const FREE_TEXT_WINDOW_SECONDS = FREE_TEXT_WINDOW_HOURS * 3600;

export const FREE_VISION_LIMIT = 6;
export const FREE_VISION_WINDOW_HOURS = 5;
export const FREE_VISION_WINDOW_SECONDS = FREE_VISION_WINDOW_HOURS * 3600;

// ── حدود الخطة المدفوعة (غير محدود عملياً) ──
export const PREMIUM_TEXT_LIMIT = 1000;
export const PREMIUM_VISION_LIMIT = 1000;

// Legacy daily constants (للتوافق — لا تستخدم للفحص الجديد)
export const FREE_DAILY_LIMIT = 20;
export const PREMIUM_DAILY_LIMIT = 100;

// ── Phase B: Per-Model Limits ──
export const MODEL_LIMITS: Record<string, { limit: number; windowHours: number; windowSeconds: number }> = {
  "nvidia/nemotron-3-super-120b-a12b": { limit: 5, windowHours: 24, windowSeconds: 24 * 3600 },
  "nvidia/nemotron-3-ultra-550b-a55b": { limit: 3, windowHours: 24, windowSeconds: 24 * 3600 },
};

// ── Phase B: Per-Agent Limits ──
export const AGENT_LIMITS: Record<string, { limit: number; windowHours: number; windowSeconds: number }> = {
  quiz_generator: { limit: 8, windowHours: 3, windowSeconds: 3 * 3600 },
  research: { limit: 6, windowHours: 5, windowSeconds: 5 * 3600 },
  document_analyzer: { limit: 6, windowHours: 5, windowSeconds: 5 * 3600 },
  image: { limit: 4, windowHours: 5, windowSeconds: 5 * 3600 },
  /**
   * Phase 6 — سقف البحث العميق (runWebResearch بـ deep=true: حتى 3
   * استعلامات Tavily لكل عملية). ثابت توثيقي هذه الجولة — السلك الفعلي
   * (فحص العدّاد قبل النداء) عند دمج S5 في unified-ai route.
   * البحث basic يسقف بـ WEB_RESEARCH_BASIC_DAILY_LIMIT (lib/ai/web-research.ts).
   */
  web_research_deep: { limit: 10, windowHours: 24, windowSeconds: 24 * 3600 },
};

// ── Phase C: Guest Limits ──
export const GUEST_LIMIT = 5;
export const GUEST_WINDOW_HOURS = 24;
export const GUEST_WINDOW_SECONDS = GUEST_WINDOW_HOURS * 3600;

export type RateLimitOpts = {
  isVisionOrFile?: boolean;
  /** لقطة طلب واحدة (اختيارية) لتجنّب تكرار قراءة الدفتر وhas_entitlement. */
  snapshot?: RateLimitSnapshot;
};

export type RateLimitResult =
  | { allowed: true; limit: number; used: number; remaining: number; windowHours: number; isVision: boolean }
  // فشل بنية تحتية — fail-closed: البوابة ترجع 503 ولا مزود AI (ليس 429)
  | { allowed: false; degraded: true; limit: number; used: 0; remaining: 0; windowHours: number; isVision: boolean }
  | { allowed: false; limit: number; used: number; remaining: 0; retryAfter: number; retryAfterHours: number; windowHours: number; isVision: boolean; oldestAt?: string };

export type ModelRateLimitResult =
  | { allowed: true; limit: number; used: number; remaining: number; windowHours: number; modelId: string }
  | { allowed: false; degraded: true; limit: number; used: 0; remaining: 0; windowHours: number; modelId: string }
  | { allowed: false; limit: number; used: number; remaining: 0; retryAfter: number; retryAfterHours: number; windowHours: number; modelId: string; oldestAt?: string };

export type AgentRateLimitResult =
  | { allowed: true; limit: number; used: number; remaining: number; windowHours: number; agentId: string }
  | { allowed: false; degraded: true; limit: number; used: 0; remaining: 0; windowHours: number; agentId: string }
  | { allowed: false; limit: number; used: number; remaining: 0; retryAfter: number; retryAfterHours: number; windowHours: number; agentId: string; oldestAt?: string };

export type GuestRateLimitResult =
  | { allowed: true; limit: number; used: number; remaining: number; windowHours: number }
  // فشل بنية تحتية (خطأ/انقطاع DB) — fail-closed: لا يُعد تجاوزًا للحد ولا
  // استهلاكًا ناجحًا، والمزود المدفوع لا يُستدعى (البوابة ترجع 503).
  | { allowed: false; degraded: true; limit: number; used: 0; remaining: 0; windowHours: number }
  | { allowed: false; limit: number; used: number; remaining: 0; retryAfter: number; retryAfterHours: number; windowHours: number; oldestAt?: string };

export async function isPremiumUser(supabase: SupabaseClient, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data, error } = await supabase.rpc("has_entitlement", {
      p_user_id: userId,
      p_kind: "plan",
      p_value: "premium",
    });
    if (!error && data === true) return true;
    const { data: data2, error: err2 } = await supabase.rpc("has_entitlement", {
      p_user_id: userId,
      p_kind: "feature",
      p_value: "premium-ai",
    });
    if (!err2 && data2 === true) return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * لقطة واحدة لكل طلب تُغني عن تكرار `has_entitlement` وقراءة `ai_credit_ledger`
 * أربع مرات متسلسلة في نفس الطلب. كل فحوص الحدود تقرأ نفس الجدول بنفس الشرط
 * (reason='ai_reserve') بأطول نافذة (24 ساعة) ثم تُصفّي محليًا حسب نافذتها.
 * اختيارية بالكامل: الاستدعاء بدونها يحافظ على السلوك القديم (والاختبارات).
 */
export type LedgerReserveRow = { created_at: string; metadata: unknown };

export type RateLimitSnapshot = {
  premium: boolean;
  /** null = فشل قراءة الدفتر ⇒ كل فحص يرجع degraded (503) كما كان. */
  ledgerRows: LedgerReserveRow[] | null;
};

const SNAPSHOT_WINDOW_SECONDS = 24 * 3600;

export async function loadRateLimitSnapshot(
  supabase: SupabaseClient,
  userId: string,
  opts?: { checkPremium?: boolean }
): Promise<RateLimitSnapshot> {
  const [premium, ledger] = await Promise.all([
    opts?.checkPremium === false ? Promise.resolve(false) : isPremiumUser(supabase, userId),
    supabase
      .from("ai_credit_ledger")
      .select("created_at, metadata")
      .eq("user_id", userId)
      .eq("reason", "ai_reserve")
      .gte("created_at", new Date(Date.now() - SNAPSHOT_WINDOW_SECONDS * 1000).toISOString())
      .order("created_at", { ascending: true })
      .limit(500),
  ]);
  return {
    premium,
    ledgerRows: ledger.error ? null : ((ledger.data ?? []) as LedgerReserveRow[]),
  };
}

/** فلترة صفوف اللقطة بنافذة الفحص + مفتاح metadata (إن وُجد) بنفس منطق الاستعلام القديم. */
function rowsFromSnapshot(
  snapshot: RateLimitSnapshot,
  windowSeconds: number,
  match?: (meta: Record<string, unknown> | null) => boolean
): LedgerReserveRow[] | null {
  if (snapshot.ledgerRows === null) return null;
  const sinceMs = Date.now() - windowSeconds * 1000;
  return snapshot.ledgerRows.filter((row) => {
    if (new Date(row.created_at).getTime() < sinceMs) return false;
    return match ? match(row.metadata as Record<string, unknown> | null) : true;
  });
}

function windowLimitFor(premium: boolean, isVisionOrFile: boolean) {
  if (premium) {
    return isVisionOrFile
      ? { limit: PREMIUM_VISION_LIMIT, windowHours: FREE_VISION_WINDOW_HOURS, windowSeconds: FREE_VISION_WINDOW_SECONDS }
      : { limit: PREMIUM_TEXT_LIMIT, windowHours: FREE_TEXT_WINDOW_HOURS, windowSeconds: FREE_TEXT_WINDOW_SECONDS };
  }
  return isVisionOrFile
    ? { limit: FREE_VISION_LIMIT, windowHours: FREE_VISION_WINDOW_HOURS, windowSeconds: FREE_VISION_WINDOW_SECONDS }
    : { limit: FREE_TEXT_LIMIT, windowHours: FREE_TEXT_WINDOW_HOURS, windowSeconds: FREE_TEXT_WINDOW_SECONDS };
}

export async function resolveAiWindowLimit(
  supabase: SupabaseClient,
  userId: string | null,
  isVisionOrFile: boolean
): Promise<{ limit: number; windowHours: number; windowSeconds: number }> {
  if (!userId) return windowLimitFor(false, isVisionOrFile);
  return windowLimitFor(await isPremiumUser(supabase, userId), isVisionOrFile);
}

// Legacy — للتوافق مع كود قديم يستدعيها
export async function resolveAiDailyLimit(supabase: SupabaseClient, userId: string | null): Promise<number> {
  const premium = await isPremiumUser(supabase, userId);
  return premium ? PREMIUM_DAILY_LIMIT : FREE_DAILY_LIMIT;
}

function isVisionKind(kind: unknown): boolean {
  if (typeof kind !== "string") return false;
  return kind === "vision" || kind === "file" || kind === "image" || kind === "ocr";
}

/**
 * فحص هل المستخدم تجاوز الحد الزمني (sliding window) — Phase A
 * العد من ai_credit_ledger حيث reason='ai_reserve' و metadata.kind يطابق النوع
 */
export async function checkAiRateLimit(
  supabase: SupabaseClient,
  userId: string | null,
  opts?: RateLimitOpts
): Promise<RateLimitResult> {
  const isVision = opts?.isVisionOrFile ?? false;

  if (!userId) {
    const cfg = await resolveAiWindowLimit(supabase, null, isVision);
    return { allowed: true, limit: cfg.limit, used: 0, remaining: cfg.limit, windowHours: cfg.windowHours, isVision };
  }

  const cfg = opts?.snapshot
    ? windowLimitFor(opts.snapshot.premium, isVision)
    : await resolveAiWindowLimit(supabase, userId, isVision);
  const limit = cfg.limit;
  const windowHours = cfg.windowHours;
  const windowSeconds = cfg.windowSeconds;

  if (limit >= 1000) {
    return { allowed: true, limit, used: 0, remaining: limit, windowHours, isVision };
  }

  const since = new Date(Date.now() - windowSeconds * 1000).toISOString();
  const matchKind = (meta: Record<string, unknown> | null) => {
    const kind = meta?.kind as string | undefined;
    return isVision ? isVisionKind(kind) : !isVisionKind(kind);
  };

  try {
    let filtered: LedgerReserveRow[] | null;
    if (opts?.snapshot) {
      filtered = rowsFromSnapshot(opts.snapshot, windowSeconds, matchKind);
    } else {
      const { data, error } = await supabase
        .from("ai_credit_ledger")
        .select("created_at, metadata")
        .eq("user_id", userId)
        .eq("reason", "ai_reserve")
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .limit(200);

      if (error) {
        console.error("[rate-limit] count failed:", error.message);
        return { allowed: false, degraded: true, limit, used: 0, remaining: 0, windowHours, isVision };
      }
      filtered = ((data ?? []) as LedgerReserveRow[]).filter((r) => matchKind(r.metadata as Record<string, unknown> | null));
    }
    if (filtered === null) {
      console.error("[rate-limit] count failed: ledger snapshot unavailable");
      // fail-closed: تعذر التحقق ⇒ 503 عبر البوابة، لا مزود AI
      return { allowed: false, degraded: true, limit, used: 0, remaining: 0, windowHours, isVision };
    }

    const used = filtered.length;

    if (used >= limit) {
      const oldest = filtered[0]?.created_at;
      let retryAfter = windowSeconds;
      if (oldest) {
        const oldestMs = new Date(oldest).getTime();
        const expiresAt = oldestMs + windowSeconds * 1000;
        retryAfter = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
      }
      return {
        allowed: false,
        limit,
        used,
        remaining: 0,
        retryAfter,
        retryAfterHours: windowHours,
        windowHours,
        isVision,
        oldestAt: oldest,
      };
    }

    return { allowed: true, limit, used, remaining: limit - used, windowHours, isVision };
  } catch (e) {
    console.error("[rate-limit] exception:", e instanceof Error ? e.message : String(e));
    // fail-closed: timeout/انقطاع ⇒ 503 عبر البوابة
    return { allowed: false, degraded: true, limit, used: 0, remaining: 0, windowHours, isVision };
  }
}

// ── Phase B: Per-Model Rate Limit ──
export async function checkModelRateLimit(
  supabase: SupabaseClient,
  userId: string | null,
  modelId: string,
  snapshot?: RateLimitSnapshot
): Promise<ModelRateLimitResult> {
  const cfg = MODEL_LIMITS[modelId];
  // لا يوجد limit لهذا الموديل → اسمح
  if (!cfg) {
    return { allowed: true, limit: 9999, used: 0, remaining: 9999, windowHours: 24, modelId };
  }
  if (!userId) {
    // Anonymous لا يستخدم موديلات gated أصلاً (entitlement سيمنعه قبل الوصول هنا)
    // لكن نحافظ على fail-open
    return { allowed: true, limit: cfg.limit, used: 0, remaining: cfg.limit, windowHours: cfg.windowHours, modelId };
  }
  // Premium bypass
  const premium = snapshot ? snapshot.premium : await isPremiumUser(supabase, userId);
  if (premium) {
    return { allowed: true, limit: 1000, used: 0, remaining: 1000, windowHours: cfg.windowHours, modelId };
  }

  const windowSeconds = cfg.windowSeconds;
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString();

  try {
    let filtered: LedgerReserveRow[] | null;
    if (snapshot) {
      filtered = rowsFromSnapshot(snapshot, windowSeconds, (meta) => meta?.model === modelId);
    } else {
      const { data, error } = await supabase
        .from("ai_credit_ledger")
        .select("created_at, metadata")
        .eq("user_id", userId)
        .eq("reason", "ai_reserve")
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .limit(200);

      if (error) {
        console.error("[model-rate-limit] count failed:", error.message);
        return { allowed: false, degraded: true, limit: cfg.limit, used: 0, remaining: 0, windowHours: cfg.windowHours, modelId };
      }
      const rows = (data ?? []) as LedgerReserveRow[];
      // فلترة حسب metadata.model — الصفوف القديمة بدون model لا تُحتسب (backwards compat)
      filtered = rows.filter((r) => {
        const meta = r.metadata as Record<string, unknown> | null;
        return meta?.model === modelId;
      });
    }
    if (filtered === null) {
      console.error("[model-rate-limit] count failed: ledger snapshot unavailable");
      return { allowed: false, degraded: true, limit: cfg.limit, used: 0, remaining: 0, windowHours: cfg.windowHours, modelId };
    }

    const used = filtered.length;
    if (used >= cfg.limit) {
      const oldest = filtered[0]?.created_at;
      let retryAfter = windowSeconds;
      if (oldest) {
        const oldestMs = new Date(oldest).getTime();
        const expiresAt = oldestMs + windowSeconds * 1000;
        retryAfter = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
      }
      return {
        allowed: false,
        limit: cfg.limit,
        used,
        remaining: 0,
        retryAfter,
        retryAfterHours: cfg.windowHours,
        windowHours: cfg.windowHours,
        modelId,
        oldestAt: oldest,
      };
    }
    return { allowed: true, limit: cfg.limit, used, remaining: cfg.limit - used, windowHours: cfg.windowHours, modelId };
  } catch (e) {
    console.error("[model-rate-limit] exception:", e instanceof Error ? e.message : String(e));
    // fail-closed: timeout/انقطاع ⇒ 503 عبر البوابة
    return { allowed: false, degraded: true, limit: cfg.limit, used: 0, remaining: 0, windowHours: cfg.windowHours, modelId };
  }
}

// ── Phase B: Per-Agent Rate Limit (abstraction آمنة) ──
export function isKnownAgentLimit(agentId: string): boolean {
  return agentId in AGENT_LIMITS;
}

export async function checkAgentRateLimit(
  supabase: SupabaseClient,
  userId: string | null,
  agentId: string,
  snapshot?: RateLimitSnapshot
): Promise<AgentRateLimitResult> {
  const cfg = AGENT_LIMITS[agentId];
  if (!cfg) {
    return { allowed: true, limit: 9999, used: 0, remaining: 9999, windowHours: 24, agentId };
  }
  if (!userId) {
    return { allowed: true, limit: cfg.limit, used: 0, remaining: cfg.limit, windowHours: cfg.windowHours, agentId };
  }
  const premium = snapshot ? snapshot.premium : await isPremiumUser(supabase, userId);
  if (premium) {
    return { allowed: true, limit: 1000, used: 0, remaining: 1000, windowHours: cfg.windowHours, agentId };
  }

  const windowSeconds = cfg.windowSeconds;
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString();

  try {
    let filtered: LedgerReserveRow[] | null;
    if (snapshot) {
      filtered = rowsFromSnapshot(snapshot, windowSeconds, (meta) => meta?.agent === agentId);
    } else {
      const { data, error } = await supabase
        .from("ai_credit_ledger")
        .select("created_at, metadata")
        .eq("user_id", userId)
        .eq("reason", "ai_reserve")
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .limit(200);

      if (error) {
        console.error("[agent-rate-limit] count failed:", error.message);
        return { allowed: false, degraded: true, limit: cfg.limit, used: 0, remaining: 0, windowHours: cfg.windowHours, agentId };
      }
      const rows = (data ?? []) as LedgerReserveRow[];
      filtered = rows.filter((r) => {
        const meta = r.metadata as Record<string, unknown> | null;
        return meta?.agent === agentId;
      });
    }
    if (filtered === null) {
      console.error("[agent-rate-limit] count failed: ledger snapshot unavailable");
      return { allowed: false, degraded: true, limit: cfg.limit, used: 0, remaining: 0, windowHours: cfg.windowHours, agentId };
    }

    const used = filtered.length;
    if (used >= cfg.limit) {
      const oldest = filtered[0]?.created_at;
      let retryAfter = windowSeconds;
      if (oldest) {
        const oldestMs = new Date(oldest).getTime();
        const expiresAt = oldestMs + windowSeconds * 1000;
        retryAfter = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
      }
      return {
        allowed: false,
        limit: cfg.limit,
        used,
        remaining: 0,
        retryAfter,
        retryAfterHours: cfg.windowHours,
        windowHours: cfg.windowHours,
        agentId,
        oldestAt: oldest,
      };
    }
    return { allowed: true, limit: cfg.limit, used, remaining: cfg.limit - used, windowHours: cfg.windowHours, agentId };
  } catch (e) {
    console.error("[agent-rate-limit] exception:", e instanceof Error ? e.message : String(e));
    // fail-closed: timeout/انقطاع ⇒ 503 عبر البوابة
    return { allowed: false, degraded: true, limit: cfg.limit, used: 0, remaining: 0, windowHours: cfg.windowHours, agentId };
  }
}

// ── Phase C: Guest Rate Limit ──
export async function checkGuestRateLimit(
  supabase: SupabaseClient,
  guestId: string,
  snapshot?: RateLimitSnapshot
): Promise<GuestRateLimitResult> {
  const limit = GUEST_LIMIT;
  const windowHours = GUEST_WINDOW_HOURS;
  const windowSeconds = GUEST_WINDOW_SECONDS;
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString();

  try {
    let rows: LedgerReserveRow[] | null;
    if (snapshot) {
      rows = rowsFromSnapshot(snapshot, windowSeconds);
    } else {
      const { data, error } = await supabase
        .from("ai_credit_ledger")
        .select("created_at")
        .eq("user_id", guestId)
        .eq("reason", "ai_reserve")
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .limit(200);

      if (error) {
        // fail-closed: تعذر التحقق ⇒ لا مزود AI (البوابة ترجع 503) — و
        // used=0 هنا إشارة "غير معروف"، ليست استهلاكًا ناجحًا.
        console.error("[guest-rate-limit] count failed:", error.message);
        return { allowed: false, degraded: true, limit, used: 0, remaining: 0, windowHours };
      }
      rows = (data ?? []) as LedgerReserveRow[];
    }
    if (rows === null) {
      console.error("[guest-rate-limit] count failed: ledger snapshot unavailable");
      return { allowed: false, degraded: true, limit, used: 0, remaining: 0, windowHours };
    }
    const used = rows.length;
    if (used >= limit) {
      const oldest = rows[0]?.created_at;
      let retryAfter = windowSeconds;
      if (oldest) {
        const oldestMs = new Date(oldest).getTime();
        const expiresAt = oldestMs + windowSeconds * 1000;
        retryAfter = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
      }
      return {
        allowed: false,
        limit,
        used,
        remaining: 0,
        retryAfter,
        retryAfterHours: windowHours,
        windowHours,
        oldestAt: oldest,
      };
    }
    return { allowed: true, limit, used, remaining: limit - used, windowHours };
  } catch (e) {
    // fail-closed: استثناء (timeout/انقطاع) ⇒ 503 عبر البوابة، لا تجاوز للحد
    console.error("[guest-rate-limit] exception:", e instanceof Error ? e.message : String(e));
    return { allowed: false, degraded: true, limit, used: 0, remaining: 0, windowHours };
  }
}

/**
 * بناء رسالة 429 الموحدة (توجيهية + actions) — Phase A
 */
export function buildRateLimitBody(rate: Extract<RateLimitResult, { allowed: false; degraded?: false }>) {
  const isVision = rate.isVision;
  return {
    ok: false,
    code: "RATE_LIMIT_EXCEEDED" as const,
    error: isVision
      ? "وصلت للحد الأقصى لرفع الصور والملفات (6 طلبات كل 5 ساعات)."
      : "وصلت للحد الأقصى للرسائل المجانية (10 رسائل كل 3 ساعات).",
    message: "يمكنك الانتظار لحين تجدد الرصيد المجاني، أو الاشتراك في الخطة المدفوعة للحصول على استخدام غير محدود!",
    actions: [
      { label: "الاشتراك في الخطة المدفوعة", href: "/pricing" },
      { label: "شراء حزمة رصيد", href: "/store" },
    ],
    retryAfterHours: isVision ? FREE_VISION_WINDOW_HOURS : FREE_TEXT_WINDOW_HOURS,
    retryAfter: rate.retryAfter,
    limit: rate.limit,
    used: rate.used,
    windowHours: rate.windowHours,
  };
}

export function buildModelRateLimitBody(rate: Extract<ModelRateLimitResult, { allowed: false; degraded?: false }>) {
  return {
    ok: false,
    code: "MODEL_RATE_LIMIT" as const,
    error: `وصلت للحد الأقصى لاستخدام هذا النموذج (${rate.modelId}) — ${rate.limit} طلبات كل ${rate.windowHours} ساعة.`,
    message: "يمكنك الانتظار لحين تجدد الرصيد، أو استخدام نموذج آخر مجاني.",
    actions: [
      { label: "تصفح النماذج المتاحة", href: "/pricing" },
      { label: "شراء حزمة رصيد", href: "/store" },
    ],
    retryAfterHours: rate.windowHours,
    retryAfter: rate.retryAfter,
    limit: rate.limit,
    used: rate.used,
    windowHours: rate.windowHours,
    modelId: rate.modelId,
  };
}

export function buildAgentRateLimitBody(rate: Extract<AgentRateLimitResult, { allowed: false; degraded?: false }>) {
  return {
    ok: false,
    code: "AGENT_RATE_LIMIT" as const,
    error: `وصلت للحد الأقصى لاستخدام المساعد "${rate.agentId}" — ${rate.limit} طلبات كل ${rate.windowHours} ساعة.`,
    message: "يمكنك الانتظار أو تجربة مساعد آخر.",
    actions: [
      { label: "تصفح المساعدين", href: "/dashboard/agents" },
      { label: "شراء حزمة رصيد", href: "/store" },
    ],
    retryAfterHours: rate.windowHours,
    retryAfter: rate.retryAfter,
    limit: rate.limit,
    used: rate.used,
    windowHours: rate.windowHours,
    agentId: rate.agentId,
  };
}

export function buildGuestRateLimitBody(
  rate: Extract<GuestRateLimitResult, { allowed: false; degraded?: false }>,
) {
  return {
    ok: false,
    code: "GUEST_RATE_LIMIT" as const,
    error: `وصلت للحد الأقصى للتجربة المجانية كزائر (${rate.limit} طلبات كل ${rate.windowHours} ساعة).`,
    message: "سجّل حساب مجاني الآن للحصول على 10 رسائل كل 3 ساعات + 6 صور كل 5 ساعات، وافتح مزايا إضافية!",
    actions: [
      { label: "إنشاء حساب مجاني", href: "/register" },
      { label: "تسجيل الدخول", href: "/login" },
    ],
    retryAfterHours: rate.windowHours,
    retryAfter: rate.retryAfter,
    limit: rate.limit,
    used: rate.used,
    windowHours: rate.windowHours,
  };
}
