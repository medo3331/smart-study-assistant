/**
 * MAGICLY — Community C38: Study Room Chat API
 * ---------------------------------------------------------------------------
 * GET  /api/community/messages?roomId=... — استرجاع رسائل الغرفة (مع paging)
 * POST /api/community/messages — إرسال رسالة جديدة في الغرفة
 * DELETE /api/community/messages — مسح الرسائل القديمة (إدارة المضيف)
 *---------------------------------------------------------------------------
 */
import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";
import { scanCommunityText } from "@/lib/community/moderation";

export const dynamic = "force-dynamic";

type MessageRow = {
  message_id: string;
  body: string;
  created_at: string;
  author_id: string;
  author_name: string | null;
  author_avatar: string | null;
  media_kind: "image" | "audio" | "file" | null;
  media_url: string | null;
  media_name: string | null;
  media_size: number | null;
  media_duration: number | null;
};

/** جلب رسائل الغرفة مع paging */
export async function GET(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const roomId = searchParams.get("roomId");
    const limit = Number(searchParams.get("limit") ?? 50);
    const offset = Number(searchParams.get("offset") ?? 0);

    if (!roomId) {
      return NextResponse.json({ success: false, error: "roomId required." }, { status: 400 });
    }

    const { data, error } = await auth.client
      .from("study_room_messages")
      .select("*")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    return NextResponse.json({ success: true, messages: data ?? [] });
  } catch (e) {
    console.error("[community/messages] GET", e);
    return NextResponse.json({ success: false, error: "تعذّر تحميل الرسائل." }, { status: 500 });
  }
}

/** إرسال رسالة جديدة */
export async function POST(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const body = await req.json();
    const { roomId, body: messageBody, media } = body;

    if (!roomId || !messageBody) {
      return NextResponse.json({ success: false, error: "roomId and message required." }, { status: 400 });
    }

    // فحص المحتوى
    const scanResult = await scanCommunityText(messageBody);
    if (!scanResult.scanned) {
      return NextResponse.json({ success: false, error: scanResult.violation ?? "Content blocked." }, { status: 400 });
    }

    const messageId = crypto.randomUUID();
    const now = new Date().toISOString();

    const { error } = await auth.client
      .from("study_room_messages")
      .insert({
        message_id: messageId,
        room_id: roomId,
        body: messageBody,
        created_at: now,
        author_id: auth.user.id,
        author_name: auth.user?.user_metadata?.display_name || null,
        author_avatar: auth.user?.user_metadata?.avatar_url || null,
        media_kind: media?.kind || null,
        media_url: media?.url || null,
        media_name: media?.name || null,
        media_size: media?.size || null,
        media_duration: media?.duration || null,
      });

    if (error) throw error;

    return NextResponse.json({ success: true, messageId });
  } catch (e) {
    console.error("[community/messages] POST", e);
    return NextResponse.json({ success: false, error: "تعذّر إرسال الرسالة." }, { status: 500 });
  }
}

/** مسح الرسائل القديمة (إدارة المضيف فقط) */
export async function DELETE(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const roomId = searchParams.get("roomId");
    const olderThan = searchParams.get("olderThan"); // date string

    if (!roomId) {
      return NextResponse.json({ success: false, error: "roomId required." }, { status: 400 });
    }

    const query = auth.client.from("study_room_messages").delete().eq("room_id", roomId);

    if (olderThan) {
      query.gt("created_at", olderThan);
    }

    const { error } = await query;

    if (error) throw error;

    return NextResponse.json({ success: true, deleted: true });
  } catch (e) {
    console.error("[community/messages] DELETE", e);
    return NextResponse.json({ success: false, error: "تعذّر حذف الرسائل." }, { status: 500 });
  }
}
