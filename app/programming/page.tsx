import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { SubPageShell } from '@/components/SubPageShell';
import { AcademyDashboard } from '@/components/academy/AcademyDashboard';
import { breadcrumbLd, pageMeta } from '@/lib/seo';

export const metadata: Metadata = pageMeta({
  title: 'تعلم البرمجة',
  description: 'تعلم البرمجة مع Magicly: أكاديمية Python من الصفر بخطة متسلسلة وتمارين تفاعلية في مختبر الكود، مع اختبارات تحديد مستوى وإتقان يُحسب من أدلة تنفيذ حقيقية.',
  path: '/programming',
  keywords: ['تعلم البرمجة', 'تعليم البرمجة', 'تعلم Python', 'أكاديمية برمجة', 'برمجة للمبتدئين'],
});

export default function ProgrammingPage() {
  return (
    <>
      <JsonLd data={breadcrumbLd([{ name: 'الرئيسية', path: '/' }, { name: 'تعلم البرمجة', path: '/programming' }])} />
      <SubPageShell>
        {/* Phase 4 — أكاديمية البرمجة MVP (dashboard + roadmap + مختبر + إتقان). */}
        <AcademyDashboard />

        {/* محتوى تعريفي قابل للفهرسة (SEO) — stays below the academy app. */}
        <article className="band band-top space-y-8">
          <header className="space-y-3">
            <p className="eyebrow">تعلم البرمجة</p>
            <h1 className="h1 measure">تعلم البرمجة بخطة تبدأ من الصفر</h1>
            <p className="lede measure">
              أكاديمية البرمجة في Magicly تقدم مسار Python متسلسلًا للمبتدئين: المتغيرات وأنواع البيانات،
              المدخلات والمخرجات، الشرطيات، التكرارات، الدوال، القوائم والقاموس — ثم مشاريع صغيرة.
              التمارين تفاعلية داخل مختبر الكود، ونتائجك تتحول إلى أدلة إتقان حقيقية.
            </p>
          </header>

          <section className="space-y-4">
            <h2 className="h2 measure-tight">ماذا ستتعلم في الأكاديمية؟</h2>
            <ul className="features" role="list">
              {[
                { icon: '🔤', title: 'أساسيات Python', body: 'المتغيرات والأنواع والمدخلات والمخرجات والشرطيات من أول درس.' },
                { icon: '🔁', title: 'التكرارات والدوال', body: 'loops و functions بقواعد واضحة وتمارين متدرجة في المختبر.' },
                { icon: '📚', title: 'القوائم والقاموس', body: 'بنيات البيانات الأساسية قبل الانتقال للمشاريع.' },
                { icon: '🚀', title: 'مشاريع صغيرة', body: 'آلة حاسبة ومدير مهام لتثبيت ما تعلمته عمليًا.' },
              ].map((item) => (
                <li key={item.title} className="f-card-wrap">
                  <div className="f-card">
                    <span className="f-card-icon" aria-hidden="true">{item.icon}</span>
                    <h3 className="f-card-title">{item.title}</h3>
                    <p className="f-card-desc">{item.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <nav className="ruled pt-6 space-y-3" aria-label="صفحات ذات صلة">
            <h2 className="h3">استكشف Magicly</h2>
            <div className="flex flex-wrap gap-2">
              <Link href="/ai-study-assistant" className="btn btn-quiet btn-compact">مساعد دراسة بالذكاء الاصطناعي</Link>
              <Link href="/subjects" className="btn btn-quiet btn-compact">كل المواد التعليمية</Link>
              <Link href="/lab" className="btn btn-quiet btn-compact">مختبر الكود</Link>
              <Link href="/language-academy" className="btn btn-quiet btn-compact">أكاديمية اللغة</Link>
              <Link href="/study-tools" className="btn btn-quiet btn-compact">أدوات الدراسة</Link>
              <Link href="/dashboard/progress" className="btn btn-quiet btn-compact">تقدمك وإتقانك</Link>
            </div>
          </nav>
        </article>
      </SubPageShell>
    </>
  );
}
