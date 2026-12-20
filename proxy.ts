import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabaseFetch } from "./lib/supabase/retry";

/**
 * 🛡️ طبقة الحماية على مستوى الخادم (Next 16: اسم الملف proxy بدل middleware).
 *
 * شغلها:
 *   ١. تجديد توكن الجلسة تلقائيًا (كان ناقص قبل كده — مفيش middleware شغال).
 *   ٢. داشبوردات الأدوار (/dashboard/student|graduate|freelancer) للحسابات
 *      الحقيقية فقط، وكل دور يفتح دوره هو بس — غير كده fallback للداشبورد العام.
 *   ٣. /onboarding محجوب عن اللي خلّصه بالفعل.
 *   ٤. اللي خلّص الأونبوردنج ما بيشوفش شاشات الحساب تاني (welcome/login/register).
 *
 * ⚠️ قرار الدور هنا استرشادي من JWT metadata؛ المصدر النهائي profiles.role
 *    المولَّد من persona — والصفحة نفسها بتقرا الداتابيز وتوجّه نهائيًا.
 *    ده نفس نمط «استرشاد ثم تحقق» الموجود في باقي التطبيق.
 * ⚠️ منطق خريطة الدور منسوخ هنا عن قصد (مش import) — الـproxy المفروض
 *    مايعتمدش على موديولات مشتركة زي ما توثيق Next بيوصي.
 */

/** صفحات الحساب اللي المستخدم المكتمل ما محتاجش يرجع لها. */
const ACCOUNT_PATHS = new Set(["/welcome", "/login", "/login/mag", "/register", "/onboarding"]);

function isProtected(pathname: string): boolean {
  return pathname === "/dashboard" || pathname.startsWith("/dashboard/");
}

function isAccountPath(pathname: string): boolean {
  return ACCOUNT_PATHS.has(pathname);
}

function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/** مسار Owner Command Center — نفس معاملة /admin: الدخول هنا، والتصريح في اللإayout. */
function isOwnerPath(pathname: string): boolean {
  return pathname === "/owner" || pathname.startsWith("/owner/");
}

/** وجهة الدور — نفس خريطة lib/auth-roles.ts (منسوخة عمدًا، شوف التعليق فوق). */
function roleHome(role: unknown): string {
  if (role === "student") return "/dashboard/student";
  if (role === "graduate") return "/dashboard/graduate";
  if (role === "freelancer") return "/dashboard/freelancer";
  return "/dashboard";
}

function redirectWith(url: URL | string, request: NextRequest): NextResponse {
  const target = typeof url === "string" ? new URL(url, request.url) : url;
  return NextResponse.redirect(target);
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // مفيش شغلانة هنا؟ عدّي على طول — الباقي من التطبيق مش متأثر أبدًا.
  if (!isProtected(pathname) && !isAccountPath(pathname) && !isAdminPath(pathname) && !isOwnerPath(pathname)) return NextResponse.next();

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: supabaseFetch },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getUser() مش getSession(): بيتحقق من التوكن عند السيرفر وبيرفض المنتهي،
  // وبيتجدّد تلقائيًا عبر setAll فوق — ده اللي بيخلّي الجلسة عمرها ما تقعد ميتة.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  /* ---- ١) مفيش جلسة أو جلسة زائر ----
     الزائر (anonymous) اليوم مسموح له بـ/dashboard العادية (الصفحة بتعملله
     جلسة تلقائيًا — سلوك موجود ومش هنكسره)، لكن داشبوردات الأدوار محجوبة
     عليه لأن مالوش حساب أصلًا. */
  const isGuest = !user || user.is_anonymous;

  // ── Admin protection — قبل أي منطق آخر
  // ⚠️ المرحلة 1: الـproxy مسؤول عن **الدخول** بس (مسجّل غير زائر). تصريح الدور
  // بقى server-side في app/admin/layout.tsx + كل صفحة (requireAdminPermission)
  // لأن الدور الحقيقي محتاج قراءة site_admins من الداتابيز، وapp/admin/layout
  // بيشتغل على كل مسار /admin/* — يعني الوصول المباشر بالرابط مرفوض برضه.
  if (isAdminPath(pathname) || isOwnerPath(pathname)) {
    if (!user || user.is_anonymous) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("next", pathname + search);
      return redirectWith(url, request);
    }
    return supabaseResponse;
  }

  if (isProtected(pathname)) {
    // داشبورد دور محدد؟ للزائر: دخول. لحساب حقيقي: الفحص تحت.
    const roleMatch = pathname.match(/^\/dashboard\/(student|graduate|freelancer)(\/|$)/);
    if (roleMatch && isGuest) {
      const url = request.nextUrl.clone();
      url.pathname = "/welcome";
      url.search = "";
      url.searchParams.set("next", pathname + search);
      return redirectWith(url, request);
    }
    if (roleMatch && user && user.user_metadata?.role !== roleMatch[1]) {
      // دور حد تاني؟ رجوع للداشبورد العام بدون إعادة توجيه لوبية — rewrite صامت.
      return NextResponse.rewrite(new URL("/dashboard", request.url));
    }
    return supabaseResponse;
  }

  /* ---- ٢) مسارات الحساب (welcome/login/register/onboarding) ---- */
  if (!user) {
    if (pathname === "/onboarding") {
      // الأونبوردنج محتاج حساب حقيقي — مفيش جلسة أصلًا؟ البداية من الترحيب.
      const url = request.nextUrl.clone();
      url.pathname = "/welcome";
      url.search = "";
      return redirectWith(url, request);
    }
    // باقي الشاشات هي بالظبط مكانه — عدّي.
    return supabaseResponse;
  }

  if (user.is_anonymous) {
    // الزائر بيشوف login/register (فيه تدفّق ترقية الحساب هناك)، لكن
    // الأونبوردنج للحواسب الحقيقية بس — يرجع للترحيب يقرر: يرقّي حسابه ولا لا.
    if (pathname === "/onboarding") {
      const url = request.nextUrl.clone();
      url.pathname = "/welcome";
      url.search = "";
      return redirectWith(url, request);
    }
    return supabaseResponse;
  }

  /* ---- ٣) حساب حقيقي: اقرا الاسترشاد من metadata ---- */
  const meta = user.user_metadata as { role?: unknown; onboarded_at?: unknown };
  let onboardedHint = Boolean(meta?.onboarded_at);

  /* metadata ممكن يكون قديم أو اتكتب بدري في إصدار سابق. قبل أي redirect
     متعلق بالأونبوردنج أو داشبورد الدور، نتحقق من profile نفسه حتى لا
     يتكرّر /onboarding ↔ /dashboard/student إلى ما لا نهاية. */
  const needsProfileVerification = pathname === "/onboarding" || /^\/dashboard\/(student|graduate|freelancer)(\/|$)/.test(pathname);
  if (onboardedHint && needsProfileVerification) {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("onboarded_at")
      .eq("id", user.id)
      .maybeSingle();
    if (!error) {
      onboardedHint = Boolean(profile?.onboarded_at);
    } else {
      // لا نستخدم metadata غير المتحقق منه لعمل redirect وقت فشل قراءة البروفايل.
      // ده يمنع حلقة /onboarding ↔ /dashboard/<role> ويخلي الصفحة تعرض حالتها الحقيقية.
      console.error("proxy profile verification failed:", error);
      onboardedHint = false;
    }
  }

  if (pathname === "/onboarding" && onboardedHint) {
    // خلّص خلاص؟ على طول لدوره — الصفحة نفسها هتتحقق من الداتابيز كمان.
    // الاستثناءات: ?step=assess — إعادة تحديد المستوى من الداشبورد (نفس الصفحة الموحدة)،
    // و ?edit=1 — تغيير النظام من الإعدادات (خطوة المسار ببياناته المحفوظة).
    const sp = request.nextUrl.searchParams;
    if (sp.get("step") !== "assess" && sp.get("edit") !== "1") {
      return redirectWith(roleHome(meta.role), request);
    }
    return supabaseResponse;
  }

  if (pathname !== "/onboarding" && onboardedHint) {
    // مستخدم مكتمل ماشي على welcome/login/register؟ ملوش شغل هناك.
    const url = request.nextUrl.clone();
    url.pathname = roleHome(meta.role);
    url.search = pathname === "/login" ? "" : url.search;
    return redirectWith(url, request);
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/dashboard", "/dashboard/:path*", "/welcome", "/login", "/login/mag", "/register", "/onboarding", "/admin", "/admin/:path*", "/owner", "/owner/:path*"],
};
