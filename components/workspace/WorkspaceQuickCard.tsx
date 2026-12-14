"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

/* ==========================================================================
   📚 كرت مساحة العمل السريع — الداشبورد

   وصول فوري لنظام النوت بوك من غير ما الطالب يتوه: شات (المحادثات)،
   المصادر (آخر ملفاتك وتسجيلاتك — كل واحد بيفتح ستوديو الدرس)،
   والأدوات السريعة. مساحة العمل الكاملة دايمًا على بعد نقرة.
   ========================================================================== */

type RecentSource = {
  id: string;
  title: string;
  kind: "material" | "lecture";
  createdAt: string;
  icon: string;
};

export default function WorkspaceQuickCard() {
  const [sources, setSources] = useState<RecentSource[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || !alive) return;

        const [materialsRes, lecturesRes] = await Promise.all([
          supabase
            .from("materials")
            .select("id, title, created_at")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(4),
          supabase
            .from("lectures")
            .select("id, title, original_filename, status, created_at")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(4),
        ]);

        if (!alive) return;
        const merged: RecentSource[] = [
          ...((materialsRes.data ?? []) as Array<{ id: string; title: string | null; created_at: string }>).map(
            (m) => ({
              id: m.id,
              title: (m.title ?? "مستند").trim() || "مستند",
              kind: "material" as const,
              createdAt: m.created_at,
              icon: "📄",
            }),
          ),
          ...((lecturesRes.data ?? []) as Array<{
            id: string;
            title: string | null;
            original_filename: string | null;
            status: string | null;
            created_at: string;
          }>)
            .filter((l) => l.status !== "failed")
            .map((l) => ({
              id: l.id,
              title: (l.title ?? l.original_filename ?? "محاضرة").trim() || "محاضرة",
              kind: "lecture" as const,
              createdAt: l.created_at,
              icon: "🎙️",
            })),
        ]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 4);

        setSources(merged);
      } catch {
        /* best-effort — الكارت بيشتغل من غير المصادر */
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section
      aria-label="مساحة العمل السريعة — الشات والمصادر والأدوات"
      className="rounded-2xl border overflow-hidden"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 4px 18px var(--shade)" }}
    >
      {/* الرأس */}
      <div className="flex items-center gap-3 px-4 pt-3.5 pb-2.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
          style={{ backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" }}
          aria-hidden
        >
          📚
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-black text-[var(--text)] leading-snug">مساحة العمل</h2>
          <p className="text-xs text-[var(--text-muted)] leading-snug">
            شاتك ومصادرك وأدواتك في مكان واحد — نمط NotebookLM
          </p>
        </div>
        <Link
          href="/dashboard/workspace"
          className="text-[11px] font-bold shrink-0"
          style={{ color: "var(--accent)" }}
        >
          افتح الكاملة ←
        </Link>
      </div>

      {/* الأدوات السريعة */}
      <div className="grid grid-cols-3 gap-2 px-4 py-2">
        <Link
          href="/dashboard/workspace?tab=chats"
          className="flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-center transition hover:bg-paper-3"
          style={{ borderColor: "var(--rule)" }}
        >
          <span className="text-lg" aria-hidden>💬</span>
          <span className="text-[11px] font-bold text-[var(--text)]">الشات</span>
        </Link>
        <Link
          href="/dashboard/workspace?tab=files"
          className="flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-center transition hover:bg-paper-3"
          style={{ borderColor: "var(--rule)" }}
        >
          <span className="text-lg" aria-hidden>📄</span>
          <span className="text-[11px] font-bold text-[var(--text)]">المصادر</span>
        </Link>
        <Link
          href="/dashboard/workspace?tab=lectures"
          className="flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-center transition hover:bg-paper-3"
          style={{ borderColor: "var(--rule)" }}
        >
          <span className="text-lg" aria-hidden>🎙️</span>
          <span className="text-[11px] font-bold text-[var(--text)]">التسجيلات</span>
        </Link>
      </div>

      {/* أحدث المصادر — كل واحد بيفتح ستوديو الدرس مباشرة */}
      {loaded && sources.length > 0 && (
        <div className="border-t px-4 py-2.5" style={{ borderColor: "var(--rule)" }}>
          <p className="eyebrow eyebrow-flush mb-2">كمل من آخر مصادرك</p>
          <div className="flex flex-wrap gap-2">
            {sources.map((s) => (
              <Link
                key={s.id}
                href={`/workspace/lesson/${s.id}`}
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold text-[var(--text)] transition hover:bg-paper-3 max-w-[16rem]"
                style={{ borderColor: "var(--rule)" }}
                title={`${s.title} — افتح مساحة الدرس`}
              >
                <span aria-hidden>{s.icon}</span>
                <span className="truncate">{s.title}</span>
              </Link>
            ))}
          </div>
        </div>
      )}
      {loaded && sources.length === 0 && (
        <div className="border-t px-4 py-3" style={{ borderColor: "var(--rule)" }}>
          <Link
            href="/dashboard/workspace?tab=files"
            className="text-xs font-bold"
            style={{ color: "var(--accent)" }}
          >
            مكتبتك لسه فاضية — ارفع أول ملف أو تسجيل ←
          </Link>
        </div>
      )}
    </section>
  );
}
