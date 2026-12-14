"use client";

// ===========================================================================
// MAGICLY — Magicly Admin AI: واجهة دردشة مساعد المالك (/owner/ai)
// - كل سؤال بيروح POST /api/owner/ai — الجواب مبني على بيانات حقيقية جُلبت
//   لحظتها، والطلاب اللي بيظهروا في الجواب بيطلعوا لينكات ملفاتهم.
// - المساعد بيقترح إجراءات بس مش بينفذ — التنفيذ من Owner Command Center.
// ===========================================================================

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bot, Send, Sparkles, User } from "lucide-react";

type ChatMsg = {
  role: "user" | "assistant";
  content: string;
  students?: { id: string; name: string; code: string | null }[];
  toolTitle?: string;
};

const SUGGESTIONS = [
  "كام طالب نشط النهارده؟",
  "هاتلي الطلاب اللي بقالهم أكتر من أسبوع مش بيدخلوا",
  "مين سجل ومستخدمش أي حاجة؟",
  "إيه أكثر الخصائص استخدامًا الشهر ده؟",
  "المنصة بتنمو ولا لأ؟",
];

export function AdminAiChat() {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setError(null);
    const history = messages.slice(-10).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: "user", content: message }]);
    setBusy(true);
    try {
      const res = await fetch("/api/owner/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        reply?: string;
        error?: string;
        students?: { id: string; name: string; code: string | null }[];
        toolTitle?: string;
      };
      if (res.ok && data.success && data.reply) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.reply!, students: data.students, toolTitle: data.toolTitle },
        ]);
      } else {
        setError(data.error || "المساعد مارجعش رد — حاول تاني.");
      }
    } catch {
      setError("خطأ في الشبكة.");
    } finally {
      setBusy(false);
      router.refresh();
    }
  };

  return (
    <div className="space-y-3">
      {/* الرسائل */}
      <div ref={scrollRef} className="space-y-3 max-h-[60vh] overflow-y-auto bg-slate-950/40 border border-slate-800 rounded-xl p-4">
        {messages.length === 0 ? (
          <div className="text-center py-8 space-y-3">
            <Bot size={36} className="mx-auto text-amber-400/60" />
            <p className="text-sm text-slate-300 font-bold">اسأل المساعد أي حاجة عن المنصة أو الطلاب</p>
            <p className="text-[11px] text-slate-500 leading-relaxed max-w-md mx-auto">
              بيجاوب من بيانات قاعدة البيانات الحقيقية لحظة السؤال — ولو البيانات مش متاحة هيقولك بدل ما يخترع.
              الاقتراح إجراءات بيجي ككلام — التنفيذ من واجهة Command Center بإيدك.
            </p>
          </div>
        ) : (
          messages.map((m, i) => (
            <div key={i} className={`flex gap-2.5 ${m.role === "user" ? "justify-start" : "justify-start"}`}>
              <span className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center ${m.role === "user" ? "bg-slate-800 text-slate-300" : "bg-amber-500/20 text-amber-300"}`}>
                {m.role === "user" ? <User size={13} /> : <Bot size={13} />}
              </span>
              <div className="min-w-0 max-w-[85%]">
                {m.toolTitle ? (
                  <p className="text-[10px] text-slate-500 mb-1 flex items-center gap-1">
                    <Sparkles size={9} className="text-amber-400/70" /> مصدر البيانات: {m.toolTitle}
                  </p>
                ) : null}
                <p className={`text-xs leading-relaxed whitespace-pre-wrap rounded-xl px-3 py-2 ${m.role === "user" ? "bg-slate-800/70 text-slate-200" : "bg-amber-500/5 border border-amber-500/20 text-slate-200"}`}>
                  {m.content}
                </p>
                {m.students && m.students.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {m.students.map((s) => (
                      <Link
                        key={s.id}
                        href={`/owner/students/${s.id}`}
                        className="text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/30 px-2 py-1 rounded-lg hover:bg-amber-500/20"
                      >
                        فتح ملف: {s.name}{s.code ? ` (${s.code})` : ""}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ))
        )}
        {busy ? (
          <div className="flex gap-2.5">
            <span className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
              <Bot size={13} />
            </span>
            <p className="text-xs text-slate-400 py-1.5">بيجهز البيانات وبيجاوب...</p>
          </div>
        ) : null}
      </div>

      {error ? <p className="text-[11px] text-rose-300">{error}</p> : null}

      {/* اقتراحات */}
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy}
            onClick={() => send(s)}
            className="text-[10px] text-slate-300 bg-slate-800/60 border border-slate-700 px-2.5 py-1.5 rounded-lg hover:bg-slate-700/60 disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      {/* الإدخال */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="اسأل المساعد أي سؤال... مثلاً: هاتلي بيانات الطالب أحمد محمد"
          disabled={busy}
          maxLength={1000}
          className="flex-1 bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-2.5 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/50 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold px-4 rounded-xl hover:bg-amber-500/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 text-xs"
        >
          <Send size={13} /> إرسال
        </button>
      </form>
    </div>
  );
}
