"use client";

/**
 * نماذج تعديل الاقتصاد — كل حفظ بينادي server action بيتحقق من الدور
 * وبيسجّل Audit Log. التعديل هنا عرض بس — الحماية في السيرفر.
 */

import { useState, useTransition } from "react";
import {
  updateCoinSourceRule,
  updateExchangeSettings,
  updatePackPrice,
  createPack,
  createCoupon,
  updateCoupon,
  createBundle,
  updateBundle,
  grantUserBalance,
  type BalancingActionResult,
} from "@/app/admin/actions/economy-balancing";
import type { CoinSourceRuleRow, ExchangeSettingsRow, PackRow, CouponRow, BundleRow } from "@/lib/admin/economy-balancing";

function ResultLine({ result }: { result: BalancingActionResult | null }) {
  if (!result) return null;
  return (
    <p className={`text-[11px] ${result.ok ? "text-emerald-400" : "text-rose-400"}`} role="status">
      {result.message}
    </p>
  );
}

const inputCls = "w-full rounded bg-slate-800 border border-slate-700 p-2 text-xs text-slate-200";
const btnCls = "rounded bg-amber-500/20 border border-amber-500/40 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50";

export function EconomyBalancingClient({
  rules,
  exchange,
  coinPacks,
  creditPacks,
  coupons,
  bundles,
}: {
  rules: CoinSourceRuleRow[];
  exchange: ExchangeSettingsRow | null;
  coinPacks: PackRow[];
  creditPacks: PackRow[];
  coupons: CouponRow[];
  bundles: BundleRow[];
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<BalancingActionResult | null>(null);

  function run(fn: () => Promise<BalancingActionResult>) {
    startTransition(async () => {
      setResult(await fn());
    });
  }

  return (
    <div className="space-y-6">
      <ResultLine result={result} />

      {/* قواعد المكافآت */}
      <section className="rounded-2xl border border-slate-700 p-4">
        <h2 className="text-sm font-extrabold text-amber-300 mb-3">قواعد المكافآت (coin_source_rules)</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead className="text-amber-300">
              <tr>
                <th className="text-right px-2 py-1">المصدر</th>
                <th className="text-right px-2 py-1">المبلغ</th>
                <th className="text-right px-2 py-1">سقف يومي</th>
                <th className="text-right px-2 py-1">مفعّل</th>
                <th className="px-2 py-1"></th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <RuleRow key={r.id} rule={r} busy={pending} onSave={(amount, dailyCap, isLive) =>
                  run(() => updateCoinSourceRule({ id: r.id, amount, dailyCap, isLive }))
                } />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* التبديل — الإجراء ياخد camelCase، التحويل يحصل هنا مش في السيرفر */}
      {exchange && (
        <ExchangeForm exchange={exchange} busy={pending} onSave={(input) => run(() => updateExchangeSettings(input))} />
      )}

      {/* الباقات */}
      <PacksForm title="باقات الكوينز (coin_packs)" packs={coinPacks} kind="coins" busy={pending}
        onSave={(packId, price, isActive, offer) => run(() => updatePackPrice({ kind: "coins", packId, price, isActive, ...offer }))} />
      <PacksForm title="باقات الكريدت (credit_packs)" packs={creditPacks} kind="credits" busy={pending}
        onSave={(packId, price, isActive, offer) => run(() => updatePackPrice({ kind: "credits", packId, price, isActive, ...offer }))} />

      {/* إنشاء حزمة جديدة */}
      <CreatePackForm busy={pending} onCreate={(input) => run(() => createPack(input))} />

      {/* كوبونات الخصم */}
      <CouponsAdminPanel coupons={coupons} busy={pending} />

      {/* الحزم المجمعة */}
      <BundlesAdminPanel bundles={bundles} busy={pending} />

      {/* إضافة رصيد يدوي لمستخدم */}
      <GrantBalanceForm busy={pending} onGrant={(input) => run(() => grantUserBalance(input))} />
    </div>
  );
}

function GrantBalanceForm({ busy, onGrant }: {
  busy: boolean;
  onGrant: (input: { userId: string; kind: "coins" | "credits"; amount: number; note?: string }) => void;
}) {
  const [userId, setUserId] = useState("");
  const [kind, setKind] = useState<"coins" | "credits">("coins");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  const amt = parseInt(amount, 10);
  const valid = userId.trim().length === 36 && Number.isInteger(amt) && amt > 0 && amt <= 10000;

  return (
    <section className="rounded-2xl border border-slate-700 p-4">
      <h2 className="text-sm font-extrabold text-amber-300 mb-1">إضافة رصيد لمستخدم</h2>
      <p className="text-[10px] text-slate-400 mb-3">
        الكوينز تُضف من المسار المركزي (admin_grant) والكريدت من نظام الكريدت — والعملية بتتسجل في سجل العمليات.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-[11px] text-slate-300">
          معرّف المستخدم (UUID)
          <input
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            dir="ltr"
            className={inputCls}
          />
        </label>
        <div className="flex gap-3">
          <label className="block text-[11px] text-slate-300 flex-1">
            النوع
            <select value={kind} onChange={(e) => setKind(e.target.value as "coins" | "credits")} className={inputCls}>
              <option value="coins">Magic Coins 🪙</option>
              <option value="credits">Magic Credits 💎</option>
            </select>
          </label>
          <label className="block text-[11px] text-slate-300 flex-1">
            المبلغ
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="numeric"
              placeholder="1 - 10000"
              className={inputCls}
            />
          </label>
        </div>
        <label className="block text-[11px] text-slate-300 sm:col-span-2">
          ملاحظة (اختياري — بتظهر في السجل)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputCls} />
        </label>
      </div>
      <button
        type="button"
        disabled={busy || !valid}
        onClick={() => {
          onGrant({ userId: userId.trim(), kind, amount: amt, note: note.trim() || undefined });
          setUserId(""); setAmount(""); setNote("");
        }}
        className={`${btnCls} mt-3`}
      >
        إضافة الرصيد
      </button>
    </section>
  );
}

function RuleRow({ rule, busy, onSave }: {
  rule: CoinSourceRuleRow;
  busy: boolean;
  onSave: (amount: number, dailyCap: number | null, isLive: boolean) => void;
}) {
  const [amount, setAmount] = useState(String(rule.amount));
  const [cap, setCap] = useState(rule.daily_cap === null ? "" : String(rule.daily_cap));
  const [live, setLive] = useState(rule.is_live);

  return (
    <tr className="border-t border-slate-700/60">
      <td className="px-2 py-1.5 font-mono text-slate-300">{rule.id}</td>
      <td className="px-2 py-1.5 w-24">
        <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" className={inputCls} aria-label={`مبلغ ${rule.id}`} />
      </td>
      <td className="px-2 py-1.5 w-24">
        <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="numeric" placeholder="بدون" className={inputCls} aria-label={`سقف ${rule.id}`} />
      </td>
      <td className="px-2 py-1.5">
        <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} className="accent-amber-500" aria-label={`تفعيل ${rule.id}`} />
      </td>
      <td className="px-2 py-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const amt = parseInt(amount, 10);
            const capNum = cap.trim() === "" ? null : parseInt(cap, 10);
            onSave(Number.isFinite(amt) ? amt : rule.amount, capNum === null || Number.isNaN(capNum) ? null : capNum, live);
          }}
          className={btnCls}
        >
          حفظ
        </button>
      </td>
    </tr>
  );
}

function ExchangeForm({ exchange, busy, onSave }: {
  exchange: ExchangeSettingsRow;
  busy: boolean;
  onSave: (input: Parameters<typeof updateExchangeSettings>[0]) => void;
}) {
  const [form, setForm] = useState(exchange);
  const field = (label: string, key: keyof ExchangeSettingsRow, type: "number" | "checkbox") => (
    <label className="block text-[11px] text-slate-300">
      {label}
      {type === "number" ? (
        <input
          value={String(form[key] ?? "")}
          onChange={(e) => setForm({ ...form, [key]: parseInt(e.target.value, 10) || 0 })}
          inputMode="numeric"
          className={inputCls}
        />
      ) : (
        <input
          type="checkbox"
          checked={Boolean(form[key])}
          onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
          className="accent-amber-500 block mt-1"
        />
      )}
    </label>
  );

  return (
    <section className="rounded-2xl border border-slate-700 p-4">
      <h2 className="text-sm font-extrabold text-amber-300 mb-3">محوّل الكوينز ↔ الكريدت (D-M-08)</h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {field("مفعّل (كوينز→كريدت)", "coins_to_credits_enabled", "checkbox")}
        {field("مفعّل (كريدت→كوينز)", "credits_to_coins_enabled", "checkbox")}
        {field("سعر الشراء (كوينز/كريدت)", "rate_coins_per_credit", "number")}
        {field("سعر البيع (كوينز/كريدت)", "rate_coins_per_credit_out", "number")}
        {field("الحد الأدنى كوينز", "min_coins", "number")}
        {field("الحد الأدنى كريدت", "min_credits", "number")}
        {field("سقف يومي كوينز", "daily_cap_coins", "number")}
        {field("سقف يومي كريدت", "daily_cap_credits", "number")}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          onSave({
            coinsToCreditsEnabled: form.coins_to_credits_enabled,
            creditsToCoinsEnabled: form.credits_to_coins_enabled,
            rateCoinsPerCredit: form.rate_coins_per_credit,
            rateCoinsPerCreditOut: form.rate_coins_per_credit_out,
            dailyCapCoins: form.daily_cap_coins,
            dailyCapCredits: form.daily_cap_credits,
          })
        }
        className={`${btnCls} mt-3`}
      >
        حفظ إعدادات التبديل
      </button>
    </section>
  );
}

export interface PackOfferInput {
  originalPrice?: number | null;
  discountPercentage?: number | null;
  badgeAr?: string | null;
}

function PacksForm({ title, packs, kind, busy, onSave }: {
  title: string;
  packs: PackRow[];
  kind: "coins" | "credits";
  busy: boolean;
  onSave: (packId: string, price: number | undefined, isActive: boolean | undefined, offer: PackOfferInput) => void;
}) {
  if (packs.length === 0) return null;
  return (
    <section className="rounded-2xl border border-slate-700 p-4">
      <h2 className="text-sm font-extrabold text-amber-300 mb-3">{title}</h2>
      <div className="space-y-2">
        {packs.map((p) => (
          <PackRow key={p.id} pack={p} unit={kind === "coins" ? "كوين" : "كريدت"} busy={busy}
            onSave={(price, isActive, offer) => onSave(p.id, price, isActive, offer)} />
        ))}
      </div>
    </section>
  );
}

function PackRow({ pack, unit, busy, onSave }: {
  pack: PackRow;
  unit: string;
  busy: boolean;
  onSave: (price: number | undefined, isActive: boolean | undefined, offer: PackOfferInput) => void;
}) {
  const [price, setPrice] = useState(String(Number(pack.price)));
  const [originalPrice, setOriginalPrice] = useState(pack.original_price ? String(Number(pack.original_price)) : "");
  const [discount, setDiscount] = useState(pack.discount_percentage ? String(Number(pack.discount_percentage)) : "");
  const [badge, setBadge] = useState(pack.badge_ar ?? "");
  const [active, setActive] = useState(pack.is_active);
  const dirty = Number(price) !== Number(pack.price)
    || active !== pack.is_active
    || (originalPrice.trim() === "" ? null : Number(originalPrice)) !== (pack.original_price ? Number(pack.original_price) : null)
    || (discount.trim() === "" ? null : Number(discount)) !== (pack.discount_percentage ? Number(pack.discount_percentage) : null)
    || badge.trim() !== (pack.badge_ar ?? "");

  const offer: PackOfferInput = {
    originalPrice: originalPrice.trim() === "" ? null : Number(originalPrice),
    discountPercentage: discount.trim() === "" ? null : Number(discount),
    badgeAr: badge.trim() === "" ? null : badge.trim(),
  };

  return (
    <div className="flex flex-wrap items-center gap-3 text-[12px] border border-slate-700/60 rounded p-2">
      <span className="font-bold text-slate-200 min-w-32">{pack.title_ar}</span>
      <span className="text-slate-400">{pack.amount} {unit}</span>
      <label className="flex items-center gap-1 text-slate-300">
        السعر
        <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" className="w-20 rounded bg-slate-800 border border-slate-700 p-1 text-xs" />
      </label>
      <label className="flex items-center gap-1 text-slate-300">
        قبل الخصم
        <input value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} inputMode="decimal" placeholder="—" className="w-20 rounded bg-slate-800 border border-slate-700 p-1 text-xs" aria-label={`السعر قبل الخصم ${pack.title_ar}`} />
      </label>
      <label className="flex items-center gap-1 text-slate-300">
        خصم %
        <input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" placeholder="—" className="w-14 rounded bg-slate-800 border border-slate-700 p-1 text-xs" aria-label={`نسبة الخصم ${pack.title_ar}`} />
      </label>
      <label className="flex items-center gap-1 text-slate-300">
        بادج
        <input value={badge} onChange={(e) => setBadge(e.target.value)} placeholder="مثل: عرض" className="w-24 rounded bg-slate-800 border border-slate-700 p-1 text-xs" aria-label={`بادج ${pack.title_ar}`} />
      </label>
      <label className="flex items-center gap-1 text-slate-300">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="accent-amber-500" />
        مفعّلة
      </label>
      <button
        type="button"
        disabled={busy || !dirty}
        onClick={() => onSave(
          Number(price) !== Number(pack.price) ? Number(price) : undefined,
          active !== pack.is_active ? active : undefined,
          offer,
        )}
        className={btnCls}
      >
        حفظ
      </button>
    </div>
  );
}

function CreatePackForm({ busy, onCreate }: {
  busy: boolean;
  onCreate: (input: Parameters<typeof createPack>[0]) => void;
}) {
  const [kind, setKind] = useState<"coins" | "credits">("credits");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [price, setPrice] = useState("");

  const amt = parseInt(amount, 10);
  const pr = Number(price);
  const valid = title.trim().length >= 2 && Number.isInteger(amt) && amt > 0 && amt <= 10000 && Number.isFinite(pr) && pr > 0;

  return (
    <section className="rounded-2xl border border-slate-700 p-4">
      <h2 className="text-sm font-extrabold text-amber-300 mb-1">إنشاء حزمة جديدة</h2>
      <p className="text-[10px] text-slate-400 mb-3">تُضاف للجدول مباشرة — عند تفعيلها تظهر في المتجر للطلاب.</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className="block text-[11px] text-slate-300">
          النوع
          <select value={kind} onChange={(e) => setKind(e.target.value as "coins" | "credits")} className={inputCls}>
            <option value="credits">Magic Credits 💎</option>
            <option value="coins">Magic Coins 🪙</option>
          </select>
        </label>
        <label className="block text-[11px] text-slate-300">
          الاسم
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="مثال: حزمة انطلاقة" className={inputCls} />
        </label>
        <label className="block text-[11px] text-slate-300">
          المبلغ
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="1 - 10000" className={inputCls} />
        </label>
        <label className="block text-[11px] text-slate-300">
          السعر (EGP)
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="مثال: 50" className={inputCls} />
        </label>
      </div>
      <button
        type="button"
        disabled={busy || !valid}
        onClick={() => {
          onCreate({ kind, titleAr: title.trim(), amount: amt, price: pr });
          setTitle(""); setAmount(""); setPrice("");
        }}
        className={`${btnCls} mt-3`}
      >
        إنشاء الحزمة
      </button>
    </section>
  );
}

/** ── كوبونات الخصم — قائمة + إنشاء ─────────────────────────────────────── */

function CouponsAdminPanel({ coupons, busy }: { coupons: CouponRow[]; busy: boolean }) {
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"all" | "plan" | "credits" | "coins">("all");
  const [planKey, setPlanKey] = useState("");
  const [pct, setPct] = useState("");
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [expiresAt, setExpiresAt] = useState("");

  const pctNum = Number(pct);
  const valid = /^[A-Za-z0-9_-]{3,30}$/.test(code.trim()) && Number.isFinite(pctNum) && pctNum > 0 && pctNum <= 95;

  return (
    <section className="rounded-2xl border border-slate-700 p-4">
      <h2 className="text-sm font-extrabold text-amber-300 mb-1">كوبونات الخصم</h2>
      <p className="text-[10px] text-slate-400 mb-3">الكود بيتكتب في المتجر — الخصم بيتحسب على السعر وقت إنشاء الطلب، والعدّاد بيزيد عند الموافقة.</p>
      {coupons.length > 0 && (
        <div className="space-y-1 mb-4">
          {coupons.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-2 text-[11px] border border-slate-700/60 rounded p-1.5">
              <span className="font-mono font-bold text-amber-300" dir="ltr">{c.code}</span>
              <span className="text-slate-400">{c.kind}{c.plan_key ? ` (${c.plan_key})` : ""}</span>
              <span className="text-slate-200">-{Number(c.discount_percentage).toFixed(0)}%</span>
              <span className="text-slate-400">{c.times_used}{c.max_redemptions ? `/${c.max_redemptions}` : ""} استُخدم</span>
              {c.expires_at && <span className="text-slate-500">حتى {new Date(c.expires_at).toLocaleDateString("ar-EG")}</span>}
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await updateCoupon({ id: c.id, isActive: !c.is_active });
                }}
                className={`rounded px-2 py-0.5 font-bold ${c.is_active ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-600/30 text-slate-400"}`}
              >
                {c.is_active ? "مفعّل — عطّل" : "موقوف — فعّل"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await updateCoupon({ id: c.id, delete: true });
                }}
                className="rounded px-2 py-0.5 bg-rose-500/20 text-rose-300 font-bold"
              >
                حذف
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="CODE" dir="ltr" maxLength={30} className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="كود الكوبون" />
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="نوع الكوبون">
          <option value="all">كل الأنواع</option>
          <option value="plan">اشتراكات</option>
          <option value="credits">كريدت</option>
          <option value="coins">كوينز</option>
        </select>
        <input value={planKey} onChange={(e) => setPlanKey(e.target.value)} placeholder="باقة محددة (اختياري)" maxLength={20} className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="الباقة" />
        <input value={pct} onChange={(e) => setPct(e.target.value)} inputMode="decimal" placeholder="خصم %" className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="نسبة الخصم" />
        <input value={maxRedemptions} onChange={(e) => setMaxRedemptions(e.target.value)} inputMode="numeric" placeholder="سقف (اختياري)" className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="سقف الاستخدام" />
        <input value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} type="date" className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="تاريخ الانتهاء" />
      </div>
      <button
        type="button"
        disabled={busy || !valid}
        onClick={() => {
          void (async () => {
            await createCoupon({
              code: code.trim(),
              kind,
              planKey: planKey.trim() || undefined,
              discountPercentage: pctNum,
              maxRedemptions: maxRedemptions.trim() === "" ? null : parseInt(maxRedemptions, 10),
              expiresAt: expiresAt.trim() === "" ? null : expiresAt,
            });
            setCode(""); setPct(""); setMaxRedemptions(""); setExpiresAt("");
          })();
        }}
        className={`${btnCls} mt-2`}
      >
        إنشاء الكوبون
      </button>
    </section>
  );
}

/** ── الحزم المجمعة — قائمة + إنشاء ─────────────────────────────────────── */

function BundlesAdminPanel({ bundles, busy }: { bundles: BundleRow[]; busy: boolean }) {
  const [title, setTitle] = useState("");
  const [planKey, setPlanKey] = useState("pro");
  const [period, setPeriod] = useState<"weekly" | "monthly">("weekly");
  const [bonus, setBonus] = useState("");
  const [price, setPrice] = useState("");

  const bonusNum = parseInt(bonus, 10);
  const priceNum = Number(price);
  const valid = title.trim().length >= 2 && Number.isInteger(bonusNum) && bonusNum >= 0 && Number.isFinite(priceNum) && priceNum > 0;

  const PLAN_LABELS: Record<string, string> = { basic: "Basic", pro: "Pro", ultra: "Ultra" };

  return (
    <section className="rounded-2xl border border-slate-700 p-4">
      <h2 className="text-sm font-extrabold text-amber-300 mb-1">الحزم المجمعة (اشتراك + كريدت هدية)</h2>
      <p className="text-[10px] text-slate-400 mb-3">بتظهر في /plans — الموافقة على الطلب بتفعّل الاشتراك وتشحن الكريدت معًا.</p>
      {bundles.length > 0 && (
        <div className="space-y-1 mb-4">
          {bundles.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 text-[11px] border border-slate-700/60 rounded p-1.5">
              <span className="font-bold text-slate-200">{b.title_ar}</span>
              <span className="text-slate-400">{PLAN_LABELS[b.plan_key] ?? b.plan_key} {b.period === "monthly" ? "شهري" : "أسبوعي"} + {b.bonus_credits} كريدت</span>
              <span className="text-amber-300 font-mono">{Number(b.price).toFixed(2)} EGP</span>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await updateBundle({ id: b.id, isActive: !b.is_active });
                }}
                className={`rounded px-2 py-0.5 font-bold ${b.is_active ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-600/30 text-slate-400"}`}
              >
                {b.is_active ? "مفعّلة — عطّل" : "موقوفة — فعّل"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await updateBundle({ id: b.id, delete: true });
                }}
                className="rounded px-2 py-0.5 bg-rose-500/20 text-rose-300 font-bold"
              >
                حذف
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="اسم الحزمة" maxLength={60} className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="اسم الحزمة" />
        <select value={planKey} onChange={(e) => setPlanKey(e.target.value)} className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="الباقة">
          <option value="basic">Basic</option>
          <option value="pro">Pro</option>
          <option value="ultra">Ultra</option>
        </select>
        <select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)} className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="الفترة">
          <option value="weekly">أسبوعي</option>
          <option value="monthly">شهري</option>
        </select>
        <input value={bonus} onChange={(e) => setBonus(e.target.value)} inputMode="numeric" placeholder="كريدت هدية" className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="كريدت هدية" />
        <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="السعر EGP" className="rounded bg-slate-800 border border-slate-700 p-1.5 text-xs text-slate-200" aria-label="السعر" />
      </div>
      <button
        type="button"
        disabled={busy || !valid}
        onClick={() => {
          void (async () => {
            await createBundle({ titleAr: title.trim(), planKey, period, bonusCredits: bonusNum, price: priceNum });
            setTitle(""); setBonus(""); setPrice("");
          })();
        }}
        className={`${btnCls} mt-2`}
      >
        إنشاء الحزمة
      </button>
    </section>
  );
}
