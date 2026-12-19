import type { SupabaseClient } from "@supabase/supabase-js";
import { aiRouter, AiRouteError } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import {
  buildNotebookContext,
  chunkNotebookSources,
  estimateNotebookOperation,
  type NotebookAction,
  type NotebookSource,
} from "./notebook-core";

export type NotebookLoadResult =
  | { ok: true; sources: NotebookSource[] }
  | { ok: false; status: number; code: string; message: string };

function normalizeSourceIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((id): id is string => typeof id === "string")
    .map((id) => id.trim().replace(/^file:/, ""))
    .filter((id) => id.length > 0 && id.length <= 64))];
}

/** تحميل المصادر من السيرفر دائمًا، مع فلتر ملكية صريح. */
export async function loadNotebookSources(
  supabase: SupabaseClient,
  userId: string,
  rawSourceIds: unknown,
): Promise<NotebookLoadResult> {
  const sourceIds = normalizeSourceIds(rawSourceIds);
  if (sourceIds.length === 0) {
    return { ok: false, status: 400, code: "NO_SOURCES", message: "حدّد مصدرًا واحدًا على الأقل.", };
  }
  if (sourceIds.length > 30) {
    return { ok: false, status: 400, code: "TOO_MANY_SOURCES", message: "الحد الأقصى 30 مصدرًا في العملية الواحدة. حدّد دفترًا أو مصادر أقل.", };
  }
  const { data, error } = await supabase
    .from("materials")
    .select("id, title, content, summary")
    .eq("user_id", userId)
    .in("id", sourceIds);
  if (error) {
    return { ok: false, status: 502, code: "SOURCE_LOAD_FAILED", message: "تعذّر تحميل مصادر الدفتر.", };
  }
  const rows = new Map(
    (data ?? []).map((row) => [
      row.id,
      row as { id: string; title: string | null; content: string | null; summary: string | null },
    ]),
  );
  const sources: NotebookSource[] = [];
  for (const id of sourceIds) {
    const row = rows.get(id);
    if (!row) {
      return { ok: false, status: 404, code: "SOURCE_NOT_FOUND", message: "واحد أو أكثر من المصادر غير موجود.", };
    }
    const content = (row.content?.trim() || row.summary?.trim() || "").replace(/\x00/g, "");
    if (!content) {
      return { ok: false, status: 422, code: "EMPTY_SOURCE", message: `الملف «${row.title ?? "مصدر"}» مفيهوش نص قابل للشرح.`, };
    }
    sources.push({ id: row.id, title: (row.title ?? "مصدر").trim() || "مصدر", content });
  }
  return { ok: true, sources };
}

function actionCost(action: NotebookAction): number {
  return estimateNotebookOperation(action, []).aiCredits;
}

function textInstruction(action: NotebookAction, question = "", customPrompt = ""): string {
  const instructions: Record<string, string> = {
    summary: "لخّص المصادر في نقاط عربية مرتبة: الفكرة الأساسية لكل مصدر، أهم النقاط، والروابط بينها. من غير حشو.",
    flashcards: "حوّل المصادر لكروت مراجعة: سؤال وإجابة قصيرة. 10 كروت على الأقل بصيغة السؤال؟ ثم الإجابة.",
    quiz: "اعمل امتحانًا قصيرًا من المصادر: 5 أسئلة اختيار من متعدد مع الإجابة الصحيحة وشرح بسيط.",
    board: "اكتب شرحًا منظمًا للسبورة: عناوين فرعية قصيرة ونقاط واضحة بالعربية، مباشرة بدون مقدمات.",
    prompt: "اقترح جملة تعليمات قصيرة لتخصيص بودكاست أو فيديو من المصادر. رد بالجملة المقترحة فقط.",
    extract: "استخرج الحقائق والمصطلحات والأرقام والخطوات المهمة بدقة من المصادر، من غير إضافة معلومات خارجية.",
    analyze: "حلّل المصادر: الأفكار الرئيسية، العلاقات، نقاط الغموض، والاستنتاجات المدعومة بالنص فقط.",
    question: "أجب عن سؤال الطالب من المصادر المرفقة فقط. لو الإجابة مش موجودة قل ذلك بوضوح.",
  };
  return `${instructions[action] ?? instructions.board}${question ? `\nسؤال الطالب: ${question}` : ""}${customPrompt ? `\nتعليمات إضافية: ${customPrompt.slice(0, 500)}` : ""}\nأجب من المحتوى المرفق فقط.`;
}

export async function runNotebookTextTool(input: {
  req: Request;
  supabase: SupabaseClient;
  userId: string;
  action: Exclude<NotebookAction, "ask" | "podcast">;
  sources: NotebookSource[];
  question?: string;
  customPrompt?: string;
}) {
  const { req, supabase, userId, action, sources, question, customPrompt } = input;
  const context = buildNotebookContext(sources);
  if (!context.text.trim()) throw new Error("NOTEBOOK_CONTEXT_EMPTY");
  const estimate = estimateNotebookOperation(action, sources);
  const usage = resolveUsageRequestContext(req, userId);
  const guard = await guardAiAccessAndReserve(supabase, userId, "chat", { cost: actionCost(action) });
  if (!guard.ok) return { ok: false as const, response: guard.response };
  try {
    const completion = await aiRouter.completeChat("chat", {
      messages: [
        { role: "system", content: textInstruction(action, question, customPrompt) },
        { role: "user", content: `--- مصادر الدفتر المملوكة ---\n${context.text}\n--- نهاية المصادر ---` },
      ],
      temperature: action === "quiz" || action === "flashcards" ? 0.5 : 0.3,
      usage,
    });
    await recordAiOperation(supabase, {
      userId,
      provider: completion.provider,
      model: completion.model,
      taskType: "chat",
      status: "completed",
      usage: completion.usage,
      contentLength: completion.content.length,
    });
    return {
      ok: true as const,
      text: completion.content,
      model: completion.model,
      provider: completion.provider,
      cost: estimate.aiCredits,
      truncated: context.truncated,
      truncatedTitles: context.truncatedTitles,
    };
  } catch (error) {
    await refundAiCreditIfNeeded(supabase, userId, guard.refId);
    throw error;
  }
}

/** شات الدفتر: طلب واحد للمصادر الصغيرة، وشرائح عادلة للمصادر الكبيرة. */
export async function runNotebookAsk(input: {
  req: Request;
  supabase: SupabaseClient;
  userId: string;
  question: string;
  sources: NotebookSource[];
}) {
  const { req, supabase, userId, question, sources } = input;
  const usage = resolveUsageRequestContext(req, userId);
  const estimate = estimateNotebookOperation("ask", sources);
  const guard = await guardAiAccessAndReserve(supabase, userId, "chat", { cost: estimate.aiCredits });
  if (!guard.ok) return { ok: false as const, response: guard.response };
  try {
    let answer = "";
    let chunks = 1;
    let truncatedSources = 0;
    let totalChars = 0;
    let lastCompletion: Awaited<ReturnType<typeof aiRouter.completeChat>> | null = null;

    if (estimate.sourceChars <= 12_000) {
      const context = buildNotebookContext(sources, Math.max(1, estimate.sourceChars));
      const completion = await aiRouter.completeChat("chat", {
        messages: [
          {
            role: "system",
            content: "أنت مساعد ماجيكلي جوه دفتر NotebookLM. أجب على سؤال الطالب من المصادر المرفقة فقط، من غير معلومات خارجية، واذكر اسم المصدر في الآخر.",
          },
          { role: "user", content: `سؤال الطالب: ${question}\n\n--- مصادر الدفتر ---\n${context.text}\n--- نهاية المصادر ---` },
        ],
        temperature: 0.3,
        usage,
      });
      answer = completion.content;
      lastCompletion = completion;
      truncatedSources = context.truncated ? context.truncatedTitles.length : 0;
      totalChars = estimate.sourceChars;
    } else {
      const chunked = chunkNotebookSources(sources);
      chunks = chunked.chunks.length;
      truncatedSources = chunked.truncatedSources;
      totalChars = chunked.totalChars;
      const answers: Array<{ title: string; index: number; answer: string }> = [];
      for (const chunk of chunked.chunks) {
        const completion = await aiRouter.completeChat("chat", {
          messages: [
            {
              role: "system",
              content: `أنت مساعد ماجيكلي جوه دفتر NotebookLM. أجب من الشريحة «${chunk.title}» فقط. لو الشريحة مش كافية قل ذلك بوضوح من غير تخمين.`,
            },
            { role: "user", content: `سؤال الطالب: ${question}\n\n--- شريحة ${chunk.index} من «${chunk.title}» ---\n${chunk.text}\n--- نهاية الشريحة ---` },
          ],
          temperature: 0.3,
          usage,
        });
        lastCompletion = completion;
        answers.push({ title: chunk.title, index: chunk.index, answer: completion.content.slice(0, 4_000) });
      }
      if (answers.length === 1) {
        answer = answers[0].answer;
      } else {
        const combined = answers
          .map((item) => `### ${item.title} (شريحة ${item.index})\n${item.answer.slice(0, 1_500)}`)
          .join("\n\n")
          .slice(0, 12_000);
        const finalCompletion = await aiRouter.completeChat("chat", {
          messages: [
            {
              role: "system",
              content: "اجمع إجابات الشرائح في إجابة موحدة واضحة بالعربية، اشيل التكرار واذكر أسماء الملفات من غير معلومات خارجية.",
            },
            { role: "user", content: `سؤال الطالب: ${question}\n\n--- إجابات الشرائح ---\n${combined}` },
          ],
          temperature: 0.3,
          usage,
        });
        lastCompletion = finalCompletion;
        answer = finalCompletion.content;
      }
    }

    if (lastCompletion) {
      await recordAiOperation(supabase, {
        userId,
        provider: lastCompletion.provider,
        model: lastCompletion.model,
        taskType: "chat",
        status: "completed",
        usage: lastCompletion.usage,
        contentLength: answer.length,
      });
    }
    return {
      ok: true as const,
      answer,
      model: lastCompletion?.model ?? null,
      provider: lastCompletion?.provider ?? null,
      chunks,
      truncatedSources,
      totalChars,
      cost: estimate.aiCredits,
    };
  } catch (error) {
    await refundAiCreditIfNeeded(supabase, userId, guard.refId);
    throw error;
  }
}

export function isNotebookAiError(error: unknown): error is AiProviderError | AiRouteError {
  return error instanceof AiProviderError || error instanceof AiRouteError;
}
