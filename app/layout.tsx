import type { Metadata, Viewport } from 'next';
import { Alexandria, IBM_Plex_Sans_Arabic, JetBrains_Mono } from 'next/font/google';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { ThemeProvider } from '../theme/ThemeProvider';
import { LanguageProvider } from '../lib/i18n/LanguageProvider';
import { AudioProvider } from '@/components/audio/AudioProvider';
import { QuranAudioProvider } from '@/hooks/useQuranAudio';
/* code-split: المشغّل + framer-motion خارج حزمة first-load — شوف
   QuranAudioPlayerDeferred. */
import { QuranAudioPlayerDeferred } from '@/components/worship/QuranAudioPlayerDeferred';
import { DeferredOverlays } from '@/components/layout/DeferredOverlays';
import { MagiclySplash } from '@/components/MagiclySplash';
import { ReferralBootstrap } from "@/components/ReferralBootstrap";
import { UnifiedNavbar } from '@/components/UnifiedNavbar';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import { WorshipReminders } from '@/components/worship/WorshipReminders';
import { JsonLd } from '@/components/JsonLd';

import {
  SITE_URL,
  SITE_NAME,
  SITE_TITLE,
  SITE_DESC,
  OG_LOCALE,
  OG_ALTERNATE_LOCALES,
  OG_IMAGE_PATH,
  OG_IMAGE_ALT,
  BASE_KEYWORDS,
  FIELD_KEYWORDS,
  organizationLd,
  webSiteLd,
} from '@/lib/seo';
import './globals.css';
import './notes.css';

/* العناوين: خط عربي هندسي، متغيّر الأوزان */
const display = Alexandria({
  subsets: ['arabic', 'latin'],
  display: 'swap',
  variable: '--font-display-src',
});

/* المتن: خط إنساني يعمل تضادًا مع العنوان الهندسي */
const body = IBM_Plex_Sans_Arabic({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-body-src',
});

/* الأرقام وأسماء الملفات واللافتات */
const mono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-mono-src',
});

/* الدومين واسم الموقع والوصف كلهم من `lib/seo.ts` — المصدر الوحيد.
   أي صفحة جديدة بتنادي `pageMeta()` من هناك بدل ما تكتب الميتاداتا بإيدها.
   ⚠️ لو `NEXT_PUBLIC_SITE_URL` مش متظبط في الإنتاج، صور الـ OG
   والكانونيكال هيتحوّلوا لدومين الـ deployment بتاع Vercel بدل الدومين
   الحقيقي — شوف التعليق في أول `lib/seo.ts`. */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    /* أي صفحة بتحدد title بيبقى "العنوان · ماجيكلي" */
    template: `%s · ${SITE_NAME}`,
  },
  description: SITE_DESC,
  applicationName: SITE_NAME,
  keywords: [...BASE_KEYWORDS, ...FIELD_KEYWORDS],
  authors: [{ name: SITE_NAME }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  /* الـ manifest بيتولّد من app/manifest.ts على /manifest.webmanifest
     وبيتلينك أوتوماتيك — مفيش صراحة هنا عشان مايتضاعفش مع public/manifest.json. */
  category: 'education',

  /* الأيقونات على مصدرين، والتقسيمة مقصودة:

     ١) `app/icon.svg` و `app/favicon.ico` = اتفاقية ملفات. Next بيكتشفهم
        لوحده وبيحطّهم **قبل** اللي مكتوب تحت (بيعمل merge وبيقدّمهم)،
        وبيزوّد هاش على اللينك فالكاش بيتفضّى لوحده لو اللوجو اتغيّر.
        عشان كده مش مكتوبين هنا — كتابتهم كانت هتطلّع لينك مكرّر من غير هاش.
     ٢) اللي تحت في `public/` فمحتاج تصريح صريح.

     ⚠️ apple-icon مربّع كامل من غير شفافية عن قصد: iOS بيحطّ القناع
     المدوّر بنفسه، والشفافية عنده بتتحول أسود. باقي الأيقونات مدوّرة
     بشفافية عشان تفضل مربّع مدوّر على أي خلفية نظام. */
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },

  openGraph: {
    type: 'website',
    locale: OG_LOCALE,
    alternateLocale: OG_ALTERNATE_LOCALES,
    url: '/',
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESC,
    /* الصورة نفسها في public/opengraph-image.png (١٢٠٠×٦٣٠).
       سايبينها هنا كمرجع صريح عشان لو اتغير المكان يبان بسرعة. */
    images: [
      {
        url: OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: OG_IMAGE_ALT,
      },
    ],
  },

  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESC,
    images: [OG_IMAGE_PATH],
  },

  /* التطبيق لما يتثبّت على iOS: شريط الحالة غامق زي الباليتة */
  appleWebApp: {
    capable: true,
    title: SITE_NAME,
    statusBarStyle: 'black-translucent',
  },

  /* كانونيكال الصفحة الرئيسية. كل صفحة تانية بتحدد بتاعها عن طريق
     `pageMeta()` — من غير كده كل الصفحات هتورّث `/` وتبقى مكرّرة. */
  alternates: {
    canonical: '/',
  },

  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },

  formatDetection: { telephone: false, address: false, email: false },
};

/* لون شريط المتصفح. قيمتين عشان كل ثيم — الغامق هو الافتراضي في المشروع.
   لازم يطابقوا --paper في globals.css. */
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#101524' },
    { media: '(prefers-color-scheme: light)', color: '#E4EAF4' },
  ],
  colorScheme: 'dark light',
  width: 'device-width',
  initialScale: 1,
};

/* بيتنفّذ قبل أول رسم للصفحة عشان يمنع فلاشة الثيم الغلط.
   من غيره الـ HTML بيتبعت من غير data-mode/data-accent، فالمود الغامق
   (الافتراضي على :root) بيرسم الأول وبعدين الـ useEffect بيقلبه —
   يعني ومضة غلط كل تحميل. لازم يفضل متطابق مع منطق ThemeProvider.

   بيقرا المحورين (theme-mode/theme-accent) بس — قيمة 'theme' القديمة
   (من عجلة الثيمات القديمة) مش بتتقري عشان الحسابات القديمة تاخد
   النظام الجديد من أول تحميل.

   وبيحطّ كمان باليتة المتجر (data-pack) من نفس السبب بالظبط: الباليتة
   الملبوسة بتيجي من Supabase، فمن غير السطرين دول المستخدم بيشوف الورق
   الأصلي ثم ثيمه — ومضة أوضح من ومضة الفاتح/الغامق لأن الباليتة بتغيّر
   الطقم كله. المصدر الحقيقي يفضل shop_equipped؛ ده كاش عرض بس.
   (شوف PACK_KEY في lib/shop/shop-data.ts — الاسم لازم يتطابق.) */
const noFlashTheme = `
(function(){try{
  var ACCENTS=['ember','crimson','azure','indigo','slate','green','gold','mono'];
  var m=localStorage.getItem('theme-mode');
  var a=localStorage.getItem('theme-accent');
  if(!m){m=(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');}
  if(!a||ACCENTS.indexOf(a)===-1){a='ember';}
  if(m!=='light'&&m!=='dark'){m='dark';}
  var d=document.documentElement;
  d.setAttribute('data-mode',m);
  d.setAttribute('data-accent',a);
  var OLDID={ember:(m==='light'?'indigo-light':'colorful'),crimson:'crimson',azure:'azure',slate:(m==='light'?'indigo-light':'slate'),green:'deep-green',gold:(m==='light'?'indigo-light':'colorful'),mono:(m==='light'?'mono':'colorful'),indigo:(m==='light'?'indigo-light':'warm-dark')};
  d.setAttribute('data-theme',OLDID[a]||'colorful');
  try{localStorage.setItem('theme-mode',m);localStorage.setItem('theme-accent',a);}catch(e){}
  var p=localStorage.getItem('shop_pack');
  if(p){d.setAttribute('data-pack',p);}
  /* شاشة البداية: لو المستخدم شافها قبل كده تبقى ومضة سريعة بدل الأنيميشن
     الكامل. بيتحدد هنا قبل أول رسم عشان مفيش فلاشة الوضع الغلط —
     MagiclySplash بيكتب المفتاح ده بعد أول تشغيل كامل. */
  if(localStorage.getItem('magicly-splash-seen')){d.setAttribute('data-splash','quick');}
  var l=localStorage.getItem('locale');
  if(l==='en'){d.lang='en';d.dir='ltr';}
}catch(e){try{document.documentElement.setAttribute('data-mode','dark');document.documentElement.setAttribute('data-accent','ember');}catch(_){}}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="ar"
      dir="rtl"
      className={`${display.variable} ${body.variable} ${mono.variable}`}
      /* ⚠️ سكريبت منع الوميض (تحت) بيحط `data-theme` **قبل** الترطيب،
         فـSSR مابيبعتش نفس الـattribute ⇒ React بيسجل hydration mismatch
         على <html> ويظهر «1 Issue» في overlay التطوير. الـattribute ده
         بيتحدد على العميل بالتصميم، فهو mismatch متوقع ومقصود. */
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: noFlashTheme }} />
      </head>
      <body>
        {/* شاشة البداية Dark Ember: overlay ثابت بـ pointer-events:none —
            الصفحة بترندر وتشتغل تحته من أول لحظة ومفيش انتظار للأنيميشن.
            كامل أول فتح، ومضة سريعة جدًا في الفتحات التالية. */}
        <MagiclySplash />

        {/* البيانات المنظّمة على مستوى الموقع: الكيان (EducationalOrganization)
            والموقع (WebSite). الاتنين هنا مش في صفحة معيّنة لأنهم بيوصفوا
            الموقع كله، وباقي الصفحات بتشاور عليهم بـ @id بدل ما تكرّرهم. */}
        <JsonLd data={[organizationLd(), webSiteLd()]} />

        {/* 🔊 الصوت هنا مش في app/dashboard — عنصر الـ <audio> بيفضل
            مركّب طول ما المستخدم جوه التطبيق، فالتنقّل (router.push)
            مابيقطعش الصوت. لو اتحط في أي layout أعمق كان هيفصل أول ما
            تخرج من الفرع بتاعه. المشغّل العائم بيتركّب من جوّه. */}
        <ThemeProvider>
          <LanguageProvider>
            <AudioProvider>
              <QuranAudioProvider>
            <UnifiedNavbar />
            {children}
            {/* 🕌 مشغّل التلاوة على مستوى التطبيق كلها — كان بيتركّب جوّه
                WorshipChrome (صفحات العبادات بس)، فلو المستخدم شغّل التلاوة
                وخرج بره الصفحة، الصوت بيفضل شغّال بس مفيش أي كنترولز.
                تركيبه هنا جوّه QuranAudioProvider بيخليه ظاهر في كل صفحة.

                ⚠️ تعارض المشغّلين العائمين: فيه مشغّل تاني للمكتبة الصوتية
                (FloatingAudioPlayer من AudioProvider، fixed bottom-4 z-40).
                لو الاتنين ليهم تراك شغّال هيتغطوا على بعض — الحل: بدل ما
                نعدّل AudioProvider (أب QuranAudioProvider فمش بيقدر يقرا
                كونتكست التلاوة)، QuranAudioPlayer بيقرا useAudio() وبيتزحزح
                لفوق (bottom-24) بس لما يكون فيه تراك مكتبة شغّال.
                شوف components/worship/QuranAudioPlayer.tsx. */}
            <QuranAudioPlayerDeferred />
          </QuranAudioProvider>
              {/* ودجتس عائمة (دعم/إشعارات/إعلانات/مساعد) — chunks منفصلة
                  بتتحمّل بعد الترطيب بدل ما تدخل الحزمة المشتركة لكل الصفحات. */}
              <DeferredOverlays />
              {/* 🕌 مجدول تذكيرات الصلاة والأذان — على مستوى التطبيق كلها
                  (كان جوه WorshipChrome: صفحات العبادات بس). التذكير بيظهر
                  كتوست ظاهر في الداشبورد وأي صفحة + أذان صوتي قابل للكتم
                  + إشعار متصفح وجرس المنصة. بيرندر null لو مفيش تنبيه. */}
              <WorshipReminders />
              {/* لاقط تتبع الإحالات: ?ref= → localStorage → تسجيل أول دخول. null UI. */}
              <ReferralBootstrap />
            </AudioProvider>
          </LanguageProvider>
        </ThemeProvider>

        {/* بيسجّل السيرفس وركر عشان الأوفلاين + استقبال الإشعارات. بيرندر
            null، وبيشتغل في الإنتاج بس (شوف ServiceWorkerRegister). */}
        <ServiceWorkerRegister />

        {/* قياسات Vercel. الاتنين بيرندروا null — مافيش أي حاجة في الشاشة،
            بس سكربت بيتحمّل، فمكانهم آخر الـ body عن قصد.
            بيشتغلوا في الإنتاج على Vercel بس: محلياً بيقفوا لوحدهم من غير
            إعداد، فمافيش لزوم لشرط process.env حواليهم.
            Analytics = زيارات الصفحات، SpeedInsights = مقاييس Core Web Vitals
            الحقيقية من أجهزة المستخدمين. */}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
