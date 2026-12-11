/**
 * ⚙️ اختبارات XLSX (Phase 0.5e) — كل ورقة عمل = وحدة فهرسة
 *   · detectFileKind: MIME الرسمي + الامتدادات (.xlsx/.xls).
 *   · extractDocument على مصنّف حقيقي (xlsx lib) ⇒ صفحة لكل ورقة،
 *     والصفوف نص أنظف، والأوراق الفاضية marked empty.
 */

import { describe, it, expect } from "vitest";

import { detectFileKind, extractDocument } from "@/lib/extract-text";

describe("detectFileKind — xlsx", () => {
  it("MIME الرسمي والامتدادات (.xlsx/.xls)", () => {
    expect(
      detectFileKind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a.xlsx"),
    ).toBe("xlsx");
    expect(detectFileKind("application/vnd.ms-excel", "a.xls")).toBe("xlsx");
    expect(detectFileKind("", "grades.xlsx")).toBe("xlsx");
    expect(detectFileKind("", "grades.xls")).toBe("xlsx");
  });

  it("غير الجداول يظل كما كان", () => {
    expect(detectFileKind("", "notes.txt")).toBe("text");
    expect(detectFileKind("application/pdf", "a.pdf")).toBe("pdf");
    expect(detectFileKind("", "a.docx")).toBe("docx");
  });
});

describe("extractDocument — xlsx حقيقي", () => {
  it("صفحة لكل ورقة + رأس باسم الورقة + صفوف نص أنظف", async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([
      ["المصطلح", "الشرح"],
      ["Symmetric Key", "مفتاح واحد للتشفير وفك التشفير"],
      ["Public Key", "مفتاح عام يوزَّع للجميع"],
    ]);
    XLSX.utils.book_append_sheet(wb, ws1, "مصطلحات");
    const ws2 = XLSX.utils.aoa_to_sheet([["أ", 1], ["ب", 2]]);
    XLSX.utils.book_append_sheet(wb, ws2, "أرقام");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const file = new File([new Uint8Array(buf)], "cryptography.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const extracted = await extractDocument(file, {
      maxFileBytes: 50 * 1024 * 1024,
      maxImageBytes: 1024 * 1024,
      maxTextChars: 200_000,
    });

    expect(extracted.kind).toBe("xlsx");
    expect(extracted.pageCount).toBe(2);
    expect(extracted.pages[0].text).toContain("ورقة العمل: مصطلحات");
    expect(extracted.pages[0].text).toContain("Symmetric Key | مفتاح واحد للتشفير وفك التشفير");
    expect(extracted.pages[1].text).toContain("ورقة العمل: أرقام");
    expect(extracted.unread).toEqual([]);
    expect(extracted.text).toContain("Public Key | مفتاح عام يوزَّع للجميع");
  });

  it("ورقة فاضية ⇒ صفحة empty (تُسجَّل unread — معالجة جزئية صادقة)", async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["x", "y"]]), "مليانة");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[], []]), "فاضية");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const file = new File([new Uint8Array(buf)], "mixed.xlsx", { type: "" });
    const extracted = await extractDocument(file, {
      maxFileBytes: 50 * 1024 * 1024,
      maxImageBytes: 1024 * 1024,
      maxTextChars: 200_000,
    });
    expect(extracted.pages[0].empty).toBe(false);
    expect(extracted.pages[1].empty).toBe(true);
  });
});
