'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { trackEvent } from '@/lib/growth/track';
import styles from './StudentJourneyDemo.module.css';

type StepId = 'upload' | 'chat' | 'plan' | 'exam';

interface DemoMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
  meta?: string;
}

const SIGNUP_HREF = '/welcome?next=/assessment';
const FREE_CHAT_LIMIT = 3;
const STORAGE_KEY = 'magicly_landing_chat_used';

const STEPS: { id: StepId; num: number; title: string; hint: string }[] = [
  { id: 'upload', num: 1, title: 'ارفع ملفاتك', hint: 'PDF أو صور أو ملاحظات' },
  { id: 'chat', num: 2, title: 'اسأل الذكاء الاصطناعي', hint: 'جرّب رسالة مجانية الآن' },
  { id: 'plan', num: 3, title: 'خطة مذاكرة', hint: 'مقسّمة حسب وقتك' },
  { id: 'exam', num: 4, title: 'اختبار سريع', hint: 'تقييم فوري لمستواك' },
];

const QUICK_PROMPTS = [
  'لخّصلي قانون أوم في 3 نقط',
  'اعملّي خطة مذاكرة ليلة الامتحان',
  'اسألني سؤال اختياري في الفيزياء',
];

function buildDemoReply(prompt: string): string {
  const normalized = prompt.trim();
  if (normalized.includes('أوم') || normalized.includes('اوم')) {
    return [
      'ملخص قانون أوم في 3 نقط:',
      '• الصيغة الأساسية: V = I × R (الجهد = التيار × المقاومة).',
      '• لو المقاومة ثابتة: كل ما يزيد الجهد يزيد التيار بنفس النسبة.',
      '• مثال سريع: مقاومة 5Ω وتيار 2A ⇒ فرق الجهد = 10V.',
    ].join('\n');
  }
  if (normalized.includes('خطة') || normalized.includes('امتحان')) {
    return [
      'خطة ليلة الامتحان (3 ساعات):',
      '• الساعة 1: مراجعة الملخصات والقوانين الأساسية فقط.',
      '• الساعة 2: حل 10 أسئلة متنوعة وتصحيح الأخطاء فوراً.',
      '• الساعة 3: اختبار تجريبي سريع 20 دقيقة + نوم مبكر لتثبيت الحفظ.',
    ].join('\n');
  }
  if (normalized.includes('سؤال') || normalized.includes('فيزياء')) {
    return [
      'سؤال سريع: وحدة قياس المقاومة الكهربائية هي:',
      'أ) الفولت (V)',
      'ب) الأمبير (A)',
      'ج) الأوم (Ω)',
      'د) الواط (W)',
      '',
      'اكتب إجابتك أو سجّل حساب مجاني عشان أصحح لك وأطلعلك أسئلة أكتر!',
    ].join('\n');
  }
  return [
    `فهمت سؤالك: «${normalized.slice(0, 70)}»`,
    'في النسخة الكاملة بقدر أجاوبك من جوه ملفاتك (PDF/محاضرات) خطوة بخطوة، وألخّص لك الدرس، وأعملك اختبار فوري على نفس الجزء.',
  ].join('\n');
}

export default function StudentJourneyDemo() {
  const router = useRouter();
  const [activeStep, setActiveStep] = useState<StepId>('chat');
  const [input, setInput] = useState('');
  const [usedCount, setUsedCount] = useState(0);
  const [showGate, setShowGate] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [messages, setMessages] = useState<DemoMessage[]>([
    {
      id: 'welcome',
      role: 'ai',
      text: `أهلاً بيك في ماجيكلي! دي تجربة سريعة: عندك ${FREE_CHAT_LIMIT} محاولات مجانية قبل التسجيل — ابعتلي أي سؤال أو اختار من الاقتراحات تحت.`,
      meta: `Magicly AI · تجربة مجانية (${FREE_CHAT_LIMIT} محاولات)`,
    },
  ]);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(STORAGE_KEY) || '0');
      if (Number.isFinite(saved) && saved > 0) {
        const clamped = Math.min(saved, FREE_CHAT_LIMIT);
        setUsedCount(clamped);
        if (clamped >= FREE_CHAT_LIMIT) setShowGate(true);
      }
    } catch {}
  }, []);

  const remaining = Math.max(0, FREE_CHAT_LIMIT - usedCount);
  const exhausted = remaining === 0;

  const goToSignup = (where: string) => {
    trackEvent('landing_cta', { where });
    router.push(SIGNUP_HREF);
  };

  const handleSend = (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text) return;

    if (exhausted) {
      setShowGate(true);
      trackEvent('landing_cta', { where: 'journey_demo_gate' });
      return;
    }

    const nextUsed = usedCount + 1;
    setInput('');
    setUsedCount(nextUsed);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(nextUsed));
    } catch {}

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', text },
    ]);
    setIsTyping(true);

    window.setTimeout(() => {
      setIsTyping(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'ai',
          text: buildDemoReply(text),
          meta: 'Magicly AI · استجابة تجريبية',
        },
      ]);
      if (nextUsed >= FREE_CHAT_LIMIT) {
        setShowGate(true);
      }
    }, 650);
  };

  return (
    <section id="demo" dir="rtl" className={styles.section}>
      <div className={styles.header}>
        <span className={styles.eyebrow}>✨ تجربة تفاعلية مجانية</span>
        <h2 className={styles.title}>
          جرّب <span className={styles.highlight}>رحلة الطالب</span> قبل ما تسجّل
        </h2>
        <p className={styles.subtitle}>
          استكشف خطوات المذاكرة جوه ماجيكلي وابعت رسالة تجريبية للمساعد الذكي مباشرة من هنا.
        </p>
      </div>

      {/* شريط خطوات رحلة الطالب */}
      <div className={styles.stepsBar} role="tablist" aria-label="خطوات رحلة الطالب">
        {STEPS.map((step) => {
          const isActive = activeStep === step.id;
          return (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveStep(step.id)}
              className={`${styles.stepBtn} ${isActive ? styles.stepBtnActive : ''}`}
            >
              <span className={styles.stepNum}>{step.num}</span>
              <span className={styles.stepLabel}>
                <span className={styles.stepTitle}>{step.title}</span>
                <span className={styles.stepHint}>{step.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* نافذة العرض التفاعلية */}
      <div className={styles.panel}>
        <div className={styles.panelTop}>
          <div className={styles.panelTopRight}>
            <span className={styles.statusDot} aria-hidden="true" />
            <span>
              {activeStep === 'upload' && 'الخطوة 1: استيراد ملفاتك الدراسية'}
              {activeStep === 'chat' && 'الخطوة 2: المساعد الذكي (تجربة حيّة)'}
              {activeStep === 'plan' && 'الخطوة 3: خطة مذاكرة ذكية'}
              {activeStep === 'exam' && 'الخطوة 4: اختبارات وتقييم فوري'}
            </span>
          </div>
          <span className={styles.quotaBadge}>
            {exhausted
              ? 'انتهت المحاولات المجانية'
              : `متبقي ${remaining} من ${FREE_CHAT_LIMIT} محاولات`}
          </span>
        </div>

        <div className={styles.panelBody}>
          {activeStep === 'chat' && (
            <>
              <div className={styles.messages}>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`${styles.msg} ${m.role === 'user' ? styles.msgUser : styles.msgAi}`}
                  >
                    <div>{m.text}</div>
                    {m.meta && <div className={styles.msgMeta}>{m.meta}</div>}
                  </div>
                ))}
                {isTyping && (
                  <div className={styles.typing} aria-label="جاري الكتابة">
                    <span className={styles.typingDot} />
                    <span className={styles.typingDot} />
                    <span className={styles.typingDot} />
                  </div>
                )}
              </div>

              {!exhausted && (
                <div className={styles.quickPrompts}>
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className={styles.promptChip}
                      onClick={() => handleSend(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}

              {showGate && (
                <div className={styles.gate}>
                  <div className={styles.gateText}>
                    <span className={styles.gateTitle}>استخدمت محاولاتك المجانية ({FREE_CHAT_LIMIT}/{FREE_CHAT_LIMIT}) 🚀</span>
                    <span className={styles.gateDesc}>
                      سجّل حسابك في ثواني عشان تبعت رسائل أكتر، ترفع ملفاتك، وتبني خطة مذاكرتك.
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.ctaBtn}
                    onClick={() => goToSignup('journey_demo_signup')}
                  >
                    سجّل وكمّل مجاناً
                  </button>
                </div>
              )}

              <form
                className={styles.composer}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (exhausted) {
                    goToSignup('journey_demo_second_send');
                    return;
                  }
                  handleSend();
                }}
              >
                <input
                  type="text"
                  className={styles.input}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    exhausted
                      ? 'سجّل مجاناً عشان تكمل المحادثة...'
                      : 'اكتب سؤالك هنا (مثلاً: لخّصلي الفصل الأول)...'
                  }
                  aria-label="اكتب سؤالك للتجربة"
                />
                <button type="submit" className={styles.sendBtn}>
                  {exhausted ? 'سجّل للمتابعة' : 'إرسال'}
                </button>
              </form>
            </>
          )}

          {activeStep === 'upload' && (
            <div className={styles.previewBox}>
              <div>
                <h3 className={styles.previewTitle}>ارفع أي مذكرة أو محاضرة في ثانية</h3>
                <p className={styles.previewDesc}>
                  ماجيكلي بيقرأ ملفات PDF والصور والملاحظات، ويحوّلها لملخصات مركّزة وأسئلة تقدر تذاكر منها على طول.
                </p>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>📄 تلخيص ذكي</span>
                  <span className={styles.previewItemText}>استخراج أهم النقط والقوانين من كل صفحة.</span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>🔍 شرح أي صفحة</span>
                  <span className={styles.previewItemText}>اضغط على أي جزء صعب يتشرحلك ببساطة.</span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>🗂️ مكتبة منظمة</span>
                  <span className={styles.previewItemText}>كل ملفاتك وموادك في مكان واحد سهل الوصول.</span>
                </div>
              </div>
              <div className={styles.previewFooter}>
                <span className={styles.previewNote}>لرفع ملفاتك الحقيقية، سجّل حسابك مجاناً.</span>
                <button
                  type="button"
                  className={styles.ctaBtn}
                  onClick={() => goToSignup('journey_demo_upload')}
                >
                  ارفع ملفك الأول
                </button>
              </div>
            </div>
          )}

          {activeStep === 'plan' && (
            <div className={styles.previewBox}>
              <div>
                <h3 className={styles.previewTitle}>خطة مذاكرة متفصّلة على وقتك وهدفك</h3>
                <p className={styles.previewDesc}>
                  بدل التشتت، قولي معاد امتحانك وموادك وماجيكلي بيقسملك المذاكرة لأيام ومهام واضحة.
                </p>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>اليوم 1</span>
                  <span className={styles.previewItemText}>مراجعة الفصل الأول + 10 أسئلة تطبيق.</span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>اليوم 2</span>
                  <span className={styles.previewItemText}>تلخيص القوانين + حل امتحان سابق.</span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>اليوم 3</span>
                  <span className={styles.previewItemText}>اختبار شامل + التركيز على نقط الضعف.</span>
                </div>
              </div>
              <div className={styles.previewFooter}>
                <span className={styles.previewNote}>ابني خطتك المخصصة في أقل من دقيقة.</span>
                <button
                  type="button"
                  className={styles.ctaBtn}
                  onClick={() => goToSignup('journey_demo_plan')}
                >
                  ابدأ خطتك الآن
                </button>
              </div>
            </div>
          )}

          {activeStep === 'exam' && (
            <div className={styles.previewBox}>
              <div>
                <h3 className={styles.previewTitle}>اختبر نفسك واعرف نقط ضعفك قبل الامتحان</h3>
                <p className={styles.previewDesc}>
                  توليد أسئلة اختيارية ومقالية من نفس منهجك مع تصحيح فوري وشرح سبب كل إجابة.
                </p>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>⏱️ محاكاة الامتحان</span>
                  <span className={styles.previewItemText}>مؤقت زمني عشان تتعود على ضغط الوقت.</span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>✅ تصحيح فوري</span>
                  <span className={styles.previewItemText}>شرح واضح ليه الإجابة صح أو غلط.</span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>📊 متابعة التقدم</span>
                  <span className={styles.previewItemText}>تعرف إنت اتحسنت قد إيه في كل مادة.</span>
                </div>
              </div>
              <div className={styles.previewFooter}>
                <span className={styles.previewNote}>ابدأ أول اختبار تجريبي مجاناً بعد التسجيل.</span>
                <button
                  type="button"
                  className={styles.ctaBtn}
                  onClick={() => goToSignup('journey_demo_exam')}
                >
                  ابدأ اختبارك المجاني
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
