import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getUniversitySubjectNames,
  getUniversitySubjectRows,
  isCompleteUniversitySubjectContext,
} from "../university-subjects";

const complete = {
  universityId: "u1",
  facultyId: "f1",
  departmentId: "d1",
  academicLevelId: "l1",
  semesterId: "s1",
};

function mockSubjectQuery(data: Array<Record<string, unknown>> = [{ name: "رياضيات" }, { name: "رياضيات" }, { name: "فيزياء" }]) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data, error: null }).then(resolve),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const supabase = { from: vi.fn(() => query) } as unknown as SupabaseClient;
  return { supabase, query };
}

describe("university subject context", () => {
  it("يحتفظ بتعريف السياق الكامل للمستوى والترم", () => {
    expect(isCompleteUniversitySubjectContext({ ...complete, semesterId: null })).toBe(false);
    expect(isCompleteUniversitySubjectContext(complete)).toBe(true);
  });

  it("الاستعلام الدقيق بيقفل على الجامعة والكلية والقسم والمستوى والترم", async () => {
    const { supabase, query } = mockSubjectQuery();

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

  it("عند غياب المستوى يستخدم الجامعة والكلية والقسم المتاحين", async () => {
    const { supabase, query } = mockSubjectQuery();

    await expect(getUniversitySubjectNames(supabase, { ...complete, academicLevelId: null })).resolves.toEqual(["رياضيات", "فيزياء"]);
    expect(query.eq.mock.calls.map(([field]) => field)).toEqual([
      "university_id",
      "faculty_id",
      "department_id",
      "semester_id",
    ]);
  });

  it("من غير جامعة أو كلية/قسم مفيش استعلام عشوائي", async () => {
    const supabase = { from: vi.fn() } as unknown as SupabaseClient;
    await expect(getUniversitySubjectNames(supabase, { ...complete, universityId: null })).resolves.toEqual([]);
    await expect(getUniversitySubjectNames(supabase, { ...complete, facultyId: null, departmentId: null })).resolves.toEqual([]);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("صفوف fallback بتشيل تكرار أسماء المواد بين المستويات", async () => {
    const { supabase } = mockSubjectQuery([
      { id: "s1", name: "رياضيات", name_en: "Math" },
      { id: "s2", name: "رياضيات", name_en: "Math" },
      { id: "s3", name: "فيزياء", name_en: "Physics" },
    ]);
    const rows = await getUniversitySubjectRows(supabase, { ...complete, academicLevelId: null });
    expect(rows.map((row) => row.id)).toEqual(["s1", "s3"]);
  });
});
