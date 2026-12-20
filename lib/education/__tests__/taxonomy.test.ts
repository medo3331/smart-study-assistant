import { describe, expect, it } from "vitest";
import {
  educationGradeLabel,
  educationStageLabel,
  educationTrackLabel,
  isSchoolStageCode,
  isUniversityEducationContext,
  trackRequiredForGrade,
  tracksForGrade,
} from "@/lib/education/taxonomy";

describe("education taxonomy onboarding rules", () => {
  it("يستثني الجامعة من مراحل المدرسة ويترجم المراحل", () => {
    expect(isSchoolStageCode("SECONDARY")).toBe(true);
    expect(isSchoolStageCode("BACCALAUREATE")).toBe(true);
    expect(isSchoolStageCode("UNIVERSITY")).toBe(false);
    expect(educationStageLabel({ code: "SECONDARY", name: "Secondary" }, "ar")).toBe("الثانوي");
    expect(educationGradeLabel({ code: "BACC_2", name: "Grade 2" }, "ar")).toBe("الصف الثاني البكالوريا");
  });

  it("يطلب الشعبة أو المسار في الصف الثاني والثالث فقط", () => {
    expect(trackRequiredForGrade("SECONDARY", 1)).toBe(false);
    expect(trackRequiredForGrade("SECONDARY", 2)).toBe(true);
    expect(trackRequiredForGrade("BACCALAUREATE", 3)).toBe(true);
    expect(trackRequiredForGrade("PRIMARY", 3)).toBe(false);
    expect(trackRequiredForGrade("UNIVERSITY", 3)).toBe(false);
  });

  it("يستخدم شعب الثانوية العامة للمرحلة", () => {
    const tracks = [
      { id: "science", code: "SEC_SCI", name: "Science", grade_id: null },
      { id: "math", code: "SEC_MATH", name: "Math", grade_id: null },
    ];
    expect(tracksForGrade(tracks, "SECONDARY", "sec-2", 2)).toEqual(tracks);
    expect(tracksForGrade(tracks, "SECONDARY", "sec-1", 1)).toEqual([]);
  });

  it("يستخدم مسارات البكالوريا المرتبطة بالصف المختار", () => {
    const tracks = [
      { id: "med-2", code: "MED_Y2", name: "Medicine", grade_id: "bacc-2" },
      { id: "med-3", code: "MED", name: "Medicine", grade_id: "bacc-3" },
    ];
    expect(tracksForGrade(tracks, "BACCALAUREATE", "bacc-2", 2).map((track) => track.id)).toEqual(["med-2"]);
    expect(tracksForGrade(tracks, "BACCALAUREATE", "bacc-3", 3).map((track) => track.id)).toEqual(["med-3"]);
    expect(educationTrackLabel(tracks[0], "ar")).toBe("طب وعلوم حياة");
  });
});

describe("isUniversityEducationContext", () => {
  it("يدعم الأونبوردينج الجديد اللي بيحفظ university_id بدون مرحلة مدرسية", () => {
    expect(isUniversityEducationContext({ stageId: null, universityId: "uni-1" })).toBe(true);
    expect(isUniversityEducationContext({ stageId: null, customUniversity: "جامعتي" })).toBe(true);
  });

  it("يدعم الحسابات القديمة اللي بتستخدم مرحلة UNIVERSITY", () => {
    expect(isUniversityEducationContext({ stageId: "stage-uni", stageCode: "UNIVERSITY" })).toBe(true);
  });

  it("لا يخلط المرحلة المدرسية الصريحة ببيانات جامعة قديمة", () => {
    expect(isUniversityEducationContext({
      stageId: "stage-school",
      stageCode: "SECONDARY",
      universityId: "old-uni",
    })).toBe(false);
  });
});
