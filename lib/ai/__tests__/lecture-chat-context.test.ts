import { describe, expect, it } from "vitest";

import {
  LECTURE_CONTEXT_MAX_CHARS,
  normalizeArabic,
  queryTokens,
  retrieveSegments,
  segmentContext,
} from "../lecture-chat-context";
import type { TimedSegment } from "../lecture-intensive-prompts";

function seg(index: number, text: string): TimedSegment {
  return { index, start: index * 60, end: index * 60 + 50, text };
}

describe("normalizeArabic", () => {
  it("يزيل التشكيل والتطويل", () => {
    expect(normalizeArabic("مُحَمَّـد")).toBe("محمد");
  });

  it("يوحّد الألف والياء والتاء المربوطة", () => {
    expect(normalizeArabic("أسئلة الإجابة")).toBe("اسئله الاجابه");
  });

  it("يوحّد حالة الحروف اللاتينية", () => {
    expect(normalizeArabic("Operating Systems")).toBe("operating systems");
  });
});

describe("queryTokens", () => {
  it("يرجّع كلمات بطول ٢+ ويتجاهل علامات الترقيم", () => {
    expect(queryTokens("ما هو الـ OOP؟")).toEqual(["ما", "هو", "ال", "oop"]);
  });

  it("يتجاهل كلمة حرف واحد", () => {
    expect(queryTokens("في ا")).toEqual(["في"]);
  });
});

describe("retrieveSegments", () => {
  const segments = [
    seg(0, "شرح مفاهيم نظام التشغيل مقدمة"),
    seg(1, "خوارزميات الجدولة Round Robin في نظام التشغيل"),
    seg(2, "الذاكرة الافتراضية والصفحات paging"),
    seg(3, "مراجعة سريعة لأسئلة الامتحان"),
  ];

  it("يرتّب المقاطع بالتقاطع مع السؤال ويحافظ على ترتيبها الأصلي", () => {
    const picked = retrieveSegments("اشرح خوارزميات الجدولة في نظام التشغيل", segments, 10_000);
    // المقطع 1 فيه «خوارزميات الجدولة نظام التشغيل» (أعلى تقاطعات) — بيرجع.
    // مقطع 0 فيه «نظام التشغيل» كمان — بيرجع. مقطع 3 مالوش تقاطع.
    // والترتيب النهائي بيرجع لترتيب المحاضرة الأصلي.
    expect(picked.map((s) => s.index)).toEqual([0, 1]);
    expect(picked.every((s, i) => i === 0 || picked[i - 1].index < s.index)).toBe(true);
  });

  it("مقطع واحد مسؤول يرجع لوحده", () => {
    const picked = retrieveSegments("خوارزميات الجدولة", segments, 10_000);
    expect(picked.map((s) => s.index)).toEqual([1]);
  });

  it("يطبّق التطبيع العربي في المطابقة", () => {
    const picked = retrieveSegments("الذاكره الافتراضيه", segments, 10_000);
    expect(picked.map((s) => s.index)).toEqual([2]);
  });

  it("لو مفيش تقاطع يرجّع بداية الدرس كسياق تمهيدي", () => {
    const picked = retrieveSegments("إيه أحسن طريقة أذاكر بيها؟", segments, 10_000);
    expect(picked.map((s) => s.index)).toEqual([0, 1, 2, 3]);
  });

  it("يحترم سقف الحروف", () => {
    const long = [seg(0, "أ".repeat(500)), seg(1, "أ".repeat(500))];
    const picked = retrieveSegments("أ", long, 600);
    expect(picked).toHaveLength(1);
  });

  it("يحترم سقف عدد المقاطع", () => {
    const many = Array.from({ length: 80 }, (_, i) => seg(i, `مقطع ${i} عن نظام التشغيل`));
    const picked = retrieveSegments("نظام التشغيل", many, 1_000_000);
    expect(picked).toHaveLength(60);
  });
});

describe("segmentContext", () => {
  it("يبني سطور [S..] نص", () => {
    expect(segmentContext([seg(0, "اول"), seg(5, "خامس")])).toBe("[S0] اول\n[S5] خامس");
  });
});

describe("الحدود", () => {
  it("سقف السياق مناسب لمحاضرة ساعتين (٤٨ ألف حرف)", () => {
    expect(LECTURE_CONTEXT_MAX_CHARS).toBe(48_000);
  });
});
