import { describe, expect, it } from "vitest";
import { buildMindMap, extractBoldTerms } from "@/lib/lesson/mindmap";
import { outlineSectionId } from "@/lib/lesson/outline";

const MARKDOWN = [
  "## المقدمة",
  "التعريف الأساسي هو **التمثيل الضوئي** في النبات.",
  "- نقطة أولى عن **الكlorوفيل**",
  "",
  "## المراحل",
  "المرحلة الأولى اسمها **التفاعلات الضوئية** والثانية **كالفن**.",
  "",
  "## الخلاصة",
  "الخلاصة النهائية بدون مصطلحات عريضة.",
].join("\n");

describe("extractBoldTerms", () => {
  it("يستخرج المصطلحات العريضة بالترتيب", () => {
    expect(extractBoldTerms("نص **أول** و**تاني**")).toEqual(["أول", "تاني"]);
  });

  it("يقصّ عند الحد الأقصى (3) ويعمل dedupe", () => {
    const text = "**أ** **ب** **أ** **ج** **د**";
    expect(extractBoldTerms(text)).toEqual(["أ", "ب", "ج"]);
  });

  it("يرجع مصفوفة فاضية بدون مصطلحات", () => {
    expect(extractBoldTerms("نص عادي بدون عريض")).toEqual([]);
  });
});

describe("buildMindMap", () => {
  it("الجذر = موضوع الدرس في منتصف viewBox", () => {
    const map = buildMindMap("التمثيل الضوئي", MARKDOWN);
    expect(map.root.label).toBe("التمثيل الضوئي");
    expect(map.root.x).toBe(map.width / 2);
    expect(map.root.y).toBe(map.height / 2);
  });

  it("عقدة لكل قسم — بنفس معرّف outlineSectionId وموزعة على دائرة حول الجذر", () => {
    const map = buildMindMap("الدرس", MARKDOWN);
    expect(map.nodes).toHaveLength(3);
    map.nodes.forEach((node, i) => {
      expect(node.id).toBe(outlineSectionId(node.heading, i));
      const dx = node.x - map.root.x;
      const dy = node.y - map.root.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      // على نصف القطر المتوقع (0.32 × min(w,h))
      expect(dist).toBeCloseTo(600 * 0.32, 0);
    });
  });

  it("الأوراق ≤ 3 لكل قسم ومستخرجة من المصطلحات العريضة", () => {
    const map = buildMindMap("الدرس", MARKDOWN);
    expect(map.nodes[0].leaves.map((l) => l.label)).toEqual(["التمثيل الضوئي", "الكlorوفيل"]);
    expect(map.nodes[1].leaves).toHaveLength(2);
    expect(map.nodes[2].leaves).toEqual([]); // قسم بدون عريض = بدون أوراق
  });

  it("markdown فاضي ⇒ جذر بدون عقد", () => {
    const map = buildMindMap("الدرس", null);
    expect(map.nodes).toEqual([]);
    expect(map.root.label).toBe("الدرس");
  });

  it("يحترم maxSections", () => {
    const many = Array.from({ length: 20 }, (_, i) => `## قسم ${i}\nنص **مصطلح${i}**`).join("\n");
    const map = buildMindMap("الدرس", many, { maxSections: 6 });
    expect(map.nodes).toHaveLength(6);
  });

  it("العناوين الطويلة تتقتطع في العرض والعنوان الكامل محفوظ", () => {
    const long = "## عنوان طويل جدًا بيتعدى الحد المسموح بكتير أوي فبيتنقص للعرض";
    const map = buildMindMap("الدرس", `${long}\nنص`);
    expect(map.nodes[0].heading).toBe(long.replace("## ", ""));
    expect(map.nodes[0].label.length).toBeLessThanOrEqual(26);
    expect(map.nodes[0].label.endsWith("…")).toBe(true);
  });
});
