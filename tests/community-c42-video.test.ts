// ===========================================================================
// MAGICLY — Community C42: فيديوهات الشات (تسجيل شاشة الموبايل)
// ===========================================================================
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C42 — فيديوهات الشات", () => {
  it("مايجريشن 142: نوع video مسموح في وسائط الرسايل", () => {
    const sql = readFileSync("db/142-video-messages.sql", "utf8");
    expect(sql).toContain("'image','audio','file','video'");
  });

  it("مسار الرسائل بيقبل mediaKind video", () => {
    const src = readFileSync("app/api/community/study-rooms/[id]/messages/route.ts", "utf8");
    expect(src).toContain('"image", "audio", "file", "video"');
  });

  it("الصفحة: رفع فيديو مباشر من المتصفح + قبول video/* + عرض فيديو", () => {
    const src = readFileSync("app/community/study-rooms/[id]/page.tsx", "utf8");
    expect(src).toContain("createClient");
    expect(src).toContain('supabase.storage.from("community").upload');
    expect(src).toContain("video/*");
    expect(src).toContain('"video"');
    expect(src).toContain("<video controls");
    expect(src).toContain("100 * 1024 * 1024");
  });

  it("سجل الملفات بيعرض الفيديو", () => {
    const src = readFileSync("components/community/RoomFiles.tsx", "utf8");
    expect(src).toContain('f.kind === "video"');
    expect(src).toContain("<video controls");
  });

  it("الأنواع فيها video في media_kind", () => {
    const src = readFileSync("lib/community/types.ts", "utf8");
    expect(src).toContain('"image" | "audio" | "file" | "video" | null');
  });
});
