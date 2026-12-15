"use client";

/* ============================================================================
   ⏱️ StudyDayBoard — يوم مذاكرتي (Phase 2: Study Execution)
   ----------------------------------------------------------------------------
   المهمة الحالية + مؤقّت الجلسة + المهام التالية + ملخص اليوم.
   • الاستئناف: جلسة نشطة بترجع زي ما هي — الوقت محسوب سيرفرًا فمايتصفرش.
   • النبضات كل دقيقة: السيرفر بيحسب الفرق بنفسه (سقف 120 ثانية) —
     الكلاينت مابيبعتش ثواني أبدًا.
   • الاستراحة اقتراح مش إجبار: بعد 50 دقيقة تركيز.
   • إتمام اليوم الدراسي نفسه من كويز مساحة الدرس زي ما هو.
   ========================================================================== */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  formatDuration,
  suggestBreak,
  FOCUS_MINUTES,
  BREAK_MINUTES,
} from "@/lib/study-day";

export interface BoardTask {
  dayId: string;
  title: string;
  description: string;
  lectures: Array<{ id: string; title: string }>;
  bucket: "overdue" | "today" | "upcoming";
}

export interface ActiveSessionInfo {
  id: string;
  dayId: string;
  activeSeconds: number;
  /** started_at من السيرفر — لرسالة الاستئناف الصادقة. */
  resumed: boolean;
}

const BUCKET_LABEL: Record<BoardTask["bucket"], string> = {
  overdue: "متأخرة",
  today: "النهاردة",
  upcoming: "جاية",
};

const BUCKET_BADGE: Record<BoardTask["bucket"], string> = {
  overdue: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30",
  today: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  upcoming: "bg-black/5 text-ink-soft border-rule dark:bg-white/10",
};

export function StudyDayBoard({
  planSubject,
  currentTask,
  nextTasks,
  activeSession: initialSession,
  totalSecondsToday,
  sessionsToday,
}: {
  planSubject: string;
  currentTask: BoardTask | null;
  nextTasks: BoardTask[];
  activeSession: ActiveSessionInfo | null;
  totalSecondsToday: number;
  sessionsToday: number;
}) {
  const router = useRouter();
  const [session, setSession] = useState<ActiveSessionInfo | null>(initialSession);
  const [baseSeconds, setBaseSeconds] = useState(initialSession?.activeSeconds ?? 0);
  /* ساعة الواجهة: now بتتحدّث من الـinterval، وclockStart لحظة بداية العد —
     الاتنين من callbacks مش من جسم الـeffect (pure render). */
  const [now, setNow] = useState(0);
  const [clockStart, setClockStart] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justCompleted, setJustCompleted] = useState<number | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      aliveRef.current = false;
      clearInterval(t);
    };
  }, []);

  /* جلسة مستأنفة من السيرفر — بدء العد عبر callback مش جسم الـeffect. */
  useEffect(() => {
    if (session && clockStart === 0) {
      const id = setTimeout(() => setClockStart(Date.now()), 0);
      return () => clearTimeout(id);
    }
  }, [session, clockStart]);

  const elapsed =
    clockStart > 0 && now > clockStart ? Math.floor((now - clockStart) / 1000) : 0;
  const liveSeconds = baseSeconds + Math.max(0, elapsed);

  const heartbeat = useCallback(async () => {
    if (!session) return;
    try {
      const res = await fetch("/api/study-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "heartbeat", sessionId: session.id }),
      });
      const json = (await res.json().catch(() => null)) as { activeSeconds?: number } | null;
      if (aliveRef.current && res.ok && typeof json?.activeSeconds === "number") {
        // إعادة المزامنة مع حقيقة السيرفر (نفس التوقيت المحسوب).
        setBaseSeconds(json.activeSeconds);
        setClockStart(Date.now());
      }
    } catch {
      // نبضة فاشلة مش كارثة — الجاية بتتزامن.
    }
  }, [session]);

  /* النبضات كل دقيقة — بس والجلسة شغالة. */
  useEffect(() => {
    if (!session) return;
    const t = setInterval(() => {
      void heartbeat();
    }, 60_000);
    return () => clearInterval(t);
  }, [session, heartbeat]);

  async function start(dayId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/study-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", dayId }),
      });
      const json = (await res.json().catch(() => null)) as {
        session?: { id: string; dayId: string; activeSeconds: number; resumed: boolean };
        error?: string;
      } | null;
      if (!aliveRef.current) return;
      if (!res.ok || !json?.session) {
        setError(json?.error ?? "مش قادرين نبدأ الجلسة.");
        return;
      }
      setSession(json.session);
      setBaseSeconds(json.session.activeSeconds);
      setClockStart(Date.now());
      setJustCompleted(null);
      router.refresh();
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }

  async function complete() {
    if (!session || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/study-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete", sessionId: session.id }),
      });
      const json = (await res.json().catch(() => null)) as { activeSeconds?: number } | null;
      if (!aliveRef.current) return;
      if (!res.ok) {
        setError("مش قادرين نقفل الجلسة — جرب تاني.");
        return;
      }
      setJustCompleted(json?.activeSeconds ?? liveSeconds);
      setSession(null);
      setBaseSeconds(0);
      setClockStart(0);
      router.refresh();
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }

  const task = currentTask;
  const breakSuggestion = session ? suggestBreak(liveSeconds) : null;

  return (
    <div className="space-y-6">
      {/* ── المهمة الحالية ── */}
      {task ? (
        <section
          className="rounded-3xl border-2 border-emerald-500/40 bg-white p-6 shadow-sm dark:bg-transparent"
          aria-label="المهمة الحالية"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-3 py-1 text-xs font-bold ${BUCKET_BADGE[task.bucket]}`}>
              {BUCKET_LABEL[task.bucket]}
            </span>
            <span className="text-xs font-semibold text-ink-soft">{planSubject}</span>
          </div>
          <h2 className="mt-3 font-display text-xl font-extrabold text-ink">{task.title}</h2>
          {task.description && (
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">{task.description}</p>
          )}

          {/* الهدف المطلوب: محاضرات المهمة — كل واحدة تفتح مساحة الدرس */}
          {task.lectures.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-bold text-ink-soft">هدف الجلسة:</p>
              <ul className="space-y-2">
                {task.lectures.map((l) => (
                  <li key={l.id}>
                    <Link
                      href={`/workspace/lesson/${l.id}`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-rule px-4 py-3 text-base font-bold text-ink transition hover:border-emerald-500/50 hover:bg-emerald-500/5"
                    >
                      <span>📚 {l.title}</span>
                      <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                        افتح مساحة الدرس ←
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* ── المؤقّت والتحكم ── */}
          <div className="mt-5 border-t border-rule pt-5">
            {session ? (
              <div className="space-y-4">
                {session.resumed && (
                  <p
                    role="status"
                    className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300"
                  >
                    ↩️ رجّعناك للجلسة اللي سبتيها — الوقت محفوظ ومكمّلين من مكانه.
                  </p>
                )}
                <p className="text-center font-display text-5xl font-extrabold tabular-nums ltr-num text-ink">
                  {formatDuration(liveSeconds)}
                </p>
                {breakSuggestion?.due && (
                  <p
                    role="status"
                    className="rounded-2xl border border-sky-300 bg-sky-50 px-4 py-3 text-center text-sm font-bold text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300"
                  >
                    ☕ ذاكرت {FOCUS_MINUTES} دقيقة متواصلة — خد {BREAK_MINUTES} دقايق راحة، وارجع تكمّل.
                  </p>
                )}
                <div className="flex flex-wrap justify-center gap-3">
                  <button
                    onClick={() => void complete()}
                    disabled={busy}
                    className="rounded-xl bg-emerald-600 px-6 py-3 text-base font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                  >
                    {busy ? "بيقفل…" : "خلصت الجلسة ✅"}
                  </button>
                  {task.lectures[0] && (
                    <Link
                      href={`/workspace/lesson/${task.lectures[0].id}`}
                      className="rounded-xl border-2 border-rule px-6 py-3 text-base font-bold text-ink transition hover:border-emerald-500/50"
                    >
                      كمّل مذاكرة 📚
                    </Link>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-center">
                <button
                  onClick={() => void start(task.dayId)}
                  disabled={busy}
                  className="rounded-xl bg-emerald-600 px-8 py-4 text-lg font-extrabold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-60"
                >
                  {busy ? "بيبدأ…" : "▶ ابدأ المذاكرة"}
                </button>
                <p className="mt-2 text-xs text-ink-soft">
                  المؤقّت بيحفظ وقتك الفعلي — لو خرجت ورجعت بتكمّل من مكانك.
                </p>
              </div>
            )}
          </div>

          {justCompleted !== null && (
            <p role="status" className="mt-4 rounded-2xl bg-emerald-500/10 px-4 py-3 text-center text-sm font-bold text-emerald-700 dark:text-emerald-400">
              ✅ جلسة {formatDuration(justCompleted)} اتسجلت في ملخص يومك.
            </p>
          )}
          {error && <p className="mt-3 text-center text-sm font-bold text-red-600">{error}</p>}
        </section>
      ) : (
        <section className="rounded-3xl border border-rule bg-paper-2 p-8 text-center">
          <p className="text-3xl" aria-hidden>🎉</p>
          <h2 className="mt-3 font-display text-lg font-extrabold text-ink">مفيش مهام مذاكرة حالية</h2>
          <p className="mt-1 text-sm text-ink-soft">
            كل مهام خطتك خلصت أو مستنية توزيع جديد — زوّد مادة أو راجع لوحة الإنقاذ.
          </p>
        </section>
      )}

      {/* ── المهام التالية ── */}
      {nextTasks.length > 0 && (
        <section aria-label="المهام التالية">
          <h3 className="mb-3 font-display text-base font-extrabold text-ink">المهام التالية</h3>
          <ul className="space-y-2">
            {nextTasks.map((t) => (
              <li
                key={t.dayId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rule bg-white px-4 py-3 dark:bg-transparent"
              >
                <div className="min-w-0">
                  <span className={`me-2 rounded-full border px-2 py-0.5 text-xs font-bold ${BUCKET_BADGE[t.bucket]}`}>
                    {BUCKET_LABEL[t.bucket]}
                  </span>
                  <span className="text-sm font-bold text-ink">{t.title}</span>
                  <span className="ms-2 text-xs text-ink-soft">{planSubject}</span>
                </div>
                {session ? (
                  <button
                    onClick={() => void start(t.dayId)}
                    disabled={busy}
                    className="rounded-lg border px-3 py-1.5 text-xs font-bold text-ink-soft transition hover:border-emerald-500/50 disabled:opacity-50"
                  >
                    خلّي دي المهمة الحالية
                  </button>
                ) : (
                  <button
                    onClick={() => void start(t.dayId)}
                    disabled={busy}
                    className="rounded-lg bg-emerald-600/10 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-600/20 disabled:opacity-50 dark:text-emerald-400"
                  >
                    ▶ ابدأ دي
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── ملخص اليوم ── */}
      <section aria-label="ملخص اليوم" className="rounded-3xl border border-rule bg-paper-2 p-5">
        <div className="grid grid-cols-2 gap-4 text-center sm:grid-cols-3">
          <div>
            <p className="font-display text-2xl font-extrabold tabular-nums ltr-num text-ink">
              {formatDuration(totalSecondsToday)}
            </p>
            <p className="mt-1 text-xs font-semibold text-ink-soft">وقت مذاكرة فعلي النهاردة</p>
          </div>
          <div>
            <p className="font-display text-2xl font-extrabold tabular-nums ltr-num text-ink">
              {sessionsToday}
            </p>
            <p className="mt-1 text-xs font-semibold text-ink-soft">جلسات مكتملة</p>
          </div>
          <div>
            <p className="font-display text-2xl font-extrabold tabular-nums ltr-num text-ink">
              {session ? "▶ شغالة" : "—"}
            </p>
            <p className="mt-1 text-xs font-semibold text-ink-soft">حالة الجلسة</p>
          </div>
        </div>
      </section>
    </div>
  );
}
