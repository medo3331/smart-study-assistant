import { describe, it, expect, vi, beforeEach } from "vitest";
import { safeNext, mapSignupError, signUpOrUpgrade, resolveSignupNext } from "../signup-flow";

const errorText = {
  sendEmail: "SEND_EMAIL",
  exists: "EXISTS",
  signup: "SIGNUP",
};

describe("safeNext", () => {
  it("accepts internal paths", () => {
    expect(safeNext("/onboarding", "/dashboard")).toBe("/onboarding");
    expect(safeNext("/login?reset=1", "/dashboard")).toBe("/login?reset=1");
  });
  it("falls back on empty", () => {
    expect(safeNext(null, "/dashboard")).toBe("/dashboard");
    expect(safeNext("", "/onboarding")).toBe("/onboarding");
  });
  it("rejects open redirects", () => {
    expect(safeNext("//evil.com", "/dashboard")).toBe("/dashboard");
    expect(safeNext("https://evil.com", "/dashboard")).toBe("/dashboard");
    expect(safeNext("/\\evil.com", "/dashboard")).toBe("/dashboard");
  });
});

describe("resolveSignupNext", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { origin: "https://magiclly.com", search: "" } });
  });

  it("تسجيل الحساب الجديد يذهب للأونبوردنج افتراضيًا", () => {
    expect(resolveSignupNext()).toBe("/onboarding");
  });

  it("next الصريح يظل مسيطرًا", () => {
    window.location.search = "?next=/dashboard/workspace";
    expect(resolveSignupNext()).toBe("/dashboard/workspace");
  });
});

describe("mapSignupError", () => {
  it("maps email-send failures across known Supabase phrasings", () => {
    expect(mapSignupError(errorText, "Failed to send confirmation email")).toBe("SEND_EMAIL");
    expect(mapSignupError(errorText, "Error sending confirmation email")).toBe("SEND_EMAIL");
    expect(mapSignupError(errorText, "failed to send signup confirmation email")).toBe("SEND_EMAIL");
  });
  it("maps already-registered", () => {
    expect(mapSignupError(errorText, "User already registered")).toBe("EXISTS");
  });
  it("falls back to generic signup error", () => {
    expect(mapSignupError(errorText, "Password should be at least 6 characters")).toBe("SIGNUP");
  });
});

describe("signUpOrUpgrade", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { origin: "https://magiclly.com" } });
  });

  it("يرصد ردّ Supabase الوهمي للإيميل المسجّل مسبقًا — مفيش كود هيتبعت", async () => {
    const fakeSupabase = {
      auth: {
        getUser: async () => ({ data: { user: null } }),
        signUp: async () => ({ data: { user: { id: "u1", identities: [] }, session: null }, error: null }),
      },
    } as unknown as Parameters<typeof signUpOrUpgrade>[0];
    const outcome = await signUpOrUpgrade(fakeSupabase, {
      email: "known@example.com",
      password: "Password123!",
      fullName: "طالب",
      next: "/onboarding",
      errorText,
    });
    expect(outcome).toEqual({ kind: "error", message: "EXISTS" });
  });
  it("حساب جديد حقيقي → verify_signup عادي", async () => {
    const fakeSupabase = {
      auth: {
        getUser: async () => ({ data: { user: null } }),
        signUp: async () => ({ data: { user: { id: "u2", identities: [{ provider: "email" }] }, session: null }, error: null }),
      },
    } as unknown as Parameters<typeof signUpOrUpgrade>[0];
    const outcome = await signUpOrUpgrade(fakeSupabase, {
      email: "new@example.com",
      password: "Password123!",
      fullName: "طالب",
      next: "/onboarding",
      errorText,
    });
    expect(outcome).toEqual({ kind: "verify_signup" });
  });
});
