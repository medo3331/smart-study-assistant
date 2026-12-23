"use client";

// ===========================================================================
// MAGICLY — Dashboard: كارت الإحالات — «ابعت لصاحبك وذاكر معاه واكسب كريديت»
// بيجي من /api/referrals/mine (الكود + اللينك + عدّاد الدعوات)
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, Gift, Share2 } from "lucide-react";

type MinePayload = {
  success?: boolean;
  code?: string | null;
  referrals?: { id: string; status: "pending" | "rewarded" }[];
};

export default function ReferralInviteCard() {
  const [code, setCode] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [rewarded, setRewarded] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/referrals/mine", { method: "POST" });
      const data = (await res.json().catch(() => null)) as MinePayload | null;
      if (res.ok && data?.success) {
        setCode(data.code ?? null);
        const rows = data.referrals ?? [];
        setCount(rows.length);
        setRewarded(rows.filter((r) => r.status === "rewarded").length);
      }
    } catch {
      // تجاهل — الكارت يفضل ظاهر بلينك لصفحة الدعوات
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const inviteLink = code
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/register?ref=${encodeURIComponent(code)}`
    : null;

  const copy = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // تجاهل
    }
  };

  const share = async () => {
    if (!inviteLink) return;
    const text = `تعال ادرس معاي على ماجيكلي 🎓 واكسب كريديت: ${inviteLink}`;
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share({ title: "ادعوك لماجيكلي", text });
        return;
      } catch {
        // المستخدم إلغى — نكمل للنسخ
      }
    }
    await copy();
  };

  return (
    <section
      aria-label="دعوة الأصدقاء"
      className="mb-4 overflow-hidden rounded-[var(--r-md)] border border-marker/30 bg-gradient-to-l from-marker/15 via-paper-3 to-paper-3 p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-marker/15">
          <Gift className="h-5 w-5 text-marker" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-extrabold text-ink">ابعت لصاحبك وذاكر معاه واكسب كريديت 🎁</h2>
          <p className="mt-0.5 text-xs text-ink-soft">
            ابعت لينك الدعوة — صاحبك يسجّل بيها وأنتوا الاتنين تكسبوا كريديت.
            {count !== null && (
              <span className="font-bold text-marker">
                {" "}
                دعواتك: {count} ({rewarded ?? 0} تمت مكافأتها).
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void copy()}
            disabled={!inviteLink}
            className="btn btn-secondary inline-flex items-center gap-1.5"
            style={{ padding: "6px 14px", fontSize: ".85rem" }}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "اتنسخ ✅" : "نسخ لينك الدعوة"}
          </button>
          <button
            type="button"
            onClick={() => void share()}
            disabled={!inviteLink}
            className="btn btn-marker inline-flex items-center gap-1.5"
            style={{ padding: "6px 14px", fontSize: ".85rem" }}
          >
            <Share2 className="h-4 w-4" />
            ابعت الدعوة
          </button>
          <Link href="/dashboard/referrals" className="text-xs font-bold text-marker hover:underline">
            كل دعواتي ←
          </Link>
        </div>
      </div>
    </section>
  );
}
