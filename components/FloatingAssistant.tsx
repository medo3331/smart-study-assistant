"use client";

// components/FloatingAssistant.tsx
//
// 🤖 Magic في كل الموقع — الفقاعة العائمة السريعة (Quick Bubble).
//
// مش مجرد لينك للشات: Magic (الشخصية الكرتونية) بيفتح نافذة صغيرة في نفس
// الصفحة — تسأله أي حاجة سريعة وهو عارف انت فين (بيبعت الـ pathname كسياق)،
// ويرد سطرين عمليين يساعدوك تستخدم الموقع/تذاكر. لو الموضوع محتاج شغل أعمق
// (ملفات، امتحانات، أدوات) بيحولك للشات الكامل بزر واحد.
//
// ⚡ نفس الـ API الموحد (/api/unified-ai) — نفس أدوات Magic Agent والكريديت
//    بيتحسب من السيرفر زي الشات بالظبط.

import { usePathname, useRouter } from "next/navigation";
import { X, SendHorizontal, MessageCircle, Mic, Settings2, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTtsConfirm } from "@/hooks/useTtsConfirm";
import MagicAvatar from "@/components/MagicAvatar";
import { AgentArtifacts } from "@/components/unified-ai/AgentArtifacts";
import { MessageContent } from "@/components/unified-ai/MessageContent";
import { UsageStatus } from "@/components/unified-ai/UsageStatus";
import type { AgentArtifact } from "@/lib/agent/actions";
import {
  buildOnboardingSteps,
  nextOnboardingStep,
  onboardingProgress,
  type OnboardingSnapshot,
} from "@/lib/magic/onboarding";
import {
  MAGIC_STYLES,
  magicVoiceElevenId,
  normalizeMagicStyleId,
  type MagicStyleId,
} from "@/lib/magic/magic-styles";
import MagicPersonaPicker from "@/components/MagicPersonaPicker";
import { mapChatError } from "@/lib/chat-errors";
import { usePlanQuota, notifyCreditsChanged } from "@/lib/upsell/use-plan-quota";

/* 🏅 شريط إحصائيات مصغّر — بيتجاب مرة واحدة أول تحميل (stats/tasks/nudge)
   من نفس API ترحيب الداشبورد — بدون AI. بيتجاب من الأول عشان اسم الطالب
   يكون جاهز للترحيب الصوتي أول ما يفتح الفقاعة. */
interface QuickStats {
  name: string | null;
  streak: number;
  level: number;
  openTasks: number;
  nudge: string | null;
  onboarding: OnboardingSnapshot | null;
}

/* 🔔 رسايل Magic الاستباقية (المرحلة 4) — بتتجاب مرة واحدة عند التحميل
   من /api/magic/proactive (بدون AI): امتحان قريب، مهمة عدّى ميعادها،
   إنقاذ سلسلة، رجوع بعد غياب. السيرفر نفسه بيطبّق cooldowns والسقف. */
interface ProactiveNudge {
  kind: string;
  title: string;
  body: string;
  href: string;
}

function useProactiveNudges(enabled: boolean): ProactiveNudge[] {
  const [nudges, setNudges] = useState<ProactiveNudge[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/magic/proactive");
        const data = await res.json();
        if (alive && Array.isArray(data?.nudges)) {
          setNudges(data.nudges.slice(0, 2) as ProactiveNudge[]);
        }
      } catch {
        // بدون رسايل — الفقاعة تشتغل عادي
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled]);
  return nudges;
}

function useQuickStats(enabled: boolean): QuickStats | null {
  const [stats, setStats] = useState<QuickStats | null>(null);
  useEffect(() => {
    if (!enabled || stats) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/magic/greeting");
        const data = await res.json();
        const g = data?.greeting;
        if (alive && g) {
          // 🎯 الاسم بيجي كحقل جاهز — والتفكيك من الجملة fallback للتوافق القديم
          const name =
            typeof g.name === "string" && g.name.trim()
              ? g.name.trim()
              : typeof g.greeting === "string"
                ? (g.greeting.match(/يا ([^!]+)!/)?.[1] ?? null)
                : null;
          setStats({
            name,
            streak: g.stats?.streak ?? 0,
            level: g.stats?.level ?? 1,
            openTasks: Array.isArray(g.tasks) ? g.tasks.length : 0,
            nudge: typeof g.nudge === "string" ? g.nudge : null,
            onboarding: (data?.onboarding as OnboardingSnapshot | undefined) ?? null,
          });
        }
      } catch {
        // بدون إحصائيات — الفقاعة تشتغل عادي
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return stats;
}

const pageHint = (pathname: string): string => {
  if (pathname.startsWith("/lesson/")) return "في نقطة مش واضحة في الدرس؟";
  if (pathname.startsWith("/dashboard")) return "عشان نراجع خطتك النهارده؟";
  if (pathname.startsWith("/assessment") || (pathname.startsWith("/onboarding") && new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("step") === "assess")) return "محتاج مساعدة في بناء الخطة؟";
  if (pathname.startsWith("/exams")) return "محتاج مساعدة في الامتحانات؟";
  if (pathname.startsWith("/notes")) return "مساعدة في نوتاتك؟";
  if (pathname.startsWith("/missions")) return "نرتب مهامك النهارده؟";
  if (pathname.startsWith("/games")) return "لعبة تقدّمك؟ ولا نذاكر شوية الأول؟ 🎮";
  if (pathname.startsWith("/store")) return "سؤال عن الباقات أو الرصيد؟";
  return "محتاج مساعدة في مذاكرتك؟";
};

/* 🎛️ أزرار الأوامر السريعة — الصلاحيات المباشرة لماجيك: بضغطة واحدة
   ينفّذ أمر كامل (خطة، اختبار، مهام) من غير ما الطالب يكتب حرف.
   + أمر سياقي حسب الصفحة اللي الطالب واقف فيها. */
const QUICK_COMMANDS: ReadonlyArray<{ label: string; text: string }> = [
  { label: "📄 اعمل لي خطة", text: "اعمل لي خطة مذاكرة" },
  { label: "🎯 اختبرني", text: "اختبرني" },
  { label: "📋 مهامي", text: "مهامي" },
];

function pageQuickCommand(pathname: string): { label: string; text: string } | null {
  if (pathname.startsWith("/lesson") || pathname.startsWith("/lectures")) return { label: "📝 لخّص الدرس", text: "لخّص الدرس ده" };
  if (pathname.startsWith("/exams")) return { label: "⏱️ خطة لامتحاني", text: "اعمل لي خطة مراجعة للامتحان" };
  if (pathname.startsWith("/notes")) return { label: "📄 حول نوتي لملف", text: "حول نوتة لي ملخص PDF" };
  if (pathname.startsWith("/dashboard")) return { label: "🔄 راجع خطتي", text: "راجع معايا خطتي النهارده" };
  return null;
}

/* 🧭 أزرار التحويل الذكية — بتظهر تحت رد ماجيك لو الكلام بيلمس صفحة:
   قال «خطة» → زر لصفحة الخطط، قال «امتحان» → زر للامتحانات، وهكذا.
   فماجيك مش بس بيرد — بيحولك للمكان اللي ينفّذ فيه الكلام. */
const NAV_SUGGESTIONS: ReadonlyArray<{ re: RegExp; label: string; href: string; emoji: string }> = [
  { re: /خطة|الجدول|جدولك|برنامجك/, label: "افتح خطتي", href: "/dashboard/planner", emoji: "📄" },
  { re: /امتحان|المراجعة النهائية|الفاينل/, label: "امتحاناتي", href: "/exams", emoji: "🎯" },
  { re: /مهام|المهمة|تاسك/, label: "مهامي", href: "/missions", emoji: "📋" },
  { re: /يوم مذاكرتي|ابدأ المذاكرة|ذاكر دلوقتي/, label: "يوم مذاكرتي", href: "/study-day", emoji: "⏱️" },
  { re: /نوتة|النوت|ملخص|ملف/, label: "نوتاتي", href: "/notes", emoji: "📓" },
];

/* 🎙️ التعرف على الصوت — Web Speech API (مجاني، في المتصفح، بدون كلفة سيرفر). */
interface SpeechResultLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: SpeechResultLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

interface QuickMsg {
  role: "user" | "assistant";
  content: string;
  creditsUsed?: number;
  artifacts?: AgentArtifact[];
}

/** موضع الفقاعة القابل للسحب — localStorage عشان تفضل في مكانها. */
const MAGIC_POS_KEY = "magic-float-pos";
const MAGIC_ONBOARDING_KEY = "magic-onboarding-done";
function loadMagicPos(): { x: number; y: number } | null {
  try {
    const raw = window.localStorage.getItem(MAGIC_POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { x: number; y: number };
    return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  } catch {
    return null;
  }
}
/** خطوات «ابدأ صح» اللي خلصت بضغطة — محفوظة على الجهاز (تجربة/استكشاف). */
function loadManualSteps(): string[] {
  try {
    const arr = JSON.parse(window.localStorage.getItem(MAGIC_ONBOARDING_KEY) || "[]");
    return Array.isArray(arr) ? arr.filter((x: unknown): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
/** تثبيت الموضع جوه حدود الشاشة (الفقاعة 56px + هامش). */
function clampMagicPos(x: number, y: number): { x: number; y: number } {
  const m = 8;
  const maxX = Math.max(m, window.innerWidth - 64 - m);
  const maxY = Math.max(m, window.innerHeight - 64 - m);
  return { x: Math.min(Math.max(m, x), maxX), y: Math.min(Math.max(m, y), maxY) };
}

/** 🔊 الترحيب اليومي — مرة واحدة في اليوم على أي صفحة (مفتاح التاريخ في localStorage). */
const MAGIC_GREETED_KEY = "magic-greeted-date";
function isGreetedToday(): boolean {
  try {
    return window.localStorage.getItem(MAGIC_GREETED_KEY) === new Date().toDateString();
  } catch {
    return false;
  }
}
function markGreetedToday() {
  try {
    window.localStorage.setItem(MAGIC_GREETED_KEY, new Date().toDateString());
  } catch { /* ignore */ }
}

export function FloatingAssistant() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<QuickMsg[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);
  // 🏅 الإحصائيات بتتجاب من التحميل الأول (مش مع الفتح) — عشان اسم الطالب
  //    يكون جاهز للترحيب الصوتي.
  // ── 🧭 خطوات «ابدأ صح» — الخطوات اللي بضغطة بتتحفظ محليًا، واللي بالداتا بتتحسب ──
  const [manualSteps, setManualSteps] = useState<string[]>(() =>
    typeof window === "undefined" ? [] : loadManualSteps()
  );
  const completeOnboardingStep = (id: string) =>
    setManualSteps((m) => {
      if (m.includes(id)) return m;
      const next = [...m, id];
      try { window.localStorage.setItem(MAGIC_ONBOARDING_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });

  const quickStats = useQuickStats(true);
  const proactiveNudges = useProactiveNudges(true);
  // 📊 عداد الاستهلاك — النافذة المنزلقة والرصيد من نفس مصدر السيرفر
  //    (/api/me/plan-quota) اللي بيستخدمه الشات الكامل — بيتحدث تلقائيًا
  //    مع حدث ai-credits-changed (وبنبعته نحن بعد كل رسالة).
  const quotaData = usePlanQuota().data;
  const quotaChat = quotaData?.chat ?? null;

  // ── 🧵 جلسة ماجيك المستمرة — نفس نظام سيشن ChatGPT: كل رسايل الفقاعة
  //     بتروح لنفس المحادثة (عندها ذاكرة وتاريخ)، والسيرفر بيرجّع آخر 8
  //     رسايل عشان تكمل من حيث وقفنا.
  const [sessionId, setSessionId] = useState<string | null>(null);
  const sessionLoadedRef = useRef(false);
  useEffect(() => {
    if (sessionLoadedRef.current) return;
    sessionLoadedRef.current = true;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/magic/session");
        if (!res.ok) return;
        const data = await res.json();
        if (alive && data?.ok && typeof data.conversationId === "string") {
          setSessionId(data.conversationId);
          if (Array.isArray(data.messages) && data.messages.length > 0) {
            setMessages(
              (data.messages as Array<{ role: "user" | "assistant"; content: string }>).map((m) => ({
                role: m.role,
                content: m.content,
              }))
            );
          }
        }
      } catch { /* بدون جلسة — الفقاعة تشتغل عادي */ }
    })();
    return () => { alive = false; };
  }, []);
  const startNewSession = async () => {
    setMessages([]);
    setSessionId(null);
    try {
      const res = await fetch("/api/magic/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "new" }),
      });
      const data = await res.json();
      if (data?.ok && typeof data.conversationId === "string") setSessionId(data.conversationId);
    } catch { /* الجلسة الجاية هتتبني تلقائيًا */ }
  };
  // 🧭 خطوات الطالب (Duolingo style) — أول خطوة متعملتش هي المقترحة
  const onboardingSteps = quickStats?.onboarding
    ? buildOnboardingSteps(quickStats.onboarding, manualSteps)
    : null;
  const onboardingNext = onboardingSteps ? nextOnboardingStep(onboardingSteps) : null;
  const onboardingDoneCount = onboardingSteps ? onboardingProgress(onboardingSteps) : 0;
  const [dismissedNudges, setDismissedNudges] = useState<Set<string>>(new Set());
  const activeNudges = proactiveNudges.filter((n) => !dismissedNudges.has(n.kind));
  const dismissNudge = (kind: string) => setDismissedNudges((s) => new Set(s).add(kind));

  // ── 🔊 الترحيب اليومي — أول فتح للموقع في أي صفحة: كارت ترحيب باسم الطالب
  //     مع زر صوت (الصوت بضغطة عشان سياسة autoplay في المتصفحات) — مرة/يوم.
  const [dailyGreeting, setDailyGreeting] = useState<{ text: string; sub: string } | null>(null);
  useEffect(() => {
    if (isGreetedToday()) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/magic/greeting");
        const data = await res.json();
        const g = data?.greeting;
        if (alive && typeof g?.greeting === "string") {
          setDailyGreeting({
            text: g.greeting as string,
            sub: typeof g.sub === "string" ? g.sub : "",
          });
          markGreetedToday();
        }
      } catch { /* من غير ترحيب — الفقاعة تشتغل عادي */ }
    })();
    return () => { alive = false; };
  }, []);
  const dismissDailyGreeting = () => {
    setDailyGreeting(null);
    markGreetedToday();
  };

  // ── 🖐️ سحب الفقاعة في أي مكان على الشاشة (كل الـ hooks قبل أي early return) ──
  // الموضع المحفوظ من جلسة سابقة (localStorage) بيبدأ بيه على طول.
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() =>
    typeof window === "undefined" ? null : loadMagicPos()
  );
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean; cur: { x: number; y: number } } | null>(null);
  // 🪶 أثناء السحب بنحدّث الـ DOM مباشرة (ref) من غير re-render — الـ setState
  //    على كل حركة موس كان بيرسم المكون كله كل بكسل وبيخلي الحركة تقيلة.
  const rootRef = useRef<HTMLDivElement>(null);
  // ── 🔊 الترحيب الصوتي — مرة واحدة في الجلسة، أول فتح (بعد تفاعل المستخدم
  //     فالمتصفح بيسمح بالصوت). TTS من السيرفر مع بديل المتصفح.
  const welcomedRef = useRef(false);
  const welcomeAudioRef = useRef<HTMLAudioElement | null>(null);
  // ── 🎙️ الإدخال الصوتي — كل الـ hooks قبل أي early return ──
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRef = useRef<{ recorder: MediaRecorder; chunks: Blob[] } | null>(null);
  // 🎙️ رسالة واضحة لما المايك يفشل — بدل الصمت اللي يخلي المستخدم يفتكره مكسور.
  const [micNote, setMicNote] = useState<string | null>(null);

  // ── 🔄 تقييم ردود ماجيك — آخر رد بس (هو اللي بيتحسّن منه البرومبت) ──
  const [ratedIdx, setRatedIdx] = useState<number | null>(null);
  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  })();
  const sendFeedback = async (rating: "up" | "down", idx: number) => {
    setRatedIdx(idx);
    try {
      await fetch("/api/magic/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating }),
      });
    } catch { /* التقييم اختياري — الفشل صامت */ }
  };

  // ── 🎛️ الصلاحيات: أوامر سريعة (سياقية) + تحويلات ذكية من آخر رد ──
  const quickCommands = (() => {
    const base = [...QUICK_COMMANDS];
    const ctx = pageQuickCommand(pathname);
    if (ctx) base.push(ctx);
    return base;
  })();
  const navSuggestions = (() => {
    if (lastAssistantIdx < 0) return [];
    const content = messages[lastAssistantIdx].content || "";
    return NAV_SUGGESTIONS.filter((s) => s.re.test(content)).slice(0, 3);
  })();

  // ── 🎭 طباع ماجيك + الصوت — اختيار الطالب نفسه (محفوظ في profiles) ──
  const [personaStyle, setPersonaStyle] = useState<MagicStyleId>("magic");
  const [personaVoice, setPersonaVoice] = useState<string | null>(null);
  const [personaGender, setPersonaGender] = useState<"male" | "female" | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/magic/persona");
        const data = await res.json();
        if (alive && data?.ok) {
          setPersonaStyle(normalizeMagicStyleId(data.style));
          setPersonaVoice(magicVoiceElevenId(data.voice) ? (data.voice as string) : null);
          setPersonaGender(data.gender === "female" ? "female" : data.gender === "male" ? "male" : null);
        }
      } catch { /* الافتراضي — الفقاعة تشتغل عادي */ }
    })();
    return () => { alive = false; };
  }, []);

  /* 🔒 كل الـ hooks لازم تتسجّل قبل أي early return. إخفاء الفقاعة في
     صفحة الشات لا يجب أن يغيّر عدد الـ hooks بين renders. */
  const { request: requestTts, confirmElement: ttsConfirmElement } = useTtsConfirm();

  if (pathname === "/chat") return null;

  async function send(overrideText?: string) {
    const text = (typeof overrideText === "string" ? overrideText : input).trim();
    if (!text || loading) return;
    setInput("");
    setLoading(true);
    setMessages((m) => [...m, { role: "user", content: text }]);
    // 📜 لوولّا الكلام كتر، آخر رسالة تبقى ظاهرة
    setTimeout(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }), 50);
    try {
      const formData = new FormData();
      formData.append("prompt", text);
      // 🧵 نفس الجلسة — الذاكرة والتاريخ بيتبنوا على المحادثة دي كلها
      formData.append(
        "context",
        JSON.stringify({
          page: pathname,
          language: "ar",
          quick: true,
          ...(sessionId ? { conversationId: sessionId } : {}),
        })
      );
      formData.append("language", "ar");
      // 📓 نوتات الطالب من مفكرته المحلية — فشل صامت (الفقاعة سريعة).
      try {
        const { getNotesContextForPrompt } = await import("@/lib/notes/chat-notes-bridge");
        const notesContext = await getNotesContextForPrompt(text);
        if (notesContext) formData.append("notesContext", notesContext);
      } catch { /* بدون نوتات */ }
      const res = await fetch("/api/unified-ai", { method: "POST", body: formData });
      const data = await res.json().catch(() => null);
      // 🔎 السبب الحقيقي من السيرفر — لا ترجمة إلى «اشترك/خلصت الحصة المجانية».
      if (!res.ok) {
        // 🎁 زائر غير مسجّل (401): تجربة مجانية محمية من السيرفر (3 محاولات) ثم توجيه للتسجيل
        if (res.status === 401) {
          const GUEST_LIMIT = 3;
          const STORAGE_KEY = "magicly_landing_chat_used";
          const scheduleRedirect = (delayMs: number) => {
            if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
            redirectTimerRef.current = setTimeout(() => router.push("/welcome?next=/assessment"), delayMs);
          };
          try {
            const demoRes = await fetch("/api/demo/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt: text }),
            });
            const demoData = await demoRes.json().catch(() => null);
            if (demoRes.status === 429) {
              try {
                window.localStorage.setItem(STORAGE_KEY, String(GUEST_LIMIT));
              } catch {}
              setMessages((m) => [
                ...m,
                {
                  role: "assistant",
                  content: "استخدمت محاولاتك المجانية (3/3) 🚀 هحوّلك دلوقتي لصفحة التسجيل عشان تكمل معايا وتستخدم كل المميزات.",
                },
              ]);
              scheduleRedirect(900);
              return;
            }
            if (demoRes.ok && typeof demoData?.answer === "string") {
              const nextUsed = typeof demoData.used === "number" ? demoData.used : GUEST_LIMIT;
              const remaining = typeof demoData.remaining === "number" ? demoData.remaining : 0;
              try {
                window.localStorage.setItem(STORAGE_KEY, String(nextUsed));
              } catch {}
              const reply =
                remaining > 0
                  ? `${demoData.answer}\n\nمتبقي لك ${remaining} من ${GUEST_LIMIT} محاولات مجانية قبل التسجيل.`
                  : `${demoData.answer}\n\nدي كانت آخر محاولة مجانية (${GUEST_LIMIT}/${GUEST_LIMIT}) 🚀 سجّل حسابك مجاناً عشان تكمل المحادثة معايا.`;
              setMessages((m) => [...m, { role: "assistant", content: reply }]);
              if (remaining === 0) scheduleRedirect(1400);
              return;
            }
          } catch {
            // fallback to local message below
          }
          setMessages((m) => [
            ...m,
            { role: "assistant", content: "سجّل حسابك مجاناً عشان تكمل المحادثة مع ماجيك وتستخدم كل المميزات." },
          ]);
          scheduleRedirect(1200);
          return;
        }
        const info = mapChatError(res.status, data);
        setMessages((m) => [...m, { role: "assistant", content: info.message }]);
        return;
      }
      const answer = typeof data?.answer === "string" && data.answer ? data.answer : "حصلت مشكلة مؤقتة — جرب تاني.";
      // 🧵 تبني الجلسة — أول رد بيرجّع id المحادثة، وبعدها كل الرسايل في نفس الخيط
      if (typeof data?.conversationId === "string" && data.conversationId) setSessionId(data.conversationId);
      // 📊 عدّاد الاستهلاك يتحدث فورًا (الفقاعة والشات وباقي العروض)
      notifyCreditsChanged();
      const artifacts = Array.isArray(data?.artifacts) ? (data.artifacts as AgentArtifact[]) : undefined;
      setMessages((m) => [
        ...m,
        {
          role: "assistant",
          content: answer,
          ...(typeof data?.creditsUsed === "number" ? { creditsUsed: data.creditsUsed } : {}),
          ...(artifacts ? { artifacts } : {}),
        },
      ]);
      setTimeout(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }), 50);
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "مشكلة في الاتصال — جرب تاني." }]);
    } finally {
      setLoading(false);
    }
  }

  const handleDragStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const base = pos ?? { x: rect.left, y: rect.top };
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: base.x, origY: base.y, moved: false, cur: base };
  };
  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dx) < 6 && Math.abs(dy) < 6) return; // كليك مش سحب
    d.moved = true;
    d.cur = clampMagicPos(d.origX + dx, d.origY + dy);
    // 🪶 تحديث مباشر — صفر re-render أثناء السحب
    const el = rootRef.current;
    if (el) {
      el.style.left = `${d.cur.x}px`;
      el.style.top = `${d.cur.y}px`;
    }
  };
  const handleDragEnd = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.moved) {
      // الالتزام النهائي بموضع واحد + حفظه — مرة واحدة مش كل حركة
      setPos(d.cur);
      try { window.localStorage.setItem(MAGIC_POS_KEY, JSON.stringify(d.cur)); } catch { /* ignore */ }
      return;
    }
    // مش سحب ⇒ كليك عادي: فتح/قفل + الترحيب الصوتي أول مرة.
    setOpen((v) => {
      if (!v) speakWelcome();
      return !v;
    });
  };

  // ── 🔊 تشغيل أي نص بصوت ماجيك — صوت طبيعي من السيرفر (ElevenLabs أو Groq
  //     Orpheus العربي المجاني) مش صوت المتصفح الـ روبوتي.
  const stopWelcomeAudio = () => {
    if (welcomeAudioRef.current) {
      welcomeAudioRef.current.pause();
      welcomeAudioRef.current = null;
    }
  };
  const playTtsInner = async (text: string) => {
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 🎭 صوت الطالب المختار — لو مفيش، السيرفر ياخد صوت الطباع
        body: JSON.stringify(personaVoice ? { text, voiceId: personaVoice } : { text }),
      });
      if (!res.ok) throw new Error("tts-failed");
      const ct = res.headers.get("content-type") || "";
      const play = (blob: Blob) =>
        new Promise<void>((resolve) => {
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          welcomeAudioRef.current = audio;
          // الإيقاع بيتظبط على السيرفر (voice_settings.speed) — تسريع المشغّل
          // كان بيعمل تشويش/تكسير في الصوت
          audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
          audio.onerror = () => { URL.revokeObjectURL(url); resolve(); };
          void audio.play().catch(() => resolve());
        });
      if (ct.includes("application/json")) {
        const data = (await res.json()) as { segments?: string[] };
        for (const seg of data.segments ?? []) {
          const bytes = Uint8Array.from(atob(seg), (c) => c.charCodeAt(0));
          await play(new Blob([bytes], { type: "audio/wav" }));
        }
      } else {
        await play(await res.blob());
      }
    } catch {
      speakBrowser(text);
    }
  };
  /* 🔊 تأكيد التكلفة قبل أي صوت طويل */
  const playTts = (text: string) => requestTts(text, playTtsInner);
  const speakWelcome = async () => {
    if (welcomedRef.current || typeof window === "undefined") return;
    welcomedRef.current = true;
    const name = quickStats?.name;
    const styleName = MAGIC_STYLES[personaStyle].name;
    // 🚻 صيغ الجنس + 🎭 اسم الطباع المختار — الترحيب بيتبدل على مزاج الطالب
    const hello = personaGender === "female" ? "أهلاً بيكي" : "أهلاً بيك";
    const text = `${hello}${name ? ` يا ${name}` : ""}! أنا ${styleName}، مساعدك الشخصي. ${personaGender === "female" ? "عايزة" : "عايز"} أساعدك إزاي النهاردة؟`;
    await playTts(text);
  };

  // 🔇 بديل المتصفح لو السيرفر فشل — أحسن من الصمت التام.
  const speakBrowser = (text: string) => {
    if (!("speechSynthesis" in window)) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ar-EG";
      window.speechSynthesis.speak(u);
    } catch { /* ignore */ }
  };

  // ── 🎙️ الإدخال الصوتي — تسجيل بالمايك وفهمه بـ Whisper (Groq، مجاني):
  //     بيفهم العامية المصرية أفضل بكتير من التعرف المدمج في المتصفح.
  //     الـ Web Speech API فضل fallback لو MediaRecorder مش متاح.
  const speechSupported = typeof window !== "undefined" && Boolean((window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition);
  const mediaSupported = typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

  const finishRecording = async () => {
    const media = mediaRef.current;
    if (!media) return;
    mediaRef.current = null;
    try { media.recorder.stop(); } catch { /* ignore */ }
    media.recorder.stream.getTracks().forEach((t) => t.stop());
    media.recorder.ondataavailable = null;

    setTranscribing(true);
    try {
      const blob = new Blob(media.chunks, { type: media.recorder.mimeType || "audio/webm" });
      if (blob.size < 1000) {
        setMicNote("التسجيل كان قصير أوي — دوس على المايك وقول سؤالك وبعدها دوس تاني.");
        return; // تسجيل فاضي/قصر أوي
      }
      const form = new FormData();
      form.append("audio", new File([blob], "speech.webm", { type: blob.type || "audio/webm" }));
      const res = await fetch("/api/voice/transcribe", { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      const text = typeof data?.text === "string" ? data.text.trim() : "";
      if (text) {
        setMicNote(null);
        await send(text); // 🗣️ اتكلم ← اتبعت على طول (سريع)
      } else {
        setMicNote("معرفتش أفهم التسجيل — قرّب المايك واتكلم أوضح، أو اكتب سؤالك.");
      }
    } catch {
      setMicNote("حصلت مشكلة في إرسال التسجيل — جرب تاني أو اكتب سؤالك.");
      // فشل الفهم — نسيب الطالب يكتب عادي
    } finally {
      setTranscribing(false);
    }
  };

  const toggleListening = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      void finishRecording();
      return;
    }
    stopWelcomeAudio(); // إيقاف الترحيب لو لسه شغال — المايك له الأولوية
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      // المايك محتاج اتصال آمن (https أو localhost) — غير كده المتصفح بيرفضه صامت
      setMicNote("المايك بيشتغل بس على اتصال آمن (https) — افتح الموقع بـ https أو على localhost.");
      startBrowserRecognition();
      return;
    }
    if (mediaSupported) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          setMicNote(null);
          const recorder = new MediaRecorder(stream);
          const chunks: Blob[] = [];
          recorder.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          mediaRef.current = { recorder, chunks };
          recorder.start();
          setListening(true);
        })
        .catch(() => {
          // رفض إذن المايك — نوضح السبب ونرجع للتعرف المدمج
          setMicNote("اتصال المايك متمنع — اسمح للمايك من أيقونة القفل 🔒 جنب رابط الموقع وبعدها جرب تاني.");
          startBrowserRecognition();
        });
      return;
    }
    startBrowserRecognition();
  };

  const startBrowserRecognition = () => {
    const w = window as SpeechWindow;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setMicNote("متصفحك مش بيدعم التعرف الصوتي المدمج — الأفضل كروم أو إيدج، أو اكتب سؤالك.");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = "ar-EG";
      rec.interimResults = false;
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript ?? "";
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
          // المتصفح بيفهم ويكتب — الإرسال يدوي هنا (فهمه أقل موثوقية)
        }
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => {
        setListening(false);
        setMicNote("التعرف الصوتي المدمج فشل — جرّب تاني أو اكتب سؤالك.");
      };
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  return (
    <div
      ref={rootRef}
      dir="rtl"
      className={pos ? "fixed z-40" : "fixed start-4 bottom-4 z-40 sm:start-6"}
      style={pos ? { left: pos.x, top: pos.y } : undefined}
    >
      {ttsConfirmElement}
      {open && (
        <section
          className="sheet-card card-lift mb-3 flex w-[min(92vw,340px)] flex-col overflow-hidden rounded-2xl border border-rule bg-paper shadow-xl"
          aria-labelledby="floating-assistant-title"
        >
          {/* الهيدر — شخصية Magic (طباعها اختيار الطالب) */}
          <div
            className="flex items-center gap-2 px-3 py-2.5 text-[var(--on-accent)]"
            style={{
              background: `linear-gradient(90deg, ${MAGIC_STYLES[personaStyle].colors[0]}, ${MAGIC_STYLES[personaStyle].colors[1]})`,
            }}
          >
            <MagicAvatar state={loading ? "thinking" : "speaking"} size="sm" />
            <div className="flex-1">
              <h2 id="floating-assistant-title" className="text-sm font-black leading-tight">
                {MAGIC_STYLES[personaStyle].name} {MAGIC_STYLES[personaStyle].emoji}
              </h2>
              <p className="text-[10px] opacity-85">{loading ? "بيفكر..." : pageHint(pathname)}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="rounded-full p-1 hover:bg-white/15"
              aria-label="تغيير شخصية ماجيك والصوت"
            >
              <Settings2 size={15} />
            </button>
            <button
              type="button"
              onClick={() => void startNewSession()}
              className="rounded-full p-1 hover:bg-white/15"
              aria-label="ابدأ جلسة جديدة"
              title="جلسة جديدة — من غير ذاكرة الكلام القديم"
            >
              <Plus size={15} />
            </button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full p-1 hover:bg-white/15" aria-label="إغلاق ماجيك">
              <X size={15} />
            </button>
          </div>

          {/* 🏅 شريط الإحصائيات — Magic شايف تقدمك في أي صفحة */}
          {quickStats && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-rule bg-paper-2 px-3 py-1.5">
              <span
                className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-black text-amber-900"
                style={{ background: "linear-gradient(90deg, #FDE68A, #FBBF24)" }}
              >
                🔥 <span className="tnum">{quickStats.streak.toLocaleString("ar-EG")}</span>
              </span>
              <span
                className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-black text-violet-50"
                style={{ background: "linear-gradient(90deg, #7C3AED, #4F46E5)" }}
              >
                ⭐ م<span className="tnum">{quickStats.level.toLocaleString("ar-EG")}</span>
              </span>
              <span className="inline-flex items-center gap-0.5 rounded-full border border-rule bg-paper px-2 py-0.5 text-[10px] font-black text-ink">
                📋 <span className="tnum">{quickStats.openTasks.toLocaleString("ar-EG")}</span> مهمة مفتوحة
              </span>
            </div>
          )}

          {/* 🧭 خطوات «ابدأ صح» — نمط Duolingo: شريط تقدم + الخطوة الجاية */}
          {onboardingSteps && onboardingNext && (
            <div className="border-b border-rule bg-paper-2 px-3 py-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-black text-ink">🧭 ابدأ صح — خطوة {onboardingDoneCount + 1} من {onboardingSteps.length}</p>
                <span className="tnum text-[10px] font-black text-ink-soft">
                  {onboardingDoneCount.toLocaleString("ar-EG")}/{onboardingSteps.length.toLocaleString("ar-EG")}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-rule/60">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.round((onboardingDoneCount / onboardingSteps.length) * 100)}%`,
                    background: "linear-gradient(90deg, #7C3AED, #4F46E5)",
                  }}
                />
              </div>
              <p className="mt-2 text-[11px] font-black text-ink">{onboardingNext.title}</p>
              <p className="mt-0.5 text-[10px] leading-relaxed text-ink-soft">{onboardingNext.body}</p>
              <button
                type="button"
                onClick={() => {
                  if (!onboardingNext.auto) completeOnboardingStep(onboardingNext.id);
                  router.push(onboardingNext.href);
                }}
                className="mt-1.5 rounded-full px-2.5 py-1 text-[10px] font-black text-white transition hover:opacity-90"
                style={{ background: "linear-gradient(135deg, #7C3AED, #4F46E5)" }}
              >
                {onboardingNext.cta}
              </button>
            </div>
          )}

          {/* 📊 عداد الاستهلاك — الرصيد والنافذة قدام عين الطالب في أي صفحة */}
          {quotaChat && (
            <UsageStatus
              usage={{
                remaining: quotaChat.rolling.remaining,
                limit: quotaChat.rolling.limit,
                resetAt: quotaChat.rolling.resetAt,
                windowHours: quotaChat.rolling.windowHours,
              }}
              credits={quotaData?.credits ?? null}
              creditsToday={quotaData?.creditsTodayTotal ?? null}
              creditsHref="/store"
              className="border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-2"
            />
          )}

          {/* الرسايل */}
          <div ref={listRef} className="max-h-[280px] min-h-[90px] space-y-2 overflow-y-auto px-3 py-3">
            {activeNudges.length > 0 && (
              <div className="space-y-1.5">
                {activeNudges.map((n) => (
                  <div key={n.kind} className="rounded-xl border border-[#7C3AED]/30 bg-[#F5F3FF] p-2">
                    <p className="text-[11px] font-black text-ink">{n.title}</p>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-ink-soft">{n.body}</p>
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => router.push(n.href)}
                        className="rounded-full px-2 py-0.5 text-[9px] font-black text-white"
                        style={{ background: "linear-gradient(135deg, #7C3AED, #4F46E5)" }}
                      >
                        يلا بينا
                      </button>
                      <button type="button" onClick={() => dismissNudge(n.kind)} className="text-[9px] text-ink-soft underline">
                        بعدين
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {messages.length === 0 && (
              <p className="text-xs leading-relaxed text-ink-soft">
                {quickStats?.nudge
                  ? quickStats.nudge
                  : "أهلاً! أنا Magic — اسألني أي حاجة من هنا على السريع: إزاي تستخدم الموقع، تنظّم وقتك، أو تفهم حاجة في مذاكرتك ⚡"}
              </p>
            )}
            {messages.map((msg, i) => (
              <div key={i} className={msg.role === "user" ? "flex justify-start" : "flex justify-end"}>
                <div
                  className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                    msg.role === "user"
                      ? "border border-rule bg-paper-3 text-ink"
                      : "border border-[var(--rule)] bg-[var(--card-primary)] text-ink"
                  }`}
                >
                  {msg.role === "user" ? (
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  ) : (
                    <MessageContent content={msg.content}>
                      {msg.artifacts && msg.artifacts.length > 0 && <AgentArtifacts artifacts={msg.artifacts} />}
                    </MessageContent>
                  )}
                  {msg.role === "assistant" && i === lastAssistantIdx && navSuggestions.length > 0 && (
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {navSuggestions.map((s) => (
                        <button
                          key={s.href}
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            router.push(s.href);
                          }}
                          className="rounded-full px-2 py-0.5 text-[10px] font-black text-white transition hover:opacity-90"
                          style={{ background: "linear-gradient(135deg, #7C3AED, #4F46E5)" }}
                        >
                          {s.emoji} {s.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {typeof msg.creditsUsed === "number" && msg.creditsUsed > 0 && (
                    <span className="mt-1 block text-[9px] text-ink-soft">⚡ {msg.creditsUsed} credit</span>
                  )}
                  {msg.role === "assistant" && i === lastAssistantIdx && !loading && (
                    <span className="mt-1 flex items-center gap-1.5">
                      {ratedIdx === i ? (
                        <span className="text-[9px] text-ink-soft">شكرًا على تقييمك 🌟 — بيتعلّم منه</span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void sendFeedback("up", i)}
                            className="rounded-full border border-rule px-1.5 py-0.5 text-[10px] leading-none text-ink-soft transition hover:text-ink"
                            aria-label="رد مفيد"
                          >
                            👍
                          </button>
                          <button
                            type="button"
                            onClick={() => void sendFeedback("down", i)}
                            className="rounded-full border border-rule px-1.5 py-0.5 text-[10px] leading-none text-ink-soft transition hover:text-ink"
                            aria-label="رد مش مفيد"
                          >
                            👎
                          </button>
                        </>
                      )}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {loading && <p className="text-center text-[10px] text-ink-soft">Magic بيرد...</p>}
          </div>

          {/* 🎭 اختيار الطباع والصوت — نفس المكوّن بتاع صفحة الإعدادات */}
          {showSettings && (
            <div className="border-t border-rule bg-paper-2 px-3 py-2.5">
              <MagicPersonaPicker
                compact
                initialStyle={personaStyle}
                initialVoice={personaVoice}
                onSaved={(s, v) => {
                  setPersonaStyle(s);
                  setPersonaVoice(v);
                }}
              />
            </div>
          )}

          {/* 🎛️ أوامر سريعة — صلاحيات ماجيك بضغطة: خطة / اختبار / مهام + أمر سياقي */}
          {!loading && quickCommands.length > 0 && (
            <div className="flex flex-wrap gap-1 border-t border-rule px-2.5 pb-1 pt-1.5">
              {quickCommands.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => void send(c.text)}
                  className="rounded-full border border-rule bg-paper-2 px-2 py-0.5 text-[10px] font-black text-ink-soft transition hover:border-[var(--accent)] hover:text-ink"
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}

          {/* الإدخال */}
          <div className="flex items-center gap-1.5 border-t border-rule px-2.5 py-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={transcribing ? "بفهم كلامك..." : listening ? "بيقول... اتكلم 🎙️" : "اكتب سؤالك السريع..."}
              className="min-w-0 flex-1 rounded-full border border-rule bg-paper px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              aria-label="سؤال سريع لماجيك"
            />
            {(mediaSupported || speechSupported) && (
              <button
                type="button"
                onClick={toggleListening}
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border transition ${listening ? "border-transparent bg-rose-500 text-white animate-pulse" : "border-rule bg-paper text-ink-soft hover:text-ink"}`}
                aria-label={listening ? "إيقاف التسجيل" : "اتكلم لماجيك"}
              >
                <Mic size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => void send()}
              disabled={loading || !input.trim()}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white transition hover:opacity-90 disabled:opacity-40"
              style={{ background: "linear-gradient(135deg, #7C3AED, #4F46E5)" }}
              aria-label="إرسال"
            >
              <SendHorizontal size={14} />
            </button>
          </div>

          {/* 🎙️ ملاحظة المايك — سبب واضح بدل فشل صامت */}
          {micNote && (
            <p className="border-t border-rule bg-rose-50 px-3 py-1.5 text-[10px] font-bold leading-relaxed text-rose-700">
              {micNote}
            </p>
          )}

          {/* التحويل للشات الكامل */}
          <button
            type="button"
            onClick={() => router.push("/chat")}
            className="flex items-center justify-center gap-1.5 border-t border-rule bg-paper-3 py-2 text-[11px] font-bold text-ink-soft transition hover:bg-paper"
          >
            <MessageCircle size={13} /> موضوع أكبر؟ افتح الشات الكامل
          </button>
        </section>
      )}

      {/* 🔊 كارت الترحيب اليومي — أول فتح للموقع في أي صفحة، مرة واحدة/يوم */}
      {!open && dailyGreeting && activeNudges.length === 0 && (
        <div className="mb-3 w-[min(92vw,300px)] rounded-2xl border border-rule bg-paper p-3 shadow-lg" role="status">
          <div className="flex items-start gap-2">
            <MagicAvatar state="speaking" size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-black leading-relaxed text-ink">{dailyGreeting.text}</p>
              {dailyGreeting.sub && (
                <p className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">{dailyGreeting.sub}</p>
              )}
              <div className="mt-1.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void playTts(dailyGreeting.text)}
                  className="rounded-full px-2.5 py-1 text-[10px] font-black text-white"
                  style={{ background: "linear-gradient(135deg, #7C3AED, #4F46E5)" }}
                >
                  🔊 اسمعني
                </button>
                <button type="button" onClick={dismissDailyGreeting} className="text-[10px] text-ink-soft underline">
                  قفل
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🔔 بطاقة الرسالة الاستباقية — تظهر فوق الفقاعة وهي مقفولة */}
      {!open && activeNudges.length > 0 && (
        <div className="mb-3 w-[min(92vw,300px)] rounded-2xl border border-rule bg-paper p-3 shadow-lg">
          <div className="flex items-start gap-2">
            <MagicAvatar state="speaking" size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-black text-ink">{activeNudges[0].title}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">{activeNudges[0].body}</p>
              <div className="mt-1.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => router.push(activeNudges[0].href)}
                  className="rounded-full px-2.5 py-1 text-[10px] font-black text-white"
                  style={{ background: "linear-gradient(135deg, #7C3AED, #4F46E5)" }}
                >
                  يلا بينا
                </button>
                <button
                  type="button"
                  onClick={() => dismissNudge(activeNudges[0].kind)}
                  className="text-[10px] text-ink-soft underline"
                >
                  بعدين
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* الزر العائم — شخصية Magic نفسها (قابلة للسحب في أي مكان) */}
      <button
        type="button"
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        className={`relative grid h-14 w-14 place-items-center rounded-full bg-paper shadow-[0_8px_26px_rgba(124,58,237,0.45)] ring-2 ring-[#7C3AED]/40 transition hover:scale-105 motion-safe:animate-[pulse_4s_ease-in-out_infinite] cursor-grab touch-none active:cursor-grabbing`}
        aria-label="افتح ماجيك — المساعد السريع (اسحبه في أي مكان)"
        aria-expanded={open}
      >
        <MagicAvatar state={open ? "speaking" : "idle"} size="md" />
        {!open && (
          <span className="absolute -end-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-paper bg-emerald-500" aria-hidden />
        )}
        {!open && activeNudges.length > 0 && (
          <span className="absolute -start-0.5 -bottom-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-paper bg-rose-500 text-[9px] font-black text-white tnum">
            {activeNudges.length.toLocaleString("ar-EG")}
          </span>
        )}
      </button>
    </div>
  );
}
