"use client";

/* ==========================================================================
   ExplorationTour — جولة الاستكشاف مع ماجيك
   الوكيل (ماجيك) بياخد الزائر محطة محطة في صفحات حقيقية من المنصة:
   الداشبورد، الألعاب، المجتمع، الاشتراكات، الديمو — بشرح قصير زرار
   «جرّب بنفسك» بيفتح المكان الفعلي، وchips تنقّل حر بين المحطات.
   مش نصوص قدامه — هو بيتنقل فعلًا والصفحة شغالة ورا الكارت.

   التشغيل:
   - زائر مجهول (is_anonymous) أول مرة بس → بيفتح تلقائي بعد ثانية ونص.
   - مستخدم جديد مسجّل (حسابه أقل من ٣ أيام) → مرة واحدة على الداشبورد.
   - أي حد يقدر يبدأها من حدث `magic-tour:start` (زرار بانر الزائر أو
     بند «جولة مع ماجيك» في قايمة التنقل).
   - العلم `magic-tour-v1` في localStorage: بعد الإنهاء مبتفتحش تاني.

   ⚠️ مركّب في DeferredOverlays (root layout) عشان يفضل عايش مع التنقل —
   لو اتحط في صفحة هيموت أول ما router.push ينقل الزائر للمحطة الجاية.
   ========================================================================== */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "framer-motion";

const MagicMascot = dynamic(() => import("@/components/MagicMascot").then((m) => m.MagicMascot), { ssr: false });

const TOUR_KEY = "magic-tour-v1";
const START_EVENT = "magic-tour:start";

/** مسارات ممنوع نفتح الجولة فيها تلقائي — المستخدم في نص حاجة مهمة. */
const BLOCKED_PREFIXES = ["/login", "/register", "/onboarding", "/checkout", "/auth", "/assessment"];

type StopId = "start" | "dashboard" | "hub" | "games" | "community" | "pricing" | "demo" | "end";interface TourChoice {
  label: string;
  next: StopId;
}

interface TourStop {
  id: StopId;
  /** الصفحة اللي ماجيك بينقل الزائر ليها — null = موجود في صفحته */
  route: string | null;
  emoji: string;
  title: string;
  /** كلام ماجيك — مصاغ كحوار قصير مصري */
  narration: string;
  /** «جرّب بنفسك» — لينك داخل الصفحة نفسها */
  cta?: { label: string; href: string };
  choices: TourChoice[];
}

const STOPS: Record<StopId, TourStop> = {
  start: {
    id: "start",
    route: null,
    emoji: "👋",
    title: "أنا ماجيك — هدلك في المنصة",
    narration:
      "أهلاً بيك! 🎉 أنا ماجيك، رفيقك في ماجيكلي. المنصة فيها أكتر من كده بكتير — تعالى أمشي بيها سوا: خطة مذاكرتك، الألعاب، المجتمع، وكل حاجة تانية. منين تحب نبدأ؟",
    choices: [
      { label: "داشبوردك 🏠", next: "dashboard" },
      { label: "المركز التعليمي الموحد 🏛️", next: "hub" },
      { label: "الألعاب 🎮", next: "games" },
      { label: "المجتمع 👥", next: "community" },
      { label: "الاشتراكات 💎", next: "pricing" },
      { label: "جرّب من غير حساب 📄", next: "demo" },
    ],
  },
  dashboard: {
    id: "dashboard",
    route: "/dashboard",
    emoji: "🏠",
    title: "الداشبورد — مركز عملياتك",
    narration:
      "ده المكان اللي بتحكم منه يومك كله: خطة مقسّمة خطوات، كل خطوة ليها XP، والسلسلة 🔥 بتتحرق لو غبت. جرّب تفتح الخطوة اللي بعدها وشوف بنفسك.",
    cta: { label: "افتح أول خطوة", href: "/dashboard" },
    choices: [
      { label: "المركز التعليمي الموحد 🏛️", next: "hub" },
      { label: "الألعاب 🎮", next: "games" },
      { label: "المجتمع 👥", next: "community" },
      { label: "خلصت الجولة ✅", next: "end" },
    ],
  },
  hub: {
    id: "hub",
    route: "/dashboard/hub",
    emoji: "🏛️",
    title: "المركز التعليمي الموحد — كل صفحات دراستك في مكان واحد",
    narration:
      "مفيش قايمة طويلة تتوه فيها: كل صفحات دراستك — المواد، الدروس، مساحة العمل، المخطط، زنقة الفاينل — كلها في صفحة واحدة بتابات كبيرة وواضحة. افتح التاب اللي نفسك فيه وخلاص. حسابك وإعداداتك وعباداتك ليهم مجموعة «حسابي وعباداتي» في القايمة الجانبية.",
    cta: { label: "افتح المركز التعليمي الموحد", href: "/dashboard/hub" },
    choices: [
      { label: "الألعاب 🎮", next: "games" },
      { label: "المجتمع 👥", next: "community" },
      { label: "الاشتراكات 💎", next: "pricing" },
      { label: "خلصت الجولة ✅", next: "end" },
    ],
  },
  games: {
    id: "games",
    route: "/games",
    emoji: "🎮",
    title: "الألعاب — تذاكر وتلعب",
    narration:
      "المذاكرة هنا مش حفظ وسنة: شطرنج، كورة، غرف هروب، وبلوكات — كلها أسئلة من دراستك وبتكسب XP حقيقي. جرّب لعبة دلوقتي، أنا مش هزعّلك 😄",
    cta: { label: "ادخل الألعاب", href: "/games" },
    choices: [
      { label: "الداشبورد 🏠", next: "dashboard" },
      { label: "المجتمع 👥", next: "community" },
      { label: "الاشتراكات 💎", next: "pricing" },
      { label: "خلصت الجولة ✅", next: "end" },
    ],
  },
  community: {
    id: "community",
    route: "/community",
    emoji: "👥",
    title: "المجتمع — مش لوحدك",
    narration:
      "جروبات بتيذاكر مع بعض، مسابقات، وتحديات بينك وبين زمايلك. تقدر تسأل، تساعد، وتتكوّن — المنصة بقت حاجة تعيش. دخل جروب وقول سلام 👋",
    cta: { label: "استكشف المجتمع", href: "/community" },
    choices: [
      { label: "الداشبورد 🏠", next: "dashboard" },
      { label: "الألعاب 🎮", next: "games" },
      { label: "الاشتراكات 💎", next: "pricing" },
      { label: "خلصت الجولة ✅", next: "end" },
    ],
  },
  pricing: {
    id: "pricing",
    route: "/pricing",
    emoji: "💎",
    title: "الاشتراكات — إيه الفرق؟",
    narration:
      "فيه خطة مجانية تذاكر بيها براحتك، واشتراكات لو عايز أضعاف المعلم الشخصي والأسئلة غير محدودة. بص على الخطط وقارن براحتك — مفيش التباس.",
    cta: { label: "شوف الخطط", href: "/pricing" },
    choices: [
      { label: "الداشبورد 🏠", next: "dashboard" },
      { label: "الألعاب 🎮", next: "games" },
      { label: "المجتمع 👥", next: "community" },
      { label: "خلصت الجولة ✅", next: "end" },
    ],
  },
  demo: {
    id: "demo",
    route: "/demo",
    emoji: "📄",
    title: "جرّب من غير حساب — حالًا",
    narration:
      "عايز تشوف سحر المنصة قبل أي تسجيل؟ ارفع أي ملف دراسة أو صورة، وماجيك هيطلعلك ملخص وكروت مراجعة جاهزين قدامك. من غير حساب، من غير التزام.",
    cta: { label: "جرّب الديمو", href: "/demo" },
    choices: [
      { label: "الداشبورد 🏠", next: "dashboard" },
      { label: "الألعاب 🎮", next: "games" },
      { label: "الاشتراكات 💎", next: "pricing" },
      { label: "خلصت الجولة ✅", next: "end" },
    ],
  },
  end: {
    id: "end",
    route: null,
    emoji: "🎉",
    title: "خلصنا! المنصة دي بتاعتك",
    narration:
      "كده شفت أهم الحتت. اعمل حسابك عشان اللي هتعمله من XP وخطط وسلاسل يتحفظ ليك — ولو محتاج أي حاجة في أي وقت، أنا موجود في كل صفحة. يلا نبدأ الصح؟",
    choices: [],
  },
};

const STOP_ORDER: StopId[] = ["start", "dashboard", "hub", "games", "community", "pricing", "demo", "end"];

function readTourState(): { done: boolean } {
  try {
    const raw = localStorage.getItem(TOUR_KEY);
    if (raw) return JSON.parse(raw) as { done: boolean };
  } catch {
    /* تجاهل */
  }
  return { done: false };
}

function writeTourState(done: boolean): void {
  try {
    localStorage.setItem(TOUR_KEY, JSON.stringify({ done }));
  } catch {
    /* تجاهل */
  }
}

export default function ExplorationTour() {
  const router = useRouter();
  const [activeStop, setActiveStop] = useState<StopId | null>(null);
  const openedOnceRef = useRef(false);

  /* بدء تلقائي: أول زيارة على اللاندينج (مفيش جلسة خالص) أو زائر مجهول
     (جلسة الداشبورد) — مرة واحدة بس، وبره صفحات المصادقة.
     (المكوّن بيتحمّل dynamic بـ ssr:false — مفيش hydration mismatch.) */
  useEffect(() => {
    if (readTourState().done) return;
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const { data } = await supabase.auth.getUser();
        const user = data.user;
        /* زائر محتمل: يا إما مفيش جلسة خالص (أول زيارة — على اللاندينج بس
           عشان ناخد فكرته وأنت هو في المود الحلو) يا إما جلسة زائر مجهولة.
           🧭 ومستخدم جديد مسجّل (حسابه أقل من ٣ أيام): الجولة بتشاله على
           الداشبورد مرة واحدة كمان — عشان يفهم المنصة من أول يوم. */
        const isFreshVisitor = !user;
        const isGuestSession = !!user?.is_anonymous;
        const isNewAccount =
          !!user &&
          !user.is_anonymous &&
          !!user.created_at &&
          Date.now() - new Date(user.created_at).getTime() < 3 * 24 * 60 * 60 * 1000;
        if (!alive || (!isFreshVisitor && !isGuestSession && !isNewAccount)) return;
        const path = window.location.pathname;
        if (isFreshVisitor && path !== "/") return;
        if (isNewAccount && !isGuestSession && path !== "/dashboard") return;
        if (BLOCKED_PREFIXES.some((p) => path.startsWith(p))) return;
        if (openedOnceRef.current) return;
        openedOnceRef.current = true;
        writeTourState(false);
        setActiveStop("start");
      } catch {
        /* تجاهل — الجولة بداية يدوية برضه */
      }
    }, 1500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  /* بدء يدوي من بانر الزائر (أي مكان في الموقع) */
  useEffect(() => {
    const onStart = () => {
      openedOnceRef.current = true;
      setActiveStop("start");
    };
    window.addEventListener(START_EVENT, onStart);
    return () => window.removeEventListener(START_EVENT, onStart);
  }, []);

  /* التنقّل مع المحطة — الجولة نفسها عايشة في الـlayout فمش بتتمسح */
  const goToStop = useCallback(
    (next: StopId) => {
      if (next === "end") {
        writeTourState(true);
        setActiveStop("end");
        return;
      }
      const stop = STOPS[next];
      setActiveStop(next);
      if (stop.route) router.push(stop.route);
    },
    [router]
  );

  const finishTour = useCallback(() => {
    writeTourState(true);
    setActiveStop(null);
  }, []);

  if (!activeStop) return null;

  const stop = STOPS[activeStop];
  const stopIndex = STOP_ORDER.indexOf(activeStop);

  return (
    <AnimatePresence>
      <motion.div
        key="tour-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[900] bg-[rgba(0,0,0,0.35)]"
        onClick={finishTour}
        aria-hidden="true"
      />
      <motion.div
        key={`tour-${activeStop}`}
        role="dialog"
        aria-label={`جولة الاستكشاف — ${stop.title}`}
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 24 }}
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="fixed bottom-4 start-4 end-4 sm:end-auto sm:w-[26rem] z-[901]"
        dir="rtl"
      >
        <div className="sheet-card card-lift p-4 sm:p-5 space-y-3">
          {/* الرأس: ماجيك + التقدم */}
          <div className="flex items-start gap-3">
            <MagicMascot className="w-14 h-14 flex-none text-ink" waving />
            <div className="flex-1 min-w-0">
              <p className="eyebrow eyebrow-flush">جولة الاستكشاف</p>
              <h3 className="h3" style={{ margin: 0 }}>
                <span aria-hidden="true">{stop.emoji} </span>
                {stop.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={finishTour}
              aria-label="إنهاء الجولة"
              className="text-ink-soft hover:text-ink"
              style={{ background: "none", border: 0, cursor: "pointer", font: "inherit", fontSize: "1.2rem", lineHeight: 1, flex: "none" }}
            >
              ×
            </button>
          </div>

          {/* كلام ماجيك */}
          <p className="text-sm leading-relaxed" style={{ margin: 0 }}>
            {stop.narration}
          </p>

          {/* جرّب بنفسك — لينك فعلي في الصفحة اللي واقفين فيها */}
          {stop.cta && (
            <Link href={stop.cta.href} className="btn btn-marker btn-block text-sm" onClick={finishTour}>
              {stop.cta.label} ↗
            </Link>
          )}

          {/* خريطة الجولة — نقاط التقدم */}
          <div className="flex items-center justify-center gap-1.5" aria-hidden="true">
            {STOP_ORDER.map((s, i) => (
              <span
                key={s}
                className="rounded-full"
                style={{
                  width: s === activeStop ? "18px" : "6px",
                  height: "6px",
                  background: i < stopIndex ? "var(--marker-deep)" : s === activeStop ? "var(--ink)" : "var(--rule-strong)",
                  transition: "width .2s ease",
                }}
              />
            ))}
          </div>

          {/* الاختيارات — الوكيل بيستنى قرارك */}
          {stop.choices.length > 0 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="اختار محطتك الجاية">
              {stop.choices.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => goToStop(c.next)}
                  className="chip"
                  aria-pressed={false}
                  style={{ padding: "8px 14px", fontSize: ".82rem", fontWeight: 600, cursor: "pointer" }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}

          {/* نهاية الجولة */}
          {activeStop === "end" && (
            <Link href="/register" className="btn btn-marker btn-block text-sm">
              اعمل حسابك وابدأ الصح 🚀
            </Link>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
