"use client";

// ===========================================================================
// 🤖 مساعد الأدمن الذكي — شات + كروت اقتراحات.
// الاقتراح (قبول/رفض/رد) بيتنفذ بس لما الأدمن يضغط الزر — والزر بينادي
// server actions حقيقية بحرسها وتسجيلها في Audit Log. المساعد نفسه بلا كتابة.
// ===========================================================================

import { useRef, useState } from "react";
import { Bot, Check, Copy, Send, ShieldAlert, UserRound, X } from "lucide-react";
import Link from "next/link";
import {
  approvePurchaseRequest,
  rejectPurchaseRequest,
  replyToPurchaseTicket,
  type PurchaseRequestActionResult,
} from "@/app/admin/actions/purchase-requests";

type Proposal =
  | { kind: "approve_request"; requestId: string; label: string; details: string[] }
  | { kind: "reject_request"; requestId: string; label: string; details: string[] }
  | { kind: "reply_request"; requestId: string; hasTicket: boolean; label: string; message: string };

type StudentRef = { id: string; name: string; code: string | null };

type Msg =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolTitle?: string; students?: StudentRef[]; proposals?: Proposal[] };

type ExecState = { key: string; busy: boolean; ok: boolean | null; text: string };

const SUGGESTIONS = [
  "ملخص اليوم — إيه اللي محتاج انتباهي؟",
  "الطلبات المعلقة اللي مستنييني",
  "جهّز مراجعة طلب أحمد محمد",
  "اكتب رد للطالب اللي دفع اشتراك Pro",
  "دوّر على طالب اسمه سارة",
  "إيه اللي حصل للطالب سارة — نشاطها ومشاكلها؟",
];

const inputCls =
  "flex-1 bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/50";

function ProposalCard({ proposal, index }: { proposal: Proposal; index: number }) {
  const [exec, setExec] = useState<ExecState>({ key: "", busy: false, ok: null, text: "" });
  const [editable, setEditable] = useState(proposal.kind === "reply_request" ? proposal.message : "");
  const key = `${proposal.kind}:${proposal.requestId}:${index}`;

  const run = async (fn: () => Promise<PurchaseRequestActionResult>) => {
    setExec({ key, busy: true, ok: null, text: "" });
    try {
      const res = await fn();
      setExec({ key, busy: false, ok: res.ok, text: res.message });
    } catch {
      setExec({ key, busy: false, ok: false, text: "خطأ في الشبكة." });
    }
  };

  const approve = proposal.kind === "approve_request";
  const reply = proposal.kind === "reply_request";

  return (
    <div className={`rounded-xl border p-3 space-y-2 ${approve ? "border-emerald-500/30 bg-emerald-500/5" : reply ? "border-sky-500/30 bg-sky-500/5" : "border-rose-500/30 bg-rose-500/5"}`}>
      <p className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
        <ShieldAlert size={13} className={approve ? "text-emerald-300" : reply ? "text-sky-300" : "text-rose-300"} />
        {reply ? "رد مقترح (يستنى مراجعتك)" : approve ? "طلب جاهز للقبول (يستنى موافقتك)" : "طلب جاهز للرفض (يستنى موافقتك)"}
      </p>
      <p className="text-[11px] text-slate-300 font-bold">{proposal.label}</p>
      {"details" in proposal && proposal.details.length > 0 ? (
        <ul className="text-[10px] text-slate-400 space-y-0.5 list-disc pr-4">
          {proposal.details.map((d, i) => <li key={i}>{d}</li>)}
        </ul>
      ) : null}
      {reply ? (
        <textarea
          value={editable}
          onChange={(e) => setEditable(e.target.value)}
          rows={4}
          placeholder="نص الرد المقترح — عدّله قبل الإرسال..."
          className="w-full bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/50"
        />
      ) : null}
      <div className="flex items-center gap-2 flex-wrap">
        {approve ? (
          <button
            type="button" disabled={exec.busy}
            onClick={() => run(() => approvePurchaseRequest(proposal.requestId, "قبول عبر مساعد الأدمن"))}
            className="text-xs font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 px-3 py-1.5 rounded-lg hover:bg-emerald-500/30 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Check size={13} /> موافقة وقبول الطلب
          </button>
        ) : null}
        {proposal.kind === "reject_request" ? (
          <button
            type="button" disabled={exec.busy}
            onClick={() => run(() => rejectPurchaseRequest(proposal.requestId, "رفض عبر مساعد الأدمن"))}
            className="text-xs font-bold bg-rose-500/20 border border-rose-500/40 text-rose-300 px-3 py-1.5 rounded-lg hover:bg-rose-500/30 disabled:opacity-50 flex items-center gap-1.5"
          >
            <X size={13} /> تأكيد الرفض
          </button>
        ) : null}
        {reply ? (
          <>
            {proposal.hasTicket ? (
              <button
                type="button" disabled={exec.busy || !editable.trim()}
                onClick={() => run(() => replyToPurchaseTicket(proposal.requestId, editable))}
                className="text-xs font-bold bg-sky-500/20 border border-sky-500/40 text-sky-300 px-3 py-1.5 rounded-lg hover:bg-sky-500/30 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Send size={13} /> إرسال في محادثة الطلب
              </button>
            ) : (
              <span className="text-[10px] text-slate-500">الطلب مش مرتبط بمحادثة — انسخ النص وابعته من الإشعارات.</span>
            )}
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(editable).then(() => setExec({ key, busy: false, ok: true, text: "تم نسخ النص." }))}
              className="text-xs text-slate-400 hover:text-amber-300 px-2 py-1.5 flex items-center gap-1"
            >
              <Copy size={12} /> نسخ
            </button>
          </>
        ) : null}
      </div>
      {exec.key === key && exec.text ? (
        <p className={`text-[11px] ${exec.ok === true ? "text-emerald-300" : exec.ok === false ? "text-rose-300" : "text-slate-400"}`}>{exec.text}</p>
      ) : null}
    </div>
  );
}

export function AssistantChat({ adminName }: { adminName: string }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setError(null);
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: "user", content: message }]);
    setInput("");
    try {
      const res = await fetch("/api/admin/ai-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
      });
      const data = (await res.json()) as {
        success: boolean; reply?: string; error?: string;
        toolTitle?: string; students?: StudentRef[]; proposals?: Proposal[];
      };
      if (!data.success || !data.reply) {
        setError(data.error || "المساعد معرفش يرد — جرب تاني.");
      } else {
        setMessages((prev) => [...prev, {
          role: "assistant", content: data.reply!,
          toolTitle: data.toolTitle, students: data.students, proposals: data.proposals,
        }]);
      }
    } catch {
      setError("خطأ في الشبكة.");
    } finally {
      setBusy(false);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  };

  return (
    <div className="flex flex-col border border-slate-800 rounded-2xl bg-slate-950/40 overflow-hidden">
      <div className="h-[60vh] overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="text-center space-y-3 py-8">
            <Bot size={36} className="mx-auto text-amber-400/60" />
            <p className="text-sm text-slate-300 font-bold">مساعدك الشخصي — اسأله عن أي طالب أو طلب</p>
            <p className="text-[11px] text-slate-500 max-w-md mx-auto leading-relaxed">
              بيدور على الطلبة، يجيب ملفاتهم، يجهّز مراجعة الطلبات وترتيبها، ويكتب ردود جاهزة للطلبة —
              كل إجراء بيتعرض كاقتراح بالتفاصيل <strong className="text-amber-300">ويستنى موافقتك</strong> قبل التنفيذ.
            </p>
          </div>
        ) : (
          messages.map((m, i) => (
            <div key={i} className={`flex gap-2.5 ${m.role === "user" ? "justify-start" : ""}`}>
              <span className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${m.role === "user" ? "bg-slate-800 text-slate-300" : "bg-amber-500/15 text-amber-300"}`}>
                {m.role === "user" ? <UserRound size={14} /> : <Bot size={14} />}
              </span>
              <div className="min-w-0 space-y-2 flex-1">
                <div className={`rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${m.role === "user" ? "bg-slate-800/60 text-slate-200" : "bg-slate-900/80 text-slate-200 border border-slate-800"}`}>
                  {m.content}
                </div>
                {m.role === "assistant" && m.toolTitle ? (
                  <p className="text-[10px] text-slate-600">مصدر البيانات: {m.toolTitle}</p>
                ) : null}
                {m.role === "assistant" && m.proposals?.map((p, j) => (
                  <ProposalCard key={j} proposal={p} index={i * 10 + j} />
                ))}
                {m.role === "assistant" && m.students && m.students.length > 0 ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {m.students.map((s) => (
                      <Link key={s.id} href={`/admin/users/${s.id}`} className="text-[10px] bg-slate-800 text-slate-300 hover:text-amber-300 px-2 py-1 rounded-lg">
                        ملف {s.name}{s.code ? ` (${s.code})` : ""} ←
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {error ? <p className="text-[11px] text-rose-300 px-4 pb-1">{error}</p> : null}

      <div className="border-t border-slate-800 p-3 space-y-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" disabled={busy}
              onClick={() => send(s)}
              className="text-[10px] bg-slate-900 text-slate-400 hover:text-amber-300 border border-slate-800 px-2 py-1 rounded-full disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); send(input); }}
          className="flex items-center gap-2"
        >
          <input
            value={input} onChange={(e) => setInput(e.target.value)}
            placeholder={`اسأل ${adminName || "المساعد"} أي حاجة...`}
            className={inputCls} maxLength={1000}
            disabled={busy}
          />
          <button type="submit" disabled={busy || !input.trim()}
            className="bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-amber-950 font-bold px-4 py-2.5 rounded-xl text-sm flex items-center gap-1.5">
            <Send size={14} /> {busy ? "..." : "إرسال"}
          </button>
        </form>
        <p className="text-[10px] text-slate-600">
          المساعد بيقرأ البيانات بس — أي قبول أو رفض أو رد بيتعرض كاقتراح ويستنى ضغطة إيدك، والتنفيذ بيمر عبر
          الإجراءات المصرّح بيها ومسجّل في سجل العمليات.
        </p>
      </div>
    </div>
  );
}
