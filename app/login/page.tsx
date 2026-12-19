"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { authCallbackUrl, resolveNext as resolveNextPath, resolveSignupNext, signUpOrUpgrade } from "@/lib/auth/signup-flow";
import { clearCachedPages } from "@/lib/pwa-cache";
import { useResendCooldown } from "@/lib/auth/use-resend-cooldown";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { TopControls } from "@/components/TopControls";
import { BrandLock } from "@/components/BrandLogo";
import { ProviderRow } from "@/components/AuthProviders";
import { openSupport } from "@/lib/support/open-support";
import { trackEvent } from "@/lib/growth/track";
import { readLastAccount, saveLastAccount } from "@/lib/auth/last-account";

type PasswordFlow = "signin" | "signup" | "forgot" | "reset";

/**
 * الوجهة بعد الدخول. بتيجي من `?next=` عشان مختار الشخصية في اللاندينج
 * يقدر يبعت المستخدم لـ /assessment بدل الداشبورد.
 *
 * ⚠️ الفلترة (safeNext) في lib/auth/signup-flow — دي اللي بتمنع الـ open redirect.
 */
/**
 * الوجهة بتتقرا وقت الضغط، مش وقت الرسم — **عن قصد**.
 *
 * `useSearchParams()` بيخلي الصفحة مش قابلة للتوليد static، فكان بيفشّل
 * الـ build («should be wrapped in a suspense boundary»)، و`<Suspense>`
 * كحل ما نفعش. و`next` أصلاً محتاجينه في لحظة التوجيه بس — مش ظاهر في أي
 * نص على الشاشة. فقراءته من `window.location` جوه الـ handler بتشيل
 * المشكلة من أصلها بدل ما تلفّها.
 *
 * ⚠️ الفلترة بـ `safeNext` في lib/auth/signup-flow لازم تفضل شغالة — دي
 * اللي بتمنع الـ open redirect.
 */
function resolveNext(): string {
  return resolveNextPath("/dashboard");
}

function LoginForm() {
  const router = useRouter();
  const supabase = createClient();
  const { t } = useLanguage();

  const [flow, setFlow] = useState<PasswordFlow>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);
  // بيظهر بعد ترقية حساب الزائر وجلسته لسه شغّالة — فينفع يكمّل من غير دخول تاني
  const [ignoreResetLink, setIgnoreResetLink] = useState(false);
  /** كود الـ OTP المعلّق: recovery (نسيت الباسورد) أو signup / email_change (تأكيد التسجيل أو ترقية الزائر). */
  const [pendingVerify, setPendingVerify] = useState<"recovery" | "signup" | "email_change" | null>(null);
  const [otpCode, setOtpCode] = useState("");
  /** تهدئة زرار «إعادة إرسال الكود» — Supabase بيرفض العناد، والـHook بيكلّف رسالة فعلية. */
  const { remaining: resendRemaining, canResend: canResendCode, start: startResendCooldown } = useResendCooldown(60);
  /** مودال الإرشادات — خطوات التسجيل والدخول بالكود. */
  const [showHelp, setShowHelp] = useState(false);
  const arrivedFromResetLink = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get("reset") === "1",
    () => false,
  );
  /* آخر حساب اتحفظ على الجهاز — أساس «الدخول السريع» في شاشة اللوجين. */
  const remembered = useSyncExternalStore(
    () => () => {},
    readLastAccount,
    () => null,
  );
  const activeFlow = arrivedFromResetLink && !ignoreResetLink ? "reset" : flow;

  /* فشل رابط تأكيد التسجيل في /auth/callback بيرجّع المستخدم هنا — نشرحه بدل ما يدخل في حلقة صامتة. */
  const arrivedFromAuthError = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get("error") === "auth_failed",
    () => false,
  );
  const displayMessage = arrivedFromAuthError
    ? { type: "error" as const, text: t.login_err_auth_failed }
    : message;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage(null);

    if (activeFlow === "forgot") {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: authCallbackUrl("/login?reset=1"),
      });
      if (error) console.error("Password reset email error:", error.message);
      setMessage({ type: error ? "error" : "success", text: error ? t.login_err_reset : t.login_ok_reset_sent });
      // الكود بيوصل في نفس الإيميل ({{ .Token }}) — نعرض شاشة إدخاله على طول،
      // والرابط يفضل شغال كخيار تاني لو المستخدم فضّله.
      if (!error) {
        setPendingVerify("recovery");
        setOtpCode("");
      }
    } else if (activeFlow === "reset") {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setMessage({ type: "error", text: t.login_err_reset });
      } else {
        setMessage({ type: "success", text: t.login_ok_reset });
        setPassword("");
        setIgnoreResetLink(true);
        setFlow("signin");
      }
    } else if (activeFlow === "signin") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        setMessage({ type: "error", text: t.login_err_credentials });
      } else {
        saveLastAccount({ email });
        // تبديل حساب: صفحات الحساب القديم في الكاش لازم تمسح.
        await clearCachedPages();
        router.push(resolveNext());
        router.refresh();
      }
    } else {
      // تسجيل جديد أو ترقية حساب زائر — المنطق موحّد في lib/auth/signup-flow
      // (نفسه المستخدم في /register) عشان المسارين ما يتفكّوش تاني.
      const outcome = await signUpOrUpgrade(supabase, {
        email,
        password,
        fullName,
        next: resolveSignupNext(),
        errorText: { sendEmail: t.login_err_send_email, exists: t.login_err_exists, signup: t.login_err_signup },
      });
      if (outcome.kind === "error") {
        setMessage({ type: "error", text: outcome.message });
      } else if (outcome.kind === "session") {
        // الحساب جاهز فورًا — نفس سلوك الدخول الناجح.
        saveLastAccount({ email });
        await clearCachedPages();
        window.location.href = resolveSignupNext();
      } else {
        // محتاج تأكيد إيميل — شاشة الكود تظهر لكل الأنواع (signup/email_change).
        // كان الناقص هنا: ترقية الزائر كانت بترجع رسالة «كمّل» من غير شاشة
        // تحقق ولا الرابط بس — لو الرابط فشل المستخدم يقعد في حلقة مفتوحة.
        // ملحوظة: لو قالب الإيميل فيه {{ .Token }} يقدر يأكد بكود 6 أرقام
        // هنا مباشرة بدل ما يفتح الرابط (أقل احتكاك).
        setMessage({
          type: "success",
          text: outcome.kind === "verify_email_change" ? t.login_ok_linked : t.login_otp_sent,
        });
        setPendingVerify(outcome.kind === "verify_email_change" ? "email_change" : "signup");
        setOtpCode("");
      }
    }
    setLoading(false);
  };

  /** العدّاد يبدأ أول ما شاشة الكود تظهر — مش عند أول ضغطة بس. */
  useEffect(() => {
    if (!pendingVerify) return;
    startResendCooldown();
  }, [pendingVerify, startResendCooldown]);

  const handleGuestLogin = async () => {
    setGuestLoading(true);
    setMessage(null);

    const { error } = await supabase.auth.signInAnonymously();

    if (error) {
      setMessage({ type: "error", text: t.login_err_guest });
      setGuestLoading(false);
      return;
    }

    // دخول زائر جديد: صفحات الجلسة اللي قبله (لو حصلت) تمسح.
    await clearCachedPages();
    router.push(resolveNext());
    router.refresh();
    setGuestLoading(false);
  };

  /** تأكيد كود الـ OTP: recovery يوديك لشاشة الباسورد الجديد، signup يدخل على طول. */
  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingVerify) return;
    setLoading(true);
    setMessage(null);

    const { error } = await supabase.auth.verifyOtp({
      email,
      token: otpCode.trim(),
      type: pendingVerify,
    });

    if (error) {
      setMessage({ type: "error", text: t.login_otp_err });
    } else if (pendingVerify === "recovery") {
      setPendingVerify(null);
      setOtpCode("");
      setFlow("reset");
    } else {
      // signup و email_change (ترقية الزائر) — الاثنين بيدخلوا على طول بعد التأكيد.
      trackEvent("signup_completed");
      saveLastAccount({ email });
      await clearCachedPages();
      window.location.href = resolveSignupNext();
    }
    setLoading(false);
  };

  /** إعادة إرسال الكود لنوع التدفق المعلّق نفسه. */
  const handleResendCode = async () => {
    if (!pendingVerify || loading || !canResendCode) return;
    setLoading(true);
    setMessage(null);
    startResendCooldown();

    const { error } =
      pendingVerify === "recovery"
        ? await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: authCallbackUrl("/login?reset=1"),
          })
        : await supabase.auth.resend({
            type: pendingVerify,
            email,
            options: { emailRedirectTo: authCallbackUrl(resolveSignupNext()) },
          });

    setLoading(false);
    setMessage({
      type: error ? "error" : "success",
      text: error ? t.login_err_reset : t.login_otp_sent,
    });
  };

  const isSignup = activeFlow === "signup";
  const isForgot = activeFlow === "forgot";
  const isReset = activeFlow === "reset";
  const showPassword = !isForgot;

  return (
    <div className="auth-main">
      <div className="auth-form stack" style={{ gap: "22px" }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <p className="eyebrow" style={{ margin: 0 }}>
            {pendingVerify ? t.login_otp_title : isForgot ? t.login_forgot_title : isReset ? t.login_reset_title : isSignup ? t.login_submit_signup : t.login_submit_signin}
          </p>
          <div className="row" style={{ gap: "10px" }}>
            <button
              type="button"
              onClick={() => setShowHelp(true)}
              className="small muted"
              style={{ background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }}
            >
              {t.login_help_btn}
            </button>
            <TopControls />
          </div>
        </div>

        <Link href="/register" className="btn btn-marker btn-block">
          إنشاء حساب جديد — مجانًا
        </Link>
        <Link href="/login/mag" className="btn btn-quiet btn-block">
          الدخول باستخدام MAG ID
        </Link>

        {displayMessage && (
          <div
            className={`notice ${displayMessage.type === "error" ? "notice-error" : "notice-ok"}`}
            role={displayMessage.type === "error" ? "alert" : "status"}
          >
            {displayMessage.text}
            {displayMessage.type === "error" && (
              <button
                type="button"
                onClick={() => openSupport(displayMessage.text)}
                style={{
                  display: "block",
                  marginTop: "8px",
                  background: "none",
                  border: 0,
                  padding: 0,
                  font: "inherit",
                  fontSize: "0.72rem",
                  color: "var(--ink-soft)",
                  textDecoration: "underline",
                  cursor: "pointer",
                }}
              >
                🛟 {t.login_need_help}
              </button>
            )}
          </div>
        )}

        {pendingVerify ? (
          <form onSubmit={handleCodeSubmit} className="stack" style={{ gap: "16px" }}>
            <div>
              <label className="field-label" htmlFor="otpCode">
                {t.login_otp_label}
              </label>
              <input
                id="otpCode"
                className="field"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                dir="ltr"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                placeholder={t.login_otp_placeholder}
                style={{ textAlign: "center", fontSize: "1.35rem", letterSpacing: "0.45em", fontWeight: 700 }}
              />
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {t.login_otp_hint}
            </p>
            <button type="submit" className="btn btn-marker btn-block" disabled={loading || otpCode.length !== 6}>
              {loading ? t.login_loading : t.login_otp_submit}
            </button>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <button
                type="button"
                onClick={handleResendCode}
                disabled={loading || !canResendCode}
                className="small muted"
                style={{ background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }}
              >
                {t.login_otp_resend}{resendRemaining > 0 ? ` (${resendRemaining}s)` : ""}
              </button>
              <button
                type="button"
                onClick={() => { setPendingVerify(null); setOtpCode(""); setMessage(null); }}
                className="small muted"
                style={{ background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }}
              >
                ← {t.login_otp_back}
              </button>
            </div>
          </form>
        ) : (
        <form onSubmit={handlePasswordSubmit} className="stack" style={{ gap: "16px" }}>
          {isSignup && (
            <div>
              <label className="field-label" htmlFor="fullName">
                {t.login_name_label}
              </label>
              <input
                id="fullName"
                className="field"
                type="text"
                required
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={t.login_name_placeholder}
              />
            </div>
          )}

          {!isReset && <div>
            <label className="field-label" htmlFor="email">
              {t.login_email_label}
            </label>
            <input
              id="email"
              className="field"
              type="email"
              required
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t.login_email_placeholder}
            />
            {activeFlow === "signin" && !email && remembered && (
              <button
                type="button"
                onClick={() => setEmail(remembered.email)}
                className="small muted"
                style={{ background: "none", border: 0, padding: "8px 0 0", font: "inherit", textDecoration: "underline", cursor: "pointer", textAlign: "start" }}
              >
                ⚡ {t.login_quick_use} {remembered.name || remembered.email}
              </button>
            )}
          </div>}

          {showPassword && <div>
            <label className="field-label" htmlFor="password">
              {t.login_password_label}
            </label>
            <input
              id="password"
              className="field"
              type="password"
              required
              minLength={6}
              autoComplete={isSignup || isReset ? "new-password" : "current-password"}
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t.login_password_placeholder}
              aria-describedby={isSignup ? "passwordHint" : undefined}
            />
            {isSignup && (
              <p id="passwordHint" className="muted mono" style={{ margin: "6px 0 0" }}>
                {t.login_password_hint}
              </p>
            )}
            {!isSignup && !isReset && (
              <button
                type="button"
                onClick={() => { setFlow("forgot"); setMessage(null); }}
                className="small muted"
                style={{ background: "none", border: 0, padding: "8px 0 0", font: "inherit", textDecoration: "underline", cursor: "pointer" }}
              >
                {t.login_forgot_cta}
              </button>
            )}
          </div>}

          <button type="submit" className="btn btn-marker btn-block" disabled={loading}>
            {loading ? t.login_loading : isForgot ? t.login_forgot_submit : isReset ? t.login_reset_submit : isSignup ? t.login_submit_signup : t.login_submit_signin}
          </button>
        </form>
        )}

        {!isForgot && !isReset && !pendingVerify && <p className="small muted" style={{ margin: 0 }}>
          {isSignup ? t.login_has_account : t.login_no_account}{" "}
          <button
            type="button"
            onClick={() => {
              setFlow(isSignup ? "signin" : "signup");
              setMessage(null);
            }}
            style={{
              background: "none",
              border: 0,
              padding: 0,
              font: "inherit",
              color: "var(--ink)",
              fontWeight: 600,
              textDecoration: "underline",
              textDecorationThickness: "2px",
              textDecorationColor: "var(--marker-deep)",
              textUnderlineOffset: "3px",
              cursor: "pointer",
            }}
          >
            {isSignup ? t.login_has_account_cta : t.login_no_account_cta}
          </button>
        </p>}

        {(isForgot || isReset) && !pendingVerify && (
          <button
            type="button"
            onClick={() => { setIgnoreResetLink(true); setFlow("signin"); setMessage(null); }}
            className="small muted"
            style={{ alignSelf: "flex-start", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }}
          >
            ← {t.login_back_signin}
          </button>
        )}

        {!isForgot && !isReset && !pendingVerify && <ProviderRow />}

{!isForgot && !isReset && !pendingVerify && (
  <div className="stack" style={{ gap: "6px" }}>
    <Link href="/login/mag" className="btn btn-quiet btn-block">
      الدخول باستخدام MAG ID
    </Link>
    <p className="muted small" style={{ margin: 0 }}>
      MAG ID يعرّف حسابك؛ وليس كلمة مرور أو إثبات ملكية.
    </p>
  </div>
)}

        {!isForgot && !isReset && !pendingVerify && <div className="stack" style={{ gap: "8px" }}>
          <button
            type="button"
            onClick={handleGuestLogin}
            className="btn btn-quiet btn-block"
            disabled={guestLoading}
          >
            {guestLoading ? t.login_guest_loading : t.login_guest}
          </button>
          <p className="muted small" style={{ margin: 0 }}>
            {t.login_guest_hint}
          </p>
        </div>}

        {/* ---- مودال الإرشادات ---- */}
        {showHelp && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: "rgba(15, 23, 42, 0.55)" }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-help-title"
            onClick={() => setShowHelp(false)}
          >
            <div
              className="sheet-card card-lift w-[min(26rem,calc(100vw-2rem))] p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-start justify-between gap-3">
                <h2 id="login-help-title" className="text-sm font-bold text-ink">
                  {t.login_help_title}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowHelp(false)}
                  className="mono px-1 text-ink-soft hover:text-ink"
                  aria-label="إغلاق الإرشادات"
                >
                  ✕
                </button>
              </div>
              <ol
                className="space-y-3 text-xs leading-relaxed text-ink-soft"
                style={{ paddingInlineStart: "1.2rem", margin: 0 }}
              >
                <li>{t.login_help_step1}</li>
                <li>{t.login_help_step2}</li>
                <li>{t.login_help_step3}</li>
                <li>{t.login_help_step4}</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="btn btn-marker mt-4 block w-full py-2 text-center text-sm"
              >
                {t.login_otp_back}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  const { t } = useLanguage();

  return (
    <div className="auth">
      {/* الجانب: صفحة من الملزمة، بيوصّل نفس هوية الرئيسية. */}
      <aside className="auth-aside ruled">
        <BrandLock />

        <div className="stack" style={{ gap: "16px" }}>
          <h1 className="h2" style={{ maxWidth: "18ch" }}>
            {t.login_title_a} <span className="mark">{t.login_title_mark}</span>
          </h1>
          <p className="lede">{t.login_subtitle}</p>
        </div>

        <Link href="/" className="mono muted" style={{ textDecoration: "none" }}>
          ← {t.login_back}
        </Link>
      </aside>

      <LoginForm />
    </div>
  );
}
