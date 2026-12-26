import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { SubPageShell } from '@/components/SubPageShell';
import { LanguageAcademyDashboard } from '@/components/language-academy/LanguageAcademyDashboard';
import { breadcrumbLd, pageMeta } from '@/lib/seo';

export const metadata: Metadata = pageMeta({
  title: 'أكاديمية اللغة — تعلم الإنجليزية',
  description:
    'أكاديمية اللغة في Magicly: اختبار تحديد مستوى CEFR من A1 إلى C2، خطة شخصية، مفردات بنظام المراجعة المتباعدة Leitner، تمارين قواعد وقراءة واستماع بتصحيح حتمي، تصحيح كتابة بالذكاء الاصطناعي، وتدريبات تحدث.',
  path: '/language-academy',
  keywords: ['تعلم الإنجليزية', 'أكاديمية لغة', 'CEFR', 'تعلم اللغة الإنجليزية', 'مفردات إنجليزية'],
});

export default function LanguageAcademyPage() {
  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: 'الرئيسية', path: '/' },
          { name: 'أكاديمية اللغة', path: '/language-academy' },
        ])}
      />
      <SubPageShell>
        {/* Phase 5 — أكاديمية اللغة MVP (تحديد مستوى CEFR + خطة + مفردات + تمارين + كتابة + تحدث). */}
        <LanguageAcademyDashboard />

        {/* محتوى تعريفي قابل للفهرسة (SEO) — stays below the academy app. */}
        <article className="band band-top space-y-8">
          <header className="space-y-3">
            <p className="eyebrow">أكاديمية اللغة</p>
            <h1 className="h1 measure">تعلّم الإنجليزية بخطة تبدأ من مستواك الحقيقي</h1>
            <p className="lede measure">
              أكاديمية اللغة في Magicly تبدأ باختبار تحديد مستوى مطابق لـ CEFR من A1 إلى C2، ثم خطة
              شخصية: مفردات بمراجعة Leitner المتباعدة، تمارين قواعد وقراءة واستماع بتصحيح حتمي فوري،
              تصحيح كتابة بالذكاء الاصطناعي، وتدريبات تحدث متدرجة. تقدمك في كل مهارة يُحسب من أدلة
              حقيقية — بلا نسب مخترَعة.
            </p>
          </header>

          <section className="space-y-4">
            <h2 className="h2 measure-tight">ماذا ستحصل عليه في الأكاديمية؟</h2>
            <ul className="features" role="list">
              {[
                { icon: '🎯', title: 'تحديد مستوى CEFR', body: 'اختبار قصير من A1 إلى C2 بتصحيح سيرفر-سايد حتمي ونتيجة دقيقة.' },
                { icon: '📚', title: 'مفردات بـ Leitner', body: 'كروت مفردات بمراجعة متباعدة حقيقية — ترجع للكلمة لما تحين.' },
                { icon: '✏️', title: 'قواعد وقراءة واستماع', body: 'تمارين بتصحيح حتمي فوري، والاستماع عبر قراءة صوتية.' },
                { icon: '🗣️', title: 'تحدث متدرج', body: 'جمل تنطقها وتسمعها، وتصحيح فوري بمطابقة كلامك.' },
                { icon: '📝', title: 'تصحيح كتابة', body: 'اكتب بالإنجليزية وصحّحها بالذكاء الاصطناعي مع شرح بالأربية.' },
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
              <Link href="/lab" className="btn btn-quiet btn-compact">مختبر الكود</Link>
              <Link href="/ai-study-assistant" className="btn btn-quiet btn-compact">مساعد دراسة بالذكاء الاصطناعي</Link>
              <Link href="/subjects" className="btn btn-quiet btn-compact">كل المواد التعليمية</Link>
            </div>
          </nav>
        </article>
      </SubPageShell>
    </>
  );
}
