import type { createClient } from "@/lib/supabase/client";

/**
 * منطق التسجيل المشترك بين /register و /login.
 *
 * كان عندنا نسختان كاملتان مندmergeتان من signUp (واحدة في كل صفحة) بدأت تتفكّ:
 * معالجة أخطاء مختلفة، وترقية الحساب الزائر في /login كانت بدون شاشة تحقق —
 * فالمستخدم اللي الرابط بتاعه فشل يقعد في حلقة مفتوحة. دي النسخة الموحّدة:
 * الصفحات تستدعي signUpOrUpgrade وتتعامل مع ناتجه، والتوجيه (router.push /
 * window.location) يفضل في الصفحة لأن لكل صفحة عاداتها بعد النجاح.
 */

/** عميل المتصفح — الوحدة دي تُستخدم من صفحات client بس. */
export type BrowserSupabase = ReturnType<typeof createClient>;

/**
 * فلترة `?next=` ضد open redirect: مسارات داخلية بس — `//host` مرفوض لأن
 * المتصفح بيقراه دومين خارجي، و`\` مرفوض كذلك.
 */
export function safeNext(raw: string | null, fallback: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return fallback;
  return raw;
}

/**
 * الوجهة بتتقرا وقت الضغط، مش وقت الرسم — عن قصد: `useSearchParams()` بيمنع
 * التوليد static للصفحة، و`next` محتاجينه في لحظة التوجيه بس.
 */
export function resolveNext(fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return safeNext(new URLSearchParams(window.location.search).get("next"), fallback);
}

/** تسجيل حساب جديد يمر دائمًا بالأونبوردنج إلا لو next صريح تحديدًا. */
export function resolveSignupNext(): string {
  return resolveNext("/onboarding");
}

/**
 * رابط واحد لكل رسائل Supabase (تأكيد التسجيل، email_change، استرجاع الباسورد).
 * لازم يطابق Redirect URLs في لوحة Supabase؛ متغير الإنتاج يمنع رابط localhost
 * من التسرب إلى الرسائل عند البناء على Vercel.
 */
export function authCallbackUrl(next: string): string {
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  const appUrl = configuredSiteUrl || window.location.origin;
  return `${appUrl}/auth/callback?next=${encodeURIComponent(next)}`;
}

export type SignupErrorText = {
  /** فشل إرسال إيميل التأكيد (SMTP/المزود). */
  sendEmail: string;
  /** الإيميل مسجّل بالفعل. */
  exists: string;
  /** أي فشل تسجيل آخر. */
  signup: string;
};

/**
 * أخطاء Supabase نصوص إنجليزية متغيرة الصياغة — بنطابق عدة أنماط معروفة
 * لفشل الإرسال بدل نص واحد ثابت، عشان الرسالة الودية ما تفشلش بصمت.
 */
export function mapSignupError(text: SignupErrorText, message: string): string {
  if (/confirmation email|error sending|failed to send/i.test(message)) return text.sendEmail;
  if (message.includes("already")) return text.exists;
  return text.signup;
}

export type SignupOutcome =
  | { kind: "error"; message: string }
  /** جلسة جاهزة — تأكيد الإيميل متجاوز أو الحساب بقى حقيقي فورًا. */
  | { kind: "session" }
  /** حساب جديد محتاج تأكيد من نوع signup. */
  | { kind: "verify_signup" }
  /** ترقية حساب زائر محتاجة تأكيد من نوع email_change (مش signup — النوع الغلط كان بيفشّل الكود دايمًا). */
  | { kind: "verify_email_change" };

/**
 * تسجيل حساب جديد أو ترقية حساب زائر (guest → حقيقي) في نداء واحد.
 * بيرجع ناتجاً وصفياً والصفحة تقرر العرض والتوجيه.
 */
export async function signUpOrUpgrade(
  supabase: BrowserSupabase,
  input: { email: string; password: string; fullName: string; next: string; errorText: SignupErrorText },
): Promise<SignupOutcome> {
  const { data: userData } = await supabase.auth.getUser();

  /* رقّية الزائر: نفس سلوك الجلسة — الجلسة تفضل شغالة. */
  if (userData.user?.is_anonymous) {
    const { error } = await supabase.auth.updateUser(
      { email: input.email, password: input.password, data: { full_name: input.fullName } },
      { emailRedirectTo: authCallbackUrl(input.next) },
    );
    if (error) return { kind: "error", message: mapSignupError(input.errorText, error.message) };
    // لو إعدادات Supabase مش محتاجة تأكيد لتغيير الإيميل، الحساب بقى حقيقي فورًا.
    const { data: afterData } = await supabase.auth.getUser();
    if (afterData.user && !afterData.user.is_anonymous) return { kind: "session" };
    return { kind: "verify_email_change" };
  }

  const { data, error } = await supabase.auth.signUp({
    email: input.email,
    password: input.password,
    options: {
      data: { full_name: input.fullName },
      emailRedirectTo: authCallbackUrl(input.next),
    },
  });
  if (error) return { kind: "error", message: mapSignupError(input.errorText, error.message) };
  /* ردّ Supabase الوهمي للإيميل المسجّل ومؤكّد: 200 + مستخدم بلا identities
     ومن غير إرسال أي إيميل (حماية من كشف الحسابات). من غير الرصد ده الطالب
     يفضل مستني كود عمره ما هيوصل ويدخل كود قديم فيطلع otp_expired. */
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return { kind: "error", message: input.errorText.exists };
  }
  if (data.session) return { kind: "session" };
  return { kind: "verify_signup" };
}
