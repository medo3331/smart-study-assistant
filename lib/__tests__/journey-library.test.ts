import { describe, it, expect } from "vitest";
import { buildLibraryLectureNodes } from "@/lib/journey";

const lec = (id: string, title: string | null, workspaceDayId: string | null = null, status = "completed") => ({
  id,
  title,
  workspaceDayId,
  status,
});

describe("buildLibraryLectureNodes", () => {
  it("محاضرة فيها اختبار ناجح على يومها = مكتملة", () => {
    const nodes = buildLibraryLectureNodes([lec("l1", "AES", "day-1")], new Set(["day-1"]));
    expect(nodes[0].status).toBe("done");
    expect(nodes[0].title).toBe("AES");
  });

  it("أول محاضرة غير مكتملة = الجارية، والباقي لم تبدأ", () => {
    const nodes = buildLibraryLectureNodes(
      [
        lec("l1", "AES", "day-1"),
        lec("l2", "RSA", "day-2"),
        lec("l3", "Hashing", "day-3"),
      ],
      new Set(["day-1"])
    );
    expect(nodes.map((n) => n.status)).toEqual(["done", "current", "pending"]);
  });

  it("محاضرة من غير يوم (مافتحتهاش) = pending — مفيش إتمام من غير اختبار", () => {
    const nodes = buildLibraryLectureNodes([lec("l1", "AES"), lec("l2", "RSA")], new Set());
    expect(nodes[0].status).toBe("current");
    expect(nodes[1].status).toBe("pending");
  });

  it("عنوان ناقص أو فاضي ⇒ null — بيتعرض بصدق كمحاضرة بلا عنوان", () => {
    const nodes = buildLibraryLectureNodes([lec("l1", null), lec("l2", "   ")], new Set());
    expect(nodes[0].title).toBeNull();
    expect(nodes[1].title).toBeNull();
  });

  it("مكتبة فاضية ⇒ مفيش مستويات", () => {
    expect(buildLibraryLectureNodes([], new Set())).toEqual([]);
  });
});
