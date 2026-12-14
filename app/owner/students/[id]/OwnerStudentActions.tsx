"use client";

// ===========================================================================
// MAGICLY — إجراءات المالك داخل ملف الطالب (/owner/students/[id])
// كل إجراء بينادي server action من app/owner/actions.ts — الهوية من الجلسة
// والنتيجة دايمًا مسجّلة في Audit Log. أي فشل بيظهر كما هو، بدون تمويه.
// ===========================================================================

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Ban, CalendarPlus, Gift, MinusCircle, PartyPopper, ShieldCheck, XCircle } from "lucide-react";
import {
  activateStudentSubscription,
  banStudent,
  cancelSubscription,
  deductCredits,
  extendSubscription,
  grantCredits,
  sendGift,
  unbanStudent,
  type OwnerActionResult,
} from "@/app/owner/actions";

type Msg = { tone: "ok" | "err"; text: string } | null;

const inputCls =
  "w-full bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/50";
const btnCls =
  "w-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold px-3 py-2 rounded-lg hover:bg-amber-500/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5";
const dangerBtnCls =
  "w-full bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-bold px-3 py-2 rounded-lg hover:bg-rose-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5";

function Result({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={`text-[11px] leading-relaxed ${msg.tone === "ok" ? "text-emerald-300" : "text-rose-300"}`}>
      {msg.text}
    </p>
  );
}

export function OwnerStudentActions({
  userId,
  displayName,
  userCode,
  hasActivePlan,
  isBanned,
}: {
  userId: string;
  displayName: string;
  userCode: string | null;
  hasActivePlan: boolean;
  isBanned: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  const [grantAmount, setGrantAmount] = useState("100");
  const [deductAmount, setDeductAmount] = useState("50");
  const [extendDays, setExtendDays] = useState("30");
  const [note, setNote] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);

  // تفعيل خطة
  const [planKey, setPlanKey] = useState("pro");
  const [planDays, setPlanDays] = useState("30");
  // هدية
  const [giftAmount, setGiftAmount] = useState("50");
  const [giftMessage, setGiftMessage] = useState("");
  // حظر
  const [banReason, setBanReason] = useState("");
  const [confirmBan, setConfirmBan] = useState(false);

  const run = async (fn: () => Promise<OwnerActionResult>, okPrefix: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ tone: res.ok ? "ok" : "err", text: res.ok ? okPrefix + res.message : res.message });
      if (res.ok) {
        setNote("");
        setConfirmCancel(false);
        setConfirmBan(false);
        setGiftMessage("");
        router.refresh();
      }
    } catch {
      setMsg({ tone: "err", text: "خطأ في الشبكة." });
    } finally {
      setBusy(false);
    }
  };

  const num = (v: string) => parseInt(v, 10);

  return (
    <div className="space-y-4">
      {/* الكريدت */}
      <div className="space-y-2">
        <p className="text-[11px] font-bold text-slate-300">منح / خصم كريدت (Ledger + Audit)</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex gap-1.5">
              <input
                type="number" min={1} max={10000} value={grantAmount}
                onChange={(e) => setGrantAmount(e.target.value)}
                className={inputCls} dir="ltr" aria-label="عدد الكريدت الممنوح"
              />
              <button type="button" disabled={busy} className={btnCls + " !w-auto shrink-0"}
                onClick={() => run(() => grantCredits({ userId, amount: num(grantAmount), note }), "")}>
                <Gift size={13} /> منح
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                type="number" min={1} max={10000} value={deductAmount}
                onChange={(e) => setDeductAmount(e.target.value)}
                className={inputCls} dir="ltr" aria-label="عدد الكريدت المخصوم"
              />
              <button type="button" disabled={busy} className={dangerBtnCls + " !w-auto shrink-0"}
                onClick={() => run(() => deductCredits({ userId, amount: num(deductAmount), note }), "")}>
                <MinusCircle size={13} /> خصم
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            <input
              value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="سبب الإجراء (يُسجَّل في السجل)..."
              className={inputCls} aria-label="سبب الإجراء"
            />
            <p className="text-[10px] text-slate-500 leading-relaxed">
              السبب اختياري لكنه بيتسجّل في Audit Log مع كل عملية — يفضّل كتابته دايمًا.
            </p>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-800" />

      {/* الاشتراك */}
      <div className="space-y-2">
        <p className="text-[11px] font-bold text-slate-300">الاشتراك</p>
        {hasActivePlan ? (
          <div className="flex flex-wrap gap-1.5 items-center">
            <div className="flex gap-1.5 flex-1 min-w-[200px]">
              <input
                type="number" min={1} max={365} value={extendDays}
                onChange={(e) => setExtendDays(e.target.value)}
                className={inputCls + " !w-24"} dir="ltr" aria-label="عدد أيام التمديد"
              />
              <button type="button" disabled={busy} className={btnCls + " !w-auto flex-1"}
                onClick={() => run(() => extendSubscription({ userId, days: num(extendDays), note }), "")}>
                <CalendarPlus size={13} /> تمديد
              </button>
            </div>
            {confirmCancel ? (
              <div className="flex gap-1.5">
                <button type="button" disabled={busy} className={dangerBtnCls + " !w-auto"}
                  onClick={() => run(() => cancelSubscription({ userId, note }), "")}>
                  <XCircle size={13} /> تأكيد الإلغاء
                </button>
                <button type="button" onClick={() => setConfirmCancel(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-200 px-2">
                  تراجع
                </button>
              </div>
            ) : (
              <button type="button" disabled={busy} className={dangerBtnCls + " !w-auto"}
                onClick={() => setConfirmCancel(true)}>
                <XCircle size={13} /> إلغاء الاشتراك
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5 items-center">
            <select value={planKey} onChange={(e) => setPlanKey(e.target.value)}
              className={inputCls + " !w-auto"} aria-label="الخطة">
              <option value="pro">Pro</option>
              <option value="ultra">Ultra</option>
              <option value="free">Free</option>
            </select>
            <input
              type="number" min={1} max={365} value={planDays}
              onChange={(e) => setPlanDays(e.target.value)}
              className={inputCls + " !w-24"} dir="ltr" aria-label="مدة التفعيل بالأيام"
            />
            <button type="button" disabled={busy} className={btnCls + " !w-auto flex-1 min-w-[140px]"}
              onClick={() => run(() => activateStudentSubscription({ userId, planKey, durationDays: num(planDays), note }), "")}>
              <ShieldCheck size={13} /> تفعيل الخطة
            </button>
          </div>
        )}
      </div>

      <div className="border-t border-slate-800" />

      {/* هدية */}
      <div className="space-y-2">
        <p className="text-[11px] font-bold text-slate-300">إرسال هدية كريدت (Ledger: gift)</p>
        <div className="flex gap-1.5">
          <input
            type="number" min={1} max={10000} value={giftAmount}
            onChange={(e) => setGiftAmount(e.target.value)}
            className={inputCls + " !w-24"} dir="ltr" aria-label="عدد كريدت الهدية"
          />
          <input
            value={giftMessage} onChange={(e) => setGiftMessage(e.target.value)}
            placeholder="رسالة الهدية (اختياري)..."
            className={inputCls} aria-label="رسالة الهدية"
          />
          <button type="button" disabled={busy} className={btnCls + " !w-auto shrink-0"}
            onClick={() => run(() => sendGift({ userId, amount: num(giftAmount), message: giftMessage }), "")}>
            <PartyPopper size={13} /> إهداء
          </button>
        </div>
      </div>

      <div className="border-t border-slate-800" />

      {/* حظر / فك الحظر */}
      <div className="space-y-2">
        <p className="text-[11px] font-bold text-slate-300">حظر الحساب</p>
        {isBanned ? (
          <button type="button" disabled={busy} className={btnCls}
            onClick={() => run(() => unbanStudent({ userId, userCode }), "")}>
            <ShieldCheck size={13} /> فك الحظر
          </button>
        ) : confirmBan ? (
          <div className="space-y-1.5">
            <input
              value={banReason} onChange={(e) => setBanReason(e.target.value)}
              placeholder="سبب الحظر (يُسجَّل في السجل ويظهر للطالب)..."
              className={inputCls} aria-label="سبب الحظر"
            />
            <div className="flex gap-1.5">
              <button type="button" disabled={busy} className={dangerBtnCls + " !w-auto flex-1"}
                onClick={() => run(() => banStudent({ userId, userCode, reason: banReason }), "")}>
                <Ban size={13} /> تأكيد الحظر
              </button>
              <button type="button" onClick={() => setConfirmBan(false)}
                className="text-[11px] text-slate-400 hover:text-slate-200 px-2">
                تراجع
              </button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={busy} className={dangerBtnCls}
            onClick={() => setConfirmBan(true)}>
            <Ban size={13} /> حظر الحساب
          </button>
        )}
      </div>

      <Result msg={msg} />
      <p className="text-[10px] text-slate-600">
        كل الإجراءات بتتنفذ باسم المالك المسجّل في الجلسة — {displayName || "هذا الطالب"} هيشوف أثر الكريدت والخطة في حسابه فورًا.
      </p>
    </div>
  );
}
