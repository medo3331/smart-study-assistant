"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, SendHorizontal } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { MarkdownRenderer } from "@/components/ui/MarkdownRenderer";

/* ==========================================================================
   💬 شات المحاضرة — مربوط بـ /api/lectures/[id]/chat
   ============================================================================
   النظام القديم كان بيكمّل نص المحاضرة في `systemInstruction` من الكلاينت
   ويبعته لـ /api/ai/generate — النص بيتقص والردود سطحية ومحصورة.

   دلوقتي:
   - السياق بيتقري **على السيرفر** من `public.lectures` (كامل مش مقصوص —
     ولو المحاضرة طويلة جدًا في استرجاع بالكلمات المفتاحية).
   - نفس محرك المساعد الشخصي (شخصية ماجيكلي + سياق الطالب) — فالردود
     بنفس جودة شات الصفحات التانية، وسؤال عام مش بيرفضه.
   - تاريخ المحادثة كامل بيتبعث مع كل سؤال — فالمتابعة («اشرح تاني»)
     شغالة.
   - ردود المساعد بتترسم Markdown (نفس العارض بتاع شات الـ AI).
   ========================================================================== */

type ChatMessage = { role: "user" | "assistant"; content: string };

/** أسئلة بداية — عشان الطالب يعرف الشات بيتكلم عن إيه ويفكّر بيها. */
const STARTERS = [
  "لخّصلي المحاضرة في نقاط سريعة",
  "اشرح أصعب جزء في المحاضرة",
  "اعملي أسئلة مراجعة من المحاضرة",
] as const;

export default function LectureChat({ lectureId }: { lectureId: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // التمرير لآخر رسالة — إحساس المحادثة الطبيعي.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || loading) return;
    const history = [...messages, { role: "user" as const, content: text }];
    setMessages(history);
    setInput("");
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/lectures/${lectureId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
        error?: { message?: string };
      } | null;
      const answer = data?.choices?.[0]?.message?.content;
      if (!res.ok || typeof answer !== "string" || answer.trim() === "") {
        setError(data?.error?.message ?? "حصل خطأ في الشات — جرّب تاني.");
        return;
      }
      setMessages([...history, { role: "assistant", content: answer }]);
    } catch {
      setError("حصلت مشكلة شبكة — جرّب تاني.");
    } finally {
      setLoading(false);
    }
  }

  const empty = messages.length === 0 && !loading;

  return (
    <div className="mt-4 rounded-xl border border-[var(--rule)] bg-[var(--app-bg)] p-3">
      <h3 className="text-sm font-bold text-ink">💬 اسأل Magic عن المحاضرة</h3>

      <div ref={listRef} className="mt-2 max-h-80 space-y-2 overflow-auto">
        {empty && (
          <div className="space-y-2">
            <p className="text-xs leading-relaxed text-ink-soft">
              اسأل أي حاجة عن المحاضرة — أو سؤال عام عن المادة. الردود بتظهر هنا.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="rounded-full border border-[var(--rule)] bg-[var(--card-primary)] px-3 py-1.5 text-xs text-ink-soft transition hover:text-ink"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div
            key={i}
            className={`rounded-lg p-2.5 text-sm ${
              m.role === "user"
                ? "bg-[color-mix(in_srgb,var(--color-interactive)_12%,transparent)] text-ink"
                : "bg-[var(--paper-2)] text-ink"
            }`}
          >
            {m.role === "user" ? (
              m.content
            ) : (
              <MarkdownRenderer className="text-sm">{m.content}</MarkdownRenderer>
            )}
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 rounded-lg bg-[var(--paper-2)] p-2.5 text-sm text-ink-soft">
            <Loader2 size={14} className="animate-spin" aria-hidden />
            Magic بيفكر…
          </div>
        )}
      </div>

      {error && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-red-600" role="alert">
          <AlertTriangle size={12} aria-hidden />
          {error}
        </p>
      )}

      <div className="mt-2 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send(input)}
          placeholder="اكتب سؤالك…"
          className="flex-1 rounded-lg border border-[var(--rule)] bg-[var(--card-primary)] px-2 py-1.5 text-sm text-ink"
          aria-label="رسالتك"
        />
        <Button onClick={() => send(input)} disabled={loading || !input.trim()} loading={loading} variant="primary">
          <SendHorizontal size={15} aria-hidden />
          إرسال
        </Button>
      </div>
    </div>
  );
}
