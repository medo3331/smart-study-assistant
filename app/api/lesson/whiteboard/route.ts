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
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { resolveServiceTier } from "@/lib/ai/service-registry";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { alertOwnerOfError } from "@/lib/owner/error-alerts";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { extractSegments } from "@/lib/lesson/citations";
import { readSourceMaterial } from "@/lib/lesson/source-material";
import { splitMarkdownSections } from "@/lib/lesson/outline";
import {
  buildWhiteboardAiSourceMessages,
  type WhiteboardSteer,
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

    // 🎯 مصدر الشرح — الطالب بيختاره قبل التوليد (lesson/lecture/text/ai).
    const source = parseWhiteboardSource(body);
    if (!source.ok) return badRequest(source.error, source.code);
    // 🎛️ تحكيم الطالب (نمط مفصّل/عمق/فصول/تركيز) — بدري عشان التكلفة.
    const steer = parseSteer(body);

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
        .slice(0, 120)
        .map((s) => s.text)
        .join(" ");
      slides = slidesFromText(transcriptText, lectureTitle ?? topic, "lecture");
      if (slides.length === 0) {
        return badRequest(
          "المحاضرة دي مالهاش تفريغ نصّي — ارفع محاضرة متفصّحة أو اختار مصدر تاني.",
          "NO_SOURCE"
        );
      }
    } else if (source.kind === "text") {
      // 📝 نص ملصوق — الطالب هو مصدر المادة.
      slides = slidesFromText(source.text, topic, "text");
    } else {
      // 🤖 شرح بالذكاء الاصطناعي — الموديل يكتب الشرح بعد حجز الكريديت (تكلفة أعلى).
      aiHint = source.text;
    }

    const { subject, level } = await loadSubject(supabase, day.config_id);
    const usage = resolveUsageRequestContext(req, user.id);

    /* ── الصلاحية والتكلفة: الباقات المدفوعة (basic/pro/ultra) مسموحة،
        والتكلفة حسب النمط والمصدر: عادي 3، شرح AI ‏5،
        🎬 شرح مفصّل (~5 دقايق) 12 — يغطي أي مصدر. التفاصيل بترجع للكلاينت. ── */
    const tier = await resolveServiceTier(supabase, user.id);
    const cost = getCreditCost(
      steer?.mode === "deep" ? "whiteboard-deep" : source.kind === "ai" ? "whiteboard-ai" : "whiteboard"
    );

    // حجز كريدت واحد — نفس نمط راوتات التوليد (server-generated requestId).
    const candidates = routeCandidates("chat");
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
        const aiSource = await aiRouter.completeChat("chat", {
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
        void recordAiOperation(supabase, {
          userId: user.id,
          provider: aiSource.provider,
          model: aiSource.model,
          taskType: "chat",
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
         إلا لو كل الفصول فشلت. */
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
          try {
            const completion = await aiRouter.completeChat("chat", {
              messages: chapterMessages,
              temperature: 0.2,
              maxTokens: chapterMaxTokens,
              usage,
            });
            const parsedChapter = parseWhiteboardChapter(completion.content ?? "", topic);
            if (parsedChapter.ok) {
              lessonChapters.push(parsedChapter.chapter);
              void recordAiOperation(supabase, {
                userId: user.id,
                provider: completion.provider,
                model: completion.model,
                taskType: "chat",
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
            // 429/5xx/انقطاع — النداء التالي بيحاول على مرشّح تاني في الراوت.
            lastError = e instanceof Error ? e.message.slice(0, 160) : String(e);
            if (attempt === 1) break;
          }
        }
        if (!done) {
          console.warn(`lesson-whiteboard: فصل ${i + 1}/${chapterPlans.length} «${planItem.title}» فشل — هيتركّب من غيره:`, lastError);
          missingChapters.push(planItem.title);
        }
      }

      if (lessonChapters.length === 0) {
        // كل الفصول فشلت ⇒ الخطأ القديم (الوحيد اللي لسه بيرجّع خطأ).
        console.error("lesson-whiteboard: كل الفصول فشلت في التوليد المجزأ");
        throw new AiProviderError("Whiteboard generation failed: all chapters failed", 502, "groq");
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

      // المحاسبة اتعملت لكل نداء فصل فوق — هنا مفيش نداء إجمالي.

      // حفظ مع الدرس — إعادة التشغيل بعدين بلا أي تكلفة. فشل الحفظ ما يمنعش العرض.
      const now = new Date().toISOString();
      const { error: saveError } = await supabase.from("lesson_content").upsert(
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
        whiteboard: lesson,
        cached: false,
        saved: !saveError,
        cost,
        tier,
        sourceKind: source.kind,
      });
    } catch (e) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      throw e;
    }
  } catch (error) {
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
