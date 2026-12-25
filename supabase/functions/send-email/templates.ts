import type { EmailActionType, LinkActionType } from "./policy.ts";
import { isNotifyActionType } from "./policy.ts";

/**
 * قوالب رسائل Auth بالعربية (RTL) بهوية Magicly — وحدة نقية قابلة للاختبار.
 *
 * ⚠️ قاعدة أمان صارمة: لا تُطبع ولا تُسجّل هنا أي قيم (token/token_hash/روابط).
 * القيم تُستخدم فقط داخل نصوص الرسائل المرسلة، مع escapeHtml لكل قيمة مستوفاة.
 */

const BRAND_NAME = "ماجيكلي";
const BRAND_ACCENT = "#f59e0b";
const BRAND_DARK = "#0f172a";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CONTENT: Record<LinkActionType, { subject: string; heading: string; body: string; cta: string }> = {
  signup: {
    subject: `أكّد بريدك الإلكتروني — ${BRAND_NAME}`,
    heading: "تأكيد البريد الإلكتروني",
    body: "أهلًا بك في ماجيكلي! اضغط الزر لتأكيد بريدك وإنهاء إنشاء الحساب. لو الكود ظهر عندك في الشاشة، تقدر تكتبه مباشرة بدل الضغط.",
    cta: "تأكيد البريد",
  },
  recovery: {
    subject: `استعادة كلمة المرور — ${BRAND_NAME}`,
    heading: "استعادة كلمة المرور",
    body: "وصلنا طلب لإعادة تعيين كلمة مرور حسابك. لو لم تطلب ذلك، تجاهل هذه الرسالة فعلًا. الكود صالح لفترة محدودة.",
    cta: "إعادة تعيين كلمة المرور",
  },
  magiclink: {
    subject: `تسجيل الدخول — ${BRAND_NAME}`,
    heading: "تسجيل الدخول بكود",
    body: "استخدم الكود أو الزر لتسجيل الدخول إلى حسابك. لو لم تطلب ذلك، تجاهل الرسالة.",
    cta: "تسجيل الدخول",
  },
  email_change: {
    subject: `تأكيد تغيير البريد الإلكتروني — ${BRAND_NAME}`,
    heading: "تأكيد تغيير البريد",
    body: "وصلنا طلب لتغيير البريد الإلكتروني المرتبط بحسابك. اضغط الزر أو أدخل الكود لتأكيد التغيير. لو لم تطلب ذلك، تجاهل الرسالة ولن يتغير حسابك.",
    cta: "تأكيد التغيير",
  },
  invite: {
    subject: `دعوة إلى ${BRAND_NAME}`,
    heading: "تمت دعوتك",
    body: "تمت دعوتك للانضمام إلى ماجيكلي. اضغط الزر لقبول الدعوة وإنشاء حسابك.",
    cta: "قبول الدعوة",
  },
  // OTP sign-in (signInWithOtp) — نفس محتوى magiclink عمليًا.
  email: {
    subject: `تسجيل الدخول — ${BRAND_NAME}`,
    heading: "تسجيل الدخول بكود",
    body: "استخدم الكود أو الزر لتسجيل الدخول إلى حسابك. لو لم تطلب ذلك، تجاهل الرسالة.",
    cta: "تسجيل الدخول",
  },
  reauthentication: {
    subject: `تأكيد هويتك — ${BRAND_NAME}`,
    heading: "تأكيد الهوية",
    body: "نحتاج تأكيد هويتك لإكمال هذه العملية الحساسة. استخدم الكود أو الزر للمتابعة. لو لم تطلب ذلك، غيّر كلمة مرورك فورًا.",
    cta: "تأكيد الهوية",
  },
};

/** أنواع الإشعارات الأمنية — لا تحمل روابط تحقق، فقط تنبيه بموقع الحساب. */
const NOTIFY_CONTENT: { subject: string; heading: string; body: string } = {
  subject: `تنبيه أمان لحسابك — ${BRAND_NAME}`,
  heading: "تنبيه أمان",
  body: "طرأ تغيير على إعدادات حسابك في ماجيكلي. لو لم تكن أنت من قام بهذا التغيير، راجع إعدادات حسابك وغيّر كلمة مرورك فورًا.",
};

export type AuthEmailInput = {
  action: EmailActionType;
  /** رابط التحقق الجاهز (auth/v1/verify) — يُبنى مرة واحدة ويُدرج مُهرَّبًا فقط. */
  verifyUrl: string;
  /** كود OTP قصير (إن وُجد) لعرضه للمستخدم بدل فتح الرابط. */
  token: string | null;
  /** اسم المستخدم من metadata إن وُجد — يُهرَّب دائمًا. */
  displayName: string | null;
  /**
   * رسائل email_change تُرسل لعنوانين بمحتوى مختلف قليلًا:
   * "new" للبريد الجديد، "current" لتأكيد التغيير من البريد الحالي.
   */
  variant?: "new" | "current";
};

export function buildAuthEmail(input: AuthEmailInput): { subject: string; html: string; text: string } {
  if (isNotifyActionType(input.action)) {
    return buildNotifyEmail(input.displayName);
  }
  const content = CONTENT[input.action];
  let subject = content.subject;
  let heading = content.heading;
  let body = content.body;
  if (input.action === "email_change" && input.variant === "current") {
    subject = `تأكيد تغيير البريد الإلكتروني — ${BRAND_NAME}`;
    heading = "طلب تغيير البريد الإلكتروني";
    body = "وصلنا طلب لتغيير البريد الإلكتروني المرتبط بحسابك إلى عنوان جديد. اضغط الزر أو أدخل الكود لتأكيد التغيير. لو لم تطلب ذلك، تجاهل الرسالة ولن يتغير حسابك.";
  }
  const tokenBlock = input.token
    ? `<div style="margin:20px 0;padding:14px;text-align:center;background:${BRAND_DARK};border-radius:10px;">
        <div style="font-size:12px;color:#94a3b8;margin-bottom:6px;">أو أدخل هذا الكود</div>
        <div style="font-size:26px;font-weight:700;letter-spacing:0.45em;color:#f8fafc;direction:ltr;">${escapeHtml(input.token)}</div>
      </div>`
    : "";
  const nameLine = input.displayName
    ? `<p style="margin:0 0 12px 0;color:#e2e8f0;">أهلًا ${escapeHtml(input.displayName)}،</p>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND_DARK};font-family:Tahoma,Arial,sans-serif;color:#e2e8f0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND_DARK};padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#1e293b;border-radius:16px;overflow:hidden;">
        <tr><td style="padding:24px 28px;background:${BRAND_ACCENT};color:${BRAND_DARK};font-size:20px;font-weight:700;">${BRAND_NAME}</td></tr>
        <tr><td style="padding:28px;">
          ${nameLine}
          <h1 style="margin:0 0 12px 0;font-size:22px;color:#f8fafc;">${escapeHtml(heading)}</h1>
          <p style="margin:0;font-size:15px;line-height:1.8;color:#e2e8f0;">${escapeHtml(body)}</p>
          ${tokenBlock}
          <div style="margin-top:24px;">
            <a href="${escapeHtml(input.verifyUrl)}" style="display:inline-block;background:${BRAND_ACCENT};color:${BRAND_DARK};text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px;">${escapeHtml(content.cta)}</a>
          </div>
        </td></tr>
        <tr><td style="padding:18px 28px;font-size:11px;color:#64748b;border-top:1px solid #334155;">
          لو لم تطلب هذه الرسالة يمكنك تجاهلها بأمان — لن يتغير حسابك بشيء.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = `${heading}\n\n${body}\n${input.token ? `\nالكود: ${input.token}\n` : ""}\n${input.verifyUrl}\n\nلو لم تطلب هذه الرسالة يمكنك تجاهلها.`;

  return { subject, html, text };
}

/** رسائل الإشعارات الأمنية — بلا token ولا رابط تحقق؛ رابط الموقع فقط. */
function buildNotifyEmail(displayName: string | null): { subject: string; html: string; text: string } {
  const { subject, heading, body } = NOTIFY_CONTENT;
  const nameLine = displayName ? `<p style="margin:0 0 12px 0;color:#e2e8f0;">أهلًا ${escapeHtml(displayName)}،</p>` : "";
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND_DARK};font-family:Tahoma,Arial,sans-serif;color:#e2e8f0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND_DARK};padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#1e293b;border-radius:16px;overflow:hidden;">
        <tr><td style="padding:24px 28px;background:${BRAND_ACCENT};color:${BRAND_DARK};font-size:20px;font-weight:700;">${BRAND_NAME}</td></tr>
        <tr><td style="padding:28px;">
          ${nameLine}
          <h1 style="margin:0 0 12px 0;font-size:22px;color:#f8fafc;">${escapeHtml(heading)}</h1>
          <p style="margin:0;font-size:15px;line-height:1.8;color:#e2e8f0;">${escapeHtml(body)}</p>
        </td></tr>
        <tr><td style="padding:18px 28px;font-size:11px;color:#64748b;border-top:1px solid #334155;">
          هذه رسالة إشعار آمنة من ماجيكلي.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  const text = `${heading}\n\n${body}\n\nلو لم تكن أنت من قام بهذا التغيير، راجع حسابك فورًا.`;
  return { subject, html, text };
}
