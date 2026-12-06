import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C26 — المساعد الأمني المنفّذ: عقوبات بأمر الأدمن بتأكيد، وسلاح محدود
// ---------------------------------------------------------------------------

const actionRoute = read("app/api/admin/community/security-action/route.ts");
const chatRoute = read("app/api/admin/community/security-chat/route.ts");
const client = read("app/admin/community/moderation/ModerationClient.tsx");

describe("C26 — security assistant actions (confirmed, limited)", () => {
  it("action route: moderate guard + resolves userRef + RPC + audit", () => {
    expect(actionRoute).toContain('actorHasPermission(actor, "community.moderate")');
    expect(actionRoute).toContain("resolveUserRef");
    expect(actionRoute).toContain('from("profiles")');
    expect(actionRoute).toContain('from("social_profiles")');
    expect(actionRoute).toContain('"mod_issue_action"');
    expect(actionRoute).toContain("banUserIps");
    expect(actionRoute).toContain("security_assistant_action");
  });

  it("weapon limits: no code edits, no permission changes, no admin deletion", () => {
    expect(actionRoute).toContain("مفيش تعديل كود، مفيش رفع/تنزيل صلاحيات");
    expect(chatRoute).toContain("أنت مش بتعدل كود، مش بتعدل صلاحيات أو أدوار");
    expect(chatRoute).toContain("MAGICLY_ACTION");
  });

  it("UI: parses action blocks, strips from text, confirm-then-execute", () => {
    expect(client).toContain("parseSecAction");
    expect(client).toContain("MAGICLY_ACTION");
    expect(client).toContain("تأكيد التنفيذ");
    expect(client).toContain("/api/admin/community/security-action");
    expect(client).toContain("executeSecAction");
  });
});
