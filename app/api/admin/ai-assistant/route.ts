// app/api/admin/ai-assistant/route.ts
//
// 🤖 مساعد الأدمن الذكي — لأي أدمن (users.read).
//
// POST { message, history? } → { success, reply, proposals?, students?, intent? }
//
// الأمان:
//   - الهوية من الجلسة + صلاحية users.read.
//   - Rate limit لكل أدمن.
//   - كل سؤال بيتسجل في admin_audit_log (PASS/FAIL).
//   - الموديل مش بيلمس الداتابيز: توجيه → أداة قراءة ثابتة → صياغة.
//   - مفيش أي أداة كتابة هنا — الاقتراحات بتتنفذ من واجهة المساعد بزر الأدمن
//     عبر server actions موجودة بحرسها وتسجيلها (approve/reject/reply).

import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { requireAdminActor } from "@/lib/admin/action-guard";
import { checkRateLimit } from "@/lib/api-guard";
import {
  routeAssistant,
  executeAssistantIntent,
  composeAssistantAnswer,
  type AssistantRouterResult,
  type AssistantToolResult,
} from "@/lib/admin/assistant";

export const dynamic = "force-dynamic";

const AI_TIMEOUT_MS = 25_000;
const MAX_HISTORY = 10;

type HistoryItem = { role: "user" | "assistant"; content: string };

function withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(label)), AI_TIMEOUT_MS)
    ),
  ]);
}

async function chat(
  system: string,
  user: string,
  maxTokens: number,
  history: HistoryItem[] = []
): Promise<{ content: string; provider: string }> {
  const { completeChatWithProviderFallback } = await import("@/lib/ai/routing");
  const res = await completeChatWithProviderFallback({
    messages: [
      { role: "system", content: system },
      ...history,
      { role: "user", content: user },
    ],
    temperature: 0.2,
    maxTokens,
  });
  return { content: res.content ?? "", provider: res.provider ?? "unknown" };
}

export async function POST(req: Request) {
  let actor: { userId: string; userEmail: string | null } | null = null;
  try {
    const guarded = await requireAdminActor("users.read");
    actor = { userId: guarded.actor.userId!, userEmail: guarded.actor.userEmail };
  } catch {
    return NextResponse.json({ success: false, error: "غير مصرح — المساعد لفريق الإدارة فقط." }, { status: 403 });
  }

  let message = "";
  try {
    const body = (await req.json().catch(() => null)) as
      | { message?: unknown; history?: unknown }
      | null;
    message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > 1000) {
      return NextResponse.json({ success: false, error: "اكتب سؤالك (حتى 1000 حرف)." }, { status: 400 });
    }

    const rl = await checkRateLimit(`adminai:${actor.userId}`, 30, 10 * 60 * 1000);
    if (rl) return rl;

    const history: HistoryItem[] = (Array.isArray(body?.history) ? body.history : [])
      .filter((h): h is HistoryItem =>
        !!h && typeof h === "object" &&
        ((h as HistoryItem).role === "user" || (h as HistoryItem).role === "assistant") &&
        typeof (h as HistoryItem).content === "string")
      .slice(-MAX_HISTORY)
      .map((h) => ({ role: h.role, content: h.content.slice(0, 1000) }));

    // مرحلة ١ + ٢: توجيه ثم أداة قراءة ثابتة
    let routed: AssistantRouterResult;
    let tool: AssistantToolResult;
    try {
      routed = await withTimeout(routeAssistant(message, chat), "admin_ai_router_timeout");
      tool = await withTimeout(executeAssistantIntent(routed.intent, routed.query), "admin_ai_tool_timeout");
    } catch (e) {
      const msg = e instanceof Error && e.message.includes("timeout")
        ? "المساعد بطّأ — حاول تاني."
        : "تعذر تجهيز البيانات للسؤال ده — جرب صيغة تانية.";
      await recordAuditLog({
        actor: actor.userId, actor_email: actor.userEmail,
        action: "admin.ai_assistant", resource_type: "admin_ai", resource_id: actor.userId,
        details: { message: message.slice(0, 200), error: msg }, result: "FAIL",
      });
      return NextResponse.json({ success: false, error: msg }, { status: 504 });
    }

    // مرحلة ٣: صياغة الجواب (+ نص الرد المقترح لو draft_reply)
    const composed = await withTimeout(composeAssistantAnswer(message, tool, chat, history), "admin_ai_answer_timeout");

    // تعبئة نص الرد المقترح في الاقتراح (من الموديل — نص مقترح بيعدّله الأدمن)
    const proposals = tool.proposals.map((p) =>
      p.kind === "reply_request" && composed.draftReply ? { ...p, message: composed.draftReply } : p
    );

    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail,
      action: "admin.ai_assistant", resource_type: "admin_ai", resource_id: actor.userId,
      details: {
        message: message.slice(0, 200), intent: routed.intent,
        tool: tool.title, provider: composed.provider,
        proposals: proposals.map((p) => p.kind),
      },
      result: "PASS",
    });

    return NextResponse.json({
      success: true,
      reply: composed.answer,
      intent: routed.intent,
      toolTitle: tool.title,
      students: tool.students,
      proposals,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "خطأ غير متوقع";
    await recordAuditLog({
      actor: actor?.userId ?? null, actor_email: actor?.userEmail ?? null,
      action: "admin.ai_assistant", resource_type: "admin_ai", resource_id: actor?.userId ?? null,
      details: { message: message.slice(0, 200), error: msg }, result: "FAIL",
    });
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
