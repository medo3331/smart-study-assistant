// ===========================================================================
// MAGICLY — Community C46: تكبير الكافيه + تباين الألوان
// ===========================================================================
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C46 — وضوح الكافيه", () => {
  const src = readFileSync("app/community/workstation/page.tsx", "utf8");

  it("خطوط وشخصيات أكبر", () => {
    expect(src).toContain("text-2xl font-extrabold text-ink");
    expect(src).toContain("h-20 w-20");
    expect(src).toContain("text-5xl");
    expect(src).toContain("text-4xl");
    expect(src).toContain("text-3xl");
    expect(src).toContain("min-h-[420px]");
    expect(src).not.toContain("text-[9px]");
  });

  it("تباين أقوى + ألوان أغمق", () => {
    expect(src).toContain("from-amber-100 via-orange-100 to-amber-200");
    expect(src).toContain("from-sky-100 via-indigo-100 to-sky-200");
    expect(src).toContain("bg-white/90");
    expect(src).toContain("text-amber-900");
  });

  it("نصوص فاتحة على scene رمضان الغامق", () => {
    expect(src).toContain("const onDark = decor === \"ramadan\"");
    expect(src).toContain("text-purple-100");
    expect(src).toContain("text-purple-200");
  });
});
