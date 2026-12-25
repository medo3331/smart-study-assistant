// ===========================================================================
// MAGICLY — Community C33: تفاعلات الإيموجي + أفضل إجابة (عقود الملفات)
// ===========================================================================
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("C33 — قاعدة البيانات", () => {
  it("مايجريشن التفاعلات موجود بالجدول والـRLS", () => {
    const sql = read("db/134-post-reactions.sql");
    expect(sql).toContain("create table if not exists public.community_post_reactions");
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("reactions_insert_own");
    expect(sql).toContain("user_id = auth.uid()");
    expect(sql).toContain("'👍','🔥','💡','😂','🎯'");
  });

  it("مايجريشن أفضل إجابة بالعمود والRPC وصاحب السؤال فقط", () => {
    const sql = read("db/135-best-answer.sql");
    expect(sql).toContain("add column if not exists is_best_answer boolean not null default false");
    expect(sql).toContain("create or replace function public.set_best_answer");
    expect(sql).toContain("v_author <> v_me");
    expect(sql).toContain("drop function if exists public.get_post_comments");
    expect(sql).toContain("c.is_best_answer");
  });
});

describe("C33 — مسارات الـAPI", () => {
  it("مسار التفاعلات الفردي: GET + POST toggle + إشعار صاحب المنشور", () => {
    const p = "app/api/community/posts/[id]/reactions/route.ts";
    expect(existsSync(p)).toBe(true);
    const src = read(p);
    expect(src).toContain("export async function GET");
    expect(src).toContain("export async function POST");
    expect(src).toContain("community_post_reactions");
    expect(src).toContain("socialNotify");
    expect(src).toContain('REACTIONS = ["👍", "🔥", "💡", "😂", "🎯"]');
  });

  it("مسار دفعة التفاعلات للفيد بيرجع perPost", () => {
    const p = "app/api/community/reactions/route.ts";
    expect(existsSync(p)).toBe(true);
    const src = read(p);
    expect(src).toContain(".in(\"post_id\", postIds)");
    expect(src).toContain("perPost");
    expect(src).toContain("slice(0, 50)");
  });

  it("مسار أفضل إجابة بيستخدم set_best_answer وبيبعت إشعار لصاحب الإجابة", () => {
    const p = "app/api/community/posts/[id]/comments/[commentId]/best-answer/route.ts";
    expect(existsSync(p)).toBe(true);
    const src = read(p);
    expect(src).toContain('rpc("set_best_answer"');
    expect(src).toContain("socialNotify");
    expect(src).toContain("isBestAnswer");
  });
});

describe("C33 — الواجهة", () => {
  it("PostCard فيه منتقي التفاعلات وعدّاداتها ومنطق أفضل إجابة", () => {
    const src = read("components/community/PostCard.tsx");
    expect(src).toContain("SmilePlus");
    expect(src).toContain("BadgeCheck");
    expect(src).toContain("toggleReaction");
    expect(src).toContain("canMarkBest");
    expect(src).toContain("markBest");
    expect(src).toContain("أفضل إجابة");
    expect(src).toContain("علّمها كأفضل إجابة");
    expect(src).toContain("is_best_answer");
  });

  it("صفحة المجتمع بتجيب تفاعلات الفيد بدفعة وتمررها للكرت", () => {
    const src = read("app/community/page.tsx");
    expect(src).toContain("reactionsMap");
    expect(src).toContain("/api/community/reactions");
    expect(src).toContain("reactions={reactionsMap[p.post_id] ?? null}");
  });

  it("الأنواع فيها is_best_answer و PostReactionsSummary", () => {
    const src = read("lib/community/types.ts");
    expect(src).toContain("is_best_answer: boolean");
    expect(src).toContain("PostReactionsSummary");
  });
});
