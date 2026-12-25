/**
 * 🎨 اختبارات أنماط الشرح وكشف طلبات العمق (فهم المطلوب)
 *   · كل chip معروف له توجيه فعلي في EXPLANATION_STYLES.
 *   · detectDepthRequest: تفصيل/اختصار/استغاثة فهم — الأولوية simpler
 *     قبل brief قبل detailed، وchip صريح يُترك للسيرفر (يكون له الأولوية).
 */

import { describe, it, expect } from "vitest";

import { EXPLANATION_STYLES, detectDepthRequest } from "../explanation-styles";

describe("EXPLANATION_STYLES", () => {
  it("كل أنماط الواجهة معروفة سيرفر-سايد (بما فيها detailed وbrief)", () => {
    for (const style of ["simpler", "detailed", "brief", "example", "analogy", "steps", "english"]) {
      expect(EXPLANATION_STYLES[style]).toBeTruthy();
    }
  });

  it("detailed يطلب تغطية كاملة وbrief يمنع الحشو — التوجيهان مختلفان فعليًا", () => {
    expect(EXPLANATION_STYLES.detailed).toContain("التفصيل الكامل");
    expect(EXPLANATION_STYLES.brief).toContain("باختصار");
  });
});

describe("detectDepthRequest", () => {
  it("«اشرحلي بالتفصيل» ⇒ detailed", () => {
    expect(detectDepthRequest("اشرحلي الـ Simplex بالتفصيل")).toBe("detailed");
    expect(detectDepthRequest("عايز شرح مفصل للدرس")).toBe("detailed");
    expect(detectDepthRequest("فصّل لي في الموضوع ده")).toBe("detailed");
  });

  it("«اختصر/باختصار» ⇒ brief", () => {
    expect(detectDepthRequest("اختصرها لي في سطرين")).toBe("brief");
    expect(detectDepthRequest("ممكن باختصار شديد؟")).toBe("brief");
  });

  it("«خطوة بخطوة» ⇒ steps", () => {
    expect(detectDepthRequest("اشرحلي الـ pivot خطوة بخطوة")).toBe("steps");
    expect(detectDepthRequest("عايز اعرف خطوات الحل بالخطوات")).toBe("steps");
  });

  it("«بمثال عملي» ⇒ example", () => {
    expect(detectDepthRequest("اشرحلي بمثال عملي")).toBe("example");
    expect(detectDepthRequest("جيب مثال واقعي للـ constraints")).toBe("example");
    expect(detectDepthRequest("وريني بالأمثلة")).toBe("example");
  });

  it("«بتشبيه» ⇒ analogy", () => {
    expect(detectDepthRequest("اشرحلي الـ objective function بتشبيه")).toBe("analogy");
    expect(detectDepthRequest("شبهها بحاجة من الحياة")).toBe("analogy");
  });

  it("«بالإنجليزي» ⇒ english", () => {
    expect(detectDepthRequest("اشرحلي الدرس بالإنجليزي")).toBe("english");
    expect(detectDepthRequest("explain in english")).toBe("english");
  });

  it("«مش فاهم» ⇒ simpler — استغاثة الفهم تتقدم على أي طلب شكل", () => {
    expect(detectDepthRequest("مش فاهم حاجة في الـ pivot")).toBe("simpler");
    // استغاثة فهم + طلب تفصيل في نفس الرسالة ⇒ simpler (الأولوية).
    expect(detectDepthRequest("مش فاهم، اشرحلي بالتفصيل")).toBe("simpler");
    // استغاثة فهم تتقدم أيضًا على الأنماط الجديدة.
    expect(detectDepthRequest("مش فاهم، اشرحلي خطوة بخطوة")).toBe("simpler");
  });

  it("رسالة عادية ⇒ null (لا توجيه مُقحم)", () => {
    expect(detectDepthRequest("ايه رأيك احل المسألة دي ازاي؟")).toBeNull();
    expect(detectDepthRequest("")).toBeNull();
  });

  it("رسالة طويلة جدًا تُقتطع قبل الفحص (سقف 1000 حرف)", () => {
    const far = `${"ا".repeat(1001)}بالتفصيل`;
    expect(detectDepthRequest(far)).toBeNull();
  });
});
