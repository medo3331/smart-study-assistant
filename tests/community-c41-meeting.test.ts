// ===========================================================================
// MAGICLY — Community C41: خصوصية الغرف + نظام الميتينج + شات مطوّر
// ===========================================================================
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("C41 — خصوصية غرف المذاكرة", () => {
  it("مايجريشن 141: رسايل الغرفة لأعضاء الغرفة فقط", () => {
    const sql = readFileSync("db/141-room-privacy.sql", "utf8");
    expect(sql).toContain("is_room_member");
    expect(sql).toContain("messages_select_members");
    expect(sql).toContain("security definer");
    expect(sql).toContain("drop policy if exists \"messages_select_authed\"");
  });
});

describe("C41 — نظام الميتينج (زي ديسكورد)", () => {
  const src = readFileSync("components/community/RoomVoiceCall.tsx", "utf8");

  it("كاميرا: تشغيل/إيقاف + إشارة mediaType للنظّار", () => {
    expect(src).toContain("startCamera");
    expect(src).toContain("stopCamera");
    expect(src).toContain("getUserMedia({ video");
    expect(src).toContain('"media"');
    expect(src).toContain('mediaType: "camera"');
    expect(src).toContain('mediaType: "screen"');
  });

  it("واجهة الميتينج: Stage للشاشة + tiles للكاميرا/الأفاتار", () => {
    expect(src).toContain("stageStream");
    expect(src).toContain("MeetingTile");
    expect(src).toContain("VideoTile");
    expect(src).toContain("remoteStreams");
  });

  it("VideoTile بيتربط بالـstream عبر ref callback (من غير مشاكل توقيت)", () => {
    expect(src).toContain("el.srcObject !== stream");
    expect(src).toContain("el.srcObject = stream");
  });

  it("مشاركة الشاشة/الكاميرا متاحة حسب دعم المتصفح", () => {
    expect(src).toContain("canShareScreen");
    expect(src).toContain("getDisplayMedia");
    expect(src).toContain("مشاركة الشاشة متاحة على اللابتوب/DESKTOP بس");
  });
});

describe("C41 — شات الغرفة المطوّر", () => {
  const src = readFileSync("app/community/study-rooms/[id]/page.tsx", "utf8");

  it("حجم أكبر + تحديث أسرع (2 ثانية)", () => {
    expect(src).toContain("h-96");
    expect(src).toContain("2_000");
  });

  it("تجميع الرسايل + فواصل الأيام + تمرير ذكي", () => {
    expect(src).toContain("chatItems");
    expect(src).toContain("showHeader");
    expect(src).toContain("showDay");
    expect(src).toContain("5 * 60_000");
    expect(src).toContain("nearBottom");
    expect(src).toContain("chatBoxRef");
    expect(src).toContain("justSentRef");
  });
});
