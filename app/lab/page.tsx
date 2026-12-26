import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { SubPageShell } from '@/components/SubPageShell';
import { LabDashboard } from '@/components/lab/LabDashboard';
import { isExecutionConfigured } from '@/lib/lab/execution-provider';
import { breadcrumbLd, pageMeta } from '@/lib/seo';

export const metadata: Metadata = pageMeta({
  title: 'مختبر الكود — تدرّب على البرمجة',
  description:
    'مختبر الكود في Magicly: اكتب كودك بأي لغة (Python، JavaScript، Java، C++، C) وشغّله فورًا مع مخرجات ومدخلات، أو حل تمارين برمجة بتصحيح سيرفر-سايد وتلميحات متدرجة.',
  path: '/lab',
  keywords: ['مختبر الكود', 'تمارين برمجة', 'تعلم البرمجة', 'Python', 'JavaScript', 'Java', 'C++', 'coding lab'],
});

// قراءة حالة مزوّد التنفيذ وقت الطلب — عشان تغيير env يظهر من غير rebuild.
export const dynamic = 'force-dynamic';

export default function LabPage() {
  return (
    <>
      <JsonLd data={breadcrumbLd([{ name: 'الرئيسية', path: '/' }, { name: 'مختبر الكود', path: '/lab' }])} />
      <SubPageShell>
        {/* تفعيل فوري — صفحة مختبر الكود المستقلة (قائمة تمارين + محرر + تشغيل). */}
        <LabDashboard executionConfigured={isExecutionConfigured()} />

        {/* محتوى تعريفي قابل للفهرسة (SEO) — stays below the lab app. */}
        <article className="band band-top space-y-8">
          <header className="space-y-3">
            <p className="eyebrow">مختبر الكود</p>
            <h1 className="h1 measure">تدرّب على البرمجة بتمارين حقيقية وتشغيل آمن</h1>
            <p className="lede measure">
              مختبر الكود في Magicly بيجمع تمارين البرمجة في مكان واحد: محرر كود بسيط، تشغيل معزول
              للكود، اختبارات بتتصحح على السيرفر، وتلميحات متدرجة تساعدك بدل ما تديك الحل. وكمان
              عندك مختبر حر تكتب فيه أي كود بـ Python أو JavaScript أو Java أو C++ أو C وتشغّله
              فورًا مع مدخلات ومخرجات. كل محاولة بتتحوّل دليل إتقان حقيقي يظهر في تقدمك.
            </p>
          </header>

          <section className="space-y-4">
            <h2 className="h2 measure-tight">إيه اللي تلاقيه في المختبر؟</h2>
            <ul className="features" role="list">
              {[
                { icon: '🧪', title: 'تمارين متدرجة', body: 'ابدأ من الأساسيات واتحرّك خطوة بخطوة حسب مستواك.' },
                { icon: '⌨️', title: 'مختبر حر', body: 'اكتب أي كود بأي لغة من الخمسة وشغّله فورًا مع مدخلات ومخرجات.' },
                { icon: '▶️', title: 'تشغيل معزول', body: 'كودك بيتنفّذ بره سيرفر التطبيق عبر مزوّد تنفيذ خارجي.' },
                { icon: '✅', title: 'اختبارات حقيقية', body: 'النتيجة بتتحسب من اختبارات سيرفر-سايد — مفيش نتايج وهمية.' },
                { icon: '💡', title: 'تلميحات متدرجة', body: 'تلميحات على مراحل بدل الحل الجاهز عشان تتعلم فعلًا.' },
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
              <Link href="/programming" className="btn btn-quiet btn-compact">أكاديمية البرمجة</Link>
              <Link href="/language-academy" className="btn btn-quiet btn-compact">أكاديمية اللغة</Link>
              <Link href="/dashboard/progress" className="btn btn-quiet btn-compact">تقدمك وإتقانك</Link>
              <Link href="/study-tools" className="btn btn-quiet btn-compact">أدوات الدراسة</Link>
            </div>
          </nav>
        </article>
      </SubPageShell>
    </>
  );
}
