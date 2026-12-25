// components/unified-ai/__tests__/agent-artifacts-diagram.test.ts
//
// Phase 10 — الشعار التعليمي على الرسومات المولّدة:
//   فرع diagram في AgentArtifacts يمرر disclaimer دائمًا إلى MermaidViewer
//   («توضيحي تعليمي — ليس مرجعًا» بلا استثناء).
//
// ═══ ليه الاختبارات source-based بدل DOM ═══
// المشروع مافيش عنده testing-library ولا jsdom (vitest بـ environment: "node")
// — نفس نمط lib/ai/__tests__/lecture-content-ui.test.ts: فحص المصدر نفسه.
// المزايا الوظيفية (نص الشعار، شرطية الظهور) تُختبر عبر visualDisclaimerFor
// النقية بلا DOM.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { visualDisclaimerFor, VISUAL_EDUCATIONAL_DISCLAIMER } from "@/lib/ai/prompt-engine";

const read = (relative: string) => readFileSync(join(process.cwd(), relative), "utf8");

const AGENT_ARTIFACTS_SRC = read("components/unified-ai/AgentArtifacts.tsx");
const MERMAID_VIEWER_SRC = read("components/ui/MermaidViewer.tsx");

/** يقص فرع diagram من AgentArtifacts — الفحص على الفرع نفسه لا الملف كله. */
function diagramBranch(): string {
  const start = AGENT_ARTIFACTS_SRC.indexOf('if (a.kind === "diagram")');
  const end = AGENT_ARTIFACTS_SRC.indexOf('if (a.kind === "image")', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return AGENT_ARTIFACTS_SRC.slice(start, end);
}

describe("الشعار التعليمي على الرسومات (Phase 10)", () => {
  it("فرع diagram يمرر disclaimer دائمًا إلى MermaidViewer", () => {
    const branch = diagramBranch();
    expect(branch).toContain("<MermaidViewer");
    expect(branch).toMatch(/<MermaidViewer[^>]*disclaimer[^>]*\/>/);
  });

  it("الشعار بلا استثناء — لا مسار عرض في الفرع بلا disclaimer", () => {
    // عنصر MermaidViewer واحد في الفرع فقط، وهو الممرر للشعار.
    const branch = diagramBranch();
    const viewers = branch.match(/<MermaidViewer/g) ?? [];
    expect(viewers).toHaveLength(1);
    expect(branch).toContain("disclaimer");
  });

  it("المسار القديم بلا disclaimer لم يتبقَّ منه شيء في AgentArtifacts", () => {
    // أي استخدام MermaidViewer آخر في الملف (لو أُضيف لاحقًا) يجب أن يمرر
    // الشعار أيضًا — كل رسومات الملف مولّدة.
    const bare = AGENT_ARTIFACTS_SRC.match(/<MermaidViewer(?![^>]*disclaimer)[^>]*\/>/g) ?? [];
    expect(bare).toEqual([]);
  });

  it("MermaidViewer يمرر الـ prop إلى visualDisclaimerFor (نفس عقد Phase 7)", () => {
    expect(MERMAID_VIEWER_SRC).toContain("visualDisclaimerFor(disclaimer)");
  });

  it("نص الشعار الموحد — «توضيحي تعليمي — ليس مرجعًا»", () => {
    expect(visualDisclaimerFor(true)).toBe(VISUAL_EDUCATIONAL_DISCLAIMER);
    expect(VISUAL_EDUCATIONAL_DISCLAIMER).toContain("توضيحي تعليمي — ليس مرجعًا");
    // غياب الـ prop ⇒ لا شعار (شرطي حصرًا داخل MermaidViewer).
    expect(visualDisclaimerFor(undefined)).toBeNull();
  });
});
