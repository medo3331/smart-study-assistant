'use client';

import { useLanguage } from '../lib/i18n/LanguageProvider';
import Hero from '@/components/landing/Hero';
import StudentJourneyDemo from '@/components/landing/StudentJourneyDemo';
import Roles from '@/components/landing/Roles';
import Capabilities from '@/components/landing/Capabilities';
import HowItWorksVideo from '@/components/landing/HowItWorksVideo';
import ExamShowcase from '@/components/landing/ExamShowcase';
import FeatureGrid from '@/components/landing/FeatureGrid';
import ClosingCTA from '@/components/landing/ClosingCTA';
import Testimonials from '@/components/landing/Testimonials';

import { SiteFooter } from '@/components/SiteFooter';
import { JsonLd } from '@/components/JsonLd';
import { NewFeaturesBanner } from '@/components/announcements/NewFeaturesBanner';
import { softwareApplicationLd, howItWorksVideoLd } from '@/lib/seo';

export default function LandingPage() {
  const { t } = useLanguage();

  return (
    <>
      {/* البيانات المنظّمة بتاعة اللاندينج: التطبيق نفسه بس.
          ⚠️ الـ FAQPage JSON-LD **مش هنا** — عايش على /faq اللي فيه
          العشرة أسئلة كاملين. قاعدة جوجل إن الوسم لازم يطابق النص الظاهر،
          واللاندينج بتوري ملخّص ٥ بس. */}
      <JsonLd data={[softwareApplicationLd(), howItWorksVideoLd()]} />

      {/* أول حاجة في ترتيب التنقل: مستخدم الكيبورد ميعديش على الهيدر
          والهيرو كله عشان يوصل للمحتوى. مخفي لحد ما ياخد تركيز. */}
      <a href="#main" className="skip-link">
        {t.skip_to_content}
      </a>

      <div className="page landing-page">
        <main id="main">
          {/* البطل — مكوّن مستقل: الحركة بتخليه client-side بالكامل،
              وفصله بيخلي باقي الصفحة تفضل مقروءة. */}
          <Hero />

          {/* بانر التحديثات والمميزات الجديدة */}
          <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
            <NewFeaturesBanner />
          </div>

          {/* تجربة تفاعلية مجانية لرحلة الطالب داخل الموقع */}
          <StudentJourneyDemo />

          {/* Roles section */}
          <Roles />

          {/* Capabilities section */}
          <Capabilities />

          {/* Video section — "إزاي بتشتغل ماجيكلي؟" */}
          <HowItWorksVideo />

          {/* عرض ميزة الامتحانات — سكرينات بتتحرك ورا بعض */}
          <ExamShowcase />

          {/* Feature grid section */}
          <FeatureGrid />

          {/* Closing CTA section */}
          <ClosingCTA />

          {/* آراء المستخدمين في نهاية محتوى اللاندينج، قبل الفوتر. */}
          <Testimonials />
        </main>
      </div>

      {/* الفوتر بره <main> عن قصد: عنصر <footer> على مستوى الصفحة هو
          لاندمارك contentinfo، ولو اتحطّ جوه <main> المتصفح بيسقط عنه
          الدور ده. */}
      <SiteFooter />
    </>
  );
}
