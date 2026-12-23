import { describe, expect, it } from "vitest";
import { selectedWorkspaceMaterials, workspaceFileSourceId } from "../selection";

describe("workspace source selection", () => {
  const materials = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("بياخد الملفات اللي IDs بتاعتها file:<id> فعلا", () => {
    expect(selectedWorkspaceMaterials(materials, new Set(["file:a", "file:c"]))).toEqual([
      { id: "a" },
      { id: "c" },
    ]);
  });

  it("id العادي لوحده مش بيطابق source ID — ده سبب رجوع كل المصادر", () => {
    expect(selectedWorkspaceMaterials(materials, new Set(["a"]))).toEqual([]);
    expect(workspaceFileSourceId("a")).toBe("file:a");
  });
});
