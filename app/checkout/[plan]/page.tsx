import { createClient } from "@/lib/supabase/server";
import { getPlanSettings } from "@/lib/plans/settings";
import { chatRollingLimitForTier } from "@/lib/ai/chat-usage";
import { SITE_LINKS } from "@/lib/site-links";
import CheckoutRequestClient from "@/components/store/CheckoutRequestClient";
import PlansUnavailable from "@/components/plans/PlansUnavailable";
import Link from "next/link";

type PlanRow = { plan_key:string; name:string|null; display_name_ar:string|null; profile_limit:number|null; messages_per_2h:number|null; uploads_daily:number|null; max_file_size_mb:number|null; file_types:string[]|null; video_audio_exclusive:boolean|null; trial_days:number|null; price_monthly:number|null; credits_monthly:number|null; currency:string|null; is_active:boolean|null; };
// ⚠️ لا fallback: كان هنا كائن باقات كامل بالقيم القديمة (عملة وأسعار وحدود)،
// وده يعرض للمستخدم بيانات كاذبة عند فشل القراءة. القاعدة هي المصدر الوحيد.
export default async function CheckoutPage({ params, searchParams }: { params: Promise<{ plan: string }>; searchParams: Promise<{ period?: string }> }) {
 const { plan: planKey } = await params;
 const sp = await searchParams;
 const period = sp.period === "monthly" ? "monthly" as const : "weekly" as const;
 const key=(planKey||"").toLowerCase();
 const settings=await getPlanSettings();
 const supabase=await createClient();
 const { data: { user } } = await supabase.auth.getUser();
 const isAuthenticated = !!user && !user.is_anonymous;
 let plan:PlanRow|null=null;
 let priceRow:{ price:number; credits:number|null; original_price:number|null; discount_percentage:number|null }|null=null;
 let loadFailed=false;
 try {
  const [planRes, priceRes] = await Promise.all([
   supabase.from("subscription_plans").select("plan_key,name,display_name_ar,profile_limit,messages_per_2h,uploads_daily,max_file_size_mb,file_types,video_audio_exclusive,trial_days,price_monthly,credits_monthly,currency,is_active").eq("plan_key",key).eq("is_active",true).maybeSingle(),
   supabase.from("plan_prices").select("price,credits,original_price,discount_percentage").eq("plan_key",key).eq("period",period).eq("is_active",true).maybeSingle(),
  ]);
  if(planRes.error) loadFailed=true;
  plan=(planRes.data as PlanRow|null)??null;
  priceRow=(priceRes.data as { price:number; credits:number|null; original_price:number|null; discount_percentage:number|null }|null)??null;
 } catch { loadFailed=true; }
 // فشل القاعدة ≠ باقة غير موجودة: الأول خطأ قابل لإعادة المحاولة، والثاني 404 منطقي.
 if(loadFailed) return (<PlansUnavailable />);
 if(!plan) return (<main dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-6"><div className="max-w-md text-center space-y-4"><h1 className="text-2xl font-extrabold">الباقة غير موجودة</h1><p className="text-[var(--text-muted)]">لم نجد الباقة المطلوبة.</p><Link href="/plans" className="inline-block px-5 py-2.5 rounded-xl bg-[var(--interactive)]/20 text-[var(--interactive-ink)] font-bold">العودة للباقات</Link></div></main>);
 const periodLabel=period==="monthly"?"شهريًا":"أسبوعيًا";
 const periodSuffix=period==="monthly"?"شهر":"أسبوع";
 const priceNum=priceRow?Number(priceRow.price):plan.price_monthly;
 const price=priceNum && priceNum>0?`${priceNum.toFixed(2)} ${plan.currency||"EGP"}`:"مجاني";
 const features:string[]=[];
 // أرقام حقيقية فقط: نافذة الرسايل من db/181 والكريدت من plan_prices.
 features.push(`${chatRollingLimitForTier(key)} رسالة AI كل 5 ساعات`);
 if(priceRow?.credits!=null) features.push(`${Number(priceRow.credits)} كريدت AI لكل ${period==="monthly"?"شهر":"أسبوع"}`);
 else if(plan.credits_monthly!=null) features.push(`${plan.credits_monthly} كريدت AI شهريًا`);
 features.push(`${plan.uploads_daily??"—"} رفع ملفات/يوم · حتى ${plan.max_file_size_mb??"—"} MB`);
 features.push(plan.video_audio_exclusive?"رفع فيديو وصوت مسموح":"بدون رفع فيديو/صوت");
 if(Array.isArray(plan.file_types)&&plan.file_types.length) features.push(`أنواع الملفات: ${plan.file_types.join(", ")}`);
 if(plan.trial_days&&plan.trial_days>0) features.push(`تجربة مجانية ${plan.trial_days} يوم`);
 const waBase=SITE_LINKS.whatsapp;
 const waMsg=`أهلاً، أريد الاشتراك في باقة ${plan.display_name_ar||plan.name||plan.plan_key} (${price}/${periodSuffix}).`;
 const waHref=`${waBase}${waBase.includes("?")?"&":"?"}text=${encodeURIComponent(waMsg)}`;
 return (<main dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)]"><div className="max-w-3xl mx-auto px-4 py-10">
 <Link href="/plans" className="text-sm text-[var(--text-muted)] hover:text-[var(--text)] mb-6 inline-block">← العودة للباقات</Link>
 <h1 className="text-3xl font-extrabold mb-2">صفحة الدفع</h1>
 <p className="text-[var(--text-muted)] mb-8">تفاصيل الباقة وطرق الدفع المتاحة. الدفع يدوي داخل المنصة — بعد التحويل أكّد الدفع وسيتراجع طلبك.</p>
 <section className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-6 mb-6">
  <div className="flex items-center justify-between mb-4"><h2 className="text-2xl font-extrabold">{plan.display_name_ar||plan.name||plan.plan_key}</h2><span className="text-2xl font-extrabold text-[var(--interactive-ink)]">{price}<span className="text-sm text-[var(--text-muted)]">/{periodSuffix}</span></span></div>
  {priceRow && priceRow.original_price && Number(priceRow.original_price)>Number(priceRow.price) && (
   <p className="text-sm text-[var(--text-muted)] mb-3">
    بدلًا من <s className="ltr-num">{Number(priceRow.original_price).toFixed(2)} {plan.currency||"EGP"}</s>
    {priceRow.discount_percentage ? <span className="mr-2 inline-block rounded-full bg-[var(--success-ink)]/15 px-2 py-0.5 text-[11px] font-bold text-[var(--success-ink)]">وفّر {Number(priceRow.discount_percentage).toFixed(0)}%</span> : null}
    — فاتورة {periodLabel}
   </p>
  )}
  <p className="text-sm text-[var(--text-muted)] mb-3">
   الفترة: <b>{periodLabel}</b>
   {" — "}
   <Link href={`/checkout/${key}?period=${period==="monthly"?"weekly":"monthly"}`} className="text-[var(--interactive-ink)] underline underline-offset-4">تحويل إلى {period==="monthly"?"الأسبوعية":"الشهرية"}</Link>
  </p>
  <ul className="space-y-2">{features.map(f=>(<li key={f} className="flex items-center gap-2 text-sm"><span className="text-[var(--success-ink)]">✓</span><span className="text-[var(--text)]">{f}</span></li>))}</ul>
 </section>
 <section className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-6 mb-6">
  <h2 className="text-xl font-extrabold mb-3">طرق الدفع المتاحة</h2>
  {settings.paymentsEnabled?(<ul className="space-y-2 text-sm text-[var(--text-muted)]"><li>• Visa</li><li>• Vodafone Cash</li><li>• InstaPay</li></ul>):null}
 </section>
 <section className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-6 mb-6">
  <h2 className="text-xl font-extrabold mb-3">{settings.paymentsEnabled?"طلب الاشتراك":"التفعيل"}</h2>
  <p className="text-sm text-[var(--text-muted)] mb-4">{settings.paymentsEnabled?"اطلب الاشتراك، حوّل المبلغ بأي وسيلة من اللي فوق، ثم أكّد الدفع برقم العملية — وسيصلك إشعار بعد مراجعة الإدارة. وتقدر تتواصل مع الدعم من داخل المنصة أو عبر واتساب.":"تواصل مع الدعم لإتمام الاشتراك."}</p>
  <CheckoutRequestClient planKey={plan.plan_key} period={period} isAuthenticated={isAuthenticated} paymentsEnabled={settings.paymentsEnabled} waHref={waHref} />
 </section>
 <footer className="text-center text-xs text-[var(--text-muted)] pt-6 border-t border-[var(--border-strong)]">Magiclly — دفع يدوي فقط</footer>
 </div></main>);
}
