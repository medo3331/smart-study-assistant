import { describe, it, expect } from "vitest";
import { safeNext, mapSignupError } from "../signup-flow";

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
