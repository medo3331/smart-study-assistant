"use client";

import Link from "next/link";
import { GlassCard } from "@/components/ui/GlassCard";
import { Reveal } from "@/components/ui/Reveal";
import { PrayerTimesList } from "@/components/worship/PrayerTimesList";
import {
  WorshipChrome,
  useSharedWorshipData,
} from "@/components/worship/WorshipChrome";
import { usePrayerTimes } from "@/hooks/usePrayerTimes";
import { ArrowLeft, MapPin, Clock } from "lucide-react";

/**
 * Prayer Times Page — /worship/prayer-times
 *
 * مواقيت حقيقية من AlAdhan بموقع المستخدم وطريقة حسابه المحفوظة —
 * بدون أي بيانات وهمية. القاهرة fallback محلي بس لما مفيش إعدادات.
 */
export default function PrayerTimesPage() {
  return (
    <WorshipChrome>
      <PrayerTimesHome />
    </WorshipChrome>
  );
}

function PrayerTimesHome() {
  const shared = useSharedWorshipData();
  const settings = shared?.settings;

  const { data: prayerTimes, isLoading, error, refetch } = usePrayerTimes({
    latitude: settings?.latitude,
    longitude: settings?.longitude,
    timezone: settings?.timezone,
    calculationMethod: settings?.calculationMethod,
    madhab: settings?.madhab,
    enabled: !!settings,
  });

  if (!settings || isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-[var(--success)]" />
        <span className="ml-3 text-[var(--text-muted)]">جاري تحميل مواقيت الصلاة…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-12 text-center">
        <p className="text-[var(--warning-ink)]">⚠️ {error}</p>
        <button
          onClick={() => void refetch()}
          className="mt-4 rounded-lg bg-[var(--success)] px-4 py-2 text-[var(--on-accent)] transition-colors hover:bg-[var(--success-hover)]"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  return (
    <>
      {/* Header */}
      <Reveal index={0}>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-[var(--text)]">مواقيت الصلاة</h1>
            <p className="mt-1 flex items-center gap-2 text-[var(--text-muted)]">
              <MapPin size={14} aria-hidden />
              {prayerTimes?.location ?? settings.location?.city ?? "غير محدد"}
              <span className="text-[color-mix(in_srgb,var(--text-muted)_60%,transparent)]">•</span>
              <Clock size={14} aria-hidden />
              {settings.timezone}
            </p>
          </div>
          <Link
            href="/worship"
            className="flex items-center gap-1 text-sm text-[var(--success-ink)] transition-colors hover:text-[var(--success)]"
          >
            <ArrowLeft size={18} aria-hidden />
            <span>عباداتي</span>
          </Link>
        </div>
      </Reveal>

      {/* Prayer Times List */}
      <Reveal index={1}>
        {prayerTimes ? (
          <PrayerTimesList
            data={prayerTimes}
            onSettingsClick={() => {
              window.location.href = "/worship/settings";
            }}
          />
        ) : (
          <div className="py-12 text-center text-[var(--text-muted)]">
            <p>جاري تحميل مواقيت الصلاة...</p>
          </div>
        )}
      </Reveal>

      {/* Info Card */}
      <Reveal index={2}>
        <GlassCard className="p-6">
          <h3 className="mb-4 text-lg font-bold text-[var(--text)]">حول مواقيت الصلاة</h3>
          <div className="space-y-3 leading-relaxed text-[var(--text)]">
            <p>
              تُحسب مواقيت الصلاة بناءً على موقعك الجغرافي وطريقة الحساب
              المعتمدة في إعداداتك
              {settings.calculationMethod === "egyptian"
                ? " (الحالية: الهيئة المصرية للمساحة)"
                : ""}
              . غيّر الموقع أو الطريقة من صفحة الإعدادات وستنعكس هنا فورًا.
            </p>
            <p>
              يُنصح بتفعيل الإشعارات لتلقي تنبيهات قبل كل صلاة.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-[color-mix(in_srgb,var(--success)_15%,transparent)] px-3 py-1 text-xs text-[var(--success-ink)]">
                تنبيهات الصلاة
              </span>
              <span className="rounded-full bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] px-3 py-1 text-xs text-[var(--success-ink)]">
                صوت الأذان
              </span>
              <span className="rounded-full bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] px-3 py-1 text-xs text-[var(--warning-ink)]">
                تعديل يدوي
              </span>
              <span className="rounded-full bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] px-3 py-1 text-xs text-[var(--success-ink)]">
                طريقة الحساب
              </span>
            </div>
          </div>
        </GlassCard>
      </Reveal>
    </>
  );
}
