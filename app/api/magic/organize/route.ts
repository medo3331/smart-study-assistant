/**
 * /api/magic/organize — ماجيك يرتب دماغك
 *
 *   POST { text }
 *     → { tasks: [{ title, dueDate?, priority }] } — مقترحات، مش منفّذة.
 *
 * الطالب بكتب كل حاجة على دماغه (بالعربي العامية، سطور متلخبطة، مواعيد نسبية
 * «بكرة»، «الخميس الجاي»…) وماجيك بيستخرج منها مهام منظمة. الحفظ بيحصل بس
 * لما الطالب يختار ويضيف بنفسه — نفس مبدأ plan-draft: المقترح مش منفّذ.
 */
import { NextResponse } from "next/server";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { extractJson } from "@/lib/ai/structured";
import { recordAiOperation } from "@/lib/ai/operations";
import { checkRateLimit, clampText, requireUser } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { todayISO } from "@/lib/exam-plans";

const ORGANIZE_SCHEMA = `{
  "tasks": [{ "title": "الهدف بصيغة قصيرة واضحة بالعربي", "dueDate": "YYYY-MM-DD أو null لو مالوش موعد", "priority": 1 أو 2 (2 = مهم/مستعجل) }]
}`;

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`magic-organize:${user.id}`, 6, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const text = clampText(body?.text, 4000).trim();
    if (text.length < 3) {
      return NextResponse.json(
        { error: { message: "اكتب حاجة الأول — مهامك، مواعيدك، اللي في دماغك." } },
        { status: 400 }
      );
    }

    const candidates = routeCandidates("content");
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };
    const accessible = await filterAccessibleModels(candidates, hasEnt);
    if (accessible.length === 0 && candidates.length > 0) {
      return NextResponse.json(
        { error: { message: "هذه المهمة تتطلب صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
        { status: 403 }
      );
    }
    const guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b");
    if (!guard.ok) return guard.response;

    let tasks: Array<{ title: string; dueDate: string | null; priority: 1 | 2 }>;
    try {
      const today = todayISO();
      const completion = await aiRouter.completeChat("content", {
        messages: [
          {
            role: "system",
            content:
              "أنت منظم مهام ذكي. الطالب بيكتب كلامه الحر (ممكن عامية، سطور متلخبطة، حاجات مخلوطة) وإنت تستخرج منها مهام قابلة للتنفيذ. أرجع JSON صالح فقط بدون أي نص خارج الـ JSON وبدون code blocks.",
          },
          {
            role: "user",
            content: [
              `تاريخ اليوم: ${today} — حوّل أي موعد نسبي («بكرة»، «الخميس الجاي»، «آخر الأسبوع») لتاريخ حقيقي YYYY-MM-DD. التواريخ في الماضي لا يُقبل أن تكون موعدًا لهدف جديد.`,
              `الكلام اللي كتبه الطالب:`,
              text,
              "استخرج كل مهمة أو التزام أو موعد واضح. متخترعش مهام مش مكتوبة. العناوين قصيرة وفعلية. الشكل المطلوب (JSON):",
              ORGANIZE_SCHEMA,
            ]
              .filter(Boolean)
              .join("\n"),
          },
        ],
        temperature: 0.2,
      });

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "content",
        status: "completed",
        usage: completion.usage,
        contentLength: completion.content.length,
      });

      const parsed = extractJson(completion.content) as { tasks?: unknown } | null;
      const raw = Array.isArray(parsed?.tasks) ? parsed!.tasks : [];
      tasks = raw
        .map((t) => {
          const task = (t ?? {}) as Record<string, unknown>;
          const title = typeof task.title === "string" ? task.title.trim().slice(0, 200) : "";
          const due =
            typeof task.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)
              ? task.dueDate >= today
                ? task.dueDate
                : null // موعد في الماضي = هدف من غير تاريخ
              : null;
          const priority: 1 | 2 = Number(task.priority) === 2 ? 2 : 1;
          return { title, dueDate: due, priority };
        })
        .filter((t) => t.title.length >= 2)
        .slice(0, 10);
    } catch (e) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      throw e;
    }

    return NextResponse.json({ ok: true, tasks });
  } catch (error) {
    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { error: { message: error.status === 429 ? "مزوّد الـ AI مشغول حاليًا. حاول تاني بعد شوية." : "تعذّر ترتيب المهام حاليًا." } },
        { status: error.status === 429 ? 429 : 502 }
      );
    }
    console.error("magic-organize error:", error);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع أثناء الترتيب." } }, { status: 500 });
  }
}
