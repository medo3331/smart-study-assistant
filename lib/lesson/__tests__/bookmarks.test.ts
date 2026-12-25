import { describe, expect, it } from "vitest";
import {
  addBookmark,
  bookmarkKeyForSection,
  isSectionBookmarked,
  MAX_BOOKMARKS,
  readBookmarks,
  removeBookmark,
  type LessonBookmark,
} from "../bookmarks";

const baseBookmark: LessonBookmark = {
  id: "bm-1",
  kind: "section",
  sectionId: "sec-0-المقدمة",
  heading: "المقدمة",
  videoT: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("readBookmarks", () => {
  it("يرجّع [] لأي شكل تالف", () => {
    expect(readBookmarks(null)).toEqual([]);
    expect(readBookmarks("x")).toEqual([]);
    expect(readBookmarks({ items: "nope" })).toEqual([]);
    expect(readBookmarks({ items: [null, 5, {}] })).toEqual([]);
  });

  it("يتجاهل ماركر ناقص (بدون sectionId أو heading) ويقرا الصالح", () => {
    const items = readBookmarks({
      items: [
        { id: "bm-1", sectionId: "sec-0-a", heading: "أ" },
        { id: "bm-2", sectionId: "", heading: "ب" },
        { id: "bm-3", sectionId: "sec-1-c", heading: "  " },
        { id: "bm-4", sectionId: "sec-2-d", heading: "د", kind: "video", videoT: 90 },
      ],
    });
    expect(items).toHaveLength(2);
    expect(items[0].heading).toBe("أ");
    expect(items[1].kind).toBe("video");
    expect(items[1].videoT).toBe(90);
  });

  it("videoT السالب أو غير الرقمي ⇒ null", () => {
    const items = readBookmarks({ items: [{ id: "x", sectionId: "s", heading: "ه", videoT: -5 }] });
    expect(items[0].videoT).toBeNull();
  });
});

describe("addBookmark / removeBookmark", () => {
  it("يمنع تكرار نفس القسم (toggle idempotent)", () => {
    const { item } = addBookmark([baseBookmark], {
      kind: "section",
      sectionId: baseBookmark.sectionId,
      heading: "المقدمة",
      videoT: null,
    });
    expect(item).toBeNull();
  });

  it("يضيف ماركر جديد — kind يبقى video لو فيه توقيت", () => {
    const { items, item } = addBookmark([], {
      kind: "section",
      sectionId: "sec-1-ب",
      heading: "ب",
      videoT: 125,
    });
    expect(item).not.toBeNull();
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("video");
    expect(items[0].videoT).toBe(125);
  });

  it("يحترم الحد الأقصى", () => {
    const full: LessonBookmark[] = Array.from({ length: MAX_BOOKMARKS }, (_, i) => ({
      ...baseBookmark,
      id: `bm-${i}`,
      sectionId: `sec-${i}`,
    }));
    const { item } = addBookmark(full, { kind: "section", sectionId: "sec-new", heading: "جديد", videoT: null });
    expect(item).toBeNull();
  });

  it("الحذف بمعرّفه بس", () => {
    const other: LessonBookmark = { ...baseBookmark, id: "bm-2", sectionId: "sec-9" };
    const after = removeBookmark([baseBookmark, other], "bm-1");
    expect(after).toEqual([other]);
    expect(removeBookmark(after, "not-there")).toEqual(after);
  });
});

describe("isSectionBookmarked", () => {
  it("يكتشف القسم المتعلّم", () => {
    expect(isSectionBookmarked([baseBookmark], baseBookmark.sectionId)).toBe(true);
    expect(isSectionBookmarked([baseBookmark], "sec-9-تاني")).toBe(false);
  });

  it("مفتاح القسم ثابت", () => {
    expect(bookmarkKeyForSection("sec-3-x")).toBe("section|sec-3-x");
  });
});
