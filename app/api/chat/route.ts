import { NextResponse, after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { alertOwnerOfError } from "@/lib/owner/error-alerts";
import { recordAiOperation } from "@/lib/ai/operations";
import { suggestAgentFromText } from "@/lib/ai/agents";
import { buildAdaptiveDirectives, buildMagiclySystemPrompt, getStudentContext, getStudentWeaknesses, getStudyToolFacts, parseMode, MAGICLY_MODES, rememberSessionContext, type MagiclyContextInput } from "@/lib/magicly-ai";
import { buildMemoryDirective } from "@/lib/magic/memory";
import { buildWorkspaceSourceContext } from "@/lib/ai/workspace-source-context";
import { extractCitations } from "@/lib/ai/chat-citations";
import { userHasExamSources } from "@/lib/ai/exam-sources";
import { getWorkspaceDigest } from "@/lib/workspace/digest";
import { classifyChatIntent } from "@/lib/ai/chat-intent";
import { buildFeedbackDirective, isBareContinuationMessage, isThanksMessage, isUnderstoodMessage, sanitizeActiveSourceHint, detectTaskHint, isReExplainRequest, recordAdaptiveOutcome } from "@/lib/ai/understanding";
import { buildStudentContextBlock } from "@/lib/ai/prompt-builder";
import { selectStrategy, temperatureForStrategy, type TeachingStrategy } from "@/lib/ai/prompt-architecture";
import type { PromptDataBlock } from "@/lib/ai/prompt-architecture";
import { containsExamSignal } from "@/lib/exam-request";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import {
  consumeChatMessageSlot,
  refundChatMessageSlot,
  bumpChatDailyUsage,
  CHAT_ROLLING_LIMIT,
  CHAT_ROLLING_WINDOW_HOURS,
} from "@/lib/ai/chat-usage";
import { chatCreditCostForModel } from "@/lib/ai/chat-model-pricing";
import { PROVIDER_COST_RATES } from "@/lib/ai/pricing-config";
import type { AiProviderName } from "@/lib/ai/types";
import { refreshModelStateCache } from "@/lib/ai/model-state";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels, CURRENT_AI_MODEL } from "@/lib/ai/model-access";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { createServiceClient } from "@/lib/supabase/admin";
import { extractLearningMemoryFromTurnMetered } from "@/lib/ai/learning-memory";
import {
  buildExamAnswer,
  buildExamHref,
  detectExamRequestFromHistory,
} from "@/lib/exam-request";
import {
  formatStudentSnippets,
  getRecentQuestions,
  retrieveStudentSnippets,
} from "@/lib/ai/student-retrieval";

export const maxDuration = 60;

/** أقصى عدد رسايل بنمررها للموديل (الأحدث بس). */
const MAX_MESSAGES = 30;
/** أقصى طول لأي رسالة واحدة. */
const MAX_MESSAGE_CHARS = 8000;

type IncomingMessage = { role?: unknown; content?: unknown };

export async function POST(req: Request) {
  try {
    // ١) لازم يكون مسجّل دخول — الراوت ده كان مفتوح للعالم كله
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    // ٢) حدّ استخدام لكل مستخدم عشان فاتورة Groq
    const limited = await checkRateLimit(`chat:${user.id}`, 20, 60_000, "message");
    if (limited) return limited;

    // ٢.٥) 💳 **قرار المنتج الملزم — وصول الشات من محفظة Credits الموحدة**:
    // كوتة الاشتراك القديمة (consume_subscription_quota — messages_per_2h)
    // اتشالت من مسار الشات. هي كانت ترفض مستخدم Free عند استهلاك الحصة أو
    // فشل الـ RPC (fail-closed) برسالة «شوف الباقات» — حتى لو محفظته فيها
    // كريدتس. من الآن:
    //   - الدفع = حجز من المحفظة الموحدة عبر guardAiAccessAndReserve (402
    //     INSUFFICIENT_CREDITS لو الرصيد لا يكفي — مش «اشترك»).
    //   - الحد الوحيد للعنفة = النافذة المنزلقة 100 رسالة/5 ساعات على السيرفر
    //     (consumeChatMessageSlot — بعد فلاتر الصلاحيات تحت).
    //   - الاشتراك يحدد المزايا والموديلات المؤهلة فقط (entitlement filter).

    // ٢.٦) تحديث حالة الموديلات من الداتابيز (Phase 2) — تبديلات الأدمن
    // (enabled/priority/daily_limit في ai_models) بقت بتأثر فعليًا في الراوتر.
    // TTL ٣٠ ثانية + fail-open موثق، فمفيش ضربة DB مع كل رسالة.
    await refreshModelStateCache();

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: { message: "البيانات المبعوتة غير صالحة." } },
        { status: 400 }
      );
    }

    const { messages, mode, context } = body as {
      messages?: unknown;
      mode?: unknown;
      context?: MagiclyContextInput;
      conversationId?: unknown;
      systemInstruction?: unknown;
    };
    const conversationId = typeof (body as { conversationId?: unknown }).conversationId === "string"
      ? clampText((body as { conversationId: string }).conversationId, 80)
      : "";

    // systemInstruction اختياري (الكويزات: BossFight/CommunityQuiz بيبعتوه) —
    // مهمّة خاصة تُلحق بعد برومبت الشخصية والسياق، **مش بديل** ليهم.
    // سقف2000 حرف + تنظيف أحرف التحكم (بيتبعت من كودنا لكن نحمّي الحدود).
    const systemInstruction =
      typeof (body as { systemInstruction?: unknown }).systemInstruction === "string"
        ? clampText((body as { systemInstruction: string }).systemInstruction, 2000)
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
            .trim()
        : "";

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: { message: "مفيش رسايل مبعوتة." } },
        { status: 400 }
      );
    }

    // ٣) تنضيف الرسايل: الأدوار المسموحة بس، ونص مقصوص
    const safeMessages = (messages as IncomingMessage[])
      .slice(-MAX_MESSAGES)
      .filter(
        (m) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim().length > 0
      )
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: clampText(m.content, MAX_MESSAGE_CHARS),
      }));

    if (safeMessages.length === 0) {
      return NextResponse.json(
        { error: { message: "مفيش رسايل صالحة للإرسال." } },
        { status: 400 }
      );
    }

    // الـ prompt بقى على السيرفر. الكلاينت يمرر سياقًا محدودًا فقط، لكن
    // مصدر الحقيقة (التقدم والدرس) يُقرأ من حساب المستخدم نفسه.
    const studentContext = await getStudentContext(supabase, user.id, context ?? {});
    const latestMessage = safeMessages.at(-1)?.content ?? "";

    // ── طلب امتحان ⇒ تنفيذ فوري (من غير سؤال توضيحي ومن غير نداء موديل)
    //
    // ⚠️ **التاريخ مش الرسالة الأخيرة**: المساعد كان بيدخل في حلقة مفرغة
    //    («كام سؤال؟» → «5» → «المادة إيه؟» → «عربي» → «كام سؤال؟» تاني)
    //    لأن كل نداء كان بيقرا آخر رسالة بس. بنجمع البيانات من كل
    //    المحادثة: «عايز امتحان» + «5» + «عربي» ⇒ امتحان عربي من 5.
    //
    // ⚠️ **الشات مش form**: أول ما الطالب يطلب امتحان (حتى لو ناقصه عدد
    //    أو مادة) بنبعتله زر المولّد فورًا وهو بيكمّل الباقي في الشاشة.
    const examRequest = detectExamRequestFromHistory(safeMessages);
    if (examRequest?.active) {
      // 🌍 عنده ملفات؟ ⇒ «موضوع عام» مش الخيار الأفضل (نفتح تاب الملفات).
      //    مافيش ملفات ⇒ نفتح المولّد على تاب «موضوع عام» بمفرغ.
      const hasSources = await userHasExamSources(supabase, user.id);
      const topicMode = !hasSources && Boolean(examRequest.subject);
      const answer = buildExamAnswer(examRequest, new URL(req.url).origin, { hasSources });
      const savedId = await saveTurn(supabase, user.id, conversationId, latestMessage, answer);
      return NextResponse.json({
        choices: [{ message: { content: answer } }],
        actions: [
          {
            label: topicMode ? "افتح مولّد موضوع عام" : "افتح مولّد الامتحان",
            href: buildExamHref(examRequest, { topic: topicMode }),
          },
        ],
        ...(savedId ? { conversationId: savedId } : {}),
      });
    }
    // 🧭 Phase 1 (1.3) — نفس إشارات السياق بتاعة unified-ai: المصدر النشط hint غير موثوق
    //    بيتنضّف قبل الاستخدام، والملكية بتتحقق server-side جوّه buildWorkspaceSourceContext.
    const chatSourceHint = sanitizeActiveSourceHint((context as Record<string, unknown>) ?? {});
    const intentResult = classifyChatIntent(latestMessage, {
      activeSourceId: chatSourceHint.activeSourceId,
      activeSourceFamily: chatSourceHint.activeSourceFamily,
    });
    // 🎯 Phase 3.2 — نية المهمة وإعادة الشرح (regex صفري التكلفة).
    const taskHint = detectTaskHint(latestMessage);
    const isReExplain = isReExplainRequest(latestMessage);
    const modeIsExplicit = typeof mode === "string" && (MAGICLY_MODES as readonly string[]).includes(mode);
    const selectedMode = parseMode(mode, latestMessage, intentResult.intent);
    // 🎯 الاستراتيجية تُحسم هنا مرة واحدة عبر selectStrategy نفسها المستخدمة
    //    في التجميع — فالـ temperature يتطابق مع البرومبت دايمًا.
    const strategyOverride: TeachingStrategy = selectStrategy({
      explicitMode: modeIsExplicit ? selectedMode : null,
      chatIntent:
        intentResult.intent === "WORKSPACE_SEARCH" || intentResult.intent === "RECORDED_LECTURES_SEARCH"
          ? intentResult.intent
          : null,
      taskHint,
      isReExplain,
      fallback: "teaching",
    });
    // ⚠️ **البحث في الملفات** شغّال في نوايتين:
    //    `WORKSPACE_SEARCH` (طلب محتوى من مصدر) و`RECORDED_LECTURES_SEARCH`
    //    (طلب عن تسجيل/تفريغ) — التانية كانت **بتتشال** (مفيش بحث).
    const allowFileSearch =
      intentResult.intent === "WORKSPACE_SEARCH" ||
      intentResult.intent === "RECORDED_LECTURES_SEARCH";
    const toolFacts = await getStudyToolFacts(supabase, user.id, context ?? {}, latestMessage, {
      allowFileSearch,
    });
    let workspaceDigest: string | null = null;
    try {
      workspaceDigest = await getWorkspaceDigest(supabase, user.id);
    } catch (e) {
      console.error("[chat] digest failed:", e);
    }

    // 📚 **استرجاع دائم من ملفات الطالب** — مش مربوط بنية «بحث في الملفات»:
    //    سؤال محتوى عادي («اشرحلي اللي اتقال عن white lesion») كان بيجاوب
    //    من معلومة لأنه مبيعديش على فلتر النية. fail-open دايماً: فشل DB
    //    بيرجّع بلا مقتطفات والشات مكمل عادي.
    let snippetBlock = "";
    try {
      snippetBlock = formatStudentSnippets(
        await retrieveStudentSnippets(supabase, user.id, latestMessage)
      );
    } catch (e) {
      console.error("[chat] student retrieval failed:", e);
    }
    // 🧠 ذاكرة أسئلة الطالب عبر المحادثات — «بيسأل عن إيه قبل كده».
    let recentQuestions: string[] = [];
    try {
      recentQuestions = await getRecentQuestions(supabase, user.id);
    } catch (e) {
      console.error("[chat] recent questions failed:", e);
    }

    // ⚠️⚠️ **محتوى المصدر المملوك** (2026-11-12) — ده الجزء الناقص:
    //    الـ digest فيه **أسماء** بس (عنوان + تاريخ)، والبحث بيحطّ
    //    ٥٠٠ حرف. ⇒ سؤال عام عن محاضرة («اشرحلي اللي اتقال عن الـ white
    //    lesion») كان بيجاوب من **معلومة**.
    //    ⇒ بنحقن نص المصدر بالكامل (٨٠٠٠ حرف) لما الـ resolver يلاقي
    //    مصدر مملوك للطالب.
    let sourceContext = "";
    // 📎 Citations (المرحلة 2) — المصدر النشط ونصه لاستخراج الأدلة بعد الرد.
    let activeSource: { family: "lecture" | "material"; sourceId: string; title: string } | null = null;
    if (allowFileSearch) {
      try {
        const built = await buildWorkspaceSourceContext({
          supabase,
          userId: user.id,
          message: latestMessage,
        });
        if (built.ok && built.context) {
          sourceContext = built.context;
          activeSource = { family: built.source.family, sourceId: built.source.id, title: built.source.title };
        } else {
        }
      } catch (e) {
        console.error("[chat] source context failed:", e);
      }
    }

    // 🏗️ Phase 2.4 — تجميع واحد عبر Prompt Architecture (نفس مسار unified-ai):
    //    بيانات ملف الطالب ككتلة Zone 2، وقواعد الامتحان عند إشارة امتحان فقط.
    let profileBlock: PromptDataBlock | null = null;
    try {
      profileBlock = await buildStudentContextBlock(user.id);
    } catch (e) {
      console.warn("[chat] student profile data failed, falling back to base system prompt:", e);
    }
    // 🙏 Phase 3.6.3 — الشكر/تأكيد الفهم (regex صفري): null لو فيه طلب جديد.
    //    F4 — «كمّل» المجردة: توجيه استكمال فقط مع شرح سابق فعلي في التاريخ.
    const feedbackDirective = buildFeedbackDirective(
      {
        taskHint,
        isReExplain,
        thanks: isThanksMessage(latestMessage),
        understood: isUnderstoodMessage(latestMessage),
        wantsContinue: isBareContinuationMessage(latestMessage),
      },
      latestMessage,
      {
        hasPriorAssistant: (Array.isArray(messages) ? messages : []).some(
          (m) => (m as { role?: unknown })?.role === "assistant",
        ),
      },
    );
    // 🎓📈 Phase 3.6.2/3.6.4 — حسم تكييف التدريس من بيانات سيرفر موثوقة فقط
    //    (StudentContext + user_weaknesses + كشف regex للرسالة) مع عدادات مجمعة.
    const adaptive = buildAdaptiveDirectives(
      studentContext,
      latestMessage,
      await getStudentWeaknesses(supabase, user.id),
    );
    recordAdaptiveOutcome({
      domain: adaptive.domain,
      domainSource: adaptive.domainSource,
      levelDirective: Boolean(adaptive.levelDirective),
      feedbackDirective: Boolean(feedbackDirective),
    });
    const system = buildMagiclySystemPrompt(studentContext, selectedMode, toolFacts, workspaceDigest, recentQuestions, {
      // 📚 Phase 4.1 (F5) — المقتطفات بيانات غير موثوقة تدخل Zone 2 داخل
      //    untrustedEnvelope (نفس عنوان مسار unified-ai) — فقط لما مفيش مصدر
      //    كامل مُحقن (عشان ما نزعّجش الموديل بمصدرين متنافسين على نفس الرمز).
      dataBlocks: [
        ...(profileBlock ? [profileBlock] : []),
        ...(!sourceContext && snippetBlock
          ? [{ label: "مقتطفات ذات صلة من ملفات الطالب", content: snippetBlock }]
          : []),
      ],
      // ⚠️ **محتوى المصدر** (Phase 4.1 — F5): يظل **آخر ما يقرأه الموديل** (recency —
      //    يلغي «المعلومة دي مش موجودة عندي» حتى لو في المصدر) لكنه الآن داخل
      //    untrustedEnvelope عبر lateDataBlocks — القرب من الرد لا يرفع ثقته.
      lateDataBlocks: sourceContext
        ? [{ label: "محتوى المصدر المطلوب — من حساب الطالب", content: sourceContext }]
        : [],
      examRequestRules: containsExamSignal(latestMessage),
      // 🧭 Phase 1 → استراتيجية التدريس: الوضع الصريح يغلب؛ لما يكون مستنتجًا
      //    ونية الفهم بحث في الملفات ⇒ تحليل مصدر بدل شرح عام.
      modeIsExplicit,
      chatIntent:
        intentResult.intent === "WORKSPACE_SEARCH" || intentResult.intent === "RECORDED_LECTURES_SEARCH"
          ? intentResult.intent
          : null,
      // 🎯 Phase 3.2 — نفس الاستراتيجية المحسومة فوق (تطابق temperature والبرومبت).
      taskHint,
      isReExplain,
      strategy: strategyOverride,
      // 🎓 Phase 3.6.2/3.6.3 — توجيه المجال والمستوى (بيانات سيرفر فقط —
      //    العميل لا يرسل شيئًا).
      domainDirective: adaptive.domainDirective,
      levelDirective: adaptive.levelDirective,
      // systemInstruction (اختياري — مهمة خاصة من مستدعين داخليين موثوقين)
      // يدخل Zone 1 بدل اللصق بعد البيانات، والمصدر يظل آخر ما يقرأه الموديل.
      extraInstructions: [
        ...(systemInstruction ? [`--- مهمة خاصة ---\n${systemInstruction}`] : []),
        // 🙏 Phase 3.6.3 — الشكر/تأكيد الفهم: الطلب الجديد أولوية دائمًا
        //    (ترجع null عنده) — وإلا توجيه قصير في Zone 1.
        ...(feedbackDirective ? [feedbackDirective] : []),
        // 🧠 ذاكرة حيّة — ماجيك يرجّع بالحقائق طبيعي ومايسألش عن المعروف.
        ...(buildMemoryDirective(studentContext.memories ?? [], studentContext.firstName ?? null)
          ? [buildMemoryDirective(studentContext.memories ?? [], studentContext.firstName ?? null) as string]
          : []),
      ],
    });
    // Phase 4.1 (F5) — الإلحاقان النصيان بعد التجميع (محتوى المصدر + المقتطفات)
    //   اترحّلا إلى dataBlocks/lateDataBlocks فوق — مفيش أي لصق بعد Zone 2.
    void rememberSessionContext(supabase, user.id, studentContext, safeMessages.at(-1)?.content ?? "");

    // Phase H: entitlement filter (403 قبل أي دفع) + 💬 حد النافذة المنزلقة + 💳 حجز المحفظة
    const candidates = routeCandidates("chat");
    if (candidates.length === 0) {
      // لا يوجد موديل متاح للمهمة إطلاقًا (إعداد سيرفر) — ليس مشكلة صلاحيات ولا رصيد.
      return NextResponse.json(
        { error: { message: "الخدمة غير متاحة حاليًا. حاول لاحقًا.", code: "MODEL_NOT_AVAILABLE" } },
        { status: 503 }
      );
    }
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };
    const accessible = await filterAccessibleModels(candidates, hasEnt);
    if (accessible.length === 0) {
      // صلاحية الموديل فقط — مش اشتراك ولا رصيد: المستخدم ممكن يدفع بالكريدتس
      // لو الموديل المطلوب gated، أو يرجّع لموديل أساسي.
      return NextResponse.json(
        { error: { message: "هذا الموديل يتطلب صلاحية غير متوفرة لديك. اختر موديلًا أساسيًا أو اشترِ الصلاحية من المتجر.", code: "MODEL_ENTITLEMENT_REQUIRED" } },
        { status: 403 }
      );
    }

    // 💬 حد العنفة المنزلق (100 رسالة / 5 ساعات) — ذري على السيرفر، وليس حصة
    //    دفع. لو اتعدى والمحفظة فيها كريدتس، الرسالة توضّح أن ده حد مؤقت.
    const slot = await consumeChatMessageSlot(supabase, user.id);
    if (!slot.allowed) {
      if (slot.kind === "degraded") {
        return NextResponse.json(
          { error: { message: slot.reasonAr, code: "CHAT_LIMIT_UNAVAILABLE" } },
          { status: 503 }
        );
      }
      const retryAfterSec = slot.resetAt
        ? Math.max(1, Math.ceil((new Date(slot.resetAt).getTime() - Date.now()) / 1000))
        : undefined;
      return NextResponse.json(
        {
          error: {
            message: slot.reasonAr,
            code: "CHAT_RATE_LIMIT_REACHED",
            retryAt: slot.resetAt,
            used: slot.used,
            limit: slot.limit,
            remaining: 0,
          },
        },
        {
          status: 429,
          ...(retryAfterSec ? { headers: { "Retry-After": String(retryAfterSec) } } : {}),
        }
      );
    }

    // 💳 الدفع من المحفظة الموحدة — الكريدتس هي مصدر الحقيقة الوحيد.
    //    السعر حسب الموديل المطلوب (سُلّم 1/2/4 — lib/ai/chat-model-pricing).
    //    skipUserWindowLimit: الشات يفرض حده المنزلق الخاص (100/5h) فوق —
    //    مافيش داعي لحد النافذة العام (30 نص/2h) على نفس المسار.
    const chatCost = chatCreditCostForModel(accessible[0]?.model ?? CURRENT_AI_MODEL);
    const guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? CURRENT_AI_MODEL, {
      skipUserWindowLimit: true,
      cost: chatCost,
    });
    if (!guard.ok) {
      // الرصيد/الحدود رفضت قبل تنفيذ المزوّد ⇒ شغلة الرسالة ترجّع (مقبولة؟ لا).
      await refundChatMessageSlot(supabase, user.id, slot.messageId);
      return guard.response;
    }

    let completion;
    try {
      // 🧾 Phase 5-C3 (pilot) — توليد هوية الطلب المنطقي **مرة واحدة**
      // هنا، عند حدّ الطلب. وبعدين بتتنقّل زي ما هي لكل محاولة مزوّد
      // جوه `completeChatInner` — من غير ما تتغيّر (مافيش أي حد بيكتب
      // فيها). `attemptNo` هو الوحيد اللي بيتغيّر بين المحاولات.
      //
      // ⚠️ **سلوك محفوظ 100%:** السطر ده بيقرا header وبيولّد UUID فقط.
      //   مافيش تغيير في الـ guard ولا الـ limits ولا الـ credit ولا
      //   ترتيب المزوّدين ولا الـ fallback ولا شكل الرد.
      const usage = resolveUsageRequestContext(req, user.id);

      completion = await aiRouter.completeChat("chat", {
        messages: [{ role: "system", content: system }, ...safeMessages],
        // 🎯 Phase 3.3 — temperature حسب الاستراتيجية (0.25 للحساب/الكود).
        temperature: temperatureForStrategy(strategyOverride),
        usage,
      });
    } catch (error) {
      // فشل المزوّد ⇒ استرجاع الكريدت (مرة واحدة — idempotent) + شغلة الرسالة.
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      await refundChatMessageSlot(supabase, user.id, slot.messageId);
      await bumpChatDailyUsage(supabase, user.id, {
        model: accessible[0]?.model ?? CURRENT_AI_MODEL,
        creditsConsumed: 0,
        creditsRefunded: chatCost,
      });
      if (!(error instanceof AiProviderError)) throw error;
      // 🔎 أخطاء مميّزة: السبب الحقيقي يوصل للواجهة كما هو (لا ترجمة لـ«اشترك»).
      const isRate = error.status === 429;
      const isUnavailable = error.status === 503;
      const isTimeout = error.reasonCode === "TIMEOUT" || error.status === 408;
      alertOwnerOfError({
        route: "/api/chat",
        code: isTimeout ? "REQUEST_TIMEOUT" : isRate ? "PROVIDER_RATE_LIMIT" : isUnavailable ? "PROVIDER_UNAVAILABLE" : "PROVIDER_ERROR",
        httpStatus: isTimeout ? 504 : isUnavailable ? 503 : isRate ? 429 : 502,
        message: error.message,
        provider: error.provider,
        userId: user.id,
        userEmail: user.email ?? undefined,
      });
      return NextResponse.json(
        {
          error: {
            message: isTimeout
              ? "استغرق الرد وقتًا أطول من المسموح. حاول تاني."
              : isRate
                ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
                : isUnavailable
                  ? "مزوّد الذكاء الاصطناعي غير متاح حاليًا. حاول تاني بعد قليل."
                  : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.",
            code: isTimeout
              ? "REQUEST_TIMEOUT"
              : isRate
                ? "PROVIDER_RATE_LIMIT"
                : isUnavailable
                  ? "PROVIDER_UNAVAILABLE"
                  : "PROVIDER_ERROR",
          },
        },
        { status: isTimeout ? 504 : isUnavailable ? 503 : isRate ? 429 : 502 }
      );
    }

    const data = completion.payload;
    const answer = completion.content;
    await recordAiOperation(supabase, { userId: user.id, provider: completion.provider, model: completion.model, taskType: "chat", status: "completed", usage: completion.usage, contentLength: completion.content.length });

    // 💳 تسوية المحفظة (سياسة السجل الحالي: الحجز = الخصم النهائي لكل رسالة —
    //    بسعر الموديل المطلوب) + التتبع اليومي (تقارير فقط — لا يمس المحفظة).
    //    تكلفة المزوّد تُحسب من الأسعار الموثقة فقط — غير المعروفة تبقى
    //    غير معروفة (null) ولا تُختلق أبدًا.
    const inputTokens = Math.max(0, Math.floor(completion.usage?.promptTokens ?? 0));
    const outputTokens = Math.max(0, Math.floor(completion.usage?.completionTokens ?? 0));
    const rates = PROVIDER_COST_RATES[completion.provider as AiProviderName];
    const inputRate = rates ? rates.input_tokens : null;
    const outputRate = rates ? rates.output_tokens : null;
    const providerCostKnown =
      typeof inputRate === "number" && typeof outputRate === "number" && (inputTokens > 0 || outputTokens > 0);
    const estimatedProviderCostUsd = providerCostKnown
      ? (inputTokens / 1_000_000) * (inputRate as number) + (outputTokens / 1_000_000) * (outputRate as number)
      : null;
    await bumpChatDailyUsage(supabase, user.id, {
      model: completion.model,
      creditsConsumed: chatCost,
      providerCostUsd: estimatedProviderCostUsd,
      providerCostKnown,
      inputTokens,
      outputTokens,
    });

    // الحفظ best-effort: لو migration المحادثات لسه ما اتشغلتش، الشات
    // يفضل شغّال ولا نحرم الطالب من الرد بسبب ميزة تاريخ إضافية.
    // 📎 Citations (المرحلة 2) — أدلة حرفية من المصدر، بلا نداء إضافي.
    const chatCitations = extractCitations(answer, activeSource, sourceContext);
    const savedConversationId = await saveTurn(
      supabase,
      user.id,
      conversationId,
      safeMessages.at(-1)?.content ?? "",
      answer,
      chatCitations
    );

    // Keep durable-memory extraction off the critical response path. Every
    // additional provider call is metered: the shared helper reserves credits
    // before the extraction LLM call, skips silently when the student cannot
    // afford the reserve, and refunds on extraction failure. Direct route
    // tests have no after() request scope, so they do not trigger an
    // untracked provider call.
    const learnFromTurn = () => {
      const usage = resolveUsageRequestContext(req, user.id);
      const run = async () => {
        try {
          await extractLearningMemoryFromTurnMetered({
            supabase: createServiceClient(),
            userId: user.id,
            userText: latestMessage,
            assistantText: answer,
            usage,
            extract: async ({ prompt, system, usage: memoryUsage }) => {
              const extraction = await aiRouter.completeChat("chat", {
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: prompt },
                ],
                ...(memoryUsage ? { usage: memoryUsage } : {}),
              });
              return { ok: true, answer: extraction.content };
            },
          });
        } catch (error) {
          console.warn("[chat] learning memory extraction failed (non-blocking):", error);
        }
      };
      try {
        after(run);
      } catch {
        // Best-effort only; never delay or fail the student's answer.
      }
    };
    learnFromTurn();

    return NextResponse.json({
      ...data,
      // 🛡️ الرد النصي المختصر — بعض العملاء كانوا بيقرأوه من هنا
      //   والباقي من choices[0].message.content (الـ payload الخام).
      //   الراية دي بتضمن إن مافيش عميل يرجّع رد فاضي.
      answer: completion.content,
      conversationId: savedConversationId || undefined,
      // 📎 Citations — الاقتباسات الموثّقة لرسالة المساعدة دي.
      ...(chatCitations.length > 0 ? { citations: chatCitations } : {}),
      suggestedAgent: suggestAgentFromText(safeMessages.at(-1)?.content ?? "") ?? undefined,
      // 💳 شفافية الفوترة للـ UI: المحفوظ/المسدد/المسترجع + الاستخدام الفعلي.
      billing: {
        creditsReserved: chatCost,
        creditsSettled: chatCost,
        creditsRefunded: 0,
        model: completion.model,
        provider: completion.provider,
        inputTokens,
        outputTokens,
        estimatedProviderCostUsd,
        providerCostKnown,
        rolling: {
          used: slot.used,
          remaining: slot.remaining,
          limit: slot.limit ?? CHAT_ROLLING_LIMIT,
          resetAt: slot.resetAt,
          windowHours: CHAT_ROLLING_WINDOW_HOURS,
        },
      },
    });
  } catch (error) {
    console.error("chat route error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء الاتصال.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

/**
 * حفظ دور المحادثة — best-effort (فشلها ما بيحرمش الطالب من الرد).
 *
 * ⚠️ **ليها دالة مستقلة**: المسار السريع (طلب امتحان مكتمل) بيرجّع من غير
 *    نداء موديل، فلازم يحفظ الدور بنفس منطق المسار العادي.
 *
 * @returns معرف المحادثة بعد الحفظ، أو نص فاضي لو الحفظ فشل.
 */
async function saveTurn(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
  userMessage: string,
  answer: string,
  citations?: unknown
) {
  if (!answer) return "";
  try {
    let savedId = conversationId;
    if (savedId) {
      const { data: ownedConversation } = await supabase
        .from("chat_conversations")
        .select("id")
        .eq("id", savedId)
        .eq("user_id", userId)
        .maybeSingle();
      // معرف محادثة من حساب آخر لا يُستخدم أبدًا، حتى لو عرفه عميل
      // خبيث؛ ننشئ جلسة جديدة بدل تلويث تاريخ المستخدم الآخر.
      if (!ownedConversation) savedId = "";
    }
    if (!savedId) {
      const { data: conversation } = await supabase
        .from("chat_conversations")
        .insert({ user_id: userId, title: userMessage.slice(0, 80) || "محادثة جديدة" })
        .select("id")
        .single();
      savedId = conversation?.id ?? "";
    }
    if (savedId) {
      await supabase.from("chat_messages").insert([
        { conversation_id: savedId, user_id: userId, role: "user", content: userMessage },
        { conversation_id: savedId, user_id: userId, role: "assistant", content: answer, ...(citations && Array.isArray(citations) && citations.length > 0 ? { citations } : {}) },
      ]);
      await supabase
        .from("chat_conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", savedId)
        .eq("user_id", userId);
    }
    return savedId;
  } catch (saveError) {
    console.warn("chat: could not save conversation", saveError);
    return "";
  }
}
