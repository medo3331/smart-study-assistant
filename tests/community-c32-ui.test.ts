import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ---------------------------------------------------------------------------
// عقد C32 — تطوير صفحة المجتمع: هيدر احترافي + FAB + مشاركة + لايت بوكس
// ---------------------------------------------------------------------------

const statsRoute = read("app/api/community/stats/route.ts");
const page = read("app/community/page.tsx");
const composer = read("components/community/CommunityComposer.tsx");
const postCard = read("components/community/PostCard.tsx");

describe("C32 — community page upgrade", () => {
  it("stats: live counts (active today / members / posts today), fail-open to zeros", () => {
    expect(statsRoute).toContain("active_today");
    expect(statsRoute).toContain("last_active_at");
    expect(statsRoute).toContain("Africa/Cairo");
    expect(statsRoute).toContain("is(\"deleted_at\", null)");
    // فشل → أصفار مش خطأ
    expect(statsRoute).toContain("success: true, active_today: 0");
  });

  it("page: gradient hero header + sticky tabs + FAB that opens the composer", () => {
    expect(page).toContain("bg-gradient-to-l from-violet-600 via-indigo-600");
    expect(page).toContain("/api/community/stats");
    expect(page).toContain("sticky top-0 z-20");
    expect(page).toContain('aria-label="إضافة منشور جديد"');
    expect(page).toContain("composerSignal");
    expect(page).toContain('id="community-composer"');
    // FAB يفعّل الكومبوزر + يودّي له
    expect(page).toContain("scrollIntoView");
  });

  it("composer: opens from external FAB signal", () => {
    expect(composer).toContain("openSignal");
    expect(composer).toContain('setOpen(true)');
  });

  it("post card: share (copy link) + image lightbox + double-click like burst", () => {
    expect(postCard).toContain("sharePost");
    expect(postCard).toContain("clipboard.writeText");
    expect(postCard).toContain("?post=");
    expect(postCard).toContain("lightbox");
    expect(postCard).toContain("imageDoubleClick");
  });
});
