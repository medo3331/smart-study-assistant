import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAvailableSubjects } from "../context";

function mockUniversitySubjects() {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data: [{ id: "subject-1", name: "رياضيات" }],
        error: null,
      }).then(resolve),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const supabase = { from: vi.fn(() => query) } as unknown as SupabaseClient;
  return { supabase, query };
}

describe("getAvailableSubjects education context", () => {
  it("يستخدم جامعة الحساب القديم حتى لو education_stage_id=UNIVERSITY موجود", async () => {
    const { supabase } = mockUniversitySubjects();

    const rows = await getAvailableSubjects(supabase, {
      stageId: "university-stage",
      universityId: "university-1",
      facultyId: "faculty-1",
    });

    expect(rows.map((row) => row.id)).toEqual(["subject-1"]);
    expect(supabase.from).toHaveBeenCalledWith("university_subjects");
    expect(supabase.from).not.toHaveBeenCalledWith("curricula");
  });
});
