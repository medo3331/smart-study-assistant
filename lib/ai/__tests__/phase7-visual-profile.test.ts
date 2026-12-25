// Phase 7 (V1 + V3) — اختبارات الملف المرئي وثابت الشعار.
// القاعدة: الحقول اختيارية ⇒ لا يتغير أي سلوك قائم، والشعار شرطي حصرًا.
import { describe, expect, it } from "vitest";
import {
  detectDomain,
  DOMAIN_DIRECTIVE_MAX_CHARS,
  DOMAIN_TEACHING_PROFILES,
  getDomainProfile,
  getVisualProfile,
  TEACHING_DOMAIN_IDS,
} from "@/lib/ai/teaching-domains";
import {
  DIAGRAM_GUIDELINES,
  VISUAL_EDUCATIONAL_DISCLAIMER,
  visualDisclaimerFor,
} from "@/lib/ai/prompt-engine";

describe("Phase 7 V1 — getVisualProfile (نقي)", () => {
  it("يرجع الملف المرئي للمجالات المعرفة", () => {
    for (const id of ["medicine", "chemistry", "physics", "math", "networking", "cybersecurity", "programming"]) {
      const visual = getVisualProfile(id);
      expect(visual, `visual for ${id}`).not.toBeNull();
      expect(visual!.defaultType).toBeTruthy();
      expect(visual!.alternates?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("يرجع null لمجال بلا visual (اختياري) ولمعرف مجهول", () => {
    expect(getVisualProfile("languages")).toBeNull();
    expect(getVisualProfile("history")).toBeNull();
    expect(getVisualProfile("business")).toBeNull();
    expect(getVisualProfile("nonexistent")).toBeNull();
  });

  it("قاعدة الدقة: الطب والكيمياء والفيزياء ⇒ requireDisclaimer: true فقط", () => {
    expect(getVisualProfile("medicine")!.requireDisclaimer).toBe(true);
    expect(getVisualProfile("chemistry")!.requireDisclaimer).toBe(true);
    expect(getVisualProfile("physics")!.requireDisclaimer).toBe(true);
    expect(getVisualProfile("programming")!.requireDisclaimer).toBe(false);
    expect(getVisualProfile("networking")!.requireDisclaimer).toBe(false);
    expect(getVisualProfile("cybersecurity")!.requireDisclaimer).toBe(false);
    expect(getVisualProfile("math")!.requireDisclaimer).toBe(false);
  });

  it("معيار الخروج: شبكات ⇒ مخطط مساري (topology/رحلة الحزمة)، كيمياء ⇒ تفاعل", () => {
    expect(getVisualProfile("networking")!.defaultType).toBe("flowchart");
    expect(getVisualProfile("chemistry")!.defaultType).toBe("flowchart");
    expect(getVisualProfile("networking")!.alternates).toContain("sequence");
  });

  it("الأنواع المرئية كلها من المجموعة المدعومة في diagram-generator", () => {
    const supported = new Set([
      "mindmap", "flowchart", "timeline", "classDiagram", "sequence", "pie", "gantt", "graph",
    ]);
    for (const p of DOMAIN_TEACHING_PROFILES) {
      if (!p.visual) continue;
      expect(supported.has(p.visual.defaultType), `${p.id}.defaultType`).toBe(true);
      for (const alt of p.visual.alternates ?? []) {
        expect(supported.has(alt), `${p.id}.alternate ${alt}`).toBe(true);
      }
    }
  });
});

describe("Phase 7 V1 — الحقول الاختيارية لا تغير السلوك القائم", () => {
  it("اختبارات السلامة البنيوية القائمة ما زالت تحقق (نفس شروطها)", () => {
    expect(new Set(TEACHING_DOMAIN_IDS).size).toBe(TEACHING_DOMAIN_IDS.length);
    for (const p of DOMAIN_TEACHING_PROFILES) {
      expect(p.signals.length).toBeGreaterThanOrEqual(5);
      expect(p.directive.length).toBeLessThanOrEqual(DOMAIN_DIRECTIVE_MAX_CHARS);
      expect(p.directive.trim().length).toBeGreaterThan(50);
    }
  });

  it("detectDomain يظل بنفس الحسم رغم إضافة visual (مادة صريحة)", () => {
    const r = detectDomain({ message: "اشرحلي الدرس", explicitSubjects: ["Computer Networks"] });
    expect(r.domain).toBe("networking");
    expect(r.source).toBe("explicit_subject");
    expect(r.confidence).toBe("high");
    expect(r.messageDomain).toBeNull();
  });

  it("detectDomain يظل بنفس الحسم (إشارات رسالة)", () => {
    const r = detectDomain({ message: "عندي مشكلة في كود بايثون حلقة تكرار مش شغالة" });
    expect(r.domain).toBe("programming");
  });

  it("getDomainProfile لا يتأثر بحقل visual", () => {
    expect(getDomainProfile("medicine")?.id).toBe("medicine");
    expect(getDomainProfile("nonexistent")).toBeNull();
  });
});

describe("Phase 7 V3 — الشعار شرطي حصرًا", () => {
  it("requireDisclaimer=true ⇒ نص الشعار الموحد", () => {
    expect(visualDisclaimerFor(true)).toBe(VISUAL_EDUCATIONAL_DISCLAIMER);
    expect(VISUAL_EDUCATIONAL_DISCLAIMER).toContain("توضيحي تعليمي");
    expect(VISUAL_EDUCATIONAL_DISCLAIMER).toContain("ليس مرجعًا");
  });

  it("false أو undefined ⇒ null (لا شعار — نفس العرض القائم)", () => {
    expect(visualDisclaimerFor(false)).toBeNull();
    expect(visualDisclaimerFor(undefined)).toBeNull();
  });

  it("جملة قاعدة الدقة داخل DIAGRAM_GUIDELINES دون كسر الأنواع الموجودة", () => {
    expect(DIAGRAM_GUIDELINES).toContain("توضيح تعليمي فقط");
    expect(DIAGRAM_GUIDELINES).toContain("mindmap");
    expect(DIAGRAM_GUIDELINES).toContain("timeline");
    expect(DIAGRAM_GUIDELINES).toContain("pie");
    expect(DIAGRAM_GUIDELINES).toContain("gantt");
  });
});
