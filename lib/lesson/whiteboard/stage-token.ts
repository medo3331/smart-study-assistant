/**
 * تذكرة استكمال المراحل —server-only.
 *
 * المراحل ب تتولد في نداءات HTTP منفصلة (طلب لكل مرحلة عشان نتجنب
 * انتهاء مهلة الفانكشن وضغط التوكنز)، والكريديت بيتحجز **مرة واحدة**
 * في المرحلة 0. المراحل اللي بعدها لازم تثبت إنها بتكمل جلسة مدفوعة
 * مش جلسة جديدة — من غير تذكرة هيبقى باب لتوليد غير محدود ببلاش.
 *
 * التذكرة HMAC-SHA256 بسرّ السيرفر: `{exp}.{sig}` — الصلاحية 20 دقيقة
 * (كفاية لكل مراحل الدرس)، ومربوطة بالمستخدم + الدرس + بصمة المصدر،
 * فماتصلحش لمصدر تاني أو مستخدم تاني.
 *
 * السرّ مستقل وإلزامي: `WHITEBOARD_STAGE_SECRET` فقط — لا fallback لمفتاح
 * الخدمة ولا لأي قيمة ثابتة. غيابه ⇒ فشل مغلق: الإصدار يرمي
 * `MissingWhiteboardStageSecretError` والتحقق يرجع false.
 */

import { createHmac, timingSafeEqual } from "crypto";

const STAGE_TOKEN_TTL_MS = 20 * 60 * 1000;

/** غياب سرّ المراحل — خطأ تهيئة واضح يلتقطه المستدعي ويحوّله لـ503. */
export class MissingWhiteboardStageSecretError extends Error {
  constructor() {
    super("WHITEBOARD_STAGE_SECRET غير مضبوط — سرّ توقيع تذاكر مراحل السبورة إلزامي.");
    this.name = "MissingWhiteboardStageSecretError";
  }
}

function stageSecret(): string | null {
  return process.env.WHITEBOARD_STAGE_SECRET?.trim() || null;
}

function requireStageSecret(): string {
  const secret = stageSecret();
  if (!secret) throw new MissingWhiteboardStageSecretError();
  return secret;
}

export type StageTokenPayload = {
  userId: string;
  dayId: string;
  /** بصمة النص الكامل للمصدر — بتتغير لو المصدر اتغير (فالتذكرة بتموت). */
  sourceHash: string;
  total: number;
};

function sign(payload: StageTokenPayload, exp: number, secret: string): string {
  const data = `${payload.userId}|${payload.dayId}|${payload.sourceHash}|${payload.total}|${exp}`;
  return createHmac("sha256", secret).update(data).digest("hex");
}

/**
 * إصدار تذكرة استكمال — بعد نجاح المرحلة 0 المدفوعة.
 * يرمي `MissingWhiteboardStageSecretError` عند غياب السرّ (فشل مغلق).
 */
export function createStageToken(payload: StageTokenPayload): string {
  const exp = Date.now() + STAGE_TOKEN_TTL_MS;
  return `${exp}.${sign(payload, exp, requireStageSecret())}`;
}

/** تحقق تذكرة استكمال المراحل اللي بعد 0 — false = مرفوضة/منتهية/مزوّرة. */
export function verifyStageToken(token: string, payload: StageTokenPayload): boolean {
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const secret = stageSecret();
  if (!secret) return false;
  const expected = sign(payload, exp, secret);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** بصمة نص المصدر — djb2 سريع وحتمي (كفاية للتمييز، مش تشفير). */
export function hashSourceText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36) + ":" + text.length.toString(36);
}
