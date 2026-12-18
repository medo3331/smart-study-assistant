"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PageShell } from "../components/PageShell";

type QuotaResponse = {
  tier?: string;
  credits?: number;
  creditsTodayTotal?: number;
  planPeriod?: { expiresAt?: string | null; creditsMonthly?: number | null; price?: number | null; currency?: string | null } | null;
  chat?: {
    messagesToday?: number;
    creditsToday?: number;
    rolling?: { used?: number; limit?: number; remaining?: number; resetAt?: string | null; windowHours?: number };
  };
  todayBreakdown?: { agent: string; label: string; credits: number; requests: number }[];
  providersToday?: { provider: string; requests: number }[];
  services?: { id: string; label: string; limit: number; used: number; remaining: number }[];
};

/** صفحة استهلاك الطالب — الرصيد والحدود والتكلفة اليومية لكل ميزة.
 *  المصدر الوحيد: /api/me/plan-quota (نفس أرقام شريط مساحة العمل). */
export default function UsagePage() {
  const [data, setData] = useState<QuotaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/me/plan-quota", { credentials: "include" });
        if (!res.ok) throw new Error(res.status === 401 ? "لازم تسجل دخول الأول." : "تعذر تحميل بيانات الاستهلاك.");
        setData(await res.json());
      } catch (err) {
        setError(err instanceof Error ? err.message : "حصل خطأ.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const rolling = data?.chat?.rolling;
  const rollingPct = rolling?.limit ? Math.min(100, ((rolling.used ?? 0) / rolling.limit) * 100) : 0;

  return (
    <PageShell eyebrow="Account" title="استهلاكك" lede="الرصيد والحدود والتكلفة اليومية لكل ميزة — بشفافية كاملة.">
      {loading ? <p className="mono muted">بنحمّل بياناتك…</p> : null}
      {error ? <p className="text-sm text-redpen">{error}</p> : null}

      {data ? (
        <div className="space-y-4">
          {/* الرصيد والباقة */}
          <section className="sheet-card p-4" aria-label="الرصيد والباقة">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className="eyebrow eyebrow-flush m-0">💳 الرصيد المتاح</p>
                <p className="font-display font-extrabold text-3xl text-ink ltr-num m-0 mt-1">
                  {(data.credits ?? 0).toLocaleString("ar-EG")}
                </p>
                <p className="text-xs text-ink-soft m-0">كريدت</p>
              </div>
              <div>
                <p className="eyebrow eyebrow-flush m-0">📦 الباقة</p>
                <p className="text-sm font-bold text-ink m-0 mt-1">{data.tier ?? "free"}</p>
                {data.planPeriod?.creditsMonthly ? (
                  <p className="text-[11px] text-ink-soft m-0">
                    {data.planPeriod.creditsMonthly.toLocaleString("ar-EG")} كريدت شهريًا
                    {data.planPeriod.expiresAt ? ` · تنتهي ${new Date(data.planPeriod.expiresAt).toLocaleDateString("ar-EG")}` : ""}
                  </p>
                ) : null}
              </div>
              <div>
                <p className="eyebrow eyebrow-flush m-0">📊 اتصرف النهاردة</p>
                <p className="text-sm font-bold text-ink m-0 mt-1 ltr-num">
                  {(data.creditsTodayTotal ?? 0).toLocaleString("ar-EG")} كريدت
                </p>
              </div>
            </div>
          </section>

          {/* حد الشات */}
          {rolling ? (
            <section className="sheet-card p-4" aria-label="حد الشات">
              <div className="flex items-center justify-between gap-2 text-xs text-ink-soft">
                <span>💬 شات خلال {rolling.windowHours ?? 5} ساعات</span>
                <span className="ltr-num">
                  {(rolling.used ?? 0).toLocaleString("ar-EG")} / {(rolling.limit ?? 100).toLocaleString("ar-EG")}
                </span>
              </div>
              <div
                className="mt-2 h-2 rounded-full bg-paper-3 overflow-hidden"
                role="progressbar"
                aria-valuenow={rolling.used ?? 0}
                aria-valuemax={rolling.limit ?? 100}
              >
                <div className="h-full bg-ink transition-all" style={{ width: `${rollingPct}%` }} />
              </div>
              <p className="text-[11px] text-ink-soft m-0 mt-2">
                متبقي: <span className="ltr-num">{(rolling.remaining ?? 0).toLocaleString("ar-EG")}</span> رسالة
                {rolling.resetAt ? ` · الـحد بيتجدد ${new Date(rolling.resetAt).toLocaleString("ar-EG")}` : ""}
              </p>
            </section>
          ) : null}

          {/* توزيع النهاردة على الميزات */}
          <section className="sheet-card p-4" aria-label="تكلفة الميزات النهاردة">
            <p className="eyebrow eyebrow-flush">📊 نهاردة على كل ميزة</p>
            {data.todayBreakdown && data.todayBreakdown.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-ink-soft border-b border-rule">
                      <th className="text-start py-2">الميزة</th>
                      <th className="text-center py-2">العمليات</th>
                      <th className="text-center py-2">الكريدت</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.todayBreakdown.map((row) => (
                      <tr key={row.agent} className="border-b border-rule/50 last:border-0">
                        <td className="py-2 font-bold text-ink">{row.label}</td>
                        <td className="text-center ltr-num text-ink-soft">{row.requests.toLocaleString("ar-EG")}</td>
                        <td className="text-center ltr-num text-ink">{row.credits.toLocaleString("ar-EG")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-ink-soft m-0">مفيش استهلاك مسجل النهاردة.</p>
            )}
          </section>

          {/* 🧾 المزوّد اللي جاوب فعلًا نهاردة */}
          {data.providersToday && data.providersToday.length > 0 ? (
            <section className="sheet-card p-4" aria-label="المزوّدات اللي جاوبت نهاردة">
              <p className="eyebrow eyebrow-flush">🧾 المزوّد اللي جاوب فعلًا نهاردة</p>
              <div className="flex flex-wrap gap-2">
                {data.providersToday.map((p) => (
                  <span key={p.provider} className="tag">
                    {p.provider === "groq" ? "⚡ Groq" : p.provider === "elevenlabs" ? "🎙️ ElevenLabs" : p.provider} ·{" "}
                    <span className="ltr-num">{p.requests.toLocaleString("ar-EG")}</span> طلب
                  </span>
                ))}
              </div>
              <p className="text-[10px] text-ink-soft m-0 mt-2">
                من سجل العمليات الناجحة — بيوريك تفريغك وصوتك وشاتك على مين بالظبط.
              </p>
            </section>
          ) : null}

          {/* حدود الخدمات */}
          {data.services && data.services.length > 0 ? (
            <section className="sheet-card p-4" aria-label="حدود الخدمات">
              <p className="eyebrow eyebrow-flush">🧩 حدود الخدمات</p>
              <div className="space-y-3">
                {data.services.map((s) => {
                  const pct = s.limit > 0 ? Math.min(100, (s.used / s.limit) * 100) : 0;
                  return (
                    <div key={s.id}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-ink">{s.label}</span>
                        <span className="text-ink-soft ltr-num">
                          {s.used.toLocaleString("ar-EG")} / {s.limit.toLocaleString("ar-EG")}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-paper-3 overflow-hidden">
                        <div className="h-full bg-ink transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <p className="text-[11px] text-ink-soft m-0">
            💡 العمليات على الملفات الكبيرة بتظهرلك **قبل التنفيذ** مع تقدير التكلفة — ودي أرقامها الحقيقية.
          </p>
          <Link href="/dashboard/workspace" className="btn btn-quiet text-sm inline-flex">
            → رجوع لمساحة العمل
          </Link>
        </div>
      ) : null}
    </PageShell>
  );
}
