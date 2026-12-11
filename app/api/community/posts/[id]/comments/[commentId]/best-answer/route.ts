// ===========================================================================
// MAGICLY — Community C33: Best answer API
// POST /api/community/posts/[id]/comments/[commentId]/best-answer
// تعليم/إلغاء أفضل إجابة — صاحب السؤال فقط (RPC set_best_answer)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, socialNotify } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string; commentId: string }> },
) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { id, commentId } = await params;
    if (!UUID_RE.test(id) || !UUID_RE.test(commentId)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const { data, error } = await auth.client.rpc("set_best_answer", { p_comment_id: commentId });
    if (error) {
      console.error("[community/best-answer] RPC error:", error);
      return NextResponse.json({ success: false, error: "Failed to set best answer." }, { status: 500 });
    }
    const result = data as { ok: boolean; code?: string; is_best_answer?: boolean };
    if (!result.ok) {
      return NextResponse.json({ success: false, code: result.code, error: "Rejected." }, { status: 409 });
    }

    if (result.is_best_answer) {
      const { data: cRow } = await auth.client
        .from("community_comments")
        .select("author_id")
        .eq("id", commentId)
        .maybeSingle();
      const authorId = (cRow as { author_id?: string } | null)?.author_id;
      if (authorId && authorId !== auth.user.id) {
        void socialNotify(
          auth.client,
          authorId,
          "✅ إجابتك اختيرت أفضل إجابة",
          "صاحب السؤال علّم إجابتك كأفضل إجابة على مجتمع Magicly.",
          "/community",
        );
      }
    }

    return NextResponse.json({ success: true, isBestAnswer: result.is_best_answer });
  } catch (e) {
    console.error("[community/best-answer] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
