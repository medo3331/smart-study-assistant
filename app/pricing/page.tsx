import type { Metadata } from "next";
import Link from "next/link";
import { Check, Crown, Sparkles, Zap } from "lucide-react";
import { getPlanSettings } from "@/lib/plans/settings";
import { createClient } from "@/lib/supabase/server";
import {
  AGENT_LIMITS,
  FREE_TEXT_LIMIT,
  FREE_TEXT_WINDOW_HOURS,
  FREE_VISION_LIMIT,
  FREE_VISION_WINDOW_HOURS,
  GUEST_LIMIT,
  GUEST_WINDOW_HOURS,
} from "@/lib/ai/rate-limit";
import { chatRollingLimitForTier } from "@/lib/ai/chat-usage";
import { ALL_AGENTS } from "@/lib/ai/agents/registry";

/* ==========================================================================
   /pricing — الباقات

   ⚠️ الأرقام هنا **مستوردة** من lib/ai/rate-limit.ts مش مكتوبة بالإيد.
   أي تعديل على الحدود هناك بينعكس هنا أوتوماتيك — من غير كده الصفحة
   هتقول للطلاب رقم والمنصة بتطبّق رقم تاني.

   ⚠️ الحالة الفعلية (بعد B1): الصفوف الحقيقية في `subscription_plans` هي
   الخطط المدفوعة أسبوعية بأسعار EGP وكريدت أسبوعي. الأرقام المكتوبة أدناه
   fallback تسويقي يُلغيه أي صف من القاعدة عند نجاح القراءة (planMap)،
   والـ CTA يفتح /checkout/[plan] للباقات المتاحة.

   🎨 الألوان كلها من توكنز data-theme (paper/paper-2/paper-3/ink/ink-soft/
   rule/marker). مقصود: المشروع فيه ٨ ثيمات والافتراضي **فاتح**
   (indigo-light)، فأي `text-white` على `bg-slate-950` كان هيبقى أبيض على
   أبيض في الثيم الفاتح لأن --color-slate-950 متظبط على var(--paper).
   ========================================================================== */

export const metadata: Metadata = {
  title: "الباقات والأسعار",
  description:
    "باقات Magiclly: المجانية بحدودها الفعلية، وخطط الأساسية وPro وUltra — بالأرقام الحقيقية مش التقريبية.",
};

/** أسماء عربية للوكلاء — المعرّفات من AGENT_LIMITS والوصف من registry. */
const AGENT_LABELS: Record<string, string> = {
  quiz_generator: "توليد الاختبارات",
  research: "البحث والتقارير",
  document_analyzer: "تحليل الملفات (PDF/DOCX/صور)",
  image: "توليد الصور التوضيحية",
};

function agentLabel(id: string): string {
  return AGENT_LABELS[id] || (ALL_AGENTS as Record<string, { label?: string }>)[id]?.label || id;
}

const FREE_AGENTS = Object.entries(AGENT_LIMITS);

type Tier = {
  id: string;
  name: string;
  icon: typeof Zap;
  tagline: string;
  price: string;
  priceNote: string;
  available: boolean;
  current?: boolean;
  popular?: boolean;
  originalPrice?: string | number | null;
  discount?: number | null;
  monthlyPrice?: string | null;
  features: string[];
  cta: { label: string; href: string; disabled?: boolean };
};

export default async function PricingPage() {
  const settings = await getPlanSettings();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // نفس نمط /plans بالظبط: الباقة بتتحسب من entitlements مش من عمود في profiles
  let userPlan: "free" | "premium" | "unknown" = "free";
  if (user && !user.is_anonymous) {
    try {
      const { data: ent } = await supabase.rpc("has_entitlement", {
        p_user_id: user.id,
        p_kind: "plan",
        p_value: "premium",
      });
      userPlan = ent ? "premium" : "free";
    } catch {
      userPlan = "unknown";
    }
  }

  const { data: dbPlans } = await supabase
    .from("subscription_plans")
    .select("plan_key, price, original_price, discount_percentage, is_popular, features, is_active")
    .eq("is_active", true);
  // ملاحظة: لا fallback لقيم الباقات هنا — الطبقات الثابتة أدناه هي نص تسويقي
  // (Pro/Ultra بلا سعر)، والقاعدة تلغي السعر/المزايا فقط عند نجاح القراءة.
  /** الحد الأدنى من أعمدة subscription_plans اللي الدمج مع الطبقات الثابتة محتاجه. */
  type DbPlanRow = {
    plan_key: string | null;
    price: number | string | null;
    original_price?: number | string | null;
    discount_percentage?: number | null;
    is_popular?: boolean | null;
    features?: string[] | null;
  };
  const dbPlanRows = (Array.isArray(dbPlans) ? dbPlans : []) as DbPlanRow[];
  const planMap = new Map(dbPlanRows.map((p) => [p.plan_key, p]));

  // أسعار الفترتين (أسبوعي + شهري) — plan_prices هي المصدر للعرض.
  const { data: dbPriceRows } = await supabase
    .from("plan_prices")
    .select("plan_key, period, price, credits, original_price, discount_percentage, is_active")
    .eq("is_active", true);
  type DbPriceRow = {
    plan_key: string;
    period: string;
    price: number | string;
    credits?: number | string | null;
    original_price?: number | string | null;
    discount_percentage?: number | null;
  };
  const dbPriceList = (Array.isArray(dbPriceRows) ? dbPriceRows : []) as DbPriceRow[];
  const priceByPeriod = new Map(dbPriceList.map((p) => [`${p.plan_key}:${p.period}`, p]));
  const creditsFor = (planKey: string, period: "weekly" | "monthly"): number | null => {
    const row = priceByPeriod.get(`${planKey}:${period}`);
    const n = row?.credits == null ? null : Number(row.credits);
    return n != null && Number.isFinite(n) ? n : null;
  };

  /**
   * مزايا الباقات المدفوعة — أرقام حقيقية فقط:
   *   - نافذة الرسايل من db/181 (نفس دالة التنفيذ الذري).
   *   - كريدت المنحة من plan_prices.
   *   - باقي الحدود من subscription_plans (رفع/حجم/فيديو).
   * نص تسويقي بدون رقم = ممنوع («بلا حدود عملية» كانت كاذبة واتشالت).
   */
  function paidFeatures(tierId: "basic" | "pro" | "ultra", extra: string[]): string[] {
    const cw = creditsFor(tierId, "weekly");
    const cm = creditsFor(tierId, "monthly");
    const creditsLine =
      cw != null && cm != null
        ? `${cw} كريدت AI أسبوعيًا أو ${cm} شهريًا`
        : cm != null
          ? `${cm} كريدت AI شهريًا`
          : null;
    return [
      `${chatRollingLimitForTier(tierId)} رسالة ذكية كل 5 ساعات`,
      ...(creditsLine ? [creditsLine] : []),
      ...extra,
    ];
  }

  const tiers: Tier[] = [
    {
      id: "free",
      name: "المجانية",
      icon: Sparkles,
      tagline: "كل حاجة تشتغل بيها من غير ما تدفع — بحدود زمنية واضحة.",
      price: "0",
      priceNote: "للأبد",
      available: true,
      current: userPlan === "free",
      features: [
        `${chatRollingLimitForTier("free")} رسالة ذكية كل 5 ساعات`,
        `${FREE_TEXT_LIMIT} رسائل كل ${FREE_TEXT_WINDOW_HOURS} ساعات (حد الاندفاع)`,
        `${FREE_VISION_LIMIT} تحليلات صور وملفات كل ${FREE_VISION_WINDOW_HOURS} ساعات`,
        ...FREE_AGENTS.map(
          ([id, cfg]) => `${agentLabel(id)}: ${cfg.limit} كل ${cfg.windowHours} ساعات`
        ),
        "كل النماذج المجانية المتاحة على المنصة",
        `الزائر من غير تسجيل: ${GUEST_LIMIT} طلبات كل ${GUEST_WINDOW_HOURS} ساعة`,
      ],
      cta: { label: "ابدأ مجانًا", href: "/register" },
    },
    {
      id: "basic",
      name: "الأساسية (Basic)",
      icon: Sparkles,
      tagline: "خطوة خفيفة فوق المجانية — للمستخدم اللي محتاج حدود أكبر شوية.",
      price: "25",
      priceNote: "أسبوعيًا",
      available: true,
      features: paidFeatures("basic", [
        "حدود أعلى للوكلاء (اختبارات، بحث، ملفات)",
      ]),
      cta: { label: "اشترك الآن", href: "/checkout/basic" },
    },
    {
      id: "pro",
      name: "الطالب المتميز (Pro)",
      icon: Zap,
      tagline: "للمذاكرة اليومية والتحضير للاختبارات — حدود أعلى بكتير.",
      price: "50",
      priceNote: "أسبوعيًا",
      available: true,
      popular: true,
      features: paidFeatures("pro", [
        "رفع حدود الوكلاء (اختبارات، بحث، ملفات، صور)",
        "أولوية في الدعم",
      ]),
      cta: { label: "اشترك الآن", href: "/checkout/pro" },
    },
    {
      id: "ultra",
      name: "العبقري (Ultra)",
      icon: Crown,
      tagline: "أعلى حدود المنصة — للطالب اللي بيستخدمها طول اليوم.",
      price: "100",
      priceNote: "أسبوعيًا",
      available: true,
      features: paidFeatures("ultra", [
        "رفع فيديو وصوت",
        "أعلى أولوية في النماذج والوكلاء",
        "وصول مبكر للميزات الجديدة",
      ]),
      cta: { label: "اشترك الآن", href: "/checkout/ultra" },
    },
  ];

  const tiersWithDb: Tier[] = tiers.map((t) => {
    const p = planMap.get(t.id) ?? null;
    const weekly = priceByPeriod.get(`${t.id}:weekly`) ?? null;
    const monthly = priceByPeriod.get(`${t.id}:monthly`) ?? null;
    if (!p && !weekly && !monthly) return t;
    return {
      ...t,
      price: weekly ? String(weekly.price) : p?.price != null ? String(p.price) : t.price,
      popular: p?.is_popular ?? t.popular,
      originalPrice: weekly?.original_price ?? p?.original_price ?? null,
      discount: weekly?.discount_percentage ?? p?.discount_percentage ?? null,
      monthlyPrice: monthly ? String(monthly.price) : null,
    };
  });

  return (
    <div dir="rtl" className="min-h-screen bg-paper text-ink px-4 py-14 sm:px-6 md:py-20">
      <div className="max-w-6xl mx-auto">
        <header className="text-center mb-12">
          <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-4">
            اختر خطة نجاحك
          </h1>
          <p className="text-ink-soft max-w-2xl mx-auto leading-relaxed">
            الأرقام المعروضة هنا هي الحدود الفعلية المطبّقة على المنصة — مأخوذة من نفس الملف
            اللي بيطبّقها السيرفر.
          </p>
        </header>

        {/* الحالة الفعلية للدفع — من app_settings عبر getPlanSettings */}
        {!settings.paymentsEnabled && (
          <div className="rounded-2xl border border-rule bg-paper-2 p-4 md:p-5 mb-12 flex items-start gap-3 max-w-3xl mx-auto">
            <span aria-hidden className="text-xl shrink-0">
              🎁
            </span>
            <div className="text-sm leading-relaxed">
              <h2 className="font-bold mb-1">الدفع غير مفعّل حاليًا</h2>
              <p className="text-ink-soft">
                كل الميزات المتاحة اليوم مجانية. الاشتراك في الأساسية أو Pro أو Ultra بيتعمل
                بطلب من صفحة الدفع، وبعد تأكيد الدفع بيراجعه الإدارة وبيتفعّل لحسابك.
              </p>
            </div>
          </div>
        )}

        {userPlan === "premium" && (
          <div className="rounded-2xl border border-marker/40 bg-paper-2 p-4 mb-12 text-sm text-center max-w-3xl mx-auto">
            حسابك مشترك في <span className="font-bold text-marker">Premium</span> حاليًا —
            الحدود الموسّعة مفعّلة عندك.
          </div>
        )}

        <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto mb-14">
          {tiersWithDb.map((tier) => (
            <section
              key={tier.id}
              className={
                "relative rounded-3xl border-2 bg-paper-2 p-7 flex flex-col transition-transform hover:-translate-y-1 " +
                (tier.popular ? "border-marker/60 shadow-xl" : "border-rule")
              }
            >
              {tier.popular && (
                <div className="absolute -top-3 inset-x-0 mx-auto w-fit rounded-full bg-marker px-3 py-1 text-[11px] font-bold text-[var(--on-marker)]">
                  الأكثر طلبًا
                </div>
              )}
              {!tier.available && (
                <div className="absolute -top-3 inset-x-0 mx-auto w-fit rounded-full bg-paper-3 border border-rule px-3 py-1 text-[11px] font-bold text-ink-soft">
                  قريبًا
                </div>
              )}

              <span
                aria-hidden
                className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-rule bg-paper-3"
              >
                <tier.icon className="h-6 w-6 text-marker" />
              </span>

              <div className="flex items-center gap-2 mb-1">
                <h2 className="text-xl font-extrabold">{tier.name}</h2>
                {tier.current && (
                  <span className="rounded-full bg-paper-3 border border-rule px-2 py-0.5 text-[10px] font-bold text-ink-soft">
                    باقتك الحالية
                  </span>
                )}
              </div>
              <p className="text-sm text-ink-soft mb-5 leading-relaxed">{tier.tagline}</p>

              <div className="mb-6">
                {tier.originalPrice && tier.discount ? (
                  <div className="mb-1 text-sm text-ink-soft">
                    <span className="line-through">{String(tier.originalPrice)}</span>
                    <span className="ml-2 rounded bg-rose-600 px-2 py-0.5 text-xs font-bold text-[var(--on-accent)]">-{tier.discount}%</span>
                  </div>
                ) : null}
                <span className="text-4xl font-extrabold">{tier.price}</span>
                {tier.price !== "—" && <span className="text-ink-soft"> ج.م</span>}
                <span className="text-ink-soft text-sm"> / {tier.priceNote}</span>
                {tier.monthlyPrice && (
                  <p className="text-xs text-ink-soft mt-1">
                    أو <b className="ltr-num">{tier.monthlyPrice}</b> ج.م شهريًا
                  </p>
                )}
              </div>

              <ul className="space-y-3 mb-7 flex-1">
                {tier.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-marker" aria-hidden />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>

              {tier.cta.disabled ? (
                <span
                  aria-disabled="true"
                  className="block w-full rounded-xl border border-rule bg-paper-3 py-3 text-center text-sm font-bold text-ink-soft"
                >
                  {tier.cta.label}
                </span>
              ) : (
                <Link
                  href={tier.cta.href}
                  className="block w-full rounded-xl bg-marker py-3 text-center text-sm font-bold text-[var(--on-marker)] transition hover:opacity-90"
                >
                  {tier.cta.label}
                </Link>
              )}
              {tier.monthlyPrice && tier.cta.href.startsWith("/checkout/") && (
                <Link
                  href={`${tier.cta.href}?period=monthly`}
                  className="block w-full text-center text-xs text-ink-soft underline underline-offset-4 mt-2"
                >
                  أو اشترك شهريًا — {tier.monthlyPrice} ج.م
                </Link>
              )}
            </section>
          ))}
        </div>

        {/* المقارنة — حدود الخطة المجانية الحقيقية مقابل الباقات المدفوعة */}
        <section className="rounded-3xl border border-rule bg-paper-2 p-6 md:p-8 mb-12 overflow-x-auto">
          <h2 className="text-xl font-extrabold mb-6">المقارنة</h2>
          <table className="w-full text-sm" aria-label="مقارنة الباقات">
            <thead>
              <tr className="border-b border-rule">
                <th className="py-3 text-right font-semibold text-ink-soft">الاستخدام</th>
                <th className="py-3 text-center font-bold">المجانية</th>
                <th className="py-3 text-center font-bold">الأساسية</th>
                <th className="py-3 text-center font-bold text-marker">Pro</th>
                <th className="py-3 text-center font-bold">Ultra</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-rule/60">
                <td className="py-3">الرسائل الذكية (نافذة 5 ساعات)</td>
                <td className="py-3 text-center">{chatRollingLimitForTier("free")}</td>
                <td className="py-3 text-center">{chatRollingLimitForTier("basic")}</td>
                <td className="py-3 text-center text-marker">{chatRollingLimitForTier("pro")}</td>
                <td className="py-3 text-center">{chatRollingLimitForTier("ultra")}</td>
              </tr>
              <tr className="border-b border-rule/60">
                <td className="py-3">كريدت AI</td>
                <td className="py-3 text-center">50 / شهر</td>
                <td className="py-3 text-center">{creditsFor("basic", "weekly") ?? "—"} / أسبوع · {creditsFor("basic", "monthly") ?? "—"} / شهر</td>
                <td className="py-3 text-center text-marker">{creditsFor("pro", "weekly") ?? "—"} / أسبوع · {creditsFor("pro", "monthly") ?? "—"} / شهر</td>
                <td className="py-3 text-center">{creditsFor("ultra", "weekly") ?? "—"} / أسبوع · {creditsFor("ultra", "monthly") ?? "—"} / شهر</td>
              </tr>
              <tr className="border-b border-rule/60">
                <td className="py-3">تحليل الصور والملفات</td>
                <td className="py-3 text-center">
                  {FREE_VISION_LIMIT} / {FREE_VISION_WINDOW_HOURS}س
                </td>
                <td className="py-3 text-center">حدود أعلى</td>
                <td className="py-3 text-center text-marker">حدود أعلى</td>
                <td className="py-3 text-center">أعلى حدود</td>
              </tr>
              {FREE_AGENTS.map(([id, cfg]) => (
                <tr key={id} className="border-b border-rule/60">
                  <td className="py-3">{agentLabel(id)}</td>
                  <td className="py-3 text-center">
                    {cfg.limit} / {cfg.windowHours}س
                  </td>
                  <td className="py-3 text-center">حدود أعلى</td>
                  <td className="py-3 text-center text-marker">حدود أعلى</td>
                  <td className="py-3 text-center">أعلى حدود</td>
                </tr>
              ))}
              <tr>
                <td className="py-3">زائر من غير حساب</td>
                <td className="py-3 text-center">
                  {GUEST_LIMIT} / {GUEST_WINDOW_HOURS}س
                </td>
                <td className="py-3 text-center">—</td>
                <td className="py-3 text-center">—</td>
                <td className="py-3 text-center">—</td>
              </tr>
            </tbody>
          </table>
        </section>

        <p className="text-xs text-ink-soft leading-relaxed max-w-3xl mx-auto text-center">
          ملاحظة: النماذج المتقدمة المقفولة بتتفتح عبر «Study Booster» من متجر الكوينز،
          ودي ميزة مستقلة عن الباقات. للباقة المتاحة فعليًا اليوم (Premium) وتفاصيل الدفع،
          شوف{" "}
          <Link href="/plans" className="text-marker underline">
            صفحة الخطط
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
