/**
 * /api/lesson/whiteboard — الدرس المرئي على السبورة (Magicly Visual Tutor).
 *
 * المبدأ: **توليد مرة واحدة** — الـ AI بيولّد الدرس كله JSON واحد
 * (فصول → مقاطع → عناصر رسم مع cues)، بيتحفظ في `lesson_content.whiteboard`،
 * والتشغيل والرسم كله محلي في المتصفح (whiteboard timeline + SVG).
 *
 * مصادر الشرح (MVP): نص الشرح المخزَّن للدرس + مادة الدرس المرفوعة
 * (source_material) + التفريغ — اللي هما أصلاً مستخرجين من ملفات الطالب.
 *
 * المحاسبة: كريدت واحد لكل توليد عبر الـ guard الموحد (حجز/استرجاع idempotent)
 * — إعادة التشغيل والقراءة صفر تكلفة.
 */
// ⏱ توليد JSON كبير بموديل LLM — من غير المهلة دي Vercel بيقتل الطلب ⇒ 502.
export const maxDuration = 300;
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { FILE_BUCKET, MAX_FILE_BYTES } from "@/lib/files/storage";
import { detectFileKind, extractDocument } from "@/lib/extract-text";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { resolveServiceTier } from "@/lib/ai/service-registry";
import { routeCandidates, AiRouteError } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError, type AiChatMessage } from "@/lib/ai/types";
import { alertOwnerOfError } from "@/lib/owner/error-alerts";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { extractSegments } from "@/lib/lesson/citations";
import { readSourceMaterial } from "@/lib/lesson/source-material";
import { splitMarkdownSections } from "@/lib/lesson/outline";
import {
  buildWhiteboardMessages,
  buildWhiteboardAiSourceMessages,
  estimateMessagesTokens,
  parseWhiteboardGeneration,
  type WhiteboardSteer,
  type WhiteboardImageCatalog,
} from "@/lib/lesson/whiteboard/generate";
import {
  buildWhiteboardChapterMessages,
  parseWhiteboardChapter,
  planChaptersFromSlides,
  transcriptExcerptForChapter,
  CHAPTER_MAX_TOKENS_STANDARD,
  CHAPTER_MAX_TOKENS_DEEP,
} from "@/lib/lesson/whiteboard/chapters";
import {
  parseWhiteboardSource,
  slidesFromText,
  type WhiteboardSourceSlide,
} from "@/lib/lesson/whiteboard/sources";
import { splitIntoStages, slidesFromStage, type WhiteboardStage } from "@/lib/lesson/whiteboard/stages";
import {
  createStageToken,
  verifyStageToken,
  hashSourceText,
  MissingWhiteboardStageSecretError,
} from "@/lib/lesson/whiteboard/stage-token";
import { buildImageCatalog, sanitizeWhiteboardImages } from "@/lib/lesson/whiteboard/catalog";
import { buildWhiteboardTeachingPlan } from "@/lib/lesson/whiteboard/adaptive";
import { layoutWhiteboardLesson } from "@/lib/lesson/whiteboard/layout";
import { readWhiteboardLesson, type WhiteboardLesson, type WhiteboardChapter } from "@/lib/lesson/whiteboard/types";
function badRequest(message: string, code: string) {
  return NextResponse.json({ error: { message, code } }, { status: 400 });
}

async function loadDay(supabase: SupabaseClient, userId: string, dayId: string) {
  const { data } = await supabase
    .from("study_days")
    .select("id, topic, description, config_id")
    .eq("id", dayId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

async function loadSubject(
  supabase: SupabaseClient,
  configId: string
): Promise<{ subject: string; level: "beginner" | "intermediate" | "advanced" | null }> {
  const { data } = await supabase
    .from("study_configs")
    .select("subject, curriculum_level")
    .eq("id", configId)
    .maybeSingle();
  const subject = typeof data?.subject === "string" ? data.subject.trim().slice(0, 120) : "";
  const rawLevel = data?.curriculum_level;
  const level =
    rawLevel === "beginner" || rawLevel === "intermediate" || rawLevel === "advanced" ? rawLevel : null;
  return { subject, level };
}

/**
 * سلايدات الشرح المنظمة — أساس تقسيم السبورة (فصل = سلايد) من مصادر الدرس المخزّنة.
 * الترتيب: شرح الوحدات (مادة مرفوعة، 📎) ← الشرح الم citied (محاضرة، 🎙️)
 * ← الشرح النصي markdown (تقسيم بالعناوين، 📎). كل سلايد ≈ 500 حرف.
 * (مصدر lesson فقط — المصادر المختارة دي في sources.ts + مصدر 🤖 في الراوت.)
 */
function slidesFromRow(row: Record<string, unknown> | null, topic: string): WhiteboardSourceSlide[] {
  const slides: WhiteboardSourceSlide[] = [];

  /* ١) شرح الوحدات — unit_explanations: { [unit]: { [mode]: stored } } (📎) */
  const unitStore = row?.unit_explanations;
  if (unitStore && typeof unitStore === "object" && !Array.isArray(unitStore)) {
    const material = readSourceMaterial(row?.source_material);
    const labelByNumber = new Map<number, string>(
      (material?.units ?? []).map((u) => [u.number, u.label])
    );
    const numbers = Object.keys(unitStore as Record<string, unknown>)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
    for (const number of numbers) {
      const modes = (unitStore as Record<string, Record<string, unknown>>)[String(number)];
      const stored = modes ? Object.values(modes).find(Boolean) : null;
      if (!stored || typeof stored !== "object") continue;
      const rec = stored as Record<string, unknown>;
      const cited = rec.cited as { sections?: { claims?: { text?: unknown }[] }[] } | null;
      const text =
        (Array.isArray(cited?.sections)
          ? cited.sections
              .map((s) => (Array.isArray(s.claims) ? s.claims.map((c) => String(c.text ?? "")).join(" ") : ""))
              .join(" ")
          : "") ||
        (typeof rec.text === "string" ? rec.text : "") ||
        (typeof rec.summaryLine === "string" ? rec.summaryLine : "");
      if (!text.trim()) continue;
      slides.push({
        title: labelByNumber.get(number) ?? `الوحدة ${number}`,
        text,
        source: "files",
      });
    }
  }

  /* ٢) الشرح الم citied للمحاضرة المربوطة (🎙️) */
  if (slides.length === 0) {
    const cited = row?.cited_explanation as { sections?: { heading?: unknown; claims?: { text?: unknown }[] }[] } | null;
    if (cited && typeof cited === "object" && Array.isArray(cited.sections)) {
      for (const section of cited.sections) {
        const text = Array.isArray(section.claims)
          ? section.claims.map((c) => String(c.text ?? "")).join(" ")
          : "";
        if (!text.trim()) continue;
        slides.push({
          title: typeof section.heading === "string" && section.heading.trim() ? section.heading : topic,
          text,
          source: "lecture",
        });
      }
    }
  }

  /* ٣) الشرح النصي markdown — تقسيم بالعناوين ## (📎) */
  if (slides.length === 0 && typeof row?.explanation === "string") {
    const sections = splitMarkdownSections(row.explanation);
    if (sections.length > 0) {
      for (const section of sections) {
        if (!section.text.trim()) continue;
        slides.push({ title: section.heading ?? topic, text: section.text, source: "files" });
      }
    } else if (row.explanation.trim()) {
      // مفيش عناوين — نقسّم بالفقرات لنصّين-تلاتة منظّمين بدل نص واحد عمودي.
      const paragraphs = row.explanation.split(/\n{2,}/).filter((p) => p.trim());
      const chunkCount = Math.min(3, paragraphs.length);
      const chunkSize = Math.max(1, Math.ceil(paragraphs.length / Math.max(1, chunkCount)));
      for (let i = 0; i < paragraphs.length; i += chunkSize) {
        slides.push({
          title: i === 0 ? topic : `${topic} — تكملة ${Math.floor(i / chunkSize) + 1}`,
          text: paragraphs.slice(i, i + chunkSize).join("\n\n"),
          source: "files",
        });
      }
    }
  }

  /* ٤) المادة الخام نفسها — الشرح النصي لسه متولدش (أو فشل) ⇒ السبورة
     تتولد من وحدات المادة المرفوعة مباشرة بدل رفض الطلب (400). */
  if (slides.length === 0) {
    const material = readSourceMaterial(row?.source_material);
    for (const unit of (material?.units ?? []).slice(0, 8)) {
      if (!unit.text.trim()) continue;
      slides.push({ title: unit.label, text: unit.text, source: "files" });
    }
  }

  return slides
    .slice(0, 8)
    .map((s) => ({ ...s, text: s.text.trim().slice(0, 500) }));
}

/** السلايدات كنص مُنسَّق للبرومبت — المصدر معلَّم على كل سلايد. */
function slidesToPromptText(slides: WhiteboardSourceSlide[]): string {
  return slides
    .map((slide, i) =>
      [
        `سلايد ${i + 1} (مصدره: ${slide.source === "lecture" ? "🎙️ محاضرة" : "📎 ملفات"}): «${slide.title}»`,
        slide.text,
      ].join("\n")
    )
    .join("\n\n");
}

/** سقف ميزانية التوكنز — تحت الـ 8000 TPM بتاع Groq المجاني بهامش. */
const FREE_TPM_BUDGET = 7_500;
/** أرضية سقف الرد — تحتها الـ JSON مابيتقطعش بشكل مفيد. */
const MIN_REPLY_TOKENS = 2_000;

type WhiteboardPromptCtx = {
  topic: string;
  subject: string;
  slidesText: string;
  contextText: string;
  lang: "ar" | "en";
  teachingPlan?: string | null;
  imageCatalog?: WhiteboardImageCatalog | null;
  steer?: WhiteboardSteer | null;
};

/**
 * 💰 بناء برومبت السبورة **جوه ميزانية التوكنز** — بدل ما نضغط سقف الرد
 * لتحت الأرضية (وبكده نضمن 429 من Groq)، بنضغط البرومبت نفسه خطوة خطوة:
 * السياق ← الكتالوج ← الخطة ← نص السلايدات ← نمط مفصّل. أول مستوى
 * اللي البرومبت + سقف الرد بتاعه يمّوا تحت السقف هو اللي بيتبعت.
 */
function fitWhiteboardPrompt(
  ctx: WhiteboardPromptCtx,
  startLevel = 0
): { messages: AiChatMessage[]; maxTokens: number; level: number } {
  const desired = ctx.steer?.mode === "deep" ? 10_000 : 5_000;
  const variants: WhiteboardPromptCtx[] = [
    ctx,
    { ...ctx, contextText: "" },
    { ...ctx, contextText: "", imageCatalog: null },
    { ...ctx, contextText: "", imageCatalog: null, teachingPlan: null },
    {
      ...ctx,
      contextText: "",
      imageCatalog: null,
      teachingPlan: null,
      slidesText: ctx.slidesText.slice(0, 2_500),
    },
    {
      ...ctx,
      contextText: "",
      imageCatalog: null,
      teachingPlan: null,
      slidesText: ctx.slidesText.slice(0, 1_500),
      steer: ctx.steer ? { ...ctx.steer, mode: "standard" } : null,
    },
  ];
  let last: { messages: AiChatMessage[]; level: number } = {
    messages: buildWhiteboardMessages(variants[variants.length - 1]),
    level: variants.length - 1,
  };
  for (let level = Math.min(startLevel, variants.length - 1); level < variants.length; level++) {
    const messages = buildWhiteboardMessages(variants[level]);
    last = { messages, level };
    const promptTokens = estimateMessagesTokens(messages as { content: string }[]);
    const maxTokens = Math.min(desired, FREE_TPM_BUDGET - promptTokens);
    if (maxTokens >= MIN_REPLY_TOKENS) return { messages, maxTokens, level };
  }
  // آخر احتياطي — أضيق نسخة مع أرضية الرد (ممكن تضرب الكوتة، بس الفرصة أحسن).
  return { messages: last.messages, maxTokens: MIN_REPLY_TOKENS, level: last.level };
}

/**
 * توليد درس سبورة واحد (فصول قليلة) مع الـ Fallback المضغوط —
 * بيستخدمه وضع المراحل. بيحاول بالمستوى الكامل، ولو كل المزودين
 * رفضوا (429 كوتة / 413 تقيل) بيستنى نافذة الـ TPM ويعيد ببرومبت مضغوط،
 * ولو الرد رجع فاضي أو JSON بايظ بيعيد بأضيق برومبت (من غير ما يحمّل
 * الرد الفاشل في السياق — ده كان بيضاعف الضغط ويفشل هو كمان).
 */
async function generateWhiteboardCompletion(args: {
  ctx: WhiteboardPromptCtx;
  usage: ReturnType<typeof resolveUsageRequestContext>;
}) {
  const first = fitWhiteboardPrompt(args.ctx);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  let degraded = first.level > 0;
  let completion: Awaited<ReturnType<typeof aiRouter.completeChat>>;
  try {
    completion = await aiRouter.completeChat("whiteboard_tutor", {
      messages: first.messages,
      temperature: 0.2,
      maxTokens: first.maxTokens,
      usage: args.usage,
    });
  } catch (error) {
    const status = error instanceof AiProviderError ? error.status : 0;
    const reasonText = error instanceof AiRouteError ? error.reasons.map((r) => r.reason).join(", ") : "";
    const transient = status === 429 || status === 413 || /HTTP (413|429)/.test(reasonText);
    if (!transient) throw error;
    degraded = true;
    // بنحترم «try again in Xs» لو Groq قالها — بس سقف 15s عشان مهلة الفانكشن.
    const retryAfter = /try again in ([\d.]+)s/.exec(reasonText);
    const waitMs = status === 429 ? Math.min(15_000, retryAfter ? Math.ceil(Number(retryAfter[1]) * 1000) + 1_000 : 15_000) : 2_000;
    console.warn(`lesson-whiteboard: فشل على كل المرشحين (${reasonText || `HTTP ${status}`}) — انتظار ${Math.round(waitMs / 1000)}s ومحاولة مضغوطة.`);
    await wait(waitMs);
    const shrunk = fitWhiteboardPrompt(args.ctx, Math.max(2, first.level + 1));
    completion = await aiRouter.completeChat("whiteboard_tutor", {
      messages: shrunk.messages,
      temperature: 0.2,
      maxTokens: shrunk.maxTokens,
      usage: args.usage,
    });
  }

  let parsed = parseWhiteboardGeneration(completion.content ?? "");
  let finalCompletion = completion;
  if (!parsed.ok) {
    // الرد رجع بايظ (فاضي أو JSON مقطوع) — انتظار قصير وإعادة **بأضيق**
    // برومبت من الصفر: الرد الفاشل مابيتحمّلش في السياق عشان الميزانية.
    console.warn(`lesson-whiteboard: الرد مش JSON صالح (${parsed.error}) — إعادة بأضيق برومبت بعد انتظار قصير.`);
    await wait(6_000);
    const retryFit = fitWhiteboardPrompt(args.ctx, Math.max(3, first.level + 2));
    const retry = await aiRouter.completeChat("whiteboard_tutor", {
      messages: retryFit.messages,
      temperature: 0.2,
      maxTokens: retryFit.maxTokens,
      usage: args.usage,
    });
    const retryParsed = parseWhiteboardGeneration(retry.content ?? "");
    if (retryParsed.ok) {
      parsed = retryParsed;
      finalCompletion = retry;
      degraded = true;
    }
  }

  return { parsed, finalCompletion, degraded };
}

/** تحويل أخطاء الـ AI لرد HTTP واضح — null = مش خطأ AI (يرمى للـ catch الخارجي). */
function aiErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof AiRouteError) {
    console.error("lesson-whiteboard: كل مرشحي الـ AI فشلوا:", error.reasons);
    return NextResponse.json(
      {
        error: {
          message:
            "خدمة الذكاء الاصطناعي مشغولة دلوقتي على كل المفاتيح — حاول تاني بعد دقيقة. ماتحسبش أي كريدت.",
          code: "PROVIDERS_BUSY",
        },
      },
      { status: 429 }
    );
  }
  if (error instanceof AiProviderError) {
    const isRate = error.status === 429;
    return NextResponse.json(
      {
        error: {
          message: isRate
            ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
            : "حصل خطأ أثناء توليد الشرح المرئي. حاول تاني.",
          code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
        },
      },
      { status: isRate ? 429 : 502 }
    );
  }
  return null;
}

/* ── 🎛️ تحكيم الطالب — قراءة و验证 من جسم الطلب ── */

function parseSteer(body: Record<string, unknown> | null): WhiteboardSteer | null {
  const raw = body?.steer;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  const steer: WhiteboardSteer = {};
  if (s.mode === "deep" || s.mode === "standard") steer.mode = s.mode;
  if (s.depth === "quick" || s.depth === "standard" || s.depth === "deep") steer.depth = s.depth;
  if (typeof s.chapters === "number" && Number.isFinite(s.chapters)) {
    steer.chapters = Math.min(8, Math.max(3, Math.round(s.chapters)));
  }
  if (typeof s.focus === "string" && s.focus.trim()) steer.focus = s.focus.trim().slice(0, 300);
  return Object.keys(steer).length > 0 ? steer : null;
}

export async function GET(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`lesson-whiteboard:read:${user.id}`, 60, 60_000, "message");
    if (limited) return limited;

    const url = new URL(req.url);
    const dayId = clampText(url.searchParams.get("dayId") ?? "", 64).trim();
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const { data: row } = await supabase
      .from("lesson_content")
      .select("whiteboard")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .maybeSingle();

    return NextResponse.json({ ok: true, whiteboard: readWhiteboardLesson(row?.whiteboard) ?? null });
  } catch (error) {
    console.error("lesson-whiteboard GET error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  /* 🔔 هوية المستخدم للتنبيهات — متعرّف بره الـtry عشان الـcatch يستخدمها. */
  let alertUserId: string | null = null;
  let alertUserEmail: string | null = null;
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;
    alertUserId = user.id;
    alertUserEmail = user.email ?? null;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const dayId = typeof body?.dayId === "string" ? clampText(body.dayId, 64).trim() : "";
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");
    const force = body?.force === true;
    /* 📌 وضع الإضافة (append) — الأمر بيشرح جزء جديد **ويتنضاف على
       السبورة الموجودة** من غير ما يمسحها أو ي overwrite الدرس المحفوظ:
       الراوت بيقص الفصول للمشرح المباشرة (2 كحد أقصى) وممنوع الـ upsert. */
    const appendMode = body?.append === true;

    // 🎯 مصدر الشرح — الطالب بيختاره قبل التوليد (lesson/lecture/text/ai).
    const source = parseWhiteboardSource(body);
    if (!source.ok) return badRequest(source.error, source.code);
    // 🎛️ تحكيم الطالب (نمط مفصّل/عمق/فصول/تركيز) — بدري عشان التكلفة.
    const steer = parseSteer(body);

    // 🧩 وضع المراحل — المولّد الكلاينت بيبعت { index, token } لكل مرحلة.
    const rawStage = body?.stage;
    let stageIndex = -1;
    let stageTokenRaw = "";
    if (rawStage && typeof rawStage === "object" && !Array.isArray(rawStage)) {
      const s = rawStage as Record<string, unknown>;
      if (typeof s.index === "number" && Number.isFinite(s.index) && s.index >= 0) {
        stageIndex = Math.floor(s.index);
      }
      if (typeof s.token === "string") stageTokenRaw = s.token.slice(0, 400);
    }

    const limited = await checkRateLimit(`lesson-whiteboard:${user.id}`, 10, 60_000, "message");
    if (limited) return limited;

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }
    const topic = typeof day.topic === "string" && day.topic.trim() ? day.topic.trim().slice(0, 200) : "الدرس";

    // كاش: درس مرئي محفوظ من غير force ⇒ رجّعه بلا أي تكلفة.
    // استثناء: مصدر مختار يدويًا (lecture/text/ai) ⇒ الطالب عايز سبورة من المصدر الجديد.
    if (!force && source.kind === "lesson") {
      const { data: cached } = await supabase
        .from("lesson_content")
        .select("whiteboard")
        .eq("user_id", user.id)
        .eq("day_id", dayId)
        .maybeSingle();
      const saved = readWhiteboardLesson(cached?.whiteboard);
      if (saved) return NextResponse.json({ ok: true, whiteboard: saved, cached: true, sourceKind: "lesson" });
    }

    /* ── سلايدات الشرح حسب المصدر المختار — مستقلين عن الشرح النصي ── */
    let slides: WhiteboardSourceSlide[] = [];
    let lectureTitle: string | null = null;
    let transcriptText = "";
    let aiHint = "";
    /** 🖼️ صف الدرس المخزّن — لكتالوج الصور (مصدر lesson فقط). */
    let materialRow: Record<string, unknown> | null = null;

    if (source.kind === "lesson") {
      // 📎 مصادر الدرس المخزّنة (السلوك الأصلي).
      const { data: row } = await supabase
        .from("lesson_content")
        .select("explanation, cited_explanation, unit_explanations, transcript, source_material, source_lecture_id")
        .eq("user_id", user.id)
        .eq("day_id", dayId)
        .maybeSingle();
      materialRow = (row ?? null) as Record<string, unknown> | null;

      slides = slidesFromRow(materialRow, topic);

      // تفريغ المحاضرة المربوطة: من الصف — ولو فاضي، من مساحة العمل.
      transcriptText = extractSegments(row?.transcript)
        .slice(0, 80)
        .map((s) => s.text)
        .join(" ");
      const lectureId = typeof row?.source_lecture_id === "string" ? row.source_lecture_id : "";
      if (!transcriptText && lectureId) {
        const { data: lecture } = await supabase
          .from("lectures")
          .select("title, transcript_data")
          .eq("id", lectureId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (lecture) {
          lectureTitle = typeof lecture.title === "string" ? lecture.title.trim().slice(0, 200) || null : null;
          transcriptText = extractSegments(lecture.transcript_data)
            .slice(0, 80)
            .map((s) => s.text)
            .join(" ");
        }
      }

      if (slides.length === 0 && transcriptText.trim().length < 60) {
        return badRequest(
          "الدرس مالوش محتوى كافي — اختار مصدر تاني للسبورة: محاضرة من مساحة العمل، أو نص تكتبه، أو شرح بالذكاء الاصطناعي.",
          "NO_SOURCE"
        );
      }
    } else if (source.kind === "lecture") {
      // 🎙️ محاضرة يختارها الطالب من مساحة العمل.
      const { data: lecture } = await supabase
        .from("lectures")
        .select("title, transcript_data")
        .eq("id", source.lectureId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!lecture) {
        return NextResponse.json(
          { error: { message: "المحاضرة غير موجودة في مساحة عملك.", code: "LECTURE_NOT_FOUND" } },
          { status: 404 }
        );
      }
      lectureTitle = typeof lecture.title === "string" ? lecture.title.trim().slice(0, 200) || null : null;
      transcriptText = extractSegments(lecture.transcript_data)
        .slice(0, 240) // تغطية أوسع — المحاضرة الطويلة بتتقسم مراحل بعدين
        .map((s) => s.text)
        .join(" ");
      slides = slidesFromText(transcriptText, lectureTitle ?? topic, "lecture");
      if (slides.length === 0) {
        return badRequest(
          "المحاضرة دي مالهاش تفريغ نصّي — ارفع محاضرة متفصّحة أو اختار مصدر تاني.",
          "NO_SOURCE"
        );
      }
    } else if (source.kind === "file") {
      // 📄 ملف من مكتبة الطالب (مرفوع الآن أو من قبل) — استخراج نص فوري
      //    بنفس خط معالجة /api/files/complete، والنتيجة بتبقى سلايدات.
      const { data: fileRow } = await supabase
        .from("files")
        .select("original_name, file_type, storage_path")
        .eq("id", source.fileId)
        .eq("profile_id", user.id)
        .eq("stage", "ready")
        .maybeSingle();
      if (!fileRow?.storage_path) {
        return NextResponse.json(
          { error: { message: "الملف غير موجود في مكتبتك أو لسه مكتملش رفعه.", code: "FILE_NOT_FOUND" } },
          { status: 404 }
        );
      }
      const admin = createServiceClient();
      const { data: blob, error: downloadError } = await admin.storage
        .from(FILE_BUCKET)
        .download(fileRow.storage_path);
      if (downloadError || !blob) {
        console.warn(`lesson-whiteboard: تحميل الملف فشل — ${downloadError?.message ?? "فاضي"}`);
        return NextResponse.json(
          { error: { message: "المتاح قراية الملف من التخزين فشل — جرّب تاني.", code: "FILE_DOWNLOAD_FAILED" } },
          { status: 502 }
        );
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const fileKind = detectFileKind(fileRow.file_type ?? "", fileRow.original_name ?? "");
      if (!fileKind) {
        return badRequest("نوع الملف ده مش مدعوم للشرح — ارفع PDF أو Word أو نص أو صور.", "UNSUPPORTED_FILE");
      }
      const extracted = await extractDocument(new File([bytes], fileRow.original_name ?? "file"), {
        maxFileBytes: MAX_FILE_BYTES.pdf,
        maxImageBytes: 1024 * 1024,
        maxTextChars: 200_000,
      });
      transcriptText = extracted.text;
      if (transcriptText.trim().length < 40) {
        return badRequest(
          "المتاح من الملف ده مش كفاية للشرح (ملف مصوّر أو فاضي) — اختار مصدر تاني.",
          "NO_SOURCE"
        );
      }
      slides = slidesFromText(transcriptText, topic, "files");
      if (slides.length === 0) {
        return badRequest("مقدرش أقسّم محتوى الملف لسلايدات — جرّب ملف تاني.", "NO_SOURCE");
      }
    } else if (source.kind === "text") {
      // 📝 نص ملصوق — الطالب هو مصدر المادة.
      slides = slidesFromText(source.text, topic, "text");
    } else {
      // 🤖 شرح بالذكاء الاصطناعي — الموديل يكتب الشرح بعد حجز الكريديت (تكلفة أعلى).
      aiHint = source.text;
    }

    /* ── 🧩 وضع المراحل: المصادر الطويلة (محاضرة/ملف/نص أكبر من مرحلة
        واحدة) بتتقسم مراحل ≈ 4000 حرف — كل مرحلة نداء AI مستقل بسقف
        رد كامل (ضغط أقل على السيرفر وتغطية أكبر للمادة). الكريديت بيتحجز
        في المرحلة 0 بس، والباقي بيستكمل بتذكرة HMAC موقّعة. ── */
    const stagedFullText = source.kind === "text" ? source.text : transcriptText;
    const stagedOrigin: WhiteboardSourceSlide["source"] =
      source.kind === "lecture" ? "lecture" : source.kind === "file" ? "files" : "text";
    const stages: WhiteboardStage[] =
      source.kind === "lecture" || source.kind === "file" || source.kind === "text"
        ? splitIntoStages(stagedFullText, topic)
        : [];
    if (stages.length > 1) {
      const total = stages.length;
      if (stageIndex < 0) stageIndex = 0; // نداء بدون stage ⇒ المرحلة الأولى (نفس سلوك الكلاينت القديم)
      if (stageIndex >= total) return badRequest("رقم المرحلة خارج نطاق الشرح.", "BAD_STAGE");
      const sourceHash = hashSourceText(stagedFullText);
      if (stageIndex > 0) {
        // مرحلة مدفوعة مسبقًا — تذكرة صالحة بس، بدون أي حجز كريدت جديد.
        const tokenOk = verifyStageToken(stageTokenRaw, { userId: user.id, dayId, sourceHash, total });
        if (!tokenOk) {
          return NextResponse.json(
            { error: { message: "جلسة المراحل انتهت أو التذكرة مش صالحة — ابدأ التوليد من الأول.", code: "STAGE_TOKEN_INVALID" } },
            { status: 403 }
          );
        }
      }

      const { subject, level } = await loadSubject(supabase, day.config_id);
      const usage = resolveUsageRequestContext(req, user.id, { feature: "lesson-whiteboard" });
      const tier = await resolveServiceTier(supabase, user.id);
      const cost = getCreditCost(steer?.mode === "deep" ? "whiteboard-deep" : "whiteboard");

      let guard: Awaited<ReturnType<typeof guardAiAccessAndReserve>> | null = null;
      if (stageIndex === 0) {
        const candidates = routeCandidates("whiteboard_tutor");
        const hasEnt = async (k: string, v: string) => {
          const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
          return Boolean(data);
        };
        const accessible = await filterAccessibleModels(candidates, hasEnt);
        if (accessible.length === 0 && candidates.length > 0) {
          return NextResponse.json(
            { error: { message: "الميزة دي محتاجة صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
            { status: 403 }
          );
        }
        guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b", {
          cost,
        });
        if (!guard.ok) return guard.response;
      }

      try {
        const stageTopic = `${topic} — الجزء ${stageIndex + 1} من ${total}`;
        const stage = stages[stageIndex];
        const stageSlides = slidesFromStage(stage, stageIndex, total, topic, stagedOrigin);
        const plan = buildWhiteboardTeachingPlan({
          subject,
          topic: stageTopic,
          sourceText: slidesToPromptText(stageSlides).slice(0, 4_000),
          level,
        });
        const imageCatalog = buildImageCatalog(materialRow);

        const { parsed, finalCompletion, degraded } = await generateWhiteboardCompletion({
          ctx: {
            topic: stageTopic,
            subject,
            slidesText: slidesToPromptText(stageSlides),
            // ربط بسيط بباقي الشرح — المرحلة اللي بعد الأولى بتبدأ من غير مقدمة عامة.
            contextText:
              stageIndex === 0
                ? ""
                : `دي تكملة لشرح «${topic}» — الجزء ${stageIndex + 1} من ${total}. ابدأ الشرح مباشرة من غير مقدمة عامة.`,
            lang: "ar",
            teachingPlan: plan.planText,
            imageCatalog,
            steer,
          },
          usage,
        });
        if (!parsed.ok) {
          console.error(`lesson-whiteboard: مرحلة ${stageIndex + 1}/${total} فشلت في التحقق:`, parsed.error);
          return NextResponse.json(
            { error: { message: "الشرح المرئي ماتولّدش بشكل صالح — جرّب تاني.", code: "INVALID_AI_OUTPUT" } },
            { status: 502 }
          );
        }

        const lesson: WhiteboardLesson = layoutWhiteboardLesson(parsed.lesson);
        if (lectureTitle) lesson.lectureTitle = lectureTitle;
        sanitizeWhiteboardImages(lesson, imageCatalog);
        if (imageCatalog) lesson.imageFileId = imageCatalog.fileId;

        await recordAiOperation(supabase, {
          userId: user.id,
          provider: finalCompletion.provider,
          model: finalCompletion.model,
          taskType: "whiteboard_tutor",
          status: "completed",
          usage: finalCompletion.usage,
          contentLength: finalCompletion.content?.length ?? 0,
        });

        // حفظ المرحلة 0 بس (مقاومة للانقطاع) — الدمج النهائي بيتحفظ بـ PATCH من الكلاينت.
        // 📌 append: ممنوع الحفظ — السبورة الموجودة لازم تفضل زي ما هي.
        let saved = false;
        if (stageIndex === 0 && !appendMode) {
          const now = new Date().toISOString();
          const { error: saveError } = await supabase.from("lesson_content").upsert(
            { user_id: user.id, day_id: dayId, whiteboard: lesson, updated_at: now },
            { onConflict: "user_id,day_id" }
          );
          saved = !saveError;
          if (saveError) console.warn("lesson-whiteboard: حفظ المرحلة الأولى فشل:", saveError.message);
        }

        return NextResponse.json({
          ok: true,
          whiteboard: appendMode ? { ...lesson, chapters: lesson.chapters.slice(0, 2) } : lesson,
          cached: false,
          ...(appendMode ? { appended: true } : {}),
          saved,
          cost: stageIndex === 0 ? cost : 0,
          tier,
          sourceKind: source.kind,
          degraded,
          stage: { index: stageIndex, total },
          ...(stageIndex === 0
            ? { stageToken: createStageToken({ userId: user.id, dayId, sourceHash, total }) }
            : {}),
        });
      } catch (e) {
        if (stageIndex === 0 && guard) await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        const mapped = aiErrorResponse(e);
        if (mapped) return mapped;
        throw e;
      }
    }

    /* ── 🧩 وضع فصول-كمراحل (2026-12-18): لما المصدر سلايدات (محاضرة/ملف/درس)
        والفصول أكتر من واحد — نفس عقد المراحل بالظبط: نداء لكل **فصل**،
        كريديت في الفصل الأول بس، تذكرة HMAC للباقي، والقلم يبدأ يكتب أول
        فصل فورًا بينما الباقي بيتولد ورا بعضه.
        الفصل اللي يفشل محاولتين بيرجع chapterFailed=true (HTTP 200) —
        الكلاينت بيسجل العنوان وبيكمل، والدرس بيتولد كله من غير 502 صلب.
        دي معمارية Gamma/NotebookLM: اللوحة ثابتة والقلم بيكتب جزء جزء. ── */
    if (slides.length > 0) {
      const chapterPlans = planChaptersFromSlides(
        slides.map((s) => ({
          title: s.title,
          text: s.text,
          source: s.source === "lecture" ? ("lecture" as const) : ("files" as const),
        })),
      );
      if (chapterPlans.length > 1) {
        const total = chapterPlans.length;
        if (stageIndex < 0) stageIndex = 0; // نداء بدون stage ⇒ أول فصل (توافق الكلاينت القديم)
        if (stageIndex >= total) return badRequest("رقم الفصل خارج نطاق الشرح.", "BAD_STAGE");
        const chapterSourceHash = hashSourceText(slidesToPromptText(slides));
        if (stageIndex > 0) {
          // فصل مدفوع مسبقًا — تذكرة صالحة بس، بدون أي حجز كريدت جديد.
          const tokenOk = verifyStageToken(stageTokenRaw, { userId: user.id, dayId, sourceHash: chapterSourceHash, total });
          if (!tokenOk) {
            return NextResponse.json(
              { error: { message: "جلسة التوليد انتهت أو التذكرة مش صالحة — ابدأ من الأول.", code: "STAGE_TOKEN_INVALID" } },
              { status: 403 }
            );
          }
        }

        const { subject, level } = await loadSubject(supabase, day.config_id);
        const usage = resolveUsageRequestContext(req, user.id, { feature: "lesson-whiteboard" });
        const tier = await resolveServiceTier(supabase, user.id);
        const cost = getCreditCost(steer?.mode === "deep" ? "whiteboard-deep" : "whiteboard");

        let guard: Awaited<ReturnType<typeof guardAiAccessAndReserve>> | null = null;
        if (stageIndex === 0) {
          const candidates = routeCandidates("whiteboard_tutor");
          const hasEnt = async (k: string, v: string) => {
            const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
            return Boolean(data);
          };
          const accessible = await filterAccessibleModels(candidates, hasEnt);
          if (accessible.length === 0 && candidates.length > 0) {
            return NextResponse.json(
              { error: { message: "الميزة دي محتاجة صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
              { status: 403 }
            );
          }
          guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b", {
            cost,
          });
          if (!guard.ok) return guard.response;
        }

        try {
          const deepMode = steer?.mode === "deep";
          const chapterMaxTokens = deepMode ? CHAPTER_MAX_TOKENS_DEEP : CHAPTER_MAX_TOKENS_STANDARD;
          const planItem = chapterPlans[stageIndex];
          const plan = buildWhiteboardTeachingPlan({
            subject,
            topic: `${topic} — الفصل ${stageIndex + 1} من ${total}`,
            sourceText: `${planItem.text ?? ""}\n${transcriptText}`.slice(0, 4_000),
            level,
          });
          const imageCatalog = buildImageCatalog(materialRow);
          const chapterMessages = buildWhiteboardChapterMessages({
            topic,
            subject,
            chapterIndex: stageIndex,
            chapterCount: total,
            plan: planItem,
            transcriptExcerpt: transcriptExcerptForChapter(transcriptText, planItem.title) ||
              (stageIndex === 0 ? transcriptText.slice(0, 600) : ""),
            prevTitle: stageIndex > 0 ? chapterPlans[stageIndex - 1].title : undefined,
            teachingPlan: plan.planText,
            imageCatalog,
            steer,
            wantQuiz: stageIndex % 3 === 1,
            deep: deepMode,
          });

          // محاولتان لنفس نداء الفصل — الثانية بعد تجديد نافذة TPM (فلسفة المسار الموحد).
          let chapter: WhiteboardChapter | null = null;
          let completion: Awaited<ReturnType<typeof aiRouter.completeChat>> | null = null;
          let lastError = "";
          for (let attempt = 0; attempt < 2 && !chapter; attempt++) {
            if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 2_000));
            try {
              const c = await aiRouter.completeChat("whiteboard_tutor", {
                messages: chapterMessages,
                temperature: 0.2,
                maxTokens: chapterMaxTokens,
                usage,
              });
              const parsedChapter = parseWhiteboardChapter(c.content ?? "", topic);
              if (parsedChapter.ok) {
                chapter = parsedChapter.chapter;
                completion = c;
                await recordAiOperation(supabase, {
                  userId: user.id,
                  provider: c.provider,
                  model: c.model,
                  taskType: "whiteboard_tutor",
                  status: "completed",
                  usage: c.usage,
                  contentLength: c.content?.length ?? 0,
                });
              } else {
                lastError = parsedChapter.error;
                chapterMessages.push(
                  { role: "assistant", content: (c.content ?? "").slice(0, 4_000) },
                  { role: "user", content: `الـ JSON الفصل ده فيه مشكلة: ${parsedChapter.error} — أعد توليد الـ JSON كاملًا صحيحًا بنفس القواعد.` },
                );
              }
            } catch (e) {
              lastError = e instanceof Error ? e.message.slice(0, 160) : String(e);
            }
          }

          // 🛟 فشل الفصل بعد المحاولتين ⇒ HTTP 200 مع chapterFailed — الديناميكية:
          //    الطالب بيشوف باقي الفصول بيتولد فورًا، والعنوان بيتسجل كناقص.
          if (!chapter) {
            console.warn(`lesson-whiteboard: فصل ${stageIndex + 1}/${total} «${planItem.title}» فشل — بيكمل من غيره:`, lastError);
            return NextResponse.json({
              ok: true,
              chapterFailed: true,
              whiteboard: null,
              cost: stageIndex === 0 ? cost : 0,
              tier,
              sourceKind: source.kind,
              stage: { index: stageIndex, total, title: planItem.title },
              ...(stageIndex === 0
                ? { stageToken: createStageToken({ userId: user.id, dayId, sourceHash: chapterSourceHash, total }) }
                : {}),
            });
          }

          const lesson: WhiteboardLesson = layoutWhiteboardLesson({ version: 1, topic, lang: "ar", chapters: [chapter] });
          if (lectureTitle) lesson.lectureTitle = lectureTitle;
          sanitizeWhiteboardImages(lesson, imageCatalog);
          if (imageCatalog) lesson.imageFileId = imageCatalog.fileId;

          // حفظ الفصل الأول (مقاومة للانقطاع) — الدمج النهائي بيتحفظ بـ PATCH من الكلاينت.
          // 📌 append: ممنوع الحفظ.
          let saved = false;
          if (stageIndex === 0 && !appendMode) {
            const now = new Date().toISOString();
            const { error: saveError } = await supabase.from("lesson_content").upsert(
              { user_id: user.id, day_id: dayId, whiteboard: lesson, updated_at: now },
              { onConflict: "user_id,day_id" }
            );
            saved = !saveError;
            if (saveError) console.warn("lesson-whiteboard: حفظ الفصل الأول فشل:", saveError.message);
          }

          return NextResponse.json({
            ok: true,
            whiteboard: appendMode ? { ...lesson, chapters: lesson.chapters.slice(0, 2) } : lesson,
            cached: false,
            ...(appendMode ? { appended: true } : {}),
            saved,
            cost: stageIndex === 0 ? cost : 0,
            tier,
            sourceKind: source.kind,
            degraded: false,
            stage: { index: stageIndex, total, title: planItem.title },
            ...(stageIndex === 0
              ? { stageToken: createStageToken({ userId: user.id, dayId, sourceHash: chapterSourceHash, total }) }
              : {}),
          });
        } catch (e) {
          if (stageIndex === 0 && guard) await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
          const mapped = aiErrorResponse(e);
          if (mapped) return mapped;
          throw e;
        }
      }
    }

    const { subject, level } = await loadSubject(supabase, day.config_id);
    const usage = resolveUsageRequestContext(req, user.id, { feature: "lesson-whiteboard" });

    /* ── الصلاحية والتكلفة: الباقات المدفوعة (basic/pro/ultra) مسموحة،
        والتكلفة حسب النمط والمصدر: عادي 3، شرح AI ‏5،
        🎬 شرح مفصّل (~5 دقايق) 12 — يغطي أي مصدر. التفاصيل بترجع للكلاينت. ── */
    const tier = await resolveServiceTier(supabase, user.id);
    const cost = getCreditCost(
      steer?.mode === "deep" ? "whiteboard-deep" : source.kind === "ai" ? "whiteboard-ai" : "whiteboard"
    );

    // حجز كريدت واحد — نفس نمط راوتات التوليد (server-generated requestId).
    const candidates = routeCandidates("whiteboard_tutor");
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };
    const accessible = await filterAccessibleModels(candidates, hasEnt);
    if (accessible.length === 0 && candidates.length > 0) {
      return NextResponse.json(
        { error: { message: "الميزة دي محتاجة صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
        { status: 403 }
      );
    }
    const guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b", {
      cost,
    });
    if (!guard.ok) return guard.response;

    try {
      /* 🤖 مصدر «شرح بالذكاء الاصطناعي»: نداء أول يكتب شرح المدرّس للموضوع
         (داخل نفس الحجز — التكلفة 5 بتغطي النداءين)، وبعده يتحول لسلايدات. */
      if (source.kind === "ai") {
        const aiSource = await aiRouter.completeChat("whiteboard_tutor", {
          messages: buildWhiteboardAiSourceMessages({ topic, subject, level, hint: aiHint }),
          temperature: 0.3,
          maxTokens: 3_000,
          usage,
        });
        slides = slidesFromText(aiSource.content ?? "", topic, "ai");
        if (slides.length === 0) {
          return NextResponse.json(
            { error: { message: "شرح الذكاء الاصطناعي طلع فاضي — جرّب تاني أو اختار مصدر تاني.", code: "INVALID_AI_OUTPUT" } },
            { status: 502 }
          );
        }
        await recordAiOperation(supabase, {
          userId: user.id,
          provider: aiSource.provider,
          model: aiSource.model,
          taskType: "whiteboard_tutor",
          status: "completed",
          usage: aiSource.usage,
          contentLength: aiSource.content?.length ?? 0,
        });
      }

      /* 🎓 خطة المدرّس التكيفية — أسلوب المادة + نوع المحتوى + المرحلة،
         من عينة السلايدات والتفريغ (نفس نداء التوليد — صفر تكلفة إضافية). */
      const plan = buildWhiteboardTeachingPlan({
        subject,
        topic,
        sourceText: `${slidesToPromptText(slides)}\n${transcriptText}`.slice(0, 4_000),
        level,
      });

      /* 🖼️ كتالوج صور الملف الأصلي — نفس النداء، صفر تكلفة.
         (الـ steer اتباسب بدري فوق — عند مصدر الطلب مباشرة.) */
      const imageCatalog = buildImageCatalog(materialRow);

      /* 🧩 التوليد المجزأ (2026-12-18): سلايد = فصل، وكل فصل بنداء صغير متتابع
         (≈2.5-4k توكن بدل 4-7.5k في نداء واحد) — زي معماارية Gamma/NotebookLM.
         فصل فاشل بيتجرب تاني ثم بيتساب والدرس بيكمل (partial) — مفيش خطأ صلب
         إلا لو كل الفصول فشلت.
         🛟 لو مفيش سلايدات أصلًا ⇒ مسار النداء الموحد بميزانية التوكنز. */
      const chapterPlans = planChaptersFromSlides(
        slides.map((s) => ({
          title: s.title,
          text: s.text,
          source: s.source === "lecture" ? ("lecture" as const) : ("files" as const),
        })),
      );
      const deepMode = steer?.mode === "deep";
      const chapterMaxTokens = deepMode ? CHAPTER_MAX_TOKENS_DEEP : CHAPTER_MAX_TOKENS_STANDARD;
      const lessonChapters: WhiteboardChapter[] = [];
      const missingChapters: string[] = [];
      let degraded = false;

      if (chapterPlans.length > 0) {
        for (let i = 0; i < chapterPlans.length; i++) {
          const planItem = chapterPlans[i];
          const chapterMessages = buildWhiteboardChapterMessages({
            topic,
            subject,
            chapterIndex: i,
            chapterCount: chapterPlans.length,
            plan: planItem,
            transcriptExcerpt: transcriptExcerptForChapter(transcriptText, planItem.title) ||
              (i === 0 ? transcriptText.slice(0, 600) : ""),
            prevTitle: i > 0 ? chapterPlans[i - 1].title : undefined,
            teachingPlan: plan.planText,
            imageCatalog,
            steer,
            // سؤال تفاعلي في فصل من كل تلاتة — زي القاعدة القديمة (2-3 للدرس).
            wantQuiz: i % 3 === 1,
            deep: deepMode,
          });

          let done = false;
          let lastError = "";
          for (let attempt = 0; attempt < 2 && !done; attempt++) {
            if (attempt > 0) {
              // نفس فلسفة المسار الموحد: انتظار قصير قبل إعادة الفصل —
              // نافذة الـ TPM بتجدد بدل ما نضغط على نفس المفتاح فورًا.
              await new Promise((resolve) => setTimeout(resolve, 2_000));
            }
            try {
              const completion = await aiRouter.completeChat("whiteboard_tutor", {
                messages: chapterMessages,
                temperature: 0.2,
                maxTokens: chapterMaxTokens,
                usage,
              });
              const parsedChapter = parseWhiteboardChapter(completion.content ?? "", topic);
              if (parsedChapter.ok) {
                lessonChapters.push(parsedChapter.chapter);
                await recordAiOperation(supabase, {
                  userId: user.id,
                  provider: completion.provider,
                  model: completion.model,
                  taskType: "whiteboard_tutor",
                  status: "completed",
                  usage: completion.usage,
                  contentLength: completion.content?.length ?? 0,
                });
                done = true;
              } else {
                lastError = parsedChapter.error;
                // محاولة تصحيح: نبعت الرد الفاسد ونطلب إعادة توليد الفصل بس.
                chapterMessages.push(
                  { role: "assistant", content: (completion.content ?? "").slice(0, 4_000) },
                  { role: "user", content: `الـ JSON الفصل ده فيه مشكلة: ${parsedChapter.error} — أعد توليد الـ JSON كاملًا صحيحًا بنفس القواعد.` },
                );
              }
            } catch (e) {
              // 429/5xx/انقطاع — المحاولة التانية بتلاقي مرشّحين تانيين في الراوت.
              lastError = e instanceof Error ? e.message.slice(0, 160) : String(e);
            }
          }
          if (!done) {
            console.warn(`lesson-whiteboard: فصل ${i + 1}/${chapterPlans.length} «${planItem.title}» فشل — هيتركّب من غيره:`, lastError);
            missingChapters.push(planItem.title);
          }
        }
      } else {
        /* 🛟 مفيش سلايدات أصلًا ⇒ النداء الموحد بميزانية التوكنز (fitWhiteboardPrompt) —
           الفصول المولدة بتتركب مع باقي الدرس بنفس القواعد. */
        const { parsed, finalCompletion, degraded: deg } = await generateWhiteboardCompletion({
          ctx: {
            topic,
            subject,
            slidesText: "",
            contextText: transcriptText,
            lang: "ar",
            teachingPlan: plan.planText,
            imageCatalog,
            steer,
          },
          usage,
        });
        degraded = deg;
        if (parsed.ok) {
          lessonChapters.push(...parsed.lesson.chapters);
          await recordAiOperation(supabase, {
            userId: user.id,
            provider: finalCompletion.provider,
            model: finalCompletion.model,
            taskType: "whiteboard_tutor",
            status: "completed",
            usage: finalCompletion.usage,
            contentLength: finalCompletion.content?.length ?? 0,
          });
        } else {
          console.error("lesson-whiteboard: المسار الموحد رجّع JSON غير صالح:", parsed.error);
        }
      }

      if (lessonChapters.length === 0) {
        // كل الفصول/المسار الموحد فشل ⇒ الخطأ الوحيد اللي لسه بيرجّع خطأ.
        console.error("lesson-whiteboard: مفيش أي فصل صالح — فشل التوليد كليًا");
        throw new AiProviderError("Whiteboard generation failed: no usable chapters", 502, "groq");
      }

      let lesson: WhiteboardLesson = layoutWhiteboardLesson({
        version: 1,
        topic,
        lang: "ar",
        chapters: lessonChapters,
      });
      if (missingChapters.length > 0) {
        lesson.partial = true;
        lesson.missingChapters = missingChapters.slice(0, 8);
      }
      // ربط السبورة بالمحاضرة — بيتعرض للطالب جوه السبورة.
      if (lectureTitle) lesson.lectureTitle = lectureTitle;
      // 🖼️ صور الملف الأصلي: تنقية ضد الكتالوج + ربط الملف بالدرس.
      sanitizeWhiteboardImages(lesson, imageCatalog);
      if (imageCatalog) lesson.imageFileId = imageCatalog.fileId;

      // المحاسبة: كل نداء فصل (والمسار الموحد) اتسجل فوق — مفيش سجل إجمالي.

      // حفظ مع الدرس — إعادة التشغيل بعدين بلا أي تكلفة. فشل الحفظ ما يمنعش العرض.
      // 📌 append: ممنوع الحفظ — الدرس المحفوظ يفضل زي ما هو.
      const now = new Date().toISOString();
      const { error: saveError } = appendMode
        ? { error: null }
        : await supabase.from("lesson_content").upsert(
        {
          user_id: user.id,
          day_id: dayId,
          whiteboard: lesson,
          updated_at: now,
        },
        { onConflict: "user_id,day_id" }
      );
      if (saveError) {
        console.warn("lesson-whiteboard: الحفظ فشل (migration ناقصة؟):", saveError.message);
      }

      return NextResponse.json({
        ok: true,
        whiteboard: appendMode ? { ...lesson, chapters: lesson.chapters.slice(0, 2) } : lesson,
        cached: false,
        ...(appendMode ? { appended: true } : {}),
        saved: !saveError,
        cost,
        tier,
        sourceKind: source.kind,
        /** 🛟 true = التوليد نجح من محاولة Fallback ببرومبت مضغوط بعد رفض المزوّدين. */
        degraded,
      });
    } catch (e) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      throw e;
    }
  } catch (error) {
    // غياب سرّ توقيع المراحل = تهيئة ناقصة: 503 واضح بدل 500 عامة (الكريدت اترجّع في الـcatch الداخلي).
    if (error instanceof MissingWhiteboardStageSecretError) {
      console.error("lesson-whiteboard POST error:", error.message);
      return NextResponse.json(
        { error: { message: "خدمة توليد المراحل غير مهيأة على الخادم — حاول لاحقًا.", code: "SERVICE_UNCONFIGURED" } },
        { status: 503 }
      );
    }
    if (error instanceof AiRouteError) {
      // 🛟 الـ Fallback نفسه فشل — كل المزودين/المفاتيح مشغولين. رسالة واضحة
      // بدل 500 غامضة، والكريدت بيرجع تلقائي (الاسترجاع في الـ throw أعلاه).
      console.error("lesson-whiteboard: كل مرشحي الـ AI فشلوا:", error.reasons);
      return NextResponse.json(
        {
          error: {
            message:
              "خدمة الذكاء الاصطناعي مشغولة دلوقتي على كل المفاتيح — حاول تاني بعد دقيقة. ماتحسبش أي كريدت.",
            code: "PROVIDERS_BUSY",
          },
        },
        { status: 429 }
      );
    }
    if (error instanceof AiProviderError) {
      const isRate = error.status === 429;
      alertOwnerOfError({
        route: "/api/lesson/whiteboard",
        code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
        httpStatus: isRate ? 429 : 502,
        message: error.message,
        provider: error.provider,
        userId: alertUserId ?? undefined,
        userEmail: alertUserEmail ?? undefined,
      });
      return NextResponse.json(
        {
          error: {
            message: isRate
              ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
              : "حصل خطأ أثناء توليد الشرح المرئي. حاول تاني.",
            code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
          },
        },
        { status: isRate ? 429 : 502 }
      );
    }
    console.error("lesson-whiteboard POST error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء توليد الشرح المرئي.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

/**
 * ✏️ PATCH — حفظ تعديلات الطالب على السبورة (تحريك عناصر / كتابة بالقلم).
 * الجسم: { dayId, whiteboard } — الدرس كامل بعد التعديل، بيتحقق منه عبر
 * parseWhiteboardLesson (نفس بوابة المولِّد) قبل الحفظ. بدون تكلفة كريديت.
 */
export async function PATCH(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`lesson-whiteboard:edit:${user.id}`, 60, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const dayId = typeof body?.dayId === "string" ? clampText(body.dayId, 64).trim() : "";
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const lesson = readWhiteboardLesson(body?.whiteboard);
    if (!lesson || !lesson.chapters.length) {
      return badRequest("درس السبورة اللي بيتحفظ غير صالح.", "BAD_WHITEBOARD");
    }

    const { error: saveError } = await supabase.from("lesson_content").upsert(
      {
        user_id: user.id,
        day_id: dayId,
        whiteboard: lesson,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,day_id" }
    );
    if (saveError) {
      console.warn("lesson-whiteboard PATCH: الحفظ فشل:", saveError.message);
      return NextResponse.json(
        { error: { message: "الحفظ فشل — حاول تاني.", code: "SAVE_FAILED" } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, whiteboard: lesson });
  } catch (error) {
    console.error("lesson-whiteboard PATCH error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء الحفظ.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}
