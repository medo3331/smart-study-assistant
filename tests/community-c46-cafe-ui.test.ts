// ===========================================================================
// MAGICLY — Community C46: تبين التصميم الجديد للكافيه
// ===========================================================================
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C46 — وضوح الكافيه", () => {
  const src = readFileSync("app/community/workstation/CafeDesign.tsx", "utf8");
  const page = readFileSync("app/community/workstation/page.tsx", "utf8");

  it("أنظمة الخطوط: عنوان 32px، عناوين أقسام 22px، نص ≥16px", () => {
    expect(src).toContain("font-size: 32px");
    expect(src).toContain("font-size: 22px");
    expect(src).toContain("font-size: 16px");
    expect(src).not.toContain("text-[9px]");
  });

  it("أزرار ارتفاعها 48px", () => {
    expect(src).toContain("min-height: 48px");
  });

  it("بلا إيموجي في الصفحة", () => {
    expect(page).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it("كل ما في الخريطة مرسوم بـSVG", () => {
    expect(src).toContain("<svg");
  });
});
