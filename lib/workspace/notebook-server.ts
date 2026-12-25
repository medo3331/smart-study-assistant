import type { SupabaseClient } from "@supabase/supabase-js";
import { aiRouter, AiRouteError } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import {
  buildNotebookContext,
  estimateNotebookOperation,
  extractUsedCitationIndices,
  NOTEBOOK_TOOL_CONTEXT_CHARS,
  type NotebookAction,
  type NotebookHistoryMessage,
  type NotebookSource,
} from "./notebook-core";
import { retrieveNotebookContext } from "./notebook-rag";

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
  // ربط كل material بالـ document_id المقابل (best-effort) لرفع دقة البحث والاستشهاد بأرقام الصفحات.
  const documentIdByMaterialId = new Map<string, string>();
  try {
    const { data: docs } = await supabase
      .from("documents")
      .select("id, material_id")
      .eq("user_id", userId)
      .in("material_id", sourceIds);
    for (const d of (docs ?? []) as Array<{ id?: string; material_id?: string | null }>) {
      if (d.id && d.material_id && !documentIdByMaterialId.has(d.material_id)) {
        documentIdByMaterialId.set(d.material_id, d.id);
      }
    }
  } catch {
    // fail-open — يظل الربط بالاسم متاحًا.
  }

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
    sources.push({
      id: row.id,
      title: (row.title ?? "مصدر").trim() || "مصدر",
      content,
      documentId: documentIdByMaterialId.get(row.id) ?? null,
    });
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
    study_guide:
      "اعمل «دليل مذاكرة» شامل ومنظم من المصادر بالعربية: (1) أهم المفاهيم والتعريفات، (2) أسئلة مقالية قصيرة مع إجابات نموذجية، (3) ملخص سريع للمراجعة قبل الامتحان.",
    faq:
      "استخرج من المصادر قائمة «أسئلة شائعة (FAQ)» من 6 إلى 10 أسئلة يطرحها الطالب فعلًا مع إجابات واضحة ومباشرة من النص فقط.",
    timeline:
      "نظّم الأحداث أو الخطوات أو المراحل الموجودة في المصادر في «تسلسل زمني/منطقي» واضح باستخدام نقاط مرقّمة بالتسلسل الصحيح من غير معلومات خارجية.",
    mindmap:
      "حوّل المصادر إلى خريطة ذهنية بصيغة Markdown منظّمة جدًا عشان تترسم أوتوماتيك: " +
      "اكتب من 4 إلى 8 أقسام فقط، كل قسم يبدأ بسطر `## <عنوان المحور القصير>`، وتحته 2 أو 3 نقاط تبدأ بـ `- **<مصطلح قصير>**` مع شرح موجز من سطر واحد. من غير مقدمات ولا خاتمة.",
    board:
      "اكتب شرحًا منظّمًا وجميلًا للسبورة التفاعلية بصيغة Markdown نظيفة: استخدم عناوين `##` للأقسام الرئيسية (من 3 إلى 6 أقسام)، " +
      "ونقاط `- **مصطلح أساسي:** شرح بسيط وواضح`، ومثال قصير لو موجود بالمصادر. مباشرة بدون مقدمات، ومن المحتوى المرفق فقط.",
    prompt: "اقترح جملة تعليمات قصيرة لتخصيص بودكاست أو فيديو من المصادر. رد بالجملة المقترحة فقط.",
    extract: "استخرج الحقائق والمصطلحات والأرقام والخطوات المهمة بدقة من المصادر، من غير إضافة معلومات خارجية.",
    analyze: "حلّل المصادر: الأفكار الرئيسية، العلاقات، نقاط الغموض، والاستنتاجات المدعومة بالنص فقط.",
    question: "أجب عن سؤال الطالب من المصادر المرفقة فقط. لو الإجابة مش موجودة قل ذلك بوضوح.",
  };
  return `${instructions[action] ?? instructions.board}${question ? `\nسؤال الطالب: ${question}` : ""}${customPrompt ? `\nتعليمات إضافية: ${customPrompt.slice(0, 500)}` : ""}\nأجب من المحتوى المرفق فقط.`;
}

const MAP_BATCH_CHARS = 10_000;
const MAP_MAX_BATCHES = 10;
const MAP_CONCURRENCY = 3;
const MAP_REDUCE_ACTIONS = new Set<NotebookAction>([
  "summary",
  "study_guide",
  "faq",
  "timeline",
  "board",
  "mindmap",
  "flashcards",
  "quiz",
  "extract",
  "analyze",
]);

interface SourceSection {
  title: string;
  sectionIndex: number;
  totalInSource: number;
  text: string;
}

/** تقسيم المصادر الكبيرة إلى أقسام متوازنة تغطي كامل الملف من أوله لآخره. */
function splitSourcesIntoSections(sources: NotebookSource[]): {
  sections: SourceSection[];
  sampled: boolean;
} {
  const all: SourceSection[] = [];
  for (const source of sources) {
    const clean = (source.content ?? "").replace(/\x00/g, "").trim();
    if (!clean) continue;
    const total = Math.max(1, Math.ceil(clean.length / MAP_BATCH_CHARS));
    for (let i = 0; i < total; i += 1) {
      all.push({
        title: source.title,
        sectionIndex: i + 1,
        totalInSource: total,
        text: clean.slice(i * MAP_BATCH_CHARS, (i + 1) * MAP_BATCH_CHARS),
      });
    }
  }
  if (all.length <= MAP_MAX_BATCHES) {
    return { sections: all, sampled: false };
  }
  // لو الملف ضخم جدًا نأخذ عينات موزعة بانتظام من أول الملف لآخره بدل الاقتصار على البداية فقط.
  const picked: SourceSection[] = [];
  const stride = (all.length - 1) / (MAP_MAX_BATCHES - 1);
  const used = new Set<number>();
  for (let i = 0; i < MAP_MAX_BATCHES; i += 1) {
    const idx = Math.min(all.length - 1, Math.round(i * stride));
    if (!used.has(idx)) {
      used.add(idx);
      picked.push(all[idx]);
    }
  }
  return { sections: picked, sampled: true };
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
  const totalChars = sources.reduce((sum, s) => sum + (s.content?.length ?? 0), 0);
  if (totalChars === 0) throw new Error("NOTEBOOK_CONTEXT_EMPTY");

  const estimate = estimateNotebookOperation(action, sources);
  const usage = resolveUsageRequestContext(req, userId);
  const guard = await guardAiAccessAndReserve(supabase, userId, "chat", { cost: actionCost(action) });
  if (!guard.ok) return { ok: false as const, response: guard.response };

  try {
    let contextText = "";
    let truncated = false;
    let truncatedTitles: string[] = [];
    let sectionsProcessed = 1;

    if (totalChars > NOTEBOOK_TOOL_CONTEXT_CHARS && MAP_REDUCE_ACTIONS.has(action)) {
      // Map-Reduce: نلخّص/نستخرج كل قسم من المحاضرة الكبيرة بالتوازي ثم ندمجهم في ناتج شامل.
      const { sections, sampled } = splitSourcesIntoSections(sources);
      truncated = sampled;
      if (sampled) truncatedTitles = sources.map((s) => s.title);
      sectionsProcessed = sections.length;

      const digests: string[] = new Array(sections.length).fill("");
      for (let i = 0; i < sections.length; i += MAP_CONCURRENCY) {
        const group = sections.slice(i, i + MAP_CONCURRENCY);
        await Promise.all(
          group.map(async (sec, idx) => {
            const pos = i + idx;
            const part = await aiRouter.completeChat("chat", {
              messages: [
                {
                  role: "system",
                  content:
                    "استخرج النقاط الجوهرية والتعريفات والأمثلة والأرقام من هذا القسم من المحاضرة بالعربية في نقاط موجزة ومنظمة. " +
                    "من غير مقدمات ولا خاتمة ولا معلومات خارجية. حافظ على المصطلحات العلمية.",
                },
                {
                  role: "user",
                  content: `المصدر: ${sec.title} (جزء ${sec.sectionIndex} من ${sec.totalInSource})\n\n${sec.text}`,
                },
              ],
              temperature: 0.2,
              usage,
            });
            digests[pos] = `### ${sec.title} — جزء ${sec.sectionIndex}/${sec.totalInSource}\n${part.content.trim()}`;
          }),
        );
      }
      contextText = digests.filter(Boolean).join("\n\n");
    } else {
      const context = buildNotebookContext(sources);
      if (!context.text.trim()) throw new Error("NOTEBOOK_CONTEXT_EMPTY");
      contextText = context.text;
      truncated = context.truncated;
      truncatedTitles = context.truncatedTitles;
    }

    const completion = await aiRouter.completeChat("chat", {
      messages: [
        { role: "system", content: textInstruction(action, question, customPrompt) },
        { role: "user", content: `--- مصادر الدفتر المملوكة ---\n${contextText}\n--- نهاية المصادر ---` },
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
      truncated,
      truncatedTitles,
      sectionsProcessed,
    };
  } catch (error) {
    await refundAiCreditIfNeeded(supabase, userId, guard.refId);
    throw error;
  }
}

const NOTEBOOK_TUTOR_SYSTEM_PROMPT =
  "أنت مُدرّس ماجيكلي الذكي جوه دفتر الطالب (نمط NotebookLM). مهمتك تقدم **شرح واضح، دقيق، وممتاز للطالب** " +
  "بالاعتماد **حصريًا** على المقاطع المرقّمة المرفقة ([1]، [2]، ...) — من غير اختراع معلومات خارجية.\n" +
  "قواعد الإجابة:\n" +
  "1) ابدأ بـ **إجابة مباشرة وواضحة** على سؤال الطالب في سطرين.\n" +
  "2) اشرح التفاصيل في **نقاط أو خطوات مرتبة** بلغة عربية سهلة وطبيعية تناسب الطالب.\n" +
  "3) اربط كل معلومة أو تعريف أو رقم بمصدرها فورًا بالشكل [1] أو [2] مباشرةً بعد الجملة.\n" +
  "4) لو في المقاطع مثال أو تطبيق وضّحه ببساطة، واختم بسطر **«الخلاصة:»** للتثبيت السريع.\n" +
  "5) لو الإجابة غير موجودة أو جزئية في المقاطع المرفقة، قول ده بوضوح وحدّد إيه الموجود وإيه الناقص.\n" +
  "6) لو الطالب بيسأل سؤال متابعة (زي «وضح أكتر» أو «مثال تاني»)، استخدم سياق المحادثة السابقة.";

/** شات الدفتر الذكي — يسترجع أدق المقاطع من كامل المصادر عبر Hybrid RAG + Embeddings اختياري. */
export async function runNotebookAsk(input: {
  req: Request;
  supabase: SupabaseClient;
  userId: string;
  question: string;
  sources: NotebookSource[];
  history?: NotebookHistoryMessage[];
}) {
  const { req, supabase, userId, question, sources, history = [] } = input;
  const usage = resolveUsageRequestContext(req, userId);
  const estimate = estimateNotebookOperation("ask", sources);
  const guard = await guardAiAccessAndReserve(supabase, userId, "chat", { cost: estimate.aiCredits });
  if (!guard.ok) return { ok: false as const, response: guard.response };
  try {
    const rag = await retrieveNotebookContext({
      supabase,
      userId,
      question,
      sources,
      history,
    });

    if (!rag.contextText.trim()) {
      await refundAiCreditIfNeeded(supabase, userId, guard.refId);
      return {
        ok: true as const,
        answer: "ملقيتش محتوى نصي كافي في مصادر الدفتر عشان أجاوب على السؤال ده.",
        citations: [],
        usedCitationIndices: [],
        retrievalMode: "overview" as const,
        totalChunksScanned: rag.totalChunksScanned,
        model: null,
        provider: null,
        chunks: 0,
        truncatedSources: 0,
        totalChars: estimate.sourceChars,
        cost: 0,
      };
    }

    const historyMessages = history.slice(-8).map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

    const completion = await aiRouter.completeChat("chat", {
      messages: [
        { role: "system", content: NOTEBOOK_TUTOR_SYSTEM_PROMPT },
        ...historyMessages,
        {
          role: "user",
          content: `سؤال الطالب: ${question}\n\n--- المقاطع المسترجعة من مصادر الدفتر ---\n${rag.contextText}\n--- نهاية المقاطع ---`,
        },
      ],
      temperature: 0.25,
      usage,
    });

    const answer = completion.content;
    const usedCitationIndices = extractUsedCitationIndices(answer, rag.citations.length);

    await recordAiOperation(supabase, {
      userId,
      provider: completion.provider,
      model: completion.model,
      taskType: "chat",
      status: "completed",
      usage: completion.usage,
      contentLength: answer.length,
    });

    return {
      ok: true as const,
      answer,
      citations: rag.citations,
      usedCitationIndices,
      retrievalMode: rag.retrievalMode,
      totalChunksScanned: rag.totalChunksScanned,
      model: completion.model ?? null,
      provider: completion.provider ?? null,
      chunks: rag.passages.length,
      truncatedSources: rag.truncated ? 1 : 0,
      totalChars: estimate.sourceChars,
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
