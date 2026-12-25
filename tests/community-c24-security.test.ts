import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C24 — عقوبات تدريجية + تنبيهات أمنية للأدمن + مساعد أمني دردشة + حظر IP
// ---------------------------------------------------------------------------

const migration = read("db/130-security-ips.sql");
const ipLib = read("lib/security/ip.ts");
const enforcement = read("lib/community/content-enforcement.ts");
const messageRoute = read("app/api/conversations/[id]/message/route.ts");
const moderationRoute = read("app/api/admin/community/moderation/route.ts");
const securityChat = read("app/api/admin/community/security-chat/route.ts");
const moderationClient = read("app/admin/community/moderation/ModerationClient.tsx");

describe("C24 — progressive discipline + security assistant + IP bans", () => {
  it("migration: user_known_ips + banned_ips with RLS", () => {
    expect(migration).toContain("create table if not exists public.user_known_ips");
    expect(migration).toContain("create table if not exists public.banned_ips");
    expect(migration).toContain("enable row level security");
  });

  it("ip lib: track, check, ban, list — service client only", () => {
    expect(ipLib).toContain("export function getClientIp");
    expect(ipLib).toContain("export async function trackUserIp");
    expect(ipLib).toContain("export async function isIpBanned");
    expect(ipLib).toContain("export async function banUserIps");
    expect(ipLib).toContain("export async function getUserIps");
    expect(ipLib).toContain("SupabaseClient");
  });

  it("progressive discipline: 2 warnings then restriction from the 3rd violation", () => {
    expect(enforcement).toContain("عقوبات تدريجية");
    expect(enforcement).toContain("priorViolations >= 3");
  });

  it("message route: banned device (IP) refused + IPs tracked from sends", () => {
    expect(messageRoute).toContain("isIpBanned");
    expect(messageRoute).toContain("trackUserIp");
    expect(messageRoute).toContain("الجهاز ده محظور");
  });

  it("moderation route: suspend / banIp issues IP ban and reports count", () => {
    expect(moderationRoute).toContain("banUserIps");
    expect(moderationRoute).toContain("banned_ips");
  });

  it("security assistant: moderate guard, real data context, Arabic reply, audit-logged", () => {
    expect(securityChat).toContain('actorHasPermission(actor, "community.moderate")');
    expect(securityChat).toContain("ai_content_blocked");
    expect(securityChat).toContain("getUserIps");
    expect(securityChat).toContain("completeChatWithProviderFallback");
    expect(securityChat).toContain("المساعد الأمني لمنصة Magicly");
    expect(securityChat).toContain("security_chat_used");
  });

  it("moderation UI: security assistant tab + progressive chat + IP-ban checkbox", () => {
    expect(moderationClient).toContain('"security"');
    expect(moderationClient).toContain("المساعد الأمني");
    expect(moderationClient).toContain("/api/admin/community/security-chat");
    expect(moderationClient).toContain("banIpDevice");
    expect(moderationClient).toContain("حظر أجهزته (IP)");
    expect(moderationClient).toContain("banIp:");
  });
});
