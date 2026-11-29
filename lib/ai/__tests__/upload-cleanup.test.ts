import { describe, expect, it } from "vitest";

import {
  ORPHAN_MIN_AGE_HOURS,
  pickOrphanPaths,
  recentDayFolders,
} from "../upload-cleanup";

const HOUR = 60 * 60 * 1000;

describe("recentDayFolders", () => {
  it("يرجّع ٧ مجلدات أيام بتوقيت UTC بنفس صيغة buildObjectPath", () => {
    const folders = recentDayFolders(new Date("2026-11-28T14:00:00Z"), 3);
    expect(folders).toEqual(["2026/11/28", "2026/11/27", "2026/11/26"]);
  });

  it("بيتعامل مع بداية الشهر/السنة من غير padding ناقص", () => {
    const folders = recentDayFolders(new Date("2026-01-01T00:30:00Z"), 2);
    expect(folders).toEqual(["2026/01/01", "2025/12/31"]);
  });
});

describe("pickOrphanPaths", () => {
  const now = 1_800_000_000_000;
  const objects = [
    { path: "2026/11/28/a.mp3", createdAtMs: now - 10 * HOUR },
    { path: "2026/11/28/b.mp3", createdAtMs: now - 100 * HOUR },
    { path: "2026/11/28/c.mp3", createdAtMs: null },
  ];

  it("يمسح اليتيم الأقدم من العمر فقط — والجديد بيفضل", () => {
    const orphans = pickOrphanPaths(objects, new Set(), now);
    expect(orphans).toEqual(["2026/11/28/b.mp3"]);
  });

  it("ملف مرتبط بمحاضرة محفوظة مايتمسش أبدًا مهما قدم", () => {
    const orphans = pickOrphanPaths(objects, new Set(["2026/11/28/b.mp3"]), now);
    expect(orphans).toEqual([]);
  });

  it("ملف من غير توقيت معروف بيفضل (آمن أكثر)", () => {
    const onlyUnknown = [{ path: "2026/11/28/c.mp3", createdAtMs: null }];
    expect(pickOrphanPaths(onlyUnknown, new Set(), now)).toEqual([]);
  });

  it("العمر الأدنى ٤٨ ساعة", () => {
    expect(ORPHAN_MIN_AGE_HOURS).toBe(48);
  });
});
