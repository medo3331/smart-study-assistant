import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C23 — إضافة أعضاء للجروب + حالات المراسلة + مراقبة المحادثات + مساعد المخاطر
// ---------------------------------------------------------------------------

const membersRoute = read("app/api/conversations/[id]/members/route.ts");
const chatMonitor = read("app/api/admin/community/chat-monitor/route.ts");
const riskReport = read("app/api/admin/community/risk-report/route.ts");
const moderation = read("app/admin/community/moderation/ModerationClient.tsx");
const client = read("components/messaging/InboxClient.tsx");
const storiesRoute = read("app/api/community/stories/route.ts");

describe("C23 — group members + stories + chat monitor + risk assistant", () => {
  it("add members: owner/admin only, validated profiles, dedup existing, notify added", () => {
    expect(membersRoute).toContain("المالك والمسؤولين بس اللي بيضيفوا أعضاء");
    // التحقق من وجود المستخدمين عبر service client
    expect(membersRoute).toContain('from("profiles").select("id").in("id", userIds)');
    // تجاهل من هو عضو بالفعل
    expect(membersRoute).toContain("الأعضاء دول جوه الجروب بالفعل");
    // إشعار المع-added
    expect(membersRoute).toContain("أضيفوك لجروب");
  });

  it("chat monitor: community.moderate guard, audit-logged, list + single conversation", () => {
    expect(chatMonitor).toContain('actorHasPermission(actor, "community.moderate")');
    // كل فتح محادثة للمراقبة بيتسجل
    expect(chatMonitor).toContain("chat_monitor_view");
    // قراءة رسايل محادثة واحدة + قايمة المحادثات
    expect(chatMonitor).toContain("conv_id");
    expect(chatMonitor).toContain("sender_name");
  });

  it("risk report: aggregates violations/reports/actions, AI verdict fail-open", () => {
    expect(riskReport).toContain("ai_content_blocked");
    expect(riskReport).toContain("content_reports");
    expect(riskReport).toContain("moderation_actions");
    expect(riskReport).toContain("completeChatWithProviderFallback");
    expect(riskReport).toContain("risk_score");
    expect(riskReport).toContain("risk_report_viewed");
  });

  it("moderation panel: chats + risk tabs wired", () => {
    expect(moderation).toContain("مراقبة المحادثات");
    expect(moderation).toContain("مساعد المخاطر");
    expect(moderation).toContain("/api/admin/community/chat-monitor");
    expect(moderation).toContain("/api/admin/community/risk-report");
    expect(moderation).toContain("openChat");
    expect(moderation).toContain("loadRisk");
  });

  it("inbox stories: whatsapp-style bar + viewer + publish via community stories", () => {
    expect(client).toContain("storyViewer");
    expect(client).toContain("publishStory");
    expect(client).toContain("/api/community/stories");
    // عارض الحالات بتنقّل RTL
    expect(client).toContain("الحالة السابقة");
    expect(client).toContain("الحالة التالية");
  });

  it("group add-members UI visible only for owner/admin inside members panel", () => {
    expect(client).toContain("addMembersToGroup");
    expect(client).toContain('x.role === "owner" || x.role === "admin"');
    expect(client).toContain("إضافة أعضاء للجروب");
  });

  it("stories API groups by user (mine + others) — reused for messaging bar", () => {
    expect(storiesRoute).toContain("active_community_stories");
    expect(storiesRoute).toContain("mine, others");
  });

  it("chat readability: bigger bubbles, always-faint hover tools, larger composer", () => {
    expect(client).toContain("text-[15px] leading-relaxed shadow-md");
    // أدوات الرسالة باينة خفيف من غير hover
    expect(client).toContain("opacity-40 transition group-hover:opacity-100");
    // أزرار الكتابة أكبر
    expect(client).toContain("h-12 w-12 shrink-0");
  });
});
