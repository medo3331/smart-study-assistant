import { describe, expect, it } from "vitest";

import { assemblePromptV2 } from "../prompt-architecture";
import {
  detectDomain,
  getDomainProfile,
  resolveDomainDirective,
} from "../teaching-domains";

describe("Magic Tutor domain-specific explanation standards", () => {
  it("يثبت معايير الطب داخل مجال الطب فقط", () => {
    const directive = getDomainProfile("medicine")?.directive ?? "";
    expect(directive).toContain("المصطلح الإنجليزي ثم معناه العربي");
    expect(directive).toContain("ليس تشخيصًا");
    expect(directive).toContain("حالة سريرية");
    expect(detectDomain({ message: "اشرحلي Myocardial infarction لمبتدئ" }).domain).toBe("medicine");
  });

  it("يضيف مجال القانون بمعيار المصدر والاختصاص وعدم الاستشارة", () => {
    const directive = getDomainProfile("law")?.directive ?? "";
    expect(directive).toContain("المادة أو القانون");
    expect(directive).toContain("الاختصاص والزمن");
    expect(directive).toContain("المصدر الرسمي");
    expect(directive).toContain("ليس استشارة قانونية");
    expect(detectDomain({ message: "اشرحلي مبدأ قانوني عام" }).domain).toBe("law");
  });

  it("يحتفظ بالمصطلحات الإنجليزية مع شرح عربي في البرمجة والشبكات", () => {
    expect(getDomainProfile("programming")?.directive).toContain("شرح عربي فوري");
    expect(getDomainProfile("networking")?.directive).toContain("Routing وTCP");
    expect(detectDomain({ message: "اشرحلي Routing وTCP لمبتدئ" }).domain).toBe("networking");
  });

  it("لا يحقن معايير مجال في شرح عام", () => {
    const prompt = assemblePromptV2({ persona: { subject: "رياضيات" } });
    expect(prompt).not.toContain("🩺 تدريس الطب");
    expect(prompt).not.toContain("⚖️ تدريس القانون");
  });

  it("يحقن معيار المجال فقط بعد كشف المادة أو الموضوع", () => {
    const medical = assemblePromptV2({
      persona: { subject: "طب بشري" },
      domainDirective: resolveDomainDirective({
        message: "اشرحلي الدرس",
        explicitSubjects: ["طب بشري"],
      }),
    });
    expect(medical).toContain("🩺 تدريس الطب");

    const law = assemblePromptV2({
      persona: { subject: "القانون" },
      domainDirective: resolveDomainDirective({
        message: "اشرحلي الدرس",
        explicitSubjects: ["القانون"],
      }),
    });
    expect(law).toContain("⚖️ تدريس القانون");
  });
});
