import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildMagiclySystemPrompt, type StudentContext } from "@/lib/magicly-ai";
import { buildMemoryDirective } from "@/lib/magic/memory";

const context: StudentContext = {
  subject: "Physics",
  lesson: "Waves",
  learningStyle: "practical",
  progress: { completed: 1, total: 2 },
  memories: [
    { kind: "recent_subject", value: "Physics" },
    { kind: "recent_lesson", value: "Waves" },
  ],
  studyField: "Computing",
  learningGoal: "Pass the exam",
  firstName: "Ahmed",
};

describe("Phase 2 learning memory AI wiring", () => {
  it("puts the saved goal and study field into the trusted student context data", () => {
    const prompt = buildMagiclySystemPrompt(context, "explain");

    expect(prompt).toContain("الهدف التعليمي: Pass the exam");
    expect(prompt).toContain("التخصص: Computing");
    expect(prompt).toContain("الذاكرة الدائمة عن الطالب");
  });

  it("tells the model to use saved current subject/lesson without asking again", () => {
    const directive = buildMemoryDirective(context.memories, "Ahmed");

    expect(directive).toContain("المادة والدرس الحاليان محفوظان");
    expect(directive).toContain("لو طلب الطالب موضوعًا مختلفًا");
  });

  it("labels post-turn memory extraction usage separately from chat in the shared helper", () => {
    const helper = readFileSync(path.resolve(process.cwd(), "lib/ai/learning-memory.ts"), "utf8");

    expect(helper).toContain('feature: "learning_memory"');
    expect(helper).toContain('reason: "durable_memory_extraction"');
    expect(helper).toContain("-memory");
  });

  it("uses the metered shared helper in both chat routes", () => {
    const chatRoute = readFileSync(path.resolve(process.cwd(), "app/api/chat/route.ts"), "utf8");
    const unifiedRoute = readFileSync(path.resolve(process.cwd(), "app/api/unified-ai/route.ts"), "utf8");

    expect(chatRoute).toContain("extractLearningMemoryFromTurnMetered");
    expect(chatRoute).toContain("after(run)");
    expect(unifiedRoute).toContain("extractLearningMemoryFromTurnMetered");
    expect(unifiedRoute).toContain("after(run)");
  });

  it("shows the unified learning profile in the existing memory page", () => {
    const page = readFileSync(path.resolve(process.cwd(), "app/dashboard/mentor/page.tsx"), "utf8");

    expect(page).toContain('fetch("/api/learning/profile")');
    expect(page).toContain("learningProfile.goal");
    expect(page).toContain("learningProfile.subject");
    expect(page).toContain("learningProfile.lesson");
  });
});
