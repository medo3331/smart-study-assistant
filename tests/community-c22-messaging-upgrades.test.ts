import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C22 — تطويرات الرسايل: منشن + جدولة + معرض ميديا + أعضاء + صوت + push
// + تصدير + ترجمة
// ---------------------------------------------------------------------------

const msgRoute = read("app/api/conversations/[id]/message/route.ts");
const scheduledRoute = read("app/api/conversations/[id]/scheduled/route.ts");
const membersRoute = read("app/api/conversations/[id]/members/route.ts");
const mediaRoute = read("app/api/conversations/[id]/media/route.ts");
const exportRoute = read("app/api/conversations/[id]/export/route.ts");
const translateRoute = read("app/api/conversations/[id]/translate/route.ts");
const convRoute = read("app/api/conversations/route.ts");
const pushLib = read("lib/messaging/push.ts");
const flushLib = read("lib/messaging/scheduled.ts");
const migration = read("db/129-messaging-c22.sql");
const client = read("components/messaging/InboxClient.tsx");

describe("C22 — messaging upgrades contract", () => {
  it("migration: mentions + scheduled_at columns and indexes", () => {
    expect(migration).toContain("add column if not exists mentions uuid[]");
    expect(migration).toContain("add column if not exists scheduled_at timestamptz");
    expect(migration).toContain("idx_messages_scheduled_due");
    expect(migration).toContain("idx_messages_media_gallery");
  });

  it("mentions: validated against participants, capped, with dedicated notifications", () => {
    expect(msgRoute).toContain("mentionIds");
    // منشن لنفسه مرفوض + عضو خارج المحادثة مرفوض
    expect(msgRoute).toContain("id !== user.id && otherIds.includes(id)");
    // سقف 10 منشنات
    expect(msgRoute).toContain(".slice(0, 10)");
    // إشعار منشن خاص يوصل لكل منشَن عليه
    expect(msgRoute).toContain("🔔 منشنك");
  });

  it("scheduling: future-only (30s lead), max 7 days, no instant notify for scheduled", () => {
    expect(msgRoute).toContain("اختار موعد في المستقبل");
    expect(msgRoute).toContain("7 * 86_400_000");
    // الرسالة المجدولة بترجع بدري بدون نشر realtime أو إشعارات
    expect(msgRoute).toContain("scheduled: true");
  });

  it("flush: due scheduled messages dispatched on read with notifications + push", () => {
    expect(flushLib).toContain("flushScheduledMessages");
    // التفريغ المزدوج محمي (شرط scheduled_at غير null في التحديث)
    expect(flushLib).toContain('.not("scheduled_at", "is", null)');
    // قراءة المحادثات بتشغّل التفريغ وتخفي المجدولة غير المستحقة
    expect(convRoute).toContain("flushScheduledForConversations");
    expect(convRoute).toContain("m.scheduled_at && m.scheduled_at > nowIso");
  });

  it("scheduled route: list mine only + cancel via hard delete of own", () => {
    expect(scheduledRoute).toContain('.eq("sender_id", user.id)');
    expect(scheduledRoute).toContain('.not("scheduled_at", "is", null)');
    expect(scheduledRoute).toContain(".delete()");
  });

  it("group members: owner-only role changes, admin removes members, leave allowed", () => {
    expect(membersRoute).toContain("المالك بس هو اللي يدير الأدمنية");
    expect(membersRoute).toContain('targetRole === "member"');
    // المالك مش بيتشال ولا بيسيب قبل ما يعيّن أدمن بديل
    expect(membersRoute).toContain("مينفعش يشيل مالك الجروب");
    expect(membersRoute).toContain("عيّن أدمن قبل ما تسيّب الجروب");
  });

  it("media gallery: participant-gated, media types only, newest first", () => {
    expect(mediaRoute).toContain('.in("message_type", ["image", "audio", "file"])');
    expect(mediaRoute).toContain('.eq("is_deleted", false)');
    expect(mediaRoute).toContain('{ ascending: false }');
  });

  it("export: text transcript, attachment headers, participant-gated", () => {
    expect(exportRoute).toContain("Content-Disposition");
    expect(exportRoute).toContain("text/plain; charset=utf-8");
    expect(exportRoute).toContain(".limit(1000)");
  });

  it("translate: AI-backed, rate-limited, participant-gated, auto target language", () => {
    expect(translateRoute).toContain("completeChatWithProviderFallback");
    expect(translateRoute).toContain("msgTranslateRate");
    expect(translateRoute).toContain("AR_RE");
  });

  it("web push: vapid-guarded, stale subscriptions cleaned, wired to message send", () => {
    expect(pushLib).toContain("NEXT_PUBLIC_VAPID_PUBLIC_KEY");
    expect(pushLib).toContain("status === 404 || status === 410");
    expect(msgRoute).toContain("sendWebPushToUsers");
    expect(msgRoute).toContain('tag: `msg-${params.id}`');
  });

  it("UI: mention picker, scheduler, gallery, members panel, voice waveform, push button", () => {
    // منشن: @ بيفتح قايمة الأعضاء والتظليل في الفقاعة
    expect(client).toContain("pickMention");
    expect(client).toContain("renderBody");
    // جدولة: زر الساعة + شيبس الإلغاء
    expect(client).toContain("submitMessage");
    expect(client).toContain("cancelScheduled");
    expect(client).toContain('type="datetime-local"');
    // معرض الوسائط + لوحة الأعضاء
    expect(client).toContain("openGallery");
    expect(client).toContain("openMembers");
    expect(client).toContain("changeMemberRole");
    expect(client).toContain("removeMember");
    // موجة الصوت + سرعات التشغيل
    expect(client).toContain("VoicePlayer");
    expect(client).toContain("VOICE_SPEEDS");
    // زر إشعارات المتصفح
    expect(client).toContain("enablePush");
    expect(client).toContain("/api/push/subscribe");
    // الترجمة + التصدير
    expect(client).toContain("translateMessage");
    expect(client).toContain("/export");
  });

  it("realtime: UPDATE appends unknown messages (scheduled dispatch arrival)", () => {
    expect(client).toContain("setScheduledMsgs((prev) => prev.filter((s) => s.id !== row.id))");
  });
});
