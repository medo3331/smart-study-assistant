import "server-only";

import { sendResendEmail } from "@/lib/email/resend";
import { recordRuntimeError } from "@/lib/runtime-errors";

/* ═══════════════════════════════════════════════════════════════════════════
   🔔 مركز إشعارات الأخطاء للمالك (Owner Error Alerts) — قناتان:

   ١) **سجل دائم في الداتابيز** (جدول `runtime_error_events` — كل حدث بلا
      تخنيق) ⇒ يظهر فورًا في صفحة الأدمن: /admin/ai?tab=errors
      (تقرير "أخطاء Runtime" — بيتقري باتصال Postgres المباشر).

   ٢) **إيميل للمالك** مع Throttle مركزي عبر Upstash Redis (نفس نمط
      `api-guard`): عاصفة 429 واحدة ممكن تولّد عشرات الأيرورز في ثواني —
      لو كل واحدة بعتت إيميل، صندوق المالك هيغرق. فبنعمل عدّاد لكل مفتاح
      خطأ (route + code): أول حدث في النافذة بيبعت إيميل فورًا، والباقي
      بيترصّوا في العدّاد، والإيميل بيعرض العدد الكلي.
      لو Redis مش متاح (محلي) — fallback للذاكرة، نفس سلوك api-guard.

   كل حاجة fire-and-forget — فشل أي قناة ما يكسّرش الراوت أبدًا.
   ═══════════════════════════════════════════════════════════════════════════ */

/** نافذة الـ Throttle لكل مفتاح خطأ: إيميل واحد كل ١٥ دقيقة كحد أقصى. */
const ALERT_WINDOW_MS = 15 * 60_000;

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/+$/, "") ?? "";
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
const hasRedis = Boolean(REDIS_URL && REDIS_TOKEN);

/** إيميلات المالك/الأدمن — OWNER_EMAIL أولًا ثم ADMIN_EMAILS (legacy). */
function ownerRecipients(): string[] {
  const raw = [process.env.OWNER_EMAIL, process.env.ADMIN_EMAILS]
    .join(",")
    .split(",")
    .map((email) => email.trim())
    .filter(Boolean);
  return [...new Set(raw)];
}

async function redisIncrTtl(key: string, windowMs: number): Promise<{ count: number; isNew: boolean } | null> {
  if (!hasRedis) return null;
  try {
    const res = await fetch(`${REDIS_URL}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", key], ["PTTL", key]]),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!Array.isArray(data) || data.length < 2) return null;
    const count = Number((data[0] as { result?: unknown } | null)?.result ?? 0);
    const ttl = Number((data[1] as { result?: unknown } | null)?.result ?? -1);
    if (count < 1) return null;
    if (ttl < 0) await fetch(`${REDIS_URL}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify([["PEXPIRE", key, windowMs]]),
      cache: "no-store",
    });
    return { count, isNew: count === 1 };
  } catch {
    return null;
  }
}

/* Fallback في الذاكرة (تطوير محلي / Redis ناقص) */
const localCounts = new Map<string, { count: number; since: number }>();

function localIncr(key: string, windowMs: number): { count: number; isNew: boolean } {
  const now = Date.now();
  const entry = localCounts.get(key);
  if (!entry || now - entry.since > windowMs) {
    localCounts.set(key, { count: 1, since: now });
    return { count: 1, isNew: true };
  }
  entry.count += 1;
  return { count: entry.count, isNew: false };
}

/** تصنيف الخطأ لكاتبة السجل — نفس تصنيفات `runtime_error_events`. */
function categoryForCode(code: string): string {
  if (code.includes("PROVIDER") || code.includes("RATE_LIMIT") || code.includes("TIMEOUT")) return "provider";
  if (code.includes("AUTH") || code.includes("UNAUTHORIZED") || code.includes("FORBIDDEN")) return "auth";
  if (code.includes("DB") || code.includes("DATABASE")) return "db";
  if (code.includes("INVALID") || code.includes("BAD_") || code.includes("VALIDATION")) return "validation";
  return "internal";
}

/** تفاصيل الحدث اللي بيتسجل — كل الحقول اختيارية إلا الراوت والكود. */
export interface OwnerErrorAlertInput {
  /** الراوت اللي حصل فيه الخطأ (مثلًا "/api/lesson-content"). */
  route: string;
  /** كود الخطأ للواجهة (مثلًا "PROVIDER_RATE_LIMIT" / "SUMMARIES_INVALID"). */
  code: string;
  /** HTTP status اللي رجّعه الراوت للمستخدم. */
  httpStatus?: number;
  /** رسالة الخطأ الداخلية (من المزوّد أو من الكود) — بتتقص في الكاتب. */
  message?: string;
  /** هوية المستخدم المتأثر — عشان تعرف المشكلة دي وصلت لمين. */
  userId?: string;
  userEmail?: string;
  /** الأكشن داخل الراوت (مثلًا "summaries" / "explain_unit"). */
  action?: string;
  /** المزوّد والموديل لو الخطأ من نداء AI. */
  provider?: string;
  model?: string;
  /** تفاصيل إضافية سطر واحد. */
  extra?: string;
  /** أخطاء حرجة (500) تتعرض بأولوية أعلى في العنوان. */
  severity?: "critical" | "warning";
}

/** يبني مفتاح الـ Throttle — نفس الراوت + نفس الكود = عدّاد واحد. */
function alertKey(input: OwnerErrorAlertInput): string {
  return `owner-alert:${input.route}:${input.code}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** القناة ١: سجل دائم في الداتابيز — كل حدث بيتسجل (بلا تخنيق). */
function logToDatabase(input: OwnerErrorAlertInput): void {
  void recordRuntimeError({
    route: input.route,
    feature: input.action ?? null,
    errorType: input.code,
    category: categoryForCode(input.code),
    outcome: input.httpStatus ? String(input.httpStatus) : null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    message: [input.message, input.extra].filter(Boolean).join(" — "),
    userId: input.userId ?? null,
    metadata: {
      severity: input.severity ?? "warning",
      // البريد بيتسجل في metadata فقط لو المالك طلب — افتراضيًا بلا PII زيادة.
    },
  });
}

/**
 * القناة ٢: إيميل تنبيه للمالك — Throttle مركزي (إيميل/١٥ دقيقة لكل كود).
 */
async function emailOwner(input: OwnerErrorAlertInput, count: number): Promise<void> {
  const recipients = ownerRecipients();
  if (recipients.length === 0) return; // مفيش OWNER_EMAIL مضبوط — مفيش حد ينبسل.

  const critical = input.severity === "critical";
  const title = critical ? "🚨 خطأ حرج في Magicly" : "⚠️ تنبيه خطأ في Magicly";
  const subject = `${title} — ${input.route} (${input.code})${count > 1 ? ` ×${count}` : ""}`;

  const rows: Array<[string, string]> = [
    ["الوقت", new Date().toISOString()],
    ["الراوت", escapeHtml(input.route)],
    ["الكود", escapeHtml(input.code)],
    ["HTTP Status", String(input.httpStatus ?? "—")],
    ["الأكشن", input.action ? escapeHtml(input.action) : "—"],
    ["المستخدم", input.userEmail ? escapeHtml(input.userEmail) : "—"],
    ["User ID", input.userId ? escapeHtml(input.userId) : "—"],
    ["المزوّد", input.provider ? escapeHtml(input.provider) : "—"],
    ["الموديل", input.model ? escapeHtml(input.model) : "—"],
    ["عدد مرات الخطأ في آخر ١٥ دقيقة", String(count)],
  ];

  const html = `
    <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;direction:rtl;text-align:right">
      <h2 style="margin:0 0 8px">${title}</h2>
      <p style="margin:0 0 16px;color:#555">حدث خطأ ضرب مستخدم في موقع Magicly — التفاصيل:</p>
      <table style="border-collapse:collapse;width:100%">
        ${rows
          .map(
            ([label, value]) =>
              `<tr><td style="padding:6px 10px;background:#f5f5f5;font-weight:bold;width:220px">${label}</td><td style="padding:6px 10px">${value}</td></tr>`,
          )
          .join("")}
      </table>
      ${input.message ? `<h3 style="margin:16px 0 6px">رسالة الخطأ</h3><pre style="background:#f8f8f8;padding:10px;white-space:pre-wrap;word-break:break-word;direction:ltr;text-align:left">${escapeHtml(input.message.slice(0, 800))}</pre>` : ""}
      ${input.extra ? `<p style="color:#555">${escapeHtml(input.extra)}</p>` : ""}
      <p style="color:#888;font-size:12px;margin-top:16px">السجل الكامل جوه الموقع: /admin/ai?tab=errors</p>
    </div>`;

  const text =
    rows.map(([label, value]) => `${label}: ${value}`).join("\n") +
    (input.message ? `\n\nرسالة الخطأ:\n${input.message.slice(0, 800)}` : "");

  for (const to of recipients) {
    const result = await sendResendEmail({ to, subject, html, text });
    if (!result.ok) console.warn("owner-error-alerts: فشل إرسال إيميل التنبيه:", result.error);
  }
}

/**
 * ينبه المالك بخطأ ضربه مستخدم — قناتان:
 *  ١) سجل دائم في `runtime_error_events` (كل حدث — يظهر في /admin/ai?tab=errors).
 *  ٢) إيميل مخنوق (أول حدث في كل نافذة ١٥ دقيقة لكل راوت+كود).
 *
 * ⚠️ **Fire-and-forget**: بتترجع فورًا (`void`) — مفيش أي استثناء بيطلع للمستخدم.
 */
export function alertOwnerOfError(input: OwnerErrorAlertInput): void {
  // كل حاجة جوه try/catch — التنبيه نفسه ما يكسّرش الراوت أبدًا.
  void (async () => {
    try {
      // ١) السجل الدائم — دايمًا (بلا تخنيق) عشان تقرير الأدمن يبقى كامل.
      logToDatabase(input);

      // ٢) الإيميل — بس أول حدث في النافذة.
      const key = alertKey(input);
      const throttled = (await redisIncrTtl(key, ALERT_WINDOW_MS)) ?? localIncr(key, ALERT_WINDOW_MS);
      if (!throttled.isNew) return;
      await emailOwner(input, throttled.count);
    } catch (alertError) {
      console.warn("owner-error-alerts: فشل التنبيه:", alertError);
    }
  })();
}

/**
 * إيميل بس (بدون سجل داتابيز) — للراوتات اللي بتسجّل في
 * `runtime_error_events` بنفسها (زي lectures/ask و intensive) عشان
 * ما نضاعفش الصفوف، مع نفس التخنيق المركزي.
 */
export function notifyOwnerByEmail(input: OwnerErrorAlertInput): void {
  void (async () => {
    try {
      const key = alertKey(input);
      const throttled = (await redisIncrTtl(key, ALERT_WINDOW_MS)) ?? localIncr(key, ALERT_WINDOW_MS);
      if (!throttled.isNew) return;
      await emailOwner(input, throttled.count);
    } catch (alertError) {
      console.warn("owner-error-alerts: فشل التنبيه:", alertError);
    }
  })();
}
