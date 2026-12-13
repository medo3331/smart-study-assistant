"use client";

// app/dashboard/planner/MagicOrganize.tsx
//
// 🪄 اكتب كل حاجة على دماغك — ماجيك يرتبهالك
//
// الطالب بكتب كلامه الحر (عامية، سطور متلخبطة، مواعيد نسبية) والـ AI بيستخرج
// منها مهام منظمة. المقترحات **مش بتتضاف لوحدها** — الطالب بيختار ويدوس
// «ضيف المحدد»، نفس مبدأ plan-draft: المقترح مش منفّذ.

import { useState } from "react";
import { LoaderCircle, Sparkles } from "lucide-react";
import { insertGoal, type PlannerGoal } from "@/lib/pages-data";
import type { SupabaseClient } from "@supabase/supabase-js";

interface ProposedTask {
  title: string;
  dueDate: string | null;
  priority: 1 | 2;
}

const formatDue = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("ar-EG", { day: "numeric", month: "long" });
};

export function MagicOrganize({
  supabase,
  userId,
  onAdded,
}: {
  supabase: SupabaseClient;
  userId: string;
  /** بعد إضافة أي هدف — صفحة المخطط بتحدّث قايمتها بيه. */
  onAdded: (goal: PlannerGoal) => void;
}) {
  const [text, setText] = useState("");
  const [organizing, setOrganizing] = useState(false);
  const [proposals, setProposals] = useState<ProposedTask[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const organize = async () => {
    if (text.trim().length < 3 || organizing) return;
    setOrganizing(true);
    setNotice(null);
    setProposals(null);
    try {
      const res = await fetch("/api/magic/organize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message ?? "تعذّر الترتيب. حاول مرة تانية.");
      const tasks = (data?.tasks ?? []) as ProposedTask[];
      if (tasks.length === 0) {
        setNotice("ما لقيتش مهام واضحة في اللي كتبته — جرّب تكتبها بشكل أدق.");
        return;
      }
      setProposals(tasks);
      setSelected(new Set(tasks.map((_, i) => i)));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "تعذّر الترتيب.");
    } finally {
      setOrganizing(false);
    }
  };

  const toggle = (i: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  const addSelected = async () => {
    if (!proposals || saving || selected.size === 0) return;
    setSaving(true);
    setNotice(null);
    try {
      const chosen = proposals.filter((_, i) => selected.has(i));
      let added = 0;
      let lastError: string | null = null;
      for (const task of chosen) {
        const { data, error } = await insertGoal(supabase, userId, {
          title: task.title,
          dueDate: task.dueDate,
          priority: task.priority,
        });
        if (error) {
          lastError = error.message;
          continue;
        }
        if (data) {
          onAdded(data);
          added += 1;
        }
      }
      if (lastError) setNotice(`اتضاف ${added} بس — حصل مشكلة في الباقي: ${lastError}`);
      if (added > 0) {
        setProposals(null);
        setText("");
        setSelected(new Set());
        if (!lastError) setNotice(null);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sheet-card p-5 space-y-3">
      <div>
        <label htmlFor="magic-organize" className="field-label">
          🪄 اكتب كل حاجة على دماغك — ماجيك يرتبهالك
        </label>
        <textarea
          id="magic-organize"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={4000}
          placeholder="مثلاً: عندي كويز رياضة بكرة، ومطلوب أسلّم التقرير الخميس الجاي، وكمان محتاج أراجع فصل الكهربية في أي وقت…"
          className="field"
        />
      </div>

      {notice && <DataNoticeInline message={notice} />}

      <button
        type="button"
        onClick={() => void organize()}
        disabled={organizing || text.trim().length < 3}
        className="btn btn-quiet text-sm disabled:opacity-50"
      >
        {organizing ? (
          <>
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> ماجيك بيرتب…
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" aria-hidden /> رتّبها ليا
          </>
        )}
      </button>

      {/* المقترحات — الطالب هو اللي بيختار ويضيف */}
      {proposals && proposals.length > 0 && (
        <div className="rounded-[var(--r-sm)] border border-rule bg-paper p-3 space-y-2">
          <p className="eyebrow eyebrow-flush">ماجيك لقى {proposals.length.toLocaleString("ar-EG")} مهام — اختار اللي تحبه:</p>
          {proposals.map((task, i) => (
            <label key={i} className="flex items-start gap-2.5 py-1 cursor-pointer">
              <input
                type="checkbox"
                checked={selected.has(i)}
                onChange={() => toggle(i)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span className="min-w-0 flex-1">
                <span className="text-xs leading-relaxed text-ink break-words">{task.title}</span>
                {(task.dueDate || task.priority === 2) && (
                  <span className="flex gap-1.5 mt-0.5">
                    {task.dueDate && <span className="tag">{formatDue(task.dueDate)}</span>}
                    {task.priority === 2 && <span className="tag">★ مهم</span>}
                  </span>
                )}
              </span>
            </label>
          ))}
          <button
            type="button"
            onClick={() => void addSelected()}
            disabled={saving || selected.size === 0}
            className="btn btn-marker text-sm disabled:opacity-50"
          >
            {saving ? "بيضيف…" : `ضيف المحدد (${selected.size.toLocaleString("ar-EG")})`}
          </button>
        </div>
      )}
    </div>
  );
}

/** إشارة داخل الكارت — بنفس ستايل DataNotice بس أصغر. */
function DataNoticeInline({ message }: { message: string }) {
  return (
    <p className="rounded-[var(--r-sm)] border border-rule bg-paper px-3 py-2 text-[11px] text-ink-soft leading-relaxed">
      {message}
    </p>
  );
}
