/**
 * /api/store/purchase-requests — طلبات الشراء (كريدت / باقة) — دفع يدوي.
 *
 * GET  → طلبات المستخدم الحالي (الأحدث أولًا)
 * POST → إنشاء طلب جديد:
 *   { kind: "credits", packId: "<uuid>" }
 *   { kind: "plan", planKey: "basic" | "pro" | "ultra", period?: "weekly" | "monthly" }
 *   { kind: "bundle", bundleId: "<uuid من bundles>", couponCode?: "SAVE10" }
 *   { kind: "coins", packId: "<uuid من coin_packs>" }
 *
 * الحماية:
 *   - مصادقة إجبارية (الزوار يُوجَّهون لتسجيل الدخول).
 *   - طلب واحد نشط (awaiting_payment / payment_submitted) لنفس الهدف —
 *     لمنع طوفان الطلبات بدون أي عدّاد خارجي.
 *   - السعر يُقرأ من القاعدة (snapshot) — الكلاينت لا يرسل مبلغًا.
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  createSupportTicketForRequest,
  notifyAdmins,
  type PurchaseRequestRow,
} from "@/lib/store/purchase-requests";

/** التحقق من كوبون (service client — coupons RLS مقفول). يرجع نسبة الخصم أو سبب الرفض. */
async function validateCoupon(
  raw: string,
  kind: "plan" | "credits" | "coins" | "bundle",
  planKey: string | null,
): Promise<{ ok: true; percentage: number } | { ok: false; reason: string }> {
  const code = raw.trim().toUpperCase();
  if (!code) return { ok: false, reason: "empty" };
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return { ok: false, reason: "الكود غير صالح." };
  const service = createServiceClient();
  const { data } = await service.from("coupons").select("*").eq("code", code).maybeSingle();
  if (!data) return { ok: false, reason: "الكوبون غير موجود." };
  const c = data as {
    kind: string; plan_key: string | null; discount_percentage: number;
    max_redemptions: number | null; times_used: number; expires_at: string | null; is_active: boolean;
  };
  if (!c.is_active) return { ok: false, reason: "الكوبون غير مفعّل." };
  if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) return { ok: false, reason: "انتهت صلاحية الكوبون." };
  if (c.max_redemptions !== null && c.times_used >= c.max_redemptions) return { ok: false, reason: "الكوبون استُهلك بالكامل." };
  if (c.kind !== "all" && c.kind !== kind) return { ok: false, reason: "الكوبون لا يصلح لهذا النوع من الشراء." };
  if (c.kind === "plan" && planKey && c.plan_key && c.plan_key !== planKey) {
    return { ok: false, reason: "الكوبون مقصور على باقة أخرى." };
  }
  return { ok: true, percentage: Number(c.discount_percentage) };
}

function applyDiscount(price: number, percentage: number): { discountAmount: number; final: number } {
  const discountAmount = Math.round(price * (percentage / 100) * 100) / 100;
  return { discountAmount, final: Math.max(price - discountAmount, 0) };
}

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) {
    return NextResponse.json({ ok: false, error: "سجّل الدخول الأول.", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("purchase_requests")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ ok: false, error: "تعذر قراءة الطلبات.", code: "READ_FAILED" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, requests: (data ?? []) as PurchaseRequestRow[] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) {
    return NextResponse.json({ ok: false, error: "سجّل الدخول الأول لإنشاء طلب شراء.", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "بيانات غير صالحة.", code: "INVALID_REQUEST" }, { status: 400 });
  }
  const kind = (body as { kind?: unknown }).kind;
  const packId = typeof (body as { packId?: unknown }).packId === "string" ? (body as { packId: string }).packId.trim() : "";
  const planKeyRaw = typeof (body as { planKey?: unknown }).planKey === "string" ? (body as { planKey: string }).planKey.trim().toLowerCase() : "";
  const viaSupport = (body as { viaSupport?: unknown }).viaSupport === true;
  const couponCodeRaw = typeof (body as { couponCode?: unknown }).couponCode === "string" ? (body as { couponCode: string }).couponCode : "";
  const bundleIdRaw = typeof (body as { bundleId?: unknown }).bundleId === "string" ? (body as { bundleId: string }).bundleId.trim() : "";

  // ── منع الطلبات المكرّرة: طلب نشط واحد لنفس الهدف ──
  const activeStatuses = ["awaiting_payment", "payment_submitted"] as const;
  if (kind === "credits" && packId) {
    const { data: dup } = await supabase
      .from("purchase_requests")
      .select("id")
      .eq("user_id", user.id)
      .eq("kind", "credits")
      .eq("pack_id", packId)
      .in("status", [...activeStatuses])
      .limit(1);
    if (dup && dup.length > 0) {
      return NextResponse.json({ ok: false, error: "عندك طلب نشط لنفس الحزمة بالفعل — راجع طلباتك أو أكد الدفع.", code: "DUPLICATE_REQUEST" }, { status: 409 });
    }
  }
  if (kind === "plan" && planKeyRaw) {
    const { data: dup } = await supabase
      .from("purchase_requests")
      .select("id")
      .eq("user_id", user.id)
      .eq("kind", "plan")
      .eq("plan_key", planKeyRaw)
      .in("status", [...activeStatuses])
      .limit(1);
    if (dup && dup.length > 0) {
      return NextResponse.json({ ok: false, error: "عندك طلب اشتراك نشط لنفس الباقة بالفعل — أكد الدفع أو انتظر المراجعة.", code: "DUPLICATE_REQUEST" }, { status: 409 });
    }
  }
  if (kind === "coins" && packId) {
    const { data: dup } = await supabase
      .from("purchase_requests")
      .select("id")
      .eq("user_id", user.id)
      .eq("kind", "coins")
      .eq("coin_pack_id", packId)
      .in("status", [...activeStatuses])
      .limit(1);
    if (dup && dup.length > 0) {
      return NextResponse.json({ ok: false, error: "عندك طلب نشط لنفس باقة الكوينز بالفعل — راجع طلباتك أو أكد الدفع.", code: "DUPLICATE_REQUEST" }, { status: 409 });
    }
  }
  if (kind === "bundle" && bundleIdRaw) {
    const { data: dup } = await supabase
      .from("purchase_requests")
      .select("id")
      .eq("user_id", user.id)
      .eq("kind", "bundle")
      .eq("bundle_id", bundleIdRaw)
      .in("status", [...activeStatuses])
      .limit(1);
    if (dup && dup.length > 0) {
      return NextResponse.json({ ok: false, error: "عندك طلب نشط لنفس الحزمة المجمعة بالفعل — أكد الدفع أو انتظر المراجعة.", code: "DUPLICATE_REQUEST" }, { status: 409 });
    }
  }

  // ── الحزم: السعر والكريدت من القاعدة فقط ──
  if (kind === "credits") {
    if (!packId) {
      return NextResponse.json({ ok: false, error: "اختر حزمة أولًا.", code: "PACK_REQUIRED" }, { status: 400 });
    }
    const { data: pack, error: packError } = await supabase
      .from("credit_packs")
      .select("id, title_ar, credits, price, currency")
      .eq("id", packId)
      .eq("is_active", true)
      .maybeSingle();
    if (packError || !pack) {
      return NextResponse.json({ ok: false, error: "الحزمة غير موجودة أو غير متاحة.", code: "PACK_NOT_FOUND" }, { status: 404 });
    }
    const row = pack as { id: string; title_ar: string; credits: number; price: number; currency: string };
    let coupon: { code: string; discountAmount: number } | null = null;
    if (couponCodeRaw) {
      const v = await validateCoupon(couponCodeRaw, "credits", null);
      if (!v.ok) {
        return NextResponse.json({ ok: false, error: v.reason, code: "COUPON_INVALID" }, { status: 400 });
      }
      const d = applyDiscount(Number(row.price), v.percentage);
      coupon = { code: couponCodeRaw.trim().toUpperCase(), discountAmount: d.discountAmount };
    }
    const amount = Math.max(Number(row.price) - (coupon?.discountAmount ?? 0), 0);
    const { data: created, error: insertError } = await supabase
      .from("purchase_requests")
      .insert({
        user_id: user.id,
        kind: "credits",
        pack_id: row.id,
        credits: row.credits,
        amount,
        currency: row.currency,
        coupon_code: coupon?.code ?? null,
        discount_amount: coupon?.discountAmount ?? 0,
        status: "awaiting_payment",
      })
      .select("id")
      .single();
    if (insertError || !created) {
      return NextResponse.json({ ok: false, error: "تعذر إنشاء الطلب. حاول مرة أخرى.", code: "INSERT_FAILED" }, { status: 500 });
    }
    void notifyAdmins({
      title: "طلب شراء كريدت جديد",
      message: `حزمة «${row.title_ar}» (${row.credits} كريدت — ${row.price} ${row.currency}) في انتظار الدفع. راجع /admin/purchase-requests`,
      type: "warning",
    });
    return NextResponse.json({ ok: true, requestId: created.id, status: "awaiting_payment" }, { status: 201 });
  }

  // ── الباقات: السعر من القاعدة فقط ──
  if (kind === "plan") {
    if (!["basic", "pro", "ultra"].includes(planKeyRaw)) {
      return NextResponse.json({ ok: false, error: "اختر باقة صالحة للاشتراك.", code: "PLAN_INVALID" }, { status: 400 });
    }
    // الفترة: weekly (افتراضي) أو monthly — السعر والمدة من plan_prices.
    const periodRaw = typeof (body as { period?: unknown }).period === "string" ? (body as { period: string }).period.trim().toLowerCase() : "";
    const period = periodRaw === "monthly" ? "monthly" : "weekly";

    // السعر والمدة من جدول الفترات (fallback: سعر الخطة الشهري).
    const { data: priceRow } = await supabase
      .from("plan_prices")
      .select("price, duration_days")
      .eq("plan_key", planKeyRaw)
      .eq("period", period)
      .eq("is_active", true)
      .maybeSingle();

    const { data: plan, error: planError } = await supabase
      .from("subscription_plans")
      .select("plan_key, display_name_ar, name, price_monthly, currency")
      .eq("plan_key", planKeyRaw)
      .eq("is_active", true)
      .maybeSingle();
    if (planError || !plan) {
      return NextResponse.json({ ok: false, error: "الباقة غير موجودة أو غير متاحة.", code: "PLAN_NOT_FOUND" }, { status: 404 });
    }
    const row = plan as { plan_key: string; display_name_ar: string | null; name: string | null; price_monthly: number | null; currency: string | null };
    const durationDays = priceRow?.duration_days ?? (period === "monthly" ? 30 : 7);
    const price = priceRow ? Number(priceRow.price) : row.price_monthly ?? 0;
    const baseAmount = price > 0 ? price : 0;
    let coupon: { code: string; discountAmount: number } | null = null;
    if (couponCodeRaw) {
      const v = await validateCoupon(couponCodeRaw, "plan", planKeyRaw);
      if (!v.ok) {
        return NextResponse.json({ ok: false, error: v.reason, code: "COUPON_INVALID" }, { status: 400 });
      }
      const d = applyDiscount(baseAmount, v.percentage);
      coupon = { code: couponCodeRaw.trim().toUpperCase(), discountAmount: d.discountAmount };
    }
    const amount = Math.max(baseAmount - (coupon?.discountAmount ?? 0), 0);
    const { data: created, error: insertError } = await supabase
      .from("purchase_requests")
      .insert({
        user_id: user.id,
        kind: "plan",
        plan_key: row.plan_key,
        plan_duration_days: durationDays,
        amount,
        currency: row.currency || "EGP",
        coupon_code: coupon?.code ?? null,
        discount_amount: coupon?.discountAmount ?? 0,
        status: "awaiting_payment",
      })
      .select("id")
      .single();
    if (insertError || !created) {
      return NextResponse.json({ ok: false, error: "تعذر إنشاء الطلب. حاول مرة أخرى.", code: "INSERT_FAILED" }, { status: 500 });
    }

    // مسار رسايل الدعم: فتح تذكرة بالمحادثة وربطها بالطلب.
    let ticketId: string | null = null;
    if (viaSupport) {
      ticketId = await createSupportTicketForRequest({
        userId: user.id,
        requestId: created.id,
        planLabel: row.display_name_ar || row.name || row.plan_key,
        durationDays,
        amount,
        currency: row.currency || "EGP",
      });
    }

    void notifyAdmins({
      title: "طلب اشتراك جديد",
      message: `باقة ${row.display_name_ar || row.name || row.plan_key} لمدة ${durationDays} يوم${viaSupport ? " — عبر رسايل الدعم" : ""} — في انتظار تأكيد الدفع. راجع /admin/subscription-requests`,
      type: "warning",
    });
    return NextResponse.json({ ok: true, requestId: created.id, ticketId, status: "awaiting_payment" }, { status: 201 });
  }

  // ── الحزم المجمعة (اشتراك + كريدت هدية): السعر من bundles فقط ──
  if (kind === "bundle") {
    if (!bundleIdRaw) {
      return NextResponse.json({ ok: false, error: "اختر حزمة مجمعة أولًا.", code: "BUNDLE_REQUIRED" }, { status: 400 });
    }
    const { data: bundle, error: bundleError } = await supabase
      .from("bundles")
      .select("id, title_ar, plan_key, period, bonus_credits, price, currency")
      .eq("id", bundleIdRaw)
      .eq("is_active", true)
      .maybeSingle();
    if (bundleError || !bundle) {
      return NextResponse.json({ ok: false, error: "الحزمة المجمعة غير موجودة أو غير متاحة.", code: "BUNDLE_NOT_FOUND" }, { status: 404 });
    }
    const b = bundle as { id: string; title_ar: string; plan_key: string; period: string; bonus_credits: number; price: number; currency: string | null };
    const { data: priceRow } = await supabase
      .from("plan_prices")
      .select("duration_days")
      .eq("plan_key", b.plan_key)
      .eq("period", b.period)
      .eq("is_active", true)
      .maybeSingle();
    const durationDays = priceRow?.duration_days ?? (b.period === "monthly" ? 30 : 7);
    let coupon: { code: string; discountAmount: number } | null = null;
    if (couponCodeRaw) {
      const v = await validateCoupon(couponCodeRaw, "plan", b.plan_key);
      if (!v.ok) {
        return NextResponse.json({ ok: false, error: v.reason, code: "COUPON_INVALID" }, { status: 400 });
      }
      const d = applyDiscount(Number(b.price), v.percentage);
      coupon = { code: couponCodeRaw.trim().toUpperCase(), discountAmount: d.discountAmount };
    }
    const amount = Math.max(Number(b.price) - (coupon?.discountAmount ?? 0), 0);
    const { data: created, error: insertError } = await supabase
      .from("purchase_requests")
      .insert({
        user_id: user.id,
        kind: "bundle",
        bundle_id: b.id,
        // نسجّل الباقة والمدة للمراجعة الإدارية (التفعيل يقرأ من bundles نفسه عند الموافقة)
        plan_key: b.plan_key,
        plan_duration_days: durationDays,
        credits: b.bonus_credits > 0 ? b.bonus_credits : null,
        amount,
        currency: b.currency || "EGP",
        coupon_code: coupon?.code ?? null,
        discount_amount: coupon?.discountAmount ?? 0,
        status: "awaiting_payment",
      })
      .select("id")
      .single();
    if (insertError || !created) {
      return NextResponse.json({ ok: false, error: "تعذر إنشاء الطلب. حاول مرة أخرى.", code: "INSERT_FAILED" }, { status: 500 });
    }

    void notifyAdmins({
      title: "طلب حزمة مجمعة جديد",
      message: `حزمة «${b.title_ar}» (${b.plan_key} ${b.period === "monthly" ? "شهري" : "أسبوعي"} + ${b.bonus_credits} كريدت هدية) — في انتظار تأكيد الدفع. راجع /admin/purchase-requests`,
      type: "warning",
    });
    return NextResponse.json({ ok: true, requestId: created.id, status: "awaiting_payment" }, { status: 201 });
  }

  // ── باقات الكوينز: السعر والكوينز من القاعدة فقط (D-M-09) ──
  if (kind === "coins") {
    if (!packId) {
      return NextResponse.json({ ok: false, error: "اختر باقة كوينز أولًا.", code: "PACK_REQUIRED" }, { status: 400 });
    }
    const { data: pack, error: packError } = await supabase
      .from("coin_packs")
      .select("id, title_ar, coins, price, currency")
      .eq("id", packId)
      .eq("is_active", true)
      .maybeSingle();
    if (packError || !pack) {
      return NextResponse.json({ ok: false, error: "باقة الكوينز غير موجودة أو غير متاحة.", code: "PACK_NOT_FOUND" }, { status: 404 });
    }
    const row = pack as { id: string; title_ar: string; coins: number; price: number; currency: string };
    let coupon: { code: string; discountAmount: number } | null = null;
    if (couponCodeRaw) {
      const v = await validateCoupon(couponCodeRaw, "coins", null);
      if (!v.ok) {
        return NextResponse.json({ ok: false, error: v.reason, code: "COUPON_INVALID" }, { status: 400 });
      }
      const d = applyDiscount(Number(row.price), v.percentage);
      coupon = { code: couponCodeRaw.trim().toUpperCase(), discountAmount: d.discountAmount };
    }
    const { data: created, error: insertError } = await supabase
      .from("purchase_requests")
      .insert({
        user_id: user.id,
        kind: "coins",
        coin_pack_id: row.id,
        coins: row.coins,
        amount: Math.max(Number(row.price) - (coupon?.discountAmount ?? 0), 0),
        currency: row.currency,
        coupon_code: coupon?.code ?? null,
        discount_amount: coupon?.discountAmount ?? 0,
        status: "awaiting_payment",
      })
      .select("id")
      .single();
    if (insertError || !created) {
      return NextResponse.json({ ok: false, error: "تعذر إنشاء الطلب. حاول مرة أخرى.", code: "INSERT_FAILED" }, { status: 500 });
    }
    void notifyAdmins({
      title: "طلب شراء كوينز جديد",
      message: `باقة «${row.title_ar}» (${row.coins} كوين — ${row.price} ${row.currency}) في انتظار الدفع. راجع /admin/purchase-requests`,
      type: "warning",
    });
    return NextResponse.json({ ok: true, requestId: created.id, status: "awaiting_payment" }, { status: 201 });
  }

  return NextResponse.json({ ok: false, error: "نوع الطلب غير معروف.", code: "KIND_INVALID" }, { status: 400 });
}
