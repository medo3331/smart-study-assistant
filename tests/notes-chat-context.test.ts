import { describe, expect, it } from "vitest";

import {
  NOTES_CONTEXT_MAX_CHARS,
  buildNotesChatContext,
  extractChatKeywords,
} from "@/lib/notes/chat-context";
import type { StorageNotebook, StoragePage } from "@/lib/notes/types";

/* نوتات اختبار — صفحة باسم محفوظ + صفحة بنص مطبوع */
function makeNotebook(): { notebook: StorageNotebook; pages: StoragePage[] } {
  const pageWithText = {
    id: "p1",
    persistedSnapshot: { texts: [{ text: "قانون نيوتن الثاني: القوة تساوي الكتلة في التسارع" }] },
  } as unknown as StoragePage;
  const pageNamed = {
    id: "p2",
    persistedSnapshot: { texts: [{ text: "ملاحظات عامة عن المراجعة" }] },
  } as unknown as StoragePage;
  const notebook = {
    id: "n1",
    title: "فيزياء",
    pageIds: ["p1", "p2"],
    pageNames: { p2: "المراجعة النهائية" },
    updatedAt: "2026-01-01T00:00:00Z",
  } as unknown as StorageNotebook;
  return { notebook, pages: [pageWithText, pageNamed] };
}

describe("extractChatKeywords", () => {
  it("بيستخرج الكلمات الدالة ويشيل كلمات الشرح الشائعة", () => {
    const kws = extractChatKeywords("اشرح لي قانون نيوتن الثاني بالتفصيل");
    expect(kws).toContain("قانون");
    expect(kws).toContain("نيوتن");
    expect(kws).not.toContain("اشرح");
    expect(kws).not.toContain("لي");
  });

  it("رسالة من غير كلمات دالة ⇒ فاضي", () => {
    expect(extractChatKeywords("اشرح")).toEqual([]);
  });
});

describe("buildNotesChatContext", () => {
  it("بيلاقي نص النوتة المطابق للسؤال", () => {
    const ctx = buildNotesChatContext([makeNotebook()], "فهمني قانون نيوتن");
    expect(ctx).toContain("فيزياء");
    expect(ctx).toContain("نيوتن");
  });

  it("بيلاقي الصفحة اللي اسمها مطابق", () => {
    const ctx = buildNotesChatContext([makeNotebook()], "افتكر اللي كتبته في المراجعة النهائية");
    expect(ctx).toContain("المراجعة النهائية");
  });

  it("مفيش مطابقة ⇒ null", () => {
    expect(buildNotesChatContext([makeNotebook()], "تاريخ الحضارات القديمة في آسيا")).toBeNull();
  });

  it("بيحترم سقف الطول", () => {
    const ctx = buildNotesChatContext([makeNotebook()], "قانون نيوتن", {
      maxChars: 60,
    });
    if (ctx) expect(ctx.length).toBeLessThanOrEqual(60);
    expect(ctx === null || ctx.length <= 60).toBe(true);
    void NOTES_CONTEXT_MAX_CHARS;
  });
});
