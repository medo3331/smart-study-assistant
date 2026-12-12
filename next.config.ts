import type { NextConfig } from "next";

/**
 * ⚠️ أمان (P0، 2026-11): CSP كانت موجودة للسيرفس وركر بس (`/sw.js`).
 * دلوقتي فيه CSP أساسية لكل المسارات — تقلل أثر أي XSS (خصوصًا بعد
 * dangerouslySetInnerHTML في MermaidViewer) وتمنع تحميل سكربتات خارجية.
 *
 * ملاحظات:
 * - `'unsafe-inline'` لازمة في script-src لأن Next.js بيحقن سكربتات inline
 *   (RSC payload) بدون nonce إلا لو فيه middleware بيولّد nonce.
 * - `'unsafe-eval'` في التطوير فقط (HMR/React Refresh). الإنتاج نظيف.
 * - عدّل `connect-src` لو أضفت مزوّد AI بيتنادى من المتصفح مباشرة.
 */
const isDev = process.env.NODE_ENV !== "production";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
let supabaseOrigin = "";
let supabaseWsOrigin = "";
try {
  if (supabaseUrl) {
    const u = new URL(supabaseUrl);
    supabaseOrigin = u.origin;
    supabaseWsOrigin = `wss://${u.host}`;
  }
} catch {
  // env غير صالح — نعتمد على wildcard تحت.
}

const connectSrc = [
  "'self'",
  supabaseOrigin,
  supabaseWsOrigin,
  "https://*.supabase.co",
  "wss://*.supabase.co",
  "https://api.resend.com",
  "https://generativelanguage.googleapis.com",
  "https://api.groq.com",
  "https://openrouter.ai",
  "https://api.openai.com",
  // نص القرآن في /worship/quran — النداء بيحصل من المتصفح مباشرة
  // (lib/islamic/quran.ts)، فمن غير السطر ده الـ CSP بيمنعه وبيقع
  // الكومبوننت على بيانات وهمية والصفحة تبان فاضية.
  "https://api.alquran.cloud",
  "https://*.vercel-insights.com",
]
  .filter(Boolean)
  .join(" ");

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // صور يوتيوب (thumbnails) + أي https عام — ytimg/img.youtube مذكورين صراحةً
  // عشان لو الـ https: العام اتشال بعدين، المصغّرات ما تبقاش broken.
  "img-src 'self' data: blob: https: https://i.ytimg.com https://img.youtube.com",
  "font-src 'self' data:",
  // ✅ التلاوات (mp3quran.net) والموسيقى (Pixabay) و«صوتياتي» (روابط
  // المستخدم على أي نطاق) — كلها `<audio src>` خارجي، فـ https: مطلوب.
  // من غيرها الـ CSP يمنع الصوت والمكتبة الصوتية تبان شغّالة وصامتة.
  "media-src 'self' blob: data: https:",
  `connect-src ${connectSrc}`,
  "worker-src 'self' blob:",
  // ✅ مشغّل يوتيوب داخل الصفحة (LessonVideoPlayer + HowItWorksVideo).
  // بدون السطر ده المتصفح بيرفض الـ iframe ويطلع Broken Image:
  // "Refused to frame 'https://www.youtube-nocookie.com/' ... frame-src 'self'"
  // ✅ عارض محاضرة PDF (UnitSlideExplorer): الرابط الموقَّع بتاع الملف
  // جاي من Supabase Storage — بدون `*.supabase.co` المتصفح بيرفض
  // الـ iframe ("Refused to frame ... supabase.co ... frame-src") والسلايدات
  // تظهر فاضية.
  `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://*.supabase.co${supabaseOrigin ? ` ${supabaseOrigin}` : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "manifest-src 'self'",
].join("; ");

const nextConfig: NextConfig = {
  serverExternalPackages: [
    'mammoth',
    'tesseract.js',
    '@react-pdf/renderer',
    // ⚠️ **لازم!** `@napi-rs/canvas` (اللي بيستخدمه `unpdf` عشان
    //    يرندر صفحات PDF) **native** — لو Next bundلها، الـ binary
    //    المنصّب للمنصة (مثل `@napi-rs/canvas-win32-x64-msvc`) مش
    //    بيلاقيها وقت التشغيل:
    //      Cannot find module '@napi-rs/canvas-win32-x64-msvc'
    //    ⇒ بتبقى external ويترجع Node يحلّها من node_modules.
    '@napi-rs/canvas',
  ],
  async redirects() {
    return [
      {
        // صفحة الإنشاء القديمة ادمجت في استوديو ماجيكلي (تبويب «خطط المذاكرة»)
        source: '/dashboard/create',
        destination: '/ai-studio',
        permanent: false,
      },
      {
        // التقويم بقى عرض جوه صفحة المخطط (تبويب «📅 التقويم»)
        source: '/dashboard/calendar',
        destination: '/dashboard/planner',
        permanent: false,
      },
      // 🏛️ المركز الموحد — الصفحات دي بقت تابات في /dashboard/hub.
      // ⚠️ الصفحات اللي بتستقبل query params أو anchors (chat، missions،
      // notes، inbox، shop#credits...) سايبينها زي ما هي عشان اللينكات
      // القديمة بسياقها تشتغل من غير ما الـ params تضيع.
      {
        source: '/dashboard/courses',
        destination: '/dashboard/hub?g=learning&t=courses',
        permanent: false,
      },
      {
        source: '/dashboard/slides',
        destination: '/dashboard/hub?g=learning&t=slides',
        permanent: false,
      },
      {
        source: '/dashboard/planner',
        destination: '/dashboard/hub?g=planning&t=planner',
        permanent: false,
      },
      {
        source: '/dashboard/tracks',
        destination: '/dashboard/hub?g=planning&t=tracks',
        permanent: false,
      },
      {
        source: '/dashboard/progress',
        destination: '/dashboard/hub?g=progress&t=progress',
        permanent: false,
      },
      {
        source: '/dashboard/achievements',
        destination: '/dashboard/hub?g=progress&t=achievements',
        permanent: false,
      },
      {
        source: '/inventory',
        destination: '/dashboard/hub?g=progress&t=inventory',
        permanent: false,
      },
      {
        source: '/dashboard/referrals',
        destination: '/dashboard/hub?g=community&t=referrals',
        permanent: false,
      },
      {
        source: '/rewards',
        destination: '/dashboard/hub?g=community&t=rewards',
        permanent: false,
      },
      {
        source: '/dashboard/balance',
        destination: '/dashboard/hub?g=balance&t=balance',
        permanent: false,
      },
      {
        source: '/dashboard/profile',
        destination: '/dashboard/hub?g=account&t=profile',
        permanent: false,
      },
      {
        source: '/dashboard/settings',
        destination: '/dashboard/hub?g=account&t=settings',
        permanent: false,
      },
      {
        source: '/dashboard/career',
        destination: '/dashboard/hub?g=account&t=career',
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), geolocation=(), browsing-topics=()',
          },
        ],
      },
      {
        // السيرفس وركر: نوعه JS صريح، ماينفعش يتكاش عشان تحديثاته تتلقّط
        // بسرعة، وCSP صارمة تسمح بنفس-الأصل بس (زي ما بيعمل فعلاً).
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Content-Security-Policy',
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
