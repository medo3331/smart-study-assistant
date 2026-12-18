// ===========================================================================
// MAGICLY — Community C34: غرف المذاكرة (عقود الملفات)
// ===========================================================================
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("C34 — قاعدة البيانات", () => {
  it("مايجريشن الغرف: جداول + RLS + فهارس", () => {
    const sql = read("db/136-study-rooms.sql");
    for (const t of ["study_rooms", "study_room_members", "study_room_sessions", "study_room_messages"]) {
      expect(sql).toContain(`create table if not exists public.${t}`);
      expect(sql).toMatch(new RegExp(`alter table public\\.${t}\\s+enable row level security`));
    }
    expect(sql).toContain("mode in ('silent','questions','challenge')");
    expect(sql).toContain("duration_seconds in (1500, 3000)");
    expect(sql).toContain("messages_insert_member");
  });

  it("RPCs: انضمام بسعة + جلسة للمضيف + نبض بحد أقصى + إنهاء تلقائي", () => {
    const sql = read("db/136-study-rooms.sql");
    expect(sql).toContain("create or replace function public.join_study_room");
    expect(sql).toContain("v_count >= v_room.max_members");
    expect(sql).toContain("create or replace function public.start_room_session");
    expect(sql).toContain("v_room.host_id <> v_me");
    expect(sql).toContain("create or replace function public.study_room_heartbeat");
    expect(sql).toContain("least(coalesce(p_seconds, 0), 90)");
    expect(sql).toContain("create or replace function public.finalize_room_sessions");
    expect(sql).toContain("m.focus_seconds >= (done.duration_seconds * 0.8) - 120");
  });
});

describe("C34 — مسارات الـAPI", () => {
  it("القائمة: GET بيرجّع عدّادات حية + POST فيه فحص محتوى", () => {
    const src = read("app/api/community/study-rooms/route.ts");
    expect(src).toContain("export async function GET");
    expect(src).toContain("online_count");
    expect(src).toContain("scanCommunityText");
    expect(src).toContain("community_text_has_blocked_word");
    expect(src).toContain("max_members: maxMembers");
  });

  it("حالة الغرفة: GET بيرجّع الأعضاء والجلسة + DELETE للمضيف", () => {
    const p = "app/api/community/study-rooms/[id]/route.ts";
    expect(existsSync(p)).toBe(true);
    const src = read(p);
    expect(src).toContain("finalize_room_sessions");
    expect(src).toContain("session: activeSession");
    expect(src).toContain("Host only.");
  });

  it("الجلسة: start/stop للمضيف بمدد 25/50 فقط", () => {
    const src = read("app/api/community/study-rooms/[id]/session/route.ts");
    expect(src).toContain("start_room_session");
    expect(src).toContain("stop_room_session");
    expect(src).toContain("minutes !== 25 && minutes !== 50");
  });

  it("النبض والانضمام والخروج والشات موجودين", () => {
    expect(read("app/api/community/study-rooms/[id]/heartbeat/route.ts")).toContain("study_room_heartbeat");
    expect(read("app/api/community/study-rooms/[id]/join/route.ts")).toContain("join_study_room");
    expect(read("app/api/community/study-rooms/[id]/leave/route.ts")).toContain("leave_study_room");
    const chat = read("app/api/community/study-rooms/[id]/messages/route.ts");
    expect(chat).toContain("scanCommunityText");
    expect(chat).toContain(".gt(\"created_at\", after)");
  });
});

describe("C34 — الواجهة", () => {
  it("صفحة القائمة: إنشاء غرفة + عدّادات حية + أنماط الغرف", () => {
    const src = read("app/community/study-rooms/page.tsx");
    expect(src).toContain("اعمل غرفة مذاكرة");
    expect(src).toContain("متصل الآن");
    expect(src).toContain("جلسة شغالة");
    expect(src).toContain("10_000");
  });

  it("صفحة الغرفة: عدّاد متزامن + نبض 60 ثانية + شات polling", () => {
    const src = read("app/community/study-rooms/[id]/page.tsx");
    expect(src).toContain("بيذاكروا معاك دلوقتي");
    expect(src).toContain("heartbeat");
    expect(src).toContain("60_000");
    expect(src).toContain("5_000");
    expect(src).toContain("4_000");
    expect(src).toContain("durationMinutes: 25");
    expect(src).toContain("durationMinutes: 50");
  });

  it("زرار غرف المذاكرة في صفحة المجتمع", () => {
    const src = read("app/community/page.tsx");
    expect(src).toContain("/community/study-rooms");
    expect(src).toContain("غرف المذاكرة");
  });

  it("الأنواع: StudyRoomRow + StudyRoomState + الشات", () => {
    const src = read("lib/community/types.ts");
    expect(src).toContain("StudyRoomMode");
    expect(src).toContain("StudyRoomRow");
    expect(src).toContain("StudyRoomState");
    expect(src).toContain("StudyRoomMessageRow");
  });
});

describe("C35 — تطوير الغرف: تصنيف/كود/وسائط/مكالمة", () => {
  it("مايجريشن 137: تصنيف + رقم تسلسلي + كود دعوة + وسائط الرسائل", () => {
    const sql = read("db/137-room-upgrades.sql");
    expect(sql).toContain("study_room_number_seq");
    expect(sql).toContain("invite_code");
    expect(sql).toContain("media_kind");
    expect(sql).toContain("join_study_room_by_code");
    expect(sql).toContain("study_rooms_invite_code_idx");
  });

  it("القائمة والإنشاء بيدعموا التصنيف والحالة بترجّع الكود", () => {
    const list = read("app/api/community/study-rooms/route.ts");
    expect(list).toContain("ROOM_CATEGORIES");
    expect(list).toContain('params.get("category")');
    const state = read("app/api/community/study-rooms/[id]/route.ts");
    expect(state).toContain("invite_code: room.invite_code");
    expect(read("app/api/community/study-rooms/join-by-code/route.ts")).toContain("join_study_room_by_code");
  });

  it("شات الغرفة بيقبل وسائط مع فحص رابط التخزين", () => {
    const chat = read("app/api/community/study-rooms/[id]/messages/route.ts");
    expect(chat).toContain("mediaUrl");
    expect(chat).toContain("rooms/");
  });

  it("كومبوننت المكالمة الصوتية: WebRTC + سينالينج Realtime + حد 8", () => {
    const src = read("components/community/RoomVoiceCall.tsx");
    expect(src).toContain("RTCPeerConnection");
    expect(src).toContain("study-call:");
    expect(src).toContain("MAX_CALLERS = 8");
    expect(src).toContain("getUserMedia");
  });
});

describe("C36 — مؤشر الكلام + مشاركة الشاشة", () => {
  it("مؤشر الكلام: AnalyserNode + RMS + ستيت يوصل لصفحة الغرفة", () => {
    const src = read("components/community/RoomVoiceCall.tsx");
    expect(src).toContain("AnalyserNode");
    expect(src).toContain("getByteTimeDomainData");
    expect(src).toContain("SPEAK_THRESHOLD");
    expect(src).toContain("onSpeakingChange");
    expect(src).toContain("SpeakerMap");
    expect(src).toContain("animate-ping");
  });

  it("مشاركة الشاشة: getDisplayMedia + إعادة تفاوض + إيقاف تلقائي", () => {
    const src = read("components/community/RoomVoiceCall.tsx");
    expect(src).toContain("getDisplayMedia");
    expect(src).toContain("onnegotiationneeded");
    expect(src).toContain("removeTrack");
    expect(src).toContain("track.onended");
    expect(src).toContain("شارك شاشتك");
  });

  it("perfect negotiation — منع تصادم الـoffers", () => {
    const src = read("components/community/RoomVoiceCall.tsx");
    expect(src).toContain("polite");
    expect(src).toContain("offerCollision");
    expect(src).toContain("ignoreOffer");
  });

  it("أفاتار الأعضاء في صفحة الغرفة بيتحرك مع الكلام", () => {
    const src = read("app/community/study-rooms/[id]/page.tsx");
    expect(src).toContain("speakingMap");
    expect(src).toContain("setSpeakingMap");
    expect(src).toContain("🗣️");
  });
});

describe("C37 — صلاحيات المضيف + سجل وملفات الغرف", () => {
  it("مايجريشن 138: جدول حظر + RPCs للمضيف + فحص الحظر في الانضمام", () => {
    const sql = read("db/138-room-host-powers.sql");
    expect(sql).toContain("create table if not exists public.study_room_bans");
    expect(sql).toContain("kick_room_member");
    expect(sql).toContain("unban_room_member");
    expect(sql).toContain("add_room_member_by_code");
    expect(sql).toContain("update_room_settings");
    expect(sql).toContain("cant_kick_self");
    expect(sql).toContain("host_only");
    expect(sql.match(/study_room_bans where room_id/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("مسار الإدارة: kick/unban/add-member/settings مع فحص محتوى", () => {
    const src = read("app/api/community/study-rooms/[id]/manage/route.ts");
    expect(src).toContain("kick_room_member");
    expect(src).toContain("unban_room_member");
    expect(src).toContain("add_room_member_by_code");
    expect(src).toContain("update_room_settings");
    expect(src).toContain("scanCommunityText");
    expect(src).toContain("Host only.");
  });

  it("مسار سجل الملفات بيرجّع الوسائط باسم صاحبها", () => {
    const src = read("app/api/community/study-rooms/[id]/files/route.ts");
    expect(src).toContain('not("media_url", "is", null)');
    expect(src).toContain("author_name");
  });

  it("الأرشيف: القائمة بتدعم archived=1 والصفحة فيها تاب غرفي المؤرشفة", () => {
    const list = read("app/api/community/study-rooms/route.ts");
    expect(list).toContain('archived');
    expect(list).toContain('eq("status", "closed")');
    const page = read("app/community/study-rooms/page.tsx");
    expect(page).toContain("غرفي المؤرشفة");
    expect(page).toContain("showArchived");
  });

  it("صفحة الغرفة فيها تابات: شات/ملفات/إدارة + كومبوننتاتها", () => {
    const page = read("app/community/study-rooms/[id]/page.tsx");
    expect(page).toContain("RoomHostPanel");
    expect(page).toContain("RoomFiles");
    expect(page).toContain("إدارة الغرفة");
    expect(page).toContain("سجل الملفات");
    expect(read("components/community/RoomHostPanel.tsx")).toContain("طرد وحظر");
    expect(read("components/community/RoomFiles.tsx")).toContain("سجل محفوظ");
  });
});

describe("C38 — رقابة المساعد الأمني على غرف المذاكرة", () => {
  it("مايجريشن 139: جدول مخالفات + RPCs (تحذير أول مرة + تقييد يوم للتكرار)", () => {
    const sql = read("db/139-room-moderation.sql");
    expect(sql).toContain("create table if not exists public.community_violations");
    expect(sql).toContain("register_room_violation");
    expect(sql).toContain("check_room_restriction");
    expect(sql).toContain("interval '1 day'");
    expect(sql).toContain("'action', 'warning'");
    expect(sql).toContain("'action', 'restricted'");
    expect(sql).toContain("revoke all on public.community_violations");
  });

  it("مسار رفع وسائط الغرفة: أعضاء بس + فحص AI للصور + مسار rooms", () => {
    const src = read("app/api/community/study-rooms/[id]/upload/route.ts");
    expect(src).toContain("analyzeMedia");
    expect(src).toContain("register_room_violation");
    expect(src).toContain("sexual_image");
    expect(src).toContain("study_room_members");
    expect(src).toContain("rooms/");
    expect(src).toContain("check_room_restriction");
  });

  it("مسار الرسائل: فحص تقييد + تسجيل مخالفة + روابط الغرفة فقط", () => {
    const src = read("app/api/community/study-rooms/[id]/messages/route.ts");
    expect(src).toContain("check_room_restriction");
    expect(src).toContain("register_room_violation");
    expect(src).toContain("rooms/");
    expect(src).toContain("⚠️ تحذير");
    expect(src).toContain("🔒");
  });

  it("الواجهة: رفع من مسار الغرفة + تنبيه تحذير/تقييد", () => {
    const src = read("app/community/study-rooms/[id]/page.tsx");
    expect(src).toContain("/upload`");
    expect(src).toContain("startsWith(\"⚠️\")");
    expect(src).toContain("startsWith(\"🔒\")");
  });
});

describe("C35 — الواجهة (تكملة)", () => {
  it("صفحة الغرفة فيها مايك/صور/ملفات وكود الغرفة", () => {
    const src = read("app/community/study-rooms/[id]/page.tsx");
    expect(src).toContain("MediaRecorder");
    expect(src).toContain("/upload`");
    expect(src).toContain("RoomVoiceCall");
    expect(src).toContain("كود الغرفة");
  });

  it("صفحة القائمة فيها تصنيفات وانضمام بالكود", () => {
    const src = read("app/community/study-rooms/page.tsx");
    expect(src).toContain("join-by-code");
    expect(src).toContain("CATEGORIES");
    expect(src).toContain("activeCategory");
  });
});
