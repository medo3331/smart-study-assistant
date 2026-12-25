/**
 * التحقق من توقيع Standard Webhooks — مطبّق يدويًا بـWeb Crypto المتاح في
 * Deno وNode معًا (بدون أي import خارجي) عشان يشتغل في الـEdge Function
 * وفي vitest بنفس الكود.
 *
 * العقد: هيدرات `webhook-id` و`webhook-timestamp` و`webhook-signature`
 * (v1,<base64-hmac> متعددة مفصولة بمسافات)، والمحتوى الموقّع هو
 * `${id}.${timestamp}.${payload}` بمفتاح `v1,whsec_<base64>`.
 */

/** سماحية الطابع الزمني ضد إعادة التشغيل (Replay). */
export const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** مقارنة زمن-ثابت — لا تُستخدم مقارنة نصوص عادية (تسريب توقيت). */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256Base64(keyBytes: Uint8Array, content: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as unknown as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(content));
  return bytesToBase64(new Uint8Array(signature));
}

export type WebhookHeaders = {
  "webhook-id": string | null;
  "webhook-timestamp": string | null;
  "webhook-signature": string | null;
};

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing_headers" | "bad_timestamp" | "expired" | "invalid_signature" };

/**
 * التحقق من توقيع النداء. يُمرَّر nowMs صراحة (بدل Date.now) لتسهيل اختبار
 * سيناريو الانتهاء.
 */
export async function verifyStandardWebhook(
  headers: WebhookHeaders,
  rawPayload: string,
  secretHeader: string | null,
  nowMs: number,
): Promise<VerifyResult> {
  if (!secretHeader) return { ok: false, reason: "missing_headers" };
  const { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": signatures } = headers;
  if (!id || !timestamp || !signatures) return { ok: false, reason: "missing_headers" };

  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) return { ok: false, reason: "bad_timestamp" };
  const skewSeconds = Math.abs(nowMs / 1000 - tsSeconds);
  if (skewSeconds > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: "expired" };

  // المفتاح يصل بصيغة v1,whsec_<base64> — نستخرج جزء base64 فقط.
  const secretPart = secretHeader.replace(/^v1,?/, "").replace(/^whsec_/, "");
  let keyBytes: Uint8Array;
  try {
    keyBytes = base64ToBytes(secretPart);
  } catch {
    return { ok: false, reason: "invalid_signature" };
  }

  const signedContent = `${id}.${timestamp}.${rawPayload}`;
  const expected = await hmacSha256Base64(keyBytes, signedContent);
  const expectedBytes = new TextEncoder().encode(expected);

  for (const entry of signatures.split(" ")) {
    const [, sig] = entry.split(",");
    if (!sig) continue;
    // نطابق التوقيع الخام (زمن-ثابت)، ثم نطابق البايتات المفكوكة لتغطية
    // اختلاف padding المحتمل بين الموقّعين.
    if (timingSafeEqual(expectedBytes, new TextEncoder().encode(sig))) return { ok: true };
    try {
      if (timingSafeEqual(base64ToBytes(sig), base64ToBytes(expected))) return { ok: true };
    } catch {
      continue;
    }
  }
  return { ok: false, reason: "invalid_signature" };
}

/** توليد توقيع — للتحقق الذاتي في الاختبارات فقط (نفس خوارزمية Standard Webhooks). */
export async function signTestPayload(secretBase64: string, id: string, timestamp: string, payload: string): Promise<string> {
  const keyBytes = base64ToBytes(secretBase64);
  return hmacSha256Base64(keyBytes, `${id}.${timestamp}.${payload}`);
}

/**
 * رابط التحقق الرسمي — نفس نمط وثائق Supabase (auth/v1/verify).
 *
 * ⚠️ الـmapping في Secure Email Change معكوس بشكل غير بديهي (موثّق رسميًا):
 *   token_hash_new يذهب مع البريد الحالي (user.email) + token
 *   token_hash يذهب مع البريد الجديد (user.new_email) + token_new
 * لذلك لا تختار الـhash هنا — مرّره صراحة من resolveEmailChangeTargets.
 */
export function buildVerifyUrl(emailData: {
  site_url: string;
  token_hash: string;
  email_action_type: string;
  redirect_to: string;
}): string {
  const url = new URL("/auth/v1/verify", emailData.site_url);
  url.searchParams.set("token", emailData.token_hash);
  url.searchParams.set("type", emailData.email_action_type);
  url.searchParams.set("redirect_to", emailData.redirect_to);
  return url.toString();
}

/**
 * حل أهداف رسائل email_change وفق توثيق Send Email Hook الرسمي:
 *
 * - Secure Email Change **مُفعّل** (زوجا token/token_hash وtoken_new/token_hash_new موجودان
 *   + user.new_email موجود): تُرسل رسالتان —
 *     · للبريد الحالي (user.email): token مع token_hash_new (لاحظ الانعكاس!)
 *     · للبريد الجديد (user.new_email): token_new مع token_hash
 *
 * - Secure Email Change **مُعطّل** (زوج واحد): رسالة واحدة للبريد الجديد
 *   (user.new_email إن وُجد وإلا user.email) بالزوج الموجود.
 */
export type EmailChangeMessage = {
  recipient: string;
  token: string | null;
  tokenHash: string | null;
  variant: "new" | "current";
};

export function resolveEmailChangeMessages(payload: {
  user: { email: string | null; new_email: string | null };
  email_data: {
    token: string;
    token_hash: string;
    token_new: string | null;
    token_hash_new: string | null;
    redirect_to: string;
    site_url: string;
  };
}): { mode: "secure"; messages: [EmailChangeMessage, EmailChangeMessage] } | { mode: "single"; messages: [EmailChangeMessage] } | { mode: "invalid"; reason: string } {
  const { user, email_data } = payload;
  const hasNewPair =
    typeof email_data.token_new === "string" && email_data.token_new.length > 0 &&
    typeof email_data.token_hash_new === "string" && email_data.token_hash_new.length > 0;
  const hasBasePair =
    typeof email_data.token === "string" && email_data.token.length > 0 &&
    typeof email_data.token_hash === "string" && email_data.token_hash.length > 0;

  if (hasNewPair && hasBasePair && user.new_email && user.email) {
    // الـmapping المعكوس الرسمي — لا "تصحيحه":
    // البريد الحالي يأخذ token + token_hash_new؛ البريد الجديد يأخذ token_new + token_hash.
    return {
      mode: "secure",
      messages: [
        { recipient: user.email, token: email_data.token, tokenHash: email_data.token_hash_new, variant: "current" },
        { recipient: user.new_email, token: email_data.token_new, tokenHash: email_data.token_hash, variant: "new" },
      ],
    };
  }

  // الوضع غير الآمن: زوج واحد — رسالة واحدة للبريد الجديد.
  const recipient = user.new_email ?? user.email;
  if (!recipient) return { mode: "invalid", reason: "no_recipient" };
  if (hasNewPair && !hasBasePair) {
    return {
      mode: "single",
      messages: [{ recipient, token: email_data.token_new, tokenHash: email_data.token_hash_new, variant: "new" }],
    };
  }
  if (!hasBasePair) return { mode: "invalid", reason: "no_token_pair" };
  return {
    mode: "single",
    messages: [{ recipient, token: email_data.token, tokenHash: email_data.token_hash, variant: "new" }],
  };
}
