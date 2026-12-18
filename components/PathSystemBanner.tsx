"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { parseLearningPath, type LearningPath } from "@/lib/auth-roles";

const PATH_META: Record<LearningPath, { emoji: string; name: string; homeNote: string }> = {
  notebook: { emoji: "📓", name: "نظام النوت بوك", homeNote: "ارفع محاضراتك واشتغل عليها بالأدوات من هنا" },
  lessons: { emoji: "📚", name: "نظام الدروس", homeNote: "دروسك وخطة مذاكرتك ومراحلك هنا" },
  social: { emoji: "👥", name: "نظام الأصدقاء", homeNote: "المجتمع وغرف المذاكرة هنا" },
};

/**
 * PathSystemBanner — شريط «إنت في نظام إيه» بيظهر في الصفحة الرئيسية
 * لكل مسار (مساحة العمل / المركز التعليمي / المجتمع) مع رابط التحويل
 * لنظام تاني. بيقرأ profiles.learning_path مباشرة.
 */
export function PathSystemBanner({ only }: { only?: LearningPath }) {
  const [path, setPath] = useState<LearningPath | null>(null);

  useEffect(() => {
    const supabase = createClient();
    void (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data } = await supabase.from("profiles").select("learning_path").eq("id", user.id).maybeSingle();
        setPath(parseLearningPath((data as { learning_path?: string | null } | null)?.learning_path));
      } catch { /* بروفايل ناقص ⇒ الشريط مبيظهرش */ }
    })();
  }, []);

  if (!path || (only && path !== only)) return null;
  const meta = PATH_META[path];

  return (
    <div
      className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
      style={{ borderColor: "var(--line, rgba(255,255,255,.12))", background: "rgba(245,158,11,.06)" }}
      role="status"
    >
      <span aria-hidden>{meta.emoji}</span>
      <span className="flex-1 text-ink-soft">
        إنت في <b className="text-ink">{meta.name}</b> — {meta.homeNote}. لو عايز نظام تاني أو باقي مميزات ماجيكلي،{" "}
        <Link href="/onboarding?edit=1" className="underline hover:text-ink font-bold">
          حوّل النظام 🔄
        </Link>
      </span>
    </div>
  );
}
