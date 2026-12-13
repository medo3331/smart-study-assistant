// app/api/owner/ai/route.ts
//
// 🤖 Magicly Admin AI — مساعد المالك (Owner-only).
//
// POST { message, history? } → { success, reply, students?, intent?, toolTitle? }
//
// الأمان (نفس قواعد security-chat):
//   - الهوية من الجلسة + صلاحية site.owner (المالك فقط).
//   - Rate limit لكل مالك.
//   - كل سؤال بيتسجل في admin_audit_log (PASS/FAIL).
//   - الموديل مش بيلمس الداتابيز: توجيه → أداة قراءة ثابتة → صياغة.
//     مفيش أي أداة كتابة — التنفيذ من واجهة /owner فقط بموافقة المالك.

import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { requireAdminActor } from "@/lib/admin/action-guard";
import { checkRateLimit } from "@/lib/api-guard";
import {
  routeQuestion,
  executeIntent,
  buildAnswerSystem,
  type AdminAiRouterResult,
  type AdminAiToolResult,
} from "@/lib/owner/ai";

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
    const guarded = await requireAdminActor("site.owner");
    actor = { userId: guarded.actor.userId!, userEmail: guarded.actor.userEmail };
  } catch {
    return NextResponse.json({ success: false, error: "غير مصرح — المساعد للمالك فقط." }, { status: 403 });
  }

  try {
    const body = (await req.json().catch(() => null)) as
      | { message?: unknown; history?: unknown }
      | null;
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > 1000) {
      return NextResponse.json({ success: false, error: "اكتب سؤالك (حتى 1000 حرف)." }, { status: 400 });
    }

    const rl = await checkRateLimit(`ownerai:${actor.userId}`, 20, 10 * 60 * 1000);
    if (rl) return rl;

    const history: HistoryItem[] = (Array.isArray(body?.history) ? body.history : [])
      .filter((h): h is HistoryItem =>
        !!h && typeof h === "object" &&
        ((h as HistoryItem).role === "user" || (h as HistoryItem).role === "assistant") &&
        typeof (h as HistoryItem).content === "string")
      .slice(-MAX_HISTORY)
      .map((h) => ({ role: h.role, content: h.content.slice(0, 1000) }));

    // مرحلة ١ + ٢: توجيه ثم أداة قراءة ثابتة
    let routed: AdminAiRouterResult;
    let tool: AdminAiToolResult;
    try {
      routed = await withTimeout(routeQuestion(message, chat), "owner_ai_router_timeout");
      tool = await withTimeout(executeIntent(routed.intent, routed.query, routed.days), "owner_ai_tool_timeout");
    } catch (e) {
      const msg = e instanceof Error && e.message.includes("timeout")
        ? "المساعد بطّأ — حاول تاني."
        : "تعذر تجهيز البيانات للسؤال ده — جرب صيغة تانية.";
      await recordAuditLog({
        actor: actor.userId, actor_email: actor.userEmail,
        action: "owner.ai_assistant", resource_type: "admin_ai",
        resource_id: null,
        details: { question: message.slice(0, 200), error: e instanceof Error ? e.message : String(e) },
        result: "FAIL",
      });
      return NextResponse.json({ success: false, error: msg }, { status: 502 });
    }

    // مرحلة ٣: صياغة الجواب من البيانات الحقيقية فقط (مع سياق المحادثة)
    const answerRes = await withTimeout(
      chat(buildAnswerSystem(tool, routed.intent), message, 1200, history),
      "owner_ai_answer_timeout"
    );
    const reply = answerRes.content.replace(/```(?:text|markdown)?/g, "").trim();
    if (!reply) {
      // فشل الصياغة — نرجّع البيانات الخام بدل ما نسكت: المالك شايف الحقيقة
      await recordAuditLog({
        actor: actor.userId, actor_email: actor.userEmail,
        action: "owner.ai_assistant", resource_type: "admin_ai",
        resource_id: null,
        details: { question: message.slice(0, 200), fallback: "raw_data" },
        result: "PASS",
      });
      return NextResponse.json({ success: true, reply: `${tool.title}\n\n${tool.dataText}`, students: tool.students, intent: routed.intent, toolTitle: tool.title });
    }

    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail,
      action: "owner.ai_assistant", resource_type: "admin_ai",
      resource_id: null,
      details: { question: message.slice(0, 200), intent: routed.intent, tool: tool.title, provider: answerRes.provider },
      result: "PASS",
    });

    return NextResponse.json({
      success: true,
      reply,
      students: tool.students,
      intent: routed.intent,
      toolTitle: tool.title,
    });
  } catch (e) {
    const msg = e instanceof Error && e.message.includes("timeout")
      ? "المساعد بطّأ — حاول تاني."
      : "المساعد مش متاح حاليًا — جرب تاني بعد شوية.";
    if (actor) {
      await recordAuditLog({
        actor: actor.userId, actor_email: actor.userEmail,
        action: "owner.ai_assistant", resource_type: "admin_ai",
        resource_id: null,
        details: { error: e instanceof Error ? e.message : String(e) },
        result: "FAIL",
      }).catch(() => {});
    }
    return NextResponse.json({ success: false, error: msg }, { status: 502 });
  }
}
