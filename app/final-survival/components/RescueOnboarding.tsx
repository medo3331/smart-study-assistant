"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { WheelPicker, type WheelOption } from "./WheelPicker";
import { AnimatedGamePath, type GamePathNode } from "./AnimatedGamePath";
import { createClient } from "@/lib/supabase/client";
import { saveExamPlan, type DraftDay } from "@/lib/exam-plans";

const QUICK_SUBJECTS = [
  "رياضيات",
  "فيزياء",
  "كيمياء",
  "أحياء",
  "إنجليزي",
  "عربي",
  "برمجة",
  "تاريخ",
];

const DAYS_OPTIONS: WheelOption<number>[] = [
  { value: 1, label: "بكرة الصبح", hint: "وضع الطوارئ 🔥" },
  { value: 2, label: "بعد يومين", hint: "هنلحقها إن شاء الله 💪" },
  { value: 3, label: "بعد ٣ أيام", hint: "محتاجين تركيز عالي" },
  { value: 4, label: "بعد ٤ أيام", hint: "وقت كويس لإنقاذ المنهج" },
  { value: 5, label: "بعد ٥ أيام", hint: "ممتاز، هنمشي بتوازن" },
  { value: 7, label: "بعد أسبوع", hint: "نلحق نذاكر ونحل كمان" },
  { value: 10, label: "بعد ١٠ أيام", hint: "راحة وتثبيت ومراجعة" },
  { value: 14, label: "بعد أسبوعين", hint: "مسار كامل وامتحان محاكاة" },
];

const GRADE_OPTIONS: WheelOption<string>[] = [
  { value: "pass", label: "أعدّي بس 🩹", hint: "الأساسيات وأهم الأسئلة" },
  { value: "good", label: "جيد 👍", hint: "تغطية شاملة للمحاضرات المهمة" },
  { value: "very_good", label: "جيد جداً 🔥", hint: "شرح + تدريب على الأخطاء" },
  { value: "excellent", label: "امتياز 👑", hint: "ختم المنهج + Final Boss كامل" },
];

const LECTURES_OPTIONS: WheelOption<number>[] = Array.from({ length: 12 }, (_, i) => {
  const count = i + 1;
  return {
    value: count,
    label: count === 1 ? "محاضرة واحدة" : count === 2 ? "محاضرتين" : `${count} محاضرات`,
    hint: count <= 3 ? "نخلّصها بسرعة 💪" : count <= 6 ? "خطة إنقاذ متوازنة" : "هنقسمها بذكاء عشان تلحق",
  };
});

const READINESS_OPTIONS = [
  { id: "lost", emoji: "😵‍💫", label: "تايه تماماً", desc: "لسه مفتحتش المادة تقريباً" },
  { id: "half", emoji: "🤔", label: "نص نص", desc: "عندي فكرة بس فيه أجزاء واقعة" },
  { id: "review", emoji: "😎", label: "مراجعة سريعة", desc: "محتاج أثبّت وأحل امتحانات" },
];

function addDaysISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

interface RescueOnboardingProps {
  defaultOpen?: boolean;
  hasExistingPlans?: boolean;
}

export function RescueOnboarding({
  defaultOpen = false,
  hasExistingPlans = false,
}: RescueOnboardingProps) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen || !hasExistingPlans);
  const [step, setStep] = useState(0);
  const [subject, setSubject] = useState("");
  const [daysLeft, setDaysLeft] = useState(3);
  const [lectureCount, setLectureCount] = useState(4);
  const [targetGrade, setTargetGrade] = useState("very_good");
  const [readiness, setReadiness] = useState("half");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const urgency: "critical" | "pressure" | "normal" =
    daysLeft <= 3 ? "critical" : daysLeft <= 7 ? "pressure" : "normal";

  const lecturesPerDay = Math.max(1, Math.ceil(lectureCount / Math.max(1, daysLeft)));

  const previewNodes: GamePathNode[] = useMemo(() => {
    const nodes: GamePathNode[] = [
      {
        id: "diag",
        label: "تشخيص سريع",
        sublabel: "نحدد مستواك ونرتّب الأولويات",
        status: "current",
      },
    ];

    for (let i = 1; i <= lectureCount; i++) {
      const dayNumber = Math.ceil(i / lecturesPerDay);
      nodes.push({
        id: `lec-${i}`,
        label: `محاضرة ${i}`,
        sublabel: `اليوم ${dayNumber} · زتونة + تركيز + كويز`,
        status: "locked",
      });
      if (i % 3 === 0 && i < lectureCount) {
        nodes.push({
          id: `checkpoint-${i}`,
          label: "امتحنّي في غلطاتي",
          sublabel: `مراجعة سريعة لأخطاء محاضرة ${i - 2}–${i}`,
          status: "locked",
        });
      }
    }

    nodes.push({
      id: "boss",
      label: "Final Boss",
      sublabel: `امتحان محاكاة كامل على الـ ${lectureCount} محاضرات`,
      status: "boss",
    });

    return nodes;
  }, [lectureCount, lecturesPerDay]);

  const handleLaunch = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/exam-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: subject.trim(),
          daysCount: daysLeft,
          topics: `عدد المحاضرات المتراكمة: ${lectureCount} محاضرات — الهدف: ${targetGrade} — المستوى الحالي: ${readiness}`,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { subject: string; daysCount: number; days: DraftDay[] };
      } | null;

      if (!res.ok || !payload?.data?.days?.length) {
        throw new Error(payload?.error || "معرفناش نجهز الخطة دلوقتي، جرّب تاني.");
      }

      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        throw new Error("لازم تسجّل دخول الأول عشان نحفظ الخطة.");
      }

      const saved = await saveExamPlan(supabase, user.id, {
        subject: subject.trim(),
        examDate: addDaysISO(daysLeft),
        sourceText: `خطة إنقاذ: ${lectureCount} محاضرات — الهدف: ${targetGrade} — المستوى: ${readiness}`,
        days: payload.data.days,
      });

      if (saved.error) {
        throw new Error("اتعملت الخطة لكن معرفناش نحفظها في قاعدة البيانات، جرّب تاني.");
      }

      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "حصل خطأ غير متوقع، جرّب تاني.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) {
    return (
      <div className="mb-6 flex justify-end">
        <button
          type="button"
          onClick={() => {
            setStep(0);
            setOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-l from-red-600 to-amber-500 px-5 py-2.5 text-sm font-extrabold text-white shadow-lg shadow-red-500/25 transition hover:scale-[1.02]"
        >
          <span>🎮</span>
          <span>أضف مادة جديدة للزنقة</span>
        </button>
      </div>
    );
  }

  const totalSteps = 6;
  const progressPct = Math.round(((step + 1) / totalSteps) * 100);

  return (
    <section
      className="relative mb-6 overflow-hidden rounded-3xl border-2 border-rule bg-paper p-5 shadow-xl sm:p-7"
      aria-label="إعداد رحلة زنقة الفاينل"
    >
      {/* Dynamic urgency glow */}
      <div
        className={`pointer-events-none absolute -top-24 left-1/2 h-48 w-96 -translate-x-1/2 rounded-full blur-3xl transition-colors duration-500 ${
          urgency === "critical"
            ? "bg-red-500/15"
            : urgency === "pressure"
            ? "bg-amber-400/15"
            : "bg-emerald-500/15"
        }`}
      />

      {/* Header & progress bar */}
      <div className="relative z-10 mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid size-10 place-items-center rounded-2xl bg-gradient-to-br from-red-500 to-amber-500 text-xl shadow-md">
            🪄
          </span>
          <div>
            <p className="font-display text-sm font-extrabold text-ink">صاحبك في الزنقة</p>
            <p className="mono text-[10px] text-ink-soft">خطوة {step + 1} من {totalSteps}</p>
          </div>
        </div>
        {hasExistingPlans && (
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-xl border border-rule px-3 py-1.5 text-xs font-bold text-ink-soft hover:text-ink"
          >
            إغلاق
          </button>
        )}
      </div>

      <div className="relative z-10 mb-6 h-2 w-full overflow-hidden rounded-full bg-paper-2">
        <motion.div
          className={`h-full rounded-full ${
            urgency === "critical"
              ? "bg-red-500"
              : urgency === "pressure"
              ? "bg-amber-400"
              : "bg-emerald-500"
          }`}
          initial={false}
          animate={{ width: `${progressPct}%` }}
          transition={{ duration: 0.35 }}
        />
      </div>

      {/* Animated steps */}
      <div className="relative z-10 min-h-[300px]">
        <AnimatePresence mode="wait">
          {step === 0 && (
            <motion.div
              key="step-subject"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              className="space-y-5 text-center"
            >
              <h2 className="font-display text-xl font-extrabold text-ink sm:text-2xl">
                يا بطل، متشيلش هم — هنلحقها مع بعض 💪
              </h2>
              <p className="text-sm text-ink-soft">قولّي بس أنهي مادة خانقاك دلوقتي؟</p>

              <div className="mx-auto max-w-md">
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="اكتب اسم المادة..."
                  className="w-full rounded-2xl border-2 border-rule bg-paper-2 px-4 py-3 text-center text-base font-bold text-ink outline-none transition focus:border-amber-400"
                />
              </div>

              <div className="mx-auto flex max-w-md flex-wrap justify-center gap-2">
                {QUICK_SUBJECTS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSubject(name)}
                    className={`rounded-full border px-4 py-1.5 text-xs font-bold transition ${
                      subject === name
                        ? "border-amber-400 bg-amber-400/20 text-ink"
                        : "border-rule bg-paper-2 text-ink-soft hover:border-amber-400/50 hover:text-ink"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </motion.div>
          )}

          {step === 1 && (
            <motion.div
              key="step-date"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              className="space-y-4 text-center"
            >
              <h2 className="font-display text-xl font-extrabold text-ink sm:text-2xl">
                الامتحان فاضل عليه قد إيه؟ ⏳
              </h2>
              <p className="text-sm text-ink-soft">لف البكرة وورّيني معانا كام يوم لـ «{subject}»</p>

              <WheelPicker
                options={DAYS_OPTIONS}
                value={daysLeft}
                onChange={setDaysLeft}
                ariaLabel="اختار كام يوم فاضل على الامتحان"
                accentClass={
                  urgency === "critical"
                    ? "border-red-500/70 bg-red-500/10"
                    : urgency === "pressure"
                    ? "border-amber-400/70 bg-amber-400/10"
                    : "border-emerald-500/70 bg-emerald-500/10"
                }
              />
            </motion.div>
          )}

          {step === 2 && (
            <motion.div
              key="step-lectures"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              className="space-y-4 text-center"
            >
              <h2 className="font-display text-xl font-extrabold text-ink sm:text-2xl">
                متراكم عليك كام محاضرة؟ 📚
              </h2>
              <p className="text-sm text-ink-soft">
                كل محاضرة هتبقى محطة على المسار — يعني حوالي{" "}
                <span className="font-extrabold text-ink">{lecturesPerDay}</span>{" "}
                {lecturesPerDay === 1 ? "محاضرة" : "محاضرات"} في اليوم
              </p>

              <WheelPicker
                options={LECTURES_OPTIONS}
                value={lectureCount}
                onChange={setLectureCount}
                ariaLabel="اختار عدد المحاضرات المتراكمة"
              />
            </motion.div>
          )}

          {step === 3 && (
            <motion.div
              key="step-grade"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              className="space-y-4 text-center"
            >
              <h2 className="font-display text-xl font-extrabold text-ink sm:text-2xl">
                عايز نطلع منها بـ إيه يا نجم؟ 🎯
              </h2>
              <p className="text-sm text-ink-soft">اختار هدفك عشان نظبط سرعة وتكثيف الرحلة</p>

              <WheelPicker
                options={GRADE_OPTIONS}
                value={targetGrade}
                onChange={setTargetGrade}
                ariaLabel="اختار الدرجة المستهدفة"
              />
            </motion.div>
          )}

          {step === 4 && (
            <motion.div
              key="step-readiness"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              className="space-y-5 text-center"
            >
              <h2 className="font-display text-xl font-extrabold text-ink sm:text-2xl">
                بصراحة.. وضعك إيه في المادة دلوقتي؟ 🤝
              </h2>
              <p className="text-sm text-ink-soft">مفيش كسوف، أنا هنا عشان أنقذك</p>

              <div className="mx-auto grid max-w-md gap-3">
                {READINESS_OPTIONS.map((opt) => {
                  const active = readiness === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setReadiness(opt.id)}
                      className={`flex items-center gap-4 rounded-2xl border-2 p-4 text-right transition ${
                        active
                          ? "border-amber-400 bg-amber-400/15 shadow-md"
                          : "border-rule bg-paper-2 hover:border-amber-400/40"
                      }`}
                    >
                      <span className="text-3xl">{opt.emoji}</span>
                      <div>
                        <p className="text-sm font-extrabold text-ink">{opt.label}</p>
                        <p className="text-xs text-ink-soft">{opt.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}

          {step === 5 && (
            <motion.div
              key="step-preview"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-4 text-center"
            >
              <h2 className="font-display text-xl font-extrabold text-ink sm:text-2xl">
                مسار إنقاذ «{subject}» جاهز يا بطل! 🚀
              </h2>
              <p className="text-sm text-ink-soft">
                {lectureCount} محاضرات ÷ {daysLeft} أيام ={" "}
                <span className="font-extrabold text-ink">
                  {lecturesPerDay} {lecturesPerDay === 1 ? "محاضرة" : "محاضرات"} يومياً
                </span>{" "}
                لحد ما تهزم الـ Final Boss
              </p>

              <AnimatedGamePath nodes={previewNodes} urgency={urgency} />

              {error && (
                <p className="mx-auto max-w-md rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-bold text-red-500">
                  {error}
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Navigation controls */}
      <div className="relative z-10 mt-6 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0 || submitting}
          className="rounded-2xl border border-rule px-5 py-2.5 text-sm font-bold text-ink-soft transition hover:text-ink disabled:opacity-40"
        >
          رجوع
        </button>

        {step < totalSteps - 1 ? (
          <button
            type="button"
            disabled={step === 0 && subject.trim().length < 2}
            onClick={() => setStep((s) => s + 1)}
            className="rounded-2xl bg-gradient-to-l from-red-600 to-amber-500 px-7 py-2.5 text-sm font-extrabold text-white shadow-lg shadow-red-500/25 transition hover:scale-[1.02] disabled:opacity-40 disabled:hover:scale-100"
          >
            كمّل ←
          </button>
        ) : (
          <button
            type="button"
            onClick={handleLaunch}
            disabled={submitting}
            className="rounded-2xl bg-gradient-to-l from-emerald-600 to-teal-500 px-7 py-3 text-sm font-extrabold text-white shadow-lg shadow-emerald-500/30 transition hover:scale-[1.03] disabled:opacity-60"
          >
            {submitting ? "بنجهّز الخطة..." : "يلا ننقذ المادة 🚀"}
          </button>
        )}
      </div>
    </section>
  );
}
