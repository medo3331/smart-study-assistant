import { describe, it, expect } from "vitest";

import {
  MAGIC_EDITIONS,
  magicEditionForPlan,
  magicEditionsForPlan,
  normalizeMagicPlanKey,
} from "../magic-editions";

describe("🧠 سجل إصدارات Magic", () => {
  it("الترتيب تصاعدي V1 → V2 → V3 وأسماء الإصدارات صحيحة", () => {
    expect(MAGIC_EDITIONS.map((edition) => edition.id)).toEqual(["v1", "v2", "v3"]);
    expect(MAGIC_EDITIONS.map((edition) => edition.title)).toEqual([
      "MAGIC V1.1 GPT NORMAL",
      "MAGIC V2.2 GEMINI HIGH",
      "MAGIC V3.3 SUPER",
    ]);
  });

  it("كل إصدار بيبدأ بموديلها الأساسي في modelOrder", () => {
    for (const edition of MAGIC_EDITIONS) {
      expect(edition.modelOrder[0]).toBe(edition.modelId);
    }
  });

  it("تكلفة الكريدت مطابقة لسلم التسعير: V1=2، V2=2، V3=4", () => {
    expect(MAGIC_EDITIONS.map((edition) => edition.creditCostPerMessage)).toEqual([2, 2, 4]);
  });

  it("الباقات بتاخد الإصدارات حسب الترتيب", () => {
    expect(magicEditionsForPlan("free").map((edition) => edition.id)).toEqual(["v1"]);
    expect(magicEditionsForPlan("basic").map((edition) => edition.id)).toEqual(["v1"]);
    expect(magicEditionsForPlan("pro").map((edition) => edition.id)).toEqual(["v1", "v2"]);
    expect(magicEditionsForPlan("ultra").map((edition) => edition.id)).toEqual(["v1", "v2", "v3"]);
  });

  it("premium القديم بيتعامل كـ pro والباقات الغريبة بترجع فاضية", () => {
    expect(normalizeMagicPlanKey("premium")).toBe("pro");
    expect(magicEditionsForPlan("premium").map((edition) => edition.id)).toEqual(["v1", "v2"]);
    expect(magicEditionsForPlan("unknown-plan")).toEqual([]);
  });

  it("Routing بياخد أعلى إصدار نشط — وV3 planned مش بيظهر", () => {
    expect(magicEditionForPlan("free")?.id).toBe("v1");
    expect(magicEditionForPlan("basic")?.id).toBe("v1");
    expect(magicEditionForPlan("pro")?.id).toBe("v2");
    // Ultra فيه V3 planned، فأعلى إصدار نشط لسه V2.
    expect(magicEditionForPlan("ultra")?.id).toBe("v2");
    expect(MAGIC_EDITIONS.find((edition) => edition.id === "v3")?.status).toBe("planned");
  });
});
