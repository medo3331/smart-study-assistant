/**
 * 🧪 حدود رفع الملفات — مصدر واحد للحقيقة بين الواجهة والسيرفر.
 *
 * السياق: كان فيه سقف 8MB ثابت في مساحة العمل بينما السيرفر بيدعم 100MB
 * للـ PDF — والرفع عبر API route كان بيقع في حد Vercel (~4.5MB) أصلاً.
 * الاختبار ده يضمن إن:
 *   1) الحدود المُعلنة للطالب = حدود السيرفر (نفس المصدر).
 *   2) `lib/files/storage.ts` بيعيد تصدير نفس القيم (مش نسخة منحرفة).
 *   3) أنواع الملفات الأكاديمية الأساسية بتتصنف صح.
 */

import { describe, it, expect } from "vitest";
import { DOCUMENT_UPLOAD_ACCEPT, MAX_FILE_BYTES, fileCategory } from "../limits";
import * as storageLimits from "../storage";

describe("lib/files/limits — سياسة الحجم الموحّدة", () => {
  it("PDF يسمح بملفات أكبر من 8MB القديمة — حتى 100MB", () => {
    expect(MAX_FILE_BYTES.pdf).toBe(100 * 1024 * 1024);
    expect(MAX_FILE_BYTES.pdf).toBeGreaterThan(20 * 1024 * 1024);
    expect(MAX_FILE_BYTES.pdf).toBeGreaterThan(50 * 1024 * 1024);
  });

  it("الحدود لكل فئة معلنة ومش صفر", () => {
    for (const [cat, bytes] of Object.entries(MAX_FILE_BYTES)) {
      expect(bytes, `فئة ${cat}`).toBeGreaterThan(0);
    }
    expect(MAX_FILE_BYTES.word).toBe(50 * 1024 * 1024);
    expect(MAX_FILE_BYTES.image).toBe(25 * 1024 * 1024);
  });

  it("storage.ts بيعيد تصدير نفس الحدود — مفيش نسخة منحرفة", () => {
    expect(storageLimits.MAX_FILE_BYTES).toBe(MAX_FILE_BYTES);
    expect(storageLimits.fileCategory).toBe(fileCategory);
  });

  it("الأنواع الأكاديمية الأساسية بتتتصنف صح", () => {
    expect(fileCategory("lecture-70-pages.pdf")).toBe("pdf");
    expect(fileCategory("مقدمة-فزياء.docx")).toBe("word");
    expect(fileCategory("slides.PPTX")).toBe("word");
    expect(fileCategory("notes.txt")).toBe("text");
    expect(fileCategory("handwritten.jpg")).toBe("image");
    expect(fileCategory("recording.m4a")).toBe("audio");
    expect(fileCategory("lab-video.mp4")).toBe("video");
  });

  it("الأنواع غير المدعومة ترجع null (تُرفض قبل الرفع)", () => {
    expect(fileCategory("malware.exe")).toBeNull();
    expect(fileCategory("no-extension")).toBeNull();
  });
});

describe("DOCUMENT_UPLOAD_ACCEPT — قائمة قبول الواجهات (regression: PPTX كان ناقص)", () => {
  it("بتضم PPTX وPDF وWord والنصوص — مصدر واحد للواجهات كلها", () => {
    for (const ext of [".pptx", ".pdf", ".docx", ".txt", ".md", ".csv", ".json"]) {
      expect(DOCUMENT_UPLOAD_ACCEPT).toContain(ext);
    }
    expect(DOCUMENT_UPLOAD_ACCEPT).toContain("image/*");
  });

  it("كل امتداد في القائمة مدعوم فعليًا في fileCategory (لا واجهة تقبل ما السيرفر يرفضه)", () => {
    const extensions = DOCUMENT_UPLOAD_ACCEPT.split(",")
      .filter((part) => part.startsWith("."))
      .map((ext) => ext.slice(1));
    for (const ext of extensions) {
      expect(fileCategory(`file.${ext}`)).not.toBeNull();
    }
  });
});
