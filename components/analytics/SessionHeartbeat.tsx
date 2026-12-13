"use client";

// ===========================================================================
// MAGICLY — SessionHeartbeat: نبضة حضور للتحليلات (Owner Phase 2)
// - بتبعت POST /api/engagement/heartbeat مرة عند التحميل ثم كل 5 دقايق،
//   والتبويب ظاهر فقط (visibilitychange) — عشان الأرقام تعبّر عن استخدام حقيقي.
// - الفشل صامت تمامًا: التتبع خدمات تحليلات، أي خطأ مالوش تأثير على الطالب.
// - الـsession id بييجي من سيرفر عبر cookie httpOnly — العميل مايتحكمش فيه.
// ===========================================================================

import { useEffect } from "react";

const INTERVAL_MS = 5 * 60 * 1000;
const LAST_SENT_KEY = "magic_hb_last";

function send(path: string) {
  try {
    void fetch("/api/engagement/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // صمت — التتبع مش شرط لأي وظيفة
  }
}

function maybeSend() {
  if (typeof document === "undefined") return;
  if (document.visibilityState !== "visible") return;
  const now = Date.now();
  let last = 0;
  try {
    last = parseInt(sessionStorage.getItem(LAST_SENT_KEY) ?? "0", 10) || 0;
  } catch {
    // sessionStorage غير متاح — نبعت عادي (السيرفر محمي بالـrate limit)
  }
  if (now - last < INTERVAL_MS - 30_000) return; // هامش 30 ثانية ضد الـdouble-fire
  try {
    sessionStorage.setItem(LAST_SENT_KEY, String(now));
  } catch {
    // تجاهل
  }
  send(window.location.pathname);
}

export function SessionHeartbeat() {
  useEffect(() => {
    maybeSend();
    const interval = setInterval(maybeSend, INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") maybeSend();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}
