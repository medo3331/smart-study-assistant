/**
 * 🔍 P2 — اختبارات جودة الصفحة والعلامات المائية واكتشاف الفصول.
 * دوال نقية: نص دخل ⇒ حكم خرج. التركيز على أمان المحتوى التعليمي:
 * العلامة المائية تُنقّح، والمحتوى التعليمي المتكرر لا يُحذف أبدًا.
 */

import { describe, it, expect } from "vitest";

import {
  assessPageQuality,
  detectWatermark,
  stripWatermark,
  normalizeArabic,
  garbageRatio,
} from "../page-quality";
import { detectChapters } from "../chapters";

/* ═══════════════════════ جودة الصفحة ═══════════════════════ */

describe("assessPageQuality — تقييم لكل صفحة (فشل صفحة لا يُسقط المستند)", () => {
  it("نص عربي سليم ⇒ confirmed بدرجة عالية", () => {
    const q = assessPageQuality(
      "التجارة الإلكترونية هي تبادل السلع والخدمات عبر شبكات الحاسوب، وتشمل أنواعًا متعددة مثل B2B وB2C وأهدافًا اقتصادية واضحة للشركات والمؤسسات.",
    );
    expect(q.level).toBe("confirmed");
    expect(q.score).toBeGreaterThan(0.8);
  });

  it("صفحة فارغة/شبه فارغة ⇒ unreadable صريح (لا حالة صامتة)", () => {
    expect(assessPageQuality("").level).toBe("unreadable");
    expect(assessPageQuality("كلمة").level).toBe("unreadable");
  });

  it("نص مشوّه (رموز/cid) ⇒ unreadable مع سبب مقروء", () => {
    const garbled = Array.from({ length: 40 }, () => "(cid:45)").join(" ");
    const q = assessPageQuality(garbled);
    expect(q.level).toBe("unreadable");
    expect(garbageRatio(garbled)).toBeGreaterThan(0.5);
  });

  it("نص قصير أو رمادي (أرقام غالبة) ⇒ partial", () => {
    expect(assessPageQuality("صفحة 12 34 56 78 90").level).toBe("partial");
    expect(assessPageQuality("نص قصير لكن واضح").level).toBe("partial");
  });
});

/* ═══════════════════════ العلامات المائية ═══════════════════════ */

describe("detectWatermark — كشف آمن (لا حذف محتوى تعليمي)", () => {
  const WATERMARK = "كل_فصول_ماده_التجاره_الالكترونيه 261206_140817";

  function pageWithWatermark(body: string): string {
    // العلامة القطرية تتكرر عدة مرات في كل صفحة.
    return `${WATERMARK}\n${body}\n${WATERMARK}\n${body.slice(0, 30)}\n${WATERMARK}`;
  }

  it("علامة مائية تتكرر عبر الصفحات وداخلها ⇒ detected", () => {
    const pages = Array.from({ length: 10 }, (_, i) =>
      pageWithWatermark(`محتوى تعليمي للصفحة رقم ${i + 1} يشرح أنواع التجارة الإلكترونية بين الشركات والأفراد`),
    );
    const wm = detectWatermark(pages);
    expect(wm.detected).toBe(true);
    expect(wm.lines.length).toBeGreaterThan(0);
    expect(wm.occurrences[0]).toBeGreaterThanOrEqual(6);
  });

  it("⚠️ عنوان مادة يتكرر مرة كل صفحة (محتوى تعليمي) ⇒ لا يُكتشف كعلامة مائية", () => {
    const pages = Array.from({ length: 10 }, (_, i) =>
      `مادة التجارة الإلكترونية — شعبة مؤسسات\nالدرس رقم ${i + 1}: أنواع المعاملات الإلكترونية بين الشركات والمستهلكين وأهدافها الاقتصادية`,
    );
    const wm = detectWatermark(pages);
    expect(wm.detected).toBe(false);
  });

  it("مستند قصير (أقل من 4 صفحات) ⇒ لا حكم — دليل غير كافٍ", () => {
    const pages = Array.from({ length: 3 }, () => pageWithWatermark("محتوى تعليمي عن التجارة الإلكترونية وأنواعها"));
    expect(detectWatermark(pages).detected).toBe(false);
  });

  it("stripWatermark يحذف سطر العلامة فقط — الكلمات داخل الجمل التعليمية تمر", () => {
    const text = `${WATERMARK}\nأنواع التجارة الإلكترونية تشمل ${WATERMARK} نماذج متعددة\nالخصائص والأهداف`;
    const { text: cleaned, changed } = stripWatermark(text, [WATERMARK]);
    // ⚠️ مطابقة سطر-كامل فقط: السطر الأوسط (مختلط بالمحتوى) يبقى كما هو.
    expect(cleaned).toContain("أنواع التجارة الإلكترونية تشمل");
    expect(changed).toBe(true);
  });

  it("stripWatermark بلا علامات مكتشفة ⇒ لا تغيير إطلاقًا", () => {
    const text = "نص تعليمي سليم تمامًا";
    const { text: cleaned, changed } = stripWatermark(text, []);
    expect(cleaned).toBe(text);
    expect(changed).toBe(false);
  });
});

describe("normalizeArabic — توحيد للمطابقة", () => {
  it("التشكيل والهمزات والتاء المربوطة تتوحّد", () => {
    expect(normalizeArabic("التِجارَةُ الإلكترونيّة")).toBe(
      normalizeArabic("التجاره الالكترونيه"),
    );
  });
});

/* ═══════════════════════ الفصول ═══════════════════════ */

describe("detectChapters — تقسيم هرمي بلا اختراع", () => {
  it("فصول عربية واضحة بنطاقات صفحات صحيحة ومتسلسلة", () => {
    const pages = [
      { number: 1, text: "مقدمة عامة في المادة وطريقة الدراسة والتقييم النهائي" },
      { number: 2, text: "الفصل الأول\nتعريف التجارة الإلكترونية وأهميتها الحديثة للشركات والمؤسسات المختلفة" },
      { number: 3, text: "تفاصيل أنواع المعاملات الإلكترونية بين الشركات والمستهلكين" },
      { number: 4, text: "الفصل الثاني\nخصائص التجارة الإلكترونية وأهدافها" },
      { number: 5, text: "الفوائد والمجالات التطبيقية للتجارة الإلكترونية الحديثة" },
    ];
    const chapters = detectChapters(pages);
    const majors = chapters.filter((c) => c.level === 1 && c.evidence === "chapter-pattern");
    expect(majors).toHaveLength(2);
    expect(majors[0]).toMatchObject({ title: "الفصل الأول", startPage: 2, endPage: 3 });
    expect(majors[1]).toMatchObject({ title: "الفصل الثاني", startPage: 4, endPage: 5 });
  });

  it("عناوين DOCX (#) تُكتشف كفصول بدليل heading-mark", () => {
    const pages = [
      { number: 1, text: "# مقدمة في الشبكات\nنص المقدمة" },
      { number: 2, text: "# طبقة النقل\nشرح TCP" },
    ];
    const chapters = detectChapters(pages);
    expect(chapters).toHaveLength(2);
    expect(chapters[0].evidence).toBe("heading-mark");
    expect(chapters[0].endPage).toBe(1);
  });

  it("⚠️ مستند بلا عناوين واضحة ⇒ [] صريحة — لا اختراع فصول", () => {
    const pages = Array.from({ length: 6 }, (_, i) => ({
      number: i + 1,
      text: `فقرة متصلة تشرح الموضوع بالتفصيل دون أي عنوان في الصفحة رقم ${i + 1} من المحاضرة`,
    }));
    expect(detectChapters(pages)).toEqual([]);
  });

  it("الترقيم المستقل يُكتشف كمستوى ثانٍ ولا يتجاوز فصلًا رئيسيًا لاحقًا", () => {
    const pages = [
      { number: 1, text: "الفصل الأول\nأساسيات" },
      { number: 2, text: "1.1 تعريف\nالتفصيل" },
      { number: 3, text: "1.2 أمثلة\nالمزيد" },
      { number: 4, text: "الفصل الثاني\nالتطبيقات" },
    ];
    const chapters = detectChapters(pages);
    const sub = chapters.filter((c) => c.level === 2);
    expect(sub.length).toBe(2);
    expect(sub[0].endPage).toBeLessThanOrEqual(3); // لا يتجاوز الفصل الثاني (صفحة 4)
    expect(sub[0].endPage).toBeGreaterThanOrEqual(sub[0].startPage);
  });

  it("الجمل الطويلة والفقرات لا تُعتبر عناوين", () => {
    const pages = [
      {
        number: 1,
        text: "هذه جملة طويلة جدًا تنتهي بنقطة وتشرح فكرة كاملة عن أنواع التجارة الإلكترونية في العالم اليوم بشكل مفصل.",
      },
    ];
    expect(detectChapters(pages)).toEqual([]);
  });
});
