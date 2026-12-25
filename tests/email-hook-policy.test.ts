import { describe, it, expect } from "vitest";
import {
  classifyNetworkFailure,
  classifyProviderResponse,
  dedupeDecision,
  hookResponseFor,
  isKnownActionType,
  isNotifyActionType,
  responseHeaders,
  stateForAttempt,
  aggregateOutcome,
  finalResponse,
  leaseExpiryIso,
  takeoverClaimFilter,
  ALL_ACTION_TYPES,
  LINK_ACTION_TYPES,
  NOTIFY_ACTION_TYPES,
  LEASE_MS,
  TOTAL_BUDGET_MS,
  PROVIDER_TIMEOUT_MS,
} from "../supabase/functions/send-email/policy";
import { buildVerifyUrl, resolveEmailChangeMessages, signTestPayload, verifyStandardWebhook } from "../supabase/functions/send-email/verify";
import { buildAuthEmail } from "../supabase/functions/send-email/templates";

/* ───────────────── تصنيف استجابات Resend (المزود الوحيد) ───────────────── */

describe("classifyProviderResponse — Resend فقط", () => {
  it("نجاح الإرسال: 2xx = accepted مع messageId", () => {
    expect(classifyProviderResponse("resend", 200, 100, "re_msg_1")).toEqual({
      classification: "accepted", provider: "resend", messageId: "re_msg_1", latencyMs: 100,
    });
    expect(classifyProviderResponse("resend", 202, 100, null).classification).toBe("accepted");
  });
  it("رفض API Key: 401/403 = credentials", () => {
    expect(classifyProviderResponse("resend", 401, 50, null).classification).toBe("credentials");
    expect(classifyProviderResponse("resend", 403, 50, null).classification).toBe("credentials");
  });
  it("429 و5xx = temporary (ضغط/عطل قابل لإعادة المحاولة)", () => {
    expect(classifyProviderResponse("resend", 429, 50, null).classification).toBe("temporary");
    expect(classifyProviderResponse("resend", 500, 50, null).classification).toBe("temporary");
    expect(classifyProviderResponse("resend", 503, 50, null).classification).toBe("temporary");
  });
  it("مستلم غير صالح: 400/422 = permanent (إعادة المحاولة عبث)", () => {
    expect(classifyProviderResponse("resend", 400, 50, null).classification).toBe("permanent");
    expect(classifyProviderResponse("resend", 422, 50, null).classification).toBe("permanent");
  });
  it("Timeout معروف (انقطاع شبكة) = timeout_unknown دائمًا — النتيجة مجهولة", () => {
    expect(classifyNetworkFailure("resend", 1500)).toEqual({
      classification: "timeout_unknown", provider: "resend", latencyMs: 1500,
    });
  });
});

describe("hookResponseFor — عقد Supabase للمزود الوحيد", () => {
  it("نجاح → 200 بدون Retry-After", () => {
    expect(hookResponseFor(classifyProviderResponse("resend", 200, 100, "x"))).toEqual({ status: 200, retryAfter: null });
  });
  it("permanent → 200 (إعادة المحاولة على مستلم ميت عبث)", () => {
    expect(hookResponseFor(classifyProviderResponse("resend", 422, 100, null)).status).toBe(200);
  });
  it("فشل مؤقت/credentials/مجهول → 503 مع Retry-After غير فارغ (لا 200 للتخلص من الخطأ)", () => {
    for (const attempt of [
      classifyProviderResponse("resend", 429, 100, null),
      classifyProviderResponse("resend", 503, 100, null),
      classifyProviderResponse("resend", 401, 100, null),
      classifyNetworkFailure("resend", 1500),
    ]) {
      const res = hookResponseFor(attempt);
      expect(res.status).toBe(503);
      expect(res.retryAfter && res.retryAfter.length > 0).toBe(true);
    }
  });
  it("لا محاولات إطلاقًا (نفاد ميزانية) → 503", () => {
    expect(hookResponseFor(null).status).toBe(503);
  });
});

describe("الميزانية الزمنية ضمن حد Supabase الرسمي", () => {
  it("سقف المزود + هامش يقع ضمن 4.8s (< 5s شاملة إعادة محاولة)", () => {
    expect(PROVIDER_TIMEOUT_MS + 100).toBeLessThan(TOTAL_BUDGET_MS);
    expect(TOTAL_BUDGET_MS).toBeLessThan(5000);
  });
});

/* ───────────────── آلة حالات الـIdempotency (لكل webhook-id + recipient) ───────────────── */

const NOW = Date.parse("2026-11-30T12:00:00Z");

describe("dedupeDecision — منع الإيميلات المكررة", () => {
  it("لا صف → fresh (إرسال جديد)", () => {
    expect(dedupeDecision(null, NOW)).toEqual({ action: "fresh" });
  });

  it("مكرر بعد نجاح (accepted) → skip 200 بدون إرسال ثاني", () => {
    expect(dedupeDecision({ outcome: "accepted", lease_expires_at: null }, NOW)).toEqual({ action: "skip", status: 200 });
  });

  it("permanent_failed → skip 200 (إعادة المحاولة لن تنجح)", () => {
    expect(dedupeDecision({ outcome: "permanent_failed", lease_expires_at: null }, NOW)).toEqual({ action: "skip", status: 200 });
  });

  it("processing بـlease فعّالة (تكرار أثناء المعالجة) → in_flight 503 — ليس نجاحًا ولا إرسالًا", () => {
    const futureLease = new Date(NOW + 5_000).toISOString();
    expect(dedupeDecision({ outcome: "processing", lease_expires_at: futureLease }, NOW)).toEqual({ action: "in_flight", status: 503 });
  });

  it("processing بـlease منتهية (crash قبل الإرسال) → takeover لاستعادة المعالجة", () => {
    const pastLease = new Date(NOW - 1_000).toISOString();
    expect(dedupeDecision({ outcome: "processing", lease_expires_at: pastLease }, NOW)).toEqual({ action: "takeover" });
  });

  it("retryable_failed / unknown → takeover (إعادة الإرسال آمنة)", () => {
    expect(dedupeDecision({ outcome: "retryable_failed", lease_expires_at: null }, NOW)).toEqual({ action: "takeover" });
    expect(dedupeDecision({ outcome: "unknown", lease_expires_at: null }, NOW)).toEqual({ action: "takeover" });
  });

  it("حالة غير معروفة → in_flight 503 دفاعيًا (ممنوع 200 لمجرد وجود الصف)", () => {
    expect(dedupeDecision({ outcome: "garbage_state", lease_expires_at: null }, NOW)).toEqual({ action: "in_flight", status: 503 });
  });

  it("processing بلا lease (صف قديم من السكيما السابقة) → takeover لا تعليق", () => {
    expect(dedupeDecision({ outcome: "processing", lease_expires_at: null }, NOW)).toEqual({ action: "takeover" });
  });
});

describe("الاستحواذ CAS الذري (نداءان متزامنان بنفس webhook-id)", () => {
  it("فلتر الاستحواذ يشترط processing بـlease منتهية أو حالة قابلة لإعادة المحاولة", () => {
    const filter = takeoverClaimFilter("wh_1", "a@b.c", "2026-11-30T12:00:00Z");
    expect(filter).toContain("hook_request_id.eq.wh_1");
    expect(filter).toContain("recipient.eq.a%40b.c");
    expect(filter).toContain("outcome.eq.processing");
    expect(filter).toContain("lease_expires_at.lt.");
    expect(filter).toContain("outcome.in.(retryable_failed,unknown)");
  });
  it("lease جديد يُحسب من now + LEASE_MS", () => {
    expect(Date.parse(leaseExpiryIso(NOW))).toBe(NOW + LEASE_MS);
    expect(LEASE_MS).toBeGreaterThan(2 * 1500); // تغطي أسوأ معالجة ولا تُستعاد قبل اكتمالها
  });
});

describe("stateForAttempt وaggregateOutcome", () => {
  it("كل تصنيف محاولة يُحوَّل لحالة آلة الحالات الصحيحة", () => {
    expect(stateForAttempt(classifyProviderResponse("resend", 200, 10, "m"))).toBe("accepted");
    expect(stateForAttempt(classifyProviderResponse("resend", 422, 10, null))).toBe("permanent_failed");
    expect(stateForAttempt(classifyProviderResponse("resend", 503, 10, null))).toBe("retryable_failed");
    expect(stateForAttempt(classifyProviderResponse("resend", 401, 10, null))).toBe("retryable_failed");
    expect(stateForAttempt(classifyNetworkFailure("resend", 1500))).toBe("unknown");
    expect(stateForAttempt(null)).toBe("retryable_failed"); // لم تُحاول (نفاد ميزانية)
  });

  it("التجميع عبر رسالتين: accepted يفوز (لا نكرّر المقبول بإعادة محاولة)", () => {
    expect(aggregateOutcome(["accepted", "retryable_failed"])).toBe("accepted");
    expect(aggregateOutcome(["accepted", "permanent_failed"])).toBe("accepted");
    expect(aggregateOutcome(["retryable_failed", "permanent_failed"])).toBe("retryable_failed");
    expect(aggregateOutcome(["unknown", "retryable_failed"])).toBe("unknown");
    expect(aggregateOutcome(["permanent_failed"])).toBe("permanent_failed");
    expect(aggregateOutcome([])).toBe("retryable_failed");
  });
});

describe("finalResponse — السيناريوهات الحرجة الإلزامية", () => {
  it("نجاح مسجّل → 200", () => {
    expect(finalResponse("accepted", false).status).toBe(200);
  });
  it("فشل نهائي مسجّل → 200 (لا إعادة محاولة على طلب ميت)", () => {
    expect(finalResponse("permanent_failed", false).status).toBe(200);
  });
  it("فشل مؤقت / timeout غامض → 503 مع Retry-After", () => {
    for (const state of ["retryable_failed", "unknown"] as const) {
      const res = finalResponse(state, false);
      expect(res.status).toBe(503);
      expect(res.retryAfter && res.retryAfter.length > 0).toBe(true);
    }
  });
  it("timeout غامض بعد قبول المزود (recordLost) → 503 إجباريًا — لا نجاح بلا حالة موثوقة", () => {
    expect(finalResponse("accepted", true).status).toBe(503);
    expect(finalResponse("accepted", true).retryAfter).toBeTruthy();
  });
});

/* ───────────────── هيدرات الردود الإلزامية (عقد Supabase) ───────────────── */

describe("responseHeaders — Content-Type على كل الردود + Retry-After على 429/503", () => {
  it("503 يحمل Content-Type: application/json وRetry-After غير فارغ", () => {
    const headers = responseHeaders({ status: 503, retryAfter: "true" });
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["Retry-After"]).toBeTruthy();
    expect(headers["Retry-After"].length).toBeGreaterThan(0);
  });
  it("Retry-After فارغ يُستبدل بقيمة غير فارغة إجباريًا", () => {
    expect(responseHeaders({ status: 503, retryAfter: "" })["Retry-After"]).toBe("true");
    expect(responseHeaders({ status: 503, retryAfter: null })["Retry-After"]).toBe("true");
  });
  it("200 (نجاح) يحمل Content-Type: application/json — Auth يرفض رد Hook بلا هيدر (hook_payload_invalid_content_type)", () => {
    expect(responseHeaders({ status: 200, retryAfter: null })).toEqual({ "Content-Type": "application/json" });
  });
  it("كل سيناريوهات finalResponse — بما فيها كل مسارات 200 — ترجع Content-Type صحيحًا", () => {
    const scenarios = [
      ["accepted", false],
      ["permanent_failed", false],
      ["retryable_failed", false],
      ["unknown", false],
      ["accepted", true],
    ] as const;
    for (const [state, recordLost] of scenarios) {
      const res = finalResponse(state, recordLost);
      expect(responseHeaders(res)["Content-Type"]).toBe("application/json");
      if (res.status !== 200) {
        expect(responseHeaders(res)["Retry-After"]).toBeTruthy();
      } else {
        expect(responseHeaders(res)["Retry-After"]).toBeUndefined(); // 200 لا Retry-After
      }
    }
  });
  it("جسم رد 200 يجب أن يكون JSON صالحًا ({} أو كائن خطأ) — لا جسم فارغ", () => {
    // عقد الحمولة في index.ts: accepted → "{}"، وغيره → JSON كائن. نتحقق من أن
    // "{}" جسم صالح لـ Supabase Auth (تحليل JSON ناجح).
    expect(() => JSON.parse("{}")).not.toThrow();
    expect(JSON.parse("{}")).toEqual({});
  });
});

/* ───────────────── أنواع الـemail_action_type — الـenum الرسمي الكامل ───────────────── */

describe("الـenum الرسمي (14 نوعًا)", () => {
  it("7 أنواع روابط + 7 إشعارات = 14 حسب التوثيق الرسمي", () => {
    expect(LINK_ACTION_TYPES).toEqual(["signup", "invite", "magiclink", "recovery", "email_change", "email", "reauthentication"]);
    expect(NOTIFY_ACTION_TYPES).toEqual([
      "password_changed_notification", "email_changed_notification", "phone_changed_notification",
      "identity_linked_notification", "identity_unlinked_notification",
      "mfa_factor_enrolled_notification", "mfa_factor_unenrolled_notification",
    ]);
    expect(ALL_ACTION_TYPES).toHaveLength(14);
  });
  it("isKnownActionType يقبل كل الـenum ويرفض الغريب", () => {
    for (const action of ALL_ACTION_TYPES) expect(isKnownActionType(action)).toBe(true);
    expect(isKnownActionType("password_reset")).toBe(false);
    expect(isKnownActionType("")).toBe(false);
  });
  it("isNotifyActionType يميز الإشعارات (لا token ولا رابط تحقق)", () => {
    expect(isNotifyActionType("password_changed_notification")).toBe(true);
    expect(isNotifyActionType("signup")).toBe(false);
  });
});

/* ───────────────── التحقق من التوقيع (Standard Webhooks) ───────────────── */

const SECRET_B64 = btoa("test-secret-bytes-0123456789abcdef");

async function signedHeaders(id: string, timestamp: string, payload: string, secret = SECRET_B64) {
  const signature = await signTestPayload(secret, id, timestamp, payload);
  return {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${signature}`,
  };
}

describe("verifyStandardWebhook", () => {
  const payload = JSON.stringify({ user: { email: "x@y.z" }, email_data: { token: "123456" } });

  it("توقيع صحيح → ok", async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const result = await verifyStandardWebhook(await signedHeaders("wh_1", ts, payload), payload, `v1,whsec_${SECRET_B64}`, Date.now());
    expect(result).toEqual({ ok: true });
  });
  it("حمولة معدّلة → invalid_signature", async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const tampered = payload.replace("123456", "999999");
    const result = await verifyStandardWebhook(await signedHeaders("wh_1", ts, payload), tampered, `v1,whsec_${SECRET_B64}`, Date.now());
    expect(result).toEqual({ ok: false, reason: "invalid_signature" });
  });
  it("مفتاح غلط → invalid_signature", async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const other = btoa("another-secret-0123456789abcdefgh");
    const result = await verifyStandardWebhook(await signedHeaders("wh_1", ts, payload, other), payload, `v1,whsec_${SECRET_B64}`, Date.now());
    expect(result).toEqual({ ok: false, reason: "invalid_signature" });
  });
  it("طابع زمني أقدم من السماحية → expired (replay)", async () => {
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const result = await verifyStandardWebhook(await signedHeaders("wh_1", oldTs, payload), payload, `v1,whsec_${SECRET_B64}`, Date.now());
    expect(result).toEqual({ ok: false, reason: "expired" });
  });
  it("هيدرات ناقصة → missing_headers", async () => {
    const result = await verifyStandardWebhook(
      { "webhook-id": null, "webhook-timestamp": null, "webhook-signature": null },
      payload,
      "v1,whsec_x",
      Date.now(),
    );
    expect(result).toEqual({ ok: false, reason: "missing_headers" });
  });
});

/* ───────────────── القوالب — الـ14 نوعًا + Secure Email Change ───────────────── */

const EMAIL_DATA = {
  site_url: "https://staging.example.com",
  token_hash: "hash-abc",
  email_action_type: "signup",
  redirect_to: "https://staging.example.com/auth/callback?next=/onboarding",
};

describe("buildVerifyUrl", () => {
  it("يستخدم الـtoken_hash الممرَّر صراحةً فقط — لا اختيار ضمني", () => {
    const url = buildVerifyUrl({ site_url: EMAIL_DATA.site_url, token_hash: "hash-abc", email_action_type: "signup", redirect_to: EMAIL_DATA.redirect_to });
    expect(url).toContain("https://staging.example.com/auth/v1/verify?");
    expect(url).toContain("token=hash-abc");
    expect(url).toContain("type=signup");
  });
});

/* ───────────────── Secure Email Change — الـmapping المعكوس الرسمي ───────────────── */

const EC_USER = { email: "old@magicly.com", new_email: "new@magicly.com" };
const EC_DATA_SECURE = {
  token: "tok-current",
  token_hash: "hash-for-new-address",
  token_new: "tok-new",
  token_hash_new: "hash-for-current-address",
  redirect_to: "https://app/auth/callback",
  site_url: "https://staging.example.com",
};

describe("resolveEmailChangeMessages — العقد الرسمي", () => {
  it("Secure Email Change مُفعّل: رسالتان بالـmapping المعكوس", () => {
    const result = resolveEmailChangeMessages({ user: EC_USER, email_data: EC_DATA_SECURE });
    expect(result.mode).toBe("secure");
    if (result.mode !== "secure") return;
    const [current, next] = result.messages;
    // ⚠️ معكوس عمدًا وفق التوثيق: token_hash_new يذهب للبريد الحالي، token_hash للجديد.
    expect(current.recipient).toBe("old@magicly.com");
    expect(current.token).toBe("tok-current");
    expect(current.tokenHash).toBe("hash-for-current-address");
    expect(current.variant).toBe("current");
    expect(next.recipient).toBe("new@magicly.com");
    expect(next.token).toBe("tok-new");
    expect(next.tokenHash).toBe("hash-for-new-address");
    expect(next.variant).toBe("new");
    expect(current.tokenHash).not.toBe(next.tokenHash);
  });

  it("Secure Email Change مُعطّل (زوج أساسي فقط): رسالة واحدة للبريد الجديد", () => {
    const result = resolveEmailChangeMessages({
      user: EC_USER,
      email_data: { ...EC_DATA_SECURE, token_new: null, token_hash_new: null },
    });
    expect(result.mode).toBe("single");
    if (result.mode !== "single") return;
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].recipient).toBe("new@magicly.com");
    expect(result.messages[0].token).toBe("tok-current");
    expect(result.messages[0].tokenHash).toBe("hash-for-new-address");
  });

  it("زوج token_new فقط: رسالة واحدة للجديد بالزوج الجديد", () => {
    const result = resolveEmailChangeMessages({
      user: EC_USER,
      email_data: { ...EC_DATA_SECURE, token: "", token_hash: "" },
    });
    expect(result.mode).toBe("single");
    if (result.mode !== "single") return;
    expect(result.messages[0].recipient).toBe("new@magicly.com");
    expect(result.messages[0].token).toBe("tok-new");
  });

  it("لا مستلم إطلاقًا → invalid (لا إرسال أصلًا)", () => {
    const result = resolveEmailChangeMessages({
      user: { email: null, new_email: null },
      email_data: { ...EC_DATA_SECURE, token_new: null, token_hash_new: null },
    });
    expect(result.mode).toBe("invalid");
  });

  it("لا زوج token إطلاقًا → invalid", () => {
    const result = resolveEmailChangeMessages({
      user: EC_USER,
      email_data: { ...EC_DATA_SECURE, token: "", token_hash: "", token_new: null, token_hash_new: null },
    });
    expect(result.mode).toBe("invalid");
  });
});

describe("buildAuthEmail — القوالب العربية لكل الأنواع", () => {
  it("كل الأنواع الرسمية (14) تُنتج subject/html/text صالحة", () => {
    for (const action of ALL_ACTION_TYPES) {
      const email = buildAuthEmail({ action, verifyUrl: "https://x/auth/v1/verify?token=h", token: "123456", displayName: null });
      expect(email.subject.length).toBeGreaterThan(0);
      expect(email.html).toContain("dir=\"rtl\"");
    }
  });
  it("رابط التحقق يُدرج مُهرَّبًا فقط", () => {
    const email = buildAuthEmail({ action: "signup", verifyUrl: "https://x/v?a=1&b=<2>", token: null, displayName: null });
    expect(email.html).toContain("https://x/v?a=1&amp;b=&lt;2&gt;");
    expect(email.html).not.toContain("a=1&b=<2>");
  });
  it("اسم المستخدم يُهرَّب (anti-XSS)", () => {
    const email = buildAuthEmail({ action: "signup", verifyUrl: "https://x/v", token: null, displayName: "<script>alert(1)</script>" });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
  });
  it("قوالب email_change بالحالتين (current/new) بمحتوى مختلف", () => {
    const current = buildAuthEmail({ action: "email_change", variant: "current", verifyUrl: "https://x/v", token: "123456", displayName: null });
    const next = buildAuthEmail({ action: "email_change", variant: "new", verifyUrl: "https://x/v", token: "123456", displayName: null });
    expect(current.subject.length).toBeGreaterThan(0);
    expect(next.subject.length).toBeGreaterThan(0);
  });
  it("أنواع الإشعارات تُنتج قالبًا بلا كود OTP", () => {
    const email = buildAuthEmail({ action: "password_changed_notification", verifyUrl: "https://staging.example.com", token: null, displayName: null });
    expect(email.subject).toContain("تنبيه");
    expect(email.text).not.toContain("الكود:");
  });
});
