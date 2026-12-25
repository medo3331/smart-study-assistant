import { describe, expect, it } from "vitest";

import {
  academicRisk,
  examReadiness,
  type AcademicRiskInput,
} from "../academic-risk";
import type { LectureMastery } from "../final-survival";

function mastery(partial: {
  lectureId: string;
  latest: number | null;
  average?: number | null;
  attempts?: number;
  failedAttempts?: number;
  need?: LectureMastery["need"];
  status?: LectureMastery["status"];
}): LectureMastery {
  const latest = partial.latest;
  const status =
    partial.status ??
    (latest === null ? "no_evidence" : latest < 60 ? "weak" : latest < 80 ? "shaky" : "solid");
  return {
    lectureId: partial.lectureId,
    latest,
    average: partial.average ?? latest,
    attempts: partial.attempts ?? (latest === null ? 0 : 1),
    failedAttempts: partial.failedAttempts ?? 0,
    status,
    need: partial.need ?? (status === "weak" ? "extra_training" : status === "shaky" ? "review" : "none"),
  };
}

const base: AcademicRiskInput = {
  daysLeft: 20,
  progressPct: 80,
  overdueDays: 0,
  mastery: [],
};

describe("academicRisk — قواعد حتمية بأسابيب صادقة", () => {
  it("كل حاجة تمام ⇒ مستقر بلا أسباب", () => {
    const r = academicRisk(base);
    expect(r.level).toBe("stable");
    expect(r.reasons).toEqual([]);
    expect(r.action.kind).toBe("stay_course");
  });

  it("تأخر 3 أيام+ ⇒ خطر مرتفع وإجراء إعادة توزيع", () => {
    const r = academicRisk({ ...base, overdueDays: 4 });
    expect(r.level).toBe("high");
    expect(r.reasons[0]).toContain("متأخر 4 أيام");
    expect(r.action.kind).toBe("replan");
  });

  it("تأخر يوم ⇒ متابعة", () => {
    const r = academicRisk({ ...base, overdueDays: 1 });
    expect(r.level).toBe("watch");
    expect(r.reasons[0]).toContain("متأخر 1 يوم");
  });

  it("إنجاز ضعيف وفاضل يومين ⇒ خطر مرتفع", () => {
    const r = academicRisk({ ...base, daysLeft: 2, progressPct: 40 });
    expect(r.level).toBe("high");
    expect(r.action.kind).toBe("extra_training"); // مفيش تأخر ⇒ التدريب أولًا
  });

  it("محاضرات ضعيفة (من أدلة) والامتحان قريب جدًا ⇒ خطر مرتفع مع أسماء", () => {
    const r = academicRisk({
      ...base,
      daysLeft: 2,
      progressPct: 90,
      mastery: [mastery({ lectureId: "a", latest: 40, need: "extra_training", status: "weak" })],
      weakTitles: ["AES"],
    });
    expect(r.level).toBe("high");
    expect(r.reasons.some((x) => x.includes("ضعيفة"))).toBe(true);
    expect(r.action.kind).toBe("extra_training");
    expect(r.action.message).toContain("AES");
  });

  it("محاضرتان ضعيفتان وفاضل 6 أيام ⇒ متابعة", () => {
    const r = academicRisk({
      ...base,
      daysLeft: 6,
      progressPct: 90,
      mastery: [
        mastery({ lectureId: "a", latest: 45, need: "extra_training", status: "weak" }),
        mastery({ lectureId: "b", latest: 50, need: "extra_training", status: "weak" }),
      ],
    });
    expect(r.level).toBe("watch");
  });

  it("الأخطر يفوز: تأخر + وقت حرج", () => {
    const r = academicRisk({ ...base, daysLeft: 2, progressPct: 30, overdueDays: 5 });
    expect(r.level).toBe("high");
    expect(r.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it("مفيش قياسات ⇒ مفيش ادعاء ضعف — الخطورة من الوقت بس", () => {
    const r = academicRisk({ ...base, daysLeft: 1, progressPct: 100 });
    expect(r.level).toBe("stable");
    expect(r.reasons).toEqual([]);
  });
});

describe("examReadiness — كل مؤشر لمصدره، والناقص null", () => {
  it("مفيش بيانات خالص ⇒ no_data وثقة قليلة", () => {
    const r = examReadiness({ coveragePct: 0, mastery: [], mockScorePct: null });
    expect(r.level).toBe("no_data");
    expect(r.confidence).toBe("low");
    const cov = r.indicators.find((i) => i.key === "understanding")!;
    expect(cov.value).toBeNull();
    expect(cov.source).toBeTruthy();
  });

  it("أرقام كويسة في كل المصادر ⇒ ready بثقة عالية", () => {
    const r = examReadiness({
      coveragePct: 90,
      mastery: [
        mastery({ lectureId: "a", latest: 85 }),
        mastery({ lectureId: "b", latest: 90 }),
        mastery({ lectureId: "c", latest: 82 }),
        mastery({ lectureId: "d", latest: 88 }),
      ],
      mockScorePct: 78,
    });
    expect(r.level).toBe("ready");
    expect(r.confidence).toBe("medium"); // 4 قياسات — الثقة بتزيد مع حجم الأدلة
  });

  it("الثقة من حجم الأدلة مش من النتيجة", () => {
    const high = examReadiness({
      coveragePct: 90,
      mastery: Array.from({ length: 8 }, (_, i) => mastery({ lectureId: `l${i}`, latest: 85 })),
      mockScorePct: 80,
    });
    expect(high.confidence).toBe("high");
    const low = examReadiness({ coveragePct: 90, mastery: [mastery({ lectureId: "a", latest: 95 })], mockScorePct: 90 });
    expect(low.level).toBe("ready");
    expect(low.confidence).toBe("low");
  });

  it("تغطية عالية وفهم ضعيف ⇒ needs_work — الإنجاز لوحده مش جاهزية", () => {
    const r = examReadiness({
      coveragePct: 100,
      mastery: [
        mastery({ lectureId: "a", latest: 40, need: "extra_training", status: "weak" }),
        mastery({ lectureId: "b", latest: 45, need: "extra_training", status: "weak" }),
      ],
      mockScorePct: null,
    });
    expect(r.level).toBe("needs_work");
    expect(r.weakTopics.length).toBe(0); // weakTitles مبعتش
    expect(r.summary).toContain("شغل");
  });

  it("مقياس الفهم = متوسط قياسات المحاضرات المقاسة بس", () => {
    const r = examReadiness({
      coveragePct: 60,
      mastery: [
        mastery({ lectureId: "a", latest: 70 }),
        mastery({ lectureId: "b", latest: 90 }),
        mastery({ lectureId: "c", latest: null }), // مفيش قياس ⇒ خارج المتوسط
      ],
      mockScorePct: null,
    });
    const understanding = r.indicators.find((i) => i.key === "understanding")!;
    expect(understanding.value).toBe(80);
    expect(r.level).toBe("on_track");
  });
});
