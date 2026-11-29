import { describe, expect, it } from "vitest";
import {
  buildOnboardingSteps,
  nextOnboardingStep,
  onboardingProgress,
  ONBOARDING_TOTAL_STEPS,
} from "@/lib/magic/onboarding";

const fresh = { hasPlan: false, hasAnyTasks: false, studiedToday: false, streak: 0 };
const full = { hasPlan: true, hasAnyTasks: true, studiedToday: true, streak: 7 };

describe("buildOnboardingSteps (ابدأ صح)", () => {
  it("طالب جديد: كل الخطوات مفتوحة وأول خطوة هي الخطة", () => {
    const steps = buildOnboardingSteps(fresh);
    expect(steps).toHaveLength(ONBOARDING_TOTAL_STEPS);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(nextOnboardingStep(steps)?.id).toBe("plan");
  });

  it("الخطوات التلقائية بتتحدد من الداتا بدون تفاعل", () => {
    const steps = buildOnboardingSteps({ ...fresh, hasPlan: true, hasAnyTasks: true });
    expect(steps.find((s) => s.id === "plan")?.done).toBe(true);
    expect(steps.find((s) => s.id === "task")?.done).toBe(true);
    expect(steps.find((s) => s.id === "exam")?.done).toBe(false);
    // الخطوة المقترحة بتعدي للامتحان التجريبي
    expect(nextOnboardingStep(steps)?.id).toBe("exam");
  });

  it("خطوات الضغطة بتتقفل من قايمة اليدوي", () => {
    const steps = buildOnboardingSteps(fresh, ["exam", "tools"]);
    expect(steps.find((s) => s.id === "exam")?.done).toBe(true);
    expect(steps.find((s) => s.id === "tools")?.done).toBe(true);
    expect(steps.find((s) => s.id === "plan")?.done).toBe(false);
  });

  it("طالب خلّص كل حاجة: مفيش خطوة مقترحة والتقدم 5/5", () => {
    const steps = buildOnboardingSteps(full, ["exam", "tools"]);
    expect(nextOnboardingStep(steps)).toBeNull();
    expect(onboardingProgress(steps)).toBe(ONBOARDING_TOTAL_STEPS);
  });

  it("مذاكرة النهاردة بتقفل خطوة السلسلة ولو مفيش خطة", () => {
    const steps = buildOnboardingSteps({ ...fresh, studiedToday: true, streak: 3 });
    expect(steps.find((s) => s.id === "study")?.done).toBe(true);
  });
});
