import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getUniversitySubjectNames,
  isCompleteUniversitySubjectContext,
} from "../university-subjects";

const complete = {
  universityId: "u1",
  facultyId: "f1",
  departmentId: "d1",
  academicLevelId: "l1",
  semesterId: "s1",
};

describe("university subject context", () => {
  it("مفيش ترم أو مستوى ⇒ مفيش مواد عشوائية", () => {
    expect(isCompleteUniversitySubjectContext({ ...complete, semesterId: null })).toBe(false);
    expect(isCompleteUniversitySubjectContext(complete)).toBe(true);
  });

  it("الاستعلام بيقفل على الجامعة والكلية والقسم والمستوى والترم", async () => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [{ name: "رياضيات" }, { name: "رياضيات" }, { name: "فيزياء" }], error: null }).then(resolve),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    const supabase = { from: vi.fn(() => query) } as unknown as SupabaseClient;

    await expect(getUniversitySubjectNames(supabase, complete)).resolves.toEqual(["رياضيات", "فيزياء"]);
    expect(supabase.from).toHaveBeenCalledWith("university_subjects");
    expect(query.eq.mock.calls.map(([field]) => field)).toEqual([
      "university_id",
      "faculty_id",
      "department_id",
      "academic_level_id",
      "semester_id",
    ]);
    expect(query.eq.mock.calls.map(([, value]) => value)).toEqual(["u1", "f1", "d1", "l1", "s1"]);
  });

  it("السياق الناقص مايعملش نداء على الداتابيز", async () => {
    const supabase = { from: vi.fn() } as unknown as SupabaseClient;
    await expect(getUniversitySubjectNames(supabase, { ...complete, academicLevelId: null })).resolves.toEqual([]);
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
