"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { X } from "lucide-react";

interface NewFeaturesBannerProps {
  /** إمكانية إغلاق البانر (مفعّلة في الداشبورد، مخفية في اللاندينج) */
  dismissible?: boolean;
  /** مفتاح الحفظ في localStorage */
  storageKey?: string;
}

const HIGHLIGHTS = [
  {
    emoji: "🎮",
    title: "زنقة الفاينل الجديدة",
    desc: "مسار لعبة بمراحل + بكرة اختيار للأيام والمحاضرات",
    href: "/final-survival",
  },
  {
    emoji: "🚨",
    title: "زرار الطوارئ ومود التركيز",
    desc: "إنذار بصوت + وميض أحمر + مؤقت تركيز 25 دقيقة",
    href: "/final-survival",
  },
  {
    emoji: "🔴",
    title: "امتحانات أسهل + أسئلة الدكتور",
    desc: "توليد بضغطة واحدة + تركات وسيناريوهات + اختيار اللغة",
    href: "/exams",
  },
];

export function NewFeaturesBanner({
  dismissible = false,
  storageKey = "magicly_new_features_banner_v1",
}: NewFeaturesBannerProps) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!dismissible) return;
    try {
      if (localStorage.getItem(storageKey) === "1") {
        setHidden(true);
      }
    } catch {
      // تجاهل أخطاء التخزين
    }
  }, [dismissible, storageKey]);

  const handleDismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // تجاهل
    }
  };

  if (hidden) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="relative overflow-hidden rounded-3xl border-2 border-red-500/40 bg-gradient-to-l from-[#1a0508] via-[#1c0f05] to-[#0d1020] p-6 text-white shadow-2xl shadow-red-500/15 sm:p-8"
      aria-label="تحديثات ومميزات Magicly الجديدة"
    >
      {/* خلفية توهّج ناعمة */}
      <div className="pointer-events-none absolute -top-20 right-10 h-56 w-56 rounded-full bg-red-600/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-20 left-10 h-56 w-56 rounded-full bg-amber-500/20 blur-3xl" />

      {dismissible && (
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="إغلاق الإعلان"
          className="absolute left-4 top-4 z-20 rounded-full border border-white/15 bg-white/10 p-1.5 text-white/70 transition hover:bg-white/20 hover:text-white"
        >
          <X className="size-4" />
        </button>
      )}

      <div className="relative z-10 space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-400/15 px-3 py-1 text-[11px] font-extrabold text-amber-300">
              <span className="animate-pulse" aria-hidden>✨</span>
              تحديث ضخم — جرّب المميزات الجديدة دلوقتي!
            </span>
            <h2 className="font-display text-2xl font-black leading-tight sm:text-3xl">
              عيش جو <span className="text-red-400">زنقة الفاينل</span> كأنها لعبة حقيقية 🎮⚡
            </h2>
            <p className="max-w-2xl text-sm leading-relaxed text-white/80">
              صاحبك اللي هينقذك بقى جاهز: بكرة اختيار للمواعيد والمحاضرات، خريطة مراحل متحركة، زرار طوارئ بمود تركيز وإنذار، ومولّد امتحانات مبسّط مع وضع أسئلة الدكتور!
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <Link
              href="/final-survival"
              className="rounded-2xl bg-gradient-to-l from-red-600 to-amber-500 px-6 py-3 text-sm font-extrabold text-white shadow-lg shadow-red-500/30 transition hover:scale-[1.03]"
            >
              جرّب زنقة الفاينل 🚀
            </Link>
            <Link
              href="/exams"
              className="rounded-2xl border border-white/25 bg-white/10 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/20"
            >
              جرّب الامتحانات الجديدة
            </Link>
          </div>
        </div>

        {/* 3 كروت highlights سريعة */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {HIGHLIGHTS.map((item) => (
            <Link
              key={item.title}
              href={item.href}
              className="group flex items-start gap-3 rounded-2xl border border-white/15 bg-white/[0.06] p-4 backdrop-blur-sm transition hover:border-amber-400/50 hover:bg-white/[0.1]"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/10 text-2xl transition group-hover:scale-110">
                {item.emoji}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-white">{item.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-white/70">{item.desc}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </motion.section>
  );
}
