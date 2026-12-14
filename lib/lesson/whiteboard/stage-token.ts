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
 */

import { createHmac, timingSafeEqual } from "crypto";

const STAGE_TOKEN_TTL_MS = 20 * 60 * 1000;

function stageSecret(): string {
  return (
    process.env.WHITEBOARD_STAGE_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "magicly-whiteboard-stage-dev-key"
  );
}

export type StageTokenPayload = {
  userId: string;
  dayId: string;
  /** بصمة النص الكامل للمصدر — بتتغير لو المصدر اتغير (فالتذكرة بتموت). */
  sourceHash: string;
  total: number;
};

function sign(payload: StageTokenPayload, exp: number): string {
  const data = `${payload.userId}|${payload.dayId}|${payload.sourceHash}|${payload.total}|${exp}`;
  return createHmac("sha256", stageSecret()).update(data).digest("hex");
}

/** إصدار تذكرة استكمال — بعد نجاح المرحلة 0 المدفوعة. */
export function createStageToken(payload: StageTokenPayload): string {
  const exp = Date.now() + STAGE_TOKEN_TTL_MS;
  return `${exp}.${sign(payload, exp)}`;
}

/** تحقق تذكرة استكمال المراحل اللي بعد 0 — false = مرفوضة/منتهية/مزوّرة. */
export function verifyStageToken(token: string, payload: StageTokenPayload): boolean {
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = sign(payload, exp);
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
