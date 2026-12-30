"use client";

import Link from "next/link";
import { useState } from "react";
import { Coins, CreditCard, RefreshCw, Wallet } from "lucide-react";
import { PageShell, DataNotice, LoadingSheets } from "@/app/dashboard/components/PageShell";
import { usePlanQuota } from "@/lib/upsell/use-plan-quota";
import { UsageStatus } from "@/components/unified-ai/UsageStatus";
import { WeeklyQuotaBar } from "@/components/unified-ai/WeeklyQuotaBar";

/* ==========================================================================
   الرصيد والباقة

   البند اللي في القايمة الجانبية («الرصيد») كان بيوصل لصفحة مش موجودة.
   الصفحة بتقرا من /api/me/plan-quota عبر usePlanQuota — يعيد الجلب
   تلقائيًا عند الرجوع للتاب وبعد كل استهلاك كريدت (حدث ai-credits-changed)،
   فالرقم مش بيفضل قديم بعد استخدام الذكاء الاصطناعي.
   ========================================================================== */

const TIER_LABEL: Record<string, string> = {
  free: "المجانية",
  basic: "الأساسية",
  pro: "برو",
  ultra: "ألترا",
};

export default function BalancePage() {
  // جلب + إعادة جلب تلقائية (focus / visibility / ai-credits-changed)
  const { data: quota, loading, error: fetchError, refresh } = usePlanQuota();

  const error = fetchError
    ? fetchError.includes("401")
      ? "سجّل الدخول الأول عشان تشوف رصيدك."
      : "مش قادرين نجيب رصيدك دلوقتي. جرّب تحدّث الصفحة."
    : null;

  const credits = quota?.credits;
  const tier = quota?.tier ?? "free";
  const messages = quota?.messages;

  // 📦 تفاصيل الباقة المحسوبة للعرض: نسبة الرصيد من كريدت الباقة الشهري + أيام متبقية.
  const planPeriod = quota?.planPeriod ?? null;
  const monthlyCredits = typeof planPeriod?.creditsMonthly === "number" ? planPeriod.creditsMonthly : 0;
  const monthlyPercent =
    monthlyCredits > 0 && typeof credits === "number"
      ? Math.max(0, Math.min(100, Math.round((credits / monthlyCredits) * 100)))
      : null;
  const [nowMs] = useState(() => Date.now());
  const daysLeft = planPeriod?.expiresAt
    ? Math.max(0, Math.ceil((new Date(planPeriod.expiresAt).getTime() - nowMs) / 86_400_000))
    : null;
  const todayUtc = new Date(nowMs).toISOString().slice(0, 10);
  const history7d = quota?.history7d ?? [];
  const historyMax = history7d.reduce((max, d) => Math.max(max, d.credits), 0);
  const historyTotal = history7d.reduce((sum, d) => sum + d.credits, 0);

  return (
    <PageShell
      eyebrow="Balance"
      title="الرصيد والباقة"
      lede="كل أرقامك المالية في مكان واحد: رصيد الكريدت، باقتك الحالية، واستهلاكك اليومي من الخدمات."
    >
      <div className="flex justify-end mb-2">
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="btn btn-quiet text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
          aria-label="تحديث الرصيد"
        >
          <RefreshCw size={13} aria-hidden className={loading ? "animate-spin" : ""} />
          تحديث
        </button>
      </div>

      {error && <DataNotice message={error} />}

      {!error && !quota && loading && <LoadingSheets count={3} />}

      {!error && !quota && !loading && <DataNotice message="مفيش بيانات رصيد متاحة حاليًا." />}

      {!error && quota && (
        <>
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="sheet-card p-5">
              <div className="flex items-center gap-2 text-ink-soft">
                <Wallet size={16} aria-hidden />
                <p className="tag m-0">رصيد الكريدت</p>
              </div>
              <p className="mt-2 text-3xl font-extrabold text-ink ltr-num" dir="ltr">
                {typeof credits === "number" ? credits.toLocaleString("ar-EG") : "—"}
              </p>
              <p className="mt-1 text-xs text-ink-soft">
                الكريدت بيتخصم من استخدام الذكاء الاصطناعي، وبيتجدد حسب باقتك.
              </p>
              <Link href="/shop#credits" className="btn btn-marker text-sm mt-3 inline-flex">
                اشحن كريدت
              </Link>
            </div>

            <div className="sheet-card p-5">
              <div className="flex items-center gap-2 text-ink-soft">
                <CreditCard size={16} aria-hidden />
                <p className="tag m-0">الباقة الحالية</p>
              </div>
              <p className="mt-2 text-3xl font-extrabold text-ink">{TIER_LABEL[tier] ?? tier}</p>
              {/* 🗓️ تجديد/انتهاء الاشتراك + كريدت الباقة — من بيانات الحساب الحقيقية */}
              {quota.planPeriod && (
                <div className="mt-2 space-y-1 text-xs text-ink-soft">
                  {quota.planPeriod.expiresAt && (
                    <p className="m-0">
                      {tier === "free" ? "•" : "🔁"} بتتجدد / تنتهي:{" "}
                      <span className="font-bold text-ink">
                        {new Date(quota.planPeriod.expiresAt).toLocaleDateString("ar-EG", {
                          weekday: "long",
                          day: "numeric",
                          month: "long",
                        })}
                      </span>
                    </p>
                  )}
                  {typeof quota.planPeriod.creditsMonthly === "number" && quota.planPeriod.creditsMonthly > 0 && (
                    <p className="m-0">
                      ⚡ كريدت الباقة:{" "}
                      <span className="ltr-num font-bold text-ink">{quota.planPeriod.creditsMonthly.toLocaleString("ar-EG")}</span> كل فترة
                    </p>
                  )}
                  {typeof quota.planPeriod.price === "number" && quota.planPeriod.price > 0 && (
                    <p className="m-0">
                      💳 سعر الباقة:{" "}
                      <span className="ltr-num font-bold text-ink">
                        {quota.planPeriod.price.toLocaleString("ar-EG")} {quota.planPeriod.currency === "USD" ? "$" : "جنيه"}
                      </span>
                      {" / شهر"}
                    </p>
                  )}
                  {daysLeft !== null && tier !== "free" && (
                    <p className="m-0">
                      ⏳ متبقي على التجديد:{" "}
                      <span className="font-bold text-ink">
                        {daysLeft === 0 ? "بيتجدد النهارده" : daysLeft === 1 ? "يوم واحد" : `${daysLeft.toLocaleString("ar-EG")} يوم`}
                      </span>
                    </p>
                  )}
                </div>
              )}
              {monthlyPercent !== null && (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[11px] text-ink-soft">
                    <span>رصيدك الحالي من كريدت الباقة</span>
                    <span className="ltr-num font-bold text-ink" dir="ltr">{monthlyPercent}%</span>
                  </div>
                  <div
                    className="mt-1.5 h-2 rounded-full bg-paper-3 overflow-hidden"
                    role="progressbar"
                    aria-label="نسبة رصيدك الحالي من كريدت الباقة الشهري"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={monthlyPercent}
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-500 ${monthlyPercent <= 10 ? "bg-red-500" : monthlyPercent <= 20 ? "bg-amber-500" : "bg-emerald-500"}`}
                      style={{ width: `${monthlyPercent}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-ink-soft">
                    الكريدت المشتري أو الهدايا بتتزود فوق الرقم ده — النسبة تقريبية لمقارنة رصيدك بكريدت باقتك الشهري.
                  </p>
                </div>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-ink-soft">
                ℹ️ شحن الكريدت بيزوّد <span className="font-bold text-ink">رصيدك</span> — الحدود الزمنية
                (نافذة الرسايل وحدود كل ميزة) بترتفع بالترقية لباقة أعلى، وبتتجدد مع باقتك.
              </p>
              <Link href="/pricing" className="btn btn-marker text-sm mt-3 inline-flex">
                استعرض الباقات
              </Link>
            </div>
          </section>

          {messages && messages.limit > 0 && (
            <section className="sheet-card p-5" aria-label="رسائل المساعد في آخر 24 ساعة">
              <UsageStatus
                usage={{
                  remaining: Math.max(0, messages.limit - messages.used),
                  limit: messages.limit,
                }}
              />
            </section>
          )}

          {/* 📊 الكوتا الأسبوعية المجانية — نفس شريط الشات (يختفي لو غير متاحة) */}
          <WeeklyQuotaBar />

          {/* 📊 استهلاك النهارده — الشات (النافذة المنزلقة) + توزيع الكريدت لكل ميزة */}
          {quota.chat && (
            <section className="sheet-card p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Coins size={16} aria-hidden className="text-ink-soft" />
                <h2 className="text-sm font-bold text-ink m-0">استهلاك النهارده</h2>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
                <span>
                  ⚡ كل المميزات النهارده:{" "}
                  <span className="ltr-num font-bold text-ink">
                    {typeof quota.creditsTodayTotal === "number" ? quota.creditsTodayTotal : "—"}
                  </span>{" "}
                  كريدت
                </span>
                <span>
                  💬 رسايل الشات: <span className="ltr-num font-bold text-ink">{quota.chat.messagesToday}</span>
                </span>
                <span>
                  ⚡ كريدت الشات: <span className="ltr-num font-bold text-ink">{quota.chat.creditsToday}</span>
                </span>
              </div>
              {quota.chat.rolling.limit > 0 && (
                <UsageStatus
                  usage={{
                    remaining: quota.chat.rolling.remaining,
                    limit: quota.chat.rolling.limit,
                    resetAt: quota.chat.rolling.resetAt,
                    windowHours: quota.chat.rolling.windowHours,
                  }}
                />
              )}
              {quota.todayBreakdown && quota.todayBreakdown.length > 0 && (
                <ul className="space-y-1.5 list-none m-0 p-0 pt-1">
                  <li className="text-[11px] font-bold text-ink-soft">فين راح كريدتك النهارده؟</li>
                  {quota.todayBreakdown.map((item) => (
                    <li key={item.agent} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">{item.label}</span>
                      <span className="ltr-num text-ink-soft" dir="ltr">
                        ⚡ {item.credits} · {item.requests} طلب
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* 🗓️ تاريخ آخر ٧ أيام — أعمدة يومية (UTC) + توزيع المميزات */}
          {history7d.length > 0 && (
            <section className="sheet-card p-5 space-y-3" aria-label="استهلاك آخر 7 أيام">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-ink m-0">استهلاك آخر ٧ أيام</h2>
                <p className="text-[11px] text-ink-soft m-0">
                  الإجمالي: <span className="ltr-num font-bold text-ink">{historyTotal.toLocaleString("ar-EG")}</span> كريدت
                  {" · "}المعدل: <span className="ltr-num font-bold text-ink">
                    {Math.round(historyTotal / history7d.length).toLocaleString("ar-EG")}
                  </span> / يوم
                </p>
              </div>

              <div className="flex h-32 items-end gap-2 px-1" dir="rtl" role="img" aria-label="رسم بياني لاستهلاك الكريدت في آخر 7 أيام">
                {history7d.map((d) => {
                  const pct = historyMax > 0 ? Math.max(d.credits > 0 ? 6 : 0, Math.round((d.credits / historyMax) * 100)) : 0;
                  const isToday = d.day === todayUtc;
                  return (
                    <div key={d.day} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${d.day}: ${d.credits} كريدت · ${d.requests} طلب`}>
                      <span className="h-4 text-[10px] font-bold text-ink-soft ltr-num" dir="ltr">
                        {d.credits > 0 ? d.credits.toLocaleString("ar-EG") : ""}
                      </span>
                      <div className="flex h-20 w-full items-end">
                        <div
                          className={`w-full rounded-t-lg transition-[height] duration-500 ${isToday ? "bg-emerald-500" : "bg-emerald-500/45"}`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className={`text-[10px] ${isToday ? "font-bold text-ink" : "text-ink-soft"}`}>
                        {isToday
                          ? "النهارده"
                          : new Date(`${d.day}T00:00:00Z`).toLocaleDateString("ar-EG", { weekday: "short", timeZone: "UTC" })}
                      </span>
                      <span className="text-[9px] text-ink-soft ltr-num" dir="ltr">{d.requests} طلب</span>
                    </div>
                  );
                })}
              </div>

              {quota.last7Breakdown && quota.last7Breakdown.length > 0 && (
                <ul className="space-y-1.5 list-none m-0 p-0 pt-1 border-t border-paper-3">
                  <li className="text-[11px] font-bold text-ink-soft">فين راح كريدتك في آخر ٧ أيام؟</li>
                  {quota.last7Breakdown.map((item) => (
                    <li key={item.agent} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">{item.label}</span>
                      <span className="ltr-num text-ink-soft" dir="ltr">
                        ⚡ {item.credits.toLocaleString("ar-EG")} · {item.requests.toLocaleString("ar-EG")} طلب
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* 🧾 آخر العمليات — أحدث حركات دفتر الكريدت */}
          {quota.recentTransactions && quota.recentTransactions.length > 0 && (
            <section className="sheet-card p-5 space-y-3" aria-label="آخر عمليات الكريدت">
              <h2 className="text-sm font-bold text-ink m-0">آخر العمليات</h2>
              <ul className="space-y-2 list-none m-0 p-0">
                {quota.recentTransactions.map((t, i) => (
                  <li key={`${t.createdAt}-${i}`} className="flex items-center justify-between gap-3 border-b border-paper-3 pb-2 last:border-0 last:pb-0">
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-ink">{t.label}</span>
                      <span className="block text-[10px] text-ink-soft">
                        {new Date(t.createdAt).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                      </span>
                    </span>
                    <span
                      className={`ltr-num shrink-0 text-sm font-extrabold ${t.delta > 0 ? "text-emerald-600" : "text-ink"}`}
                      dir="ltr"
                    >
                      {t.delta > 0 ? `+${t.delta.toLocaleString("ar-EG")}` : t.delta.toLocaleString("ar-EG")}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {quota.services && quota.services.length > 0 && (
            <section className="sheet-card p-5 space-y-4">
              <h2 className="text-sm font-bold text-ink m-0">استهلاك الخدمات</h2>
              <ul className="space-y-3 list-none m-0 p-0">
                {quota.services.map((service) => {
                  const pct = service.limit > 0 ? Math.min(100, Math.round((service.used / service.limit) * 100)) : 0;
                  return (
                    <li key={service.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink">{service.label}</span>
                        <span className="ltr-num text-ink-soft" dir="ltr">
                          {service.used} / {service.limit}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-paper-3 overflow-hidden">
                        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </PageShell>
  );
}
