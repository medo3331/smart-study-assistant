'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { trackEvent } from '@/lib/growth/track';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/lib/i18n/LanguageProvider';
import styles from './StudentJourneyDemo.module.css';

type StepId = 'upload' | 'chat' | 'plan' | 'exam';

interface DemoMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
  meta?: string;
}

const SIGNUP_HREF = '/welcome?next=/assessment';
const CHAT_HREF = '/chat';
const FREE_CHAT_LIMIT = 3;
const STORAGE_KEY = 'magicly_landing_chat_used';

export default function StudentJourneyDemo() {
  const router = useRouter();
  const { t } = useLanguage();
  const isRtl = t.dir === 'rtl';

  const [activeStep, setActiveStep] = useState<StepId>('chat');
  const [input, setInput] = useState('');
  const [usedCount, setUsedCount] = useState(0);
  const [showGate, setShowGate] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [userName, setUserName] = useState<string | null>(null);

  const steps: { id: StepId; num: number; title: string; hint: string }[] = isRtl
    ? [
        { id: 'upload', num: 1, title: 'ارفع ملفاتك', hint: 'PDF أو صور أو ملاحظات' },
        { id: 'chat', num: 2, title: 'اسأل الذكاء الاصطناعي', hint: 'جرّب 3 رسائل مجانية' },
        { id: 'plan', num: 3, title: 'خطة مذاكرة', hint: 'مقسّمة حسب وقتك' },
        { id: 'exam', num: 4, title: 'اختبار سريع', hint: 'تقييم فوري لمستواك' },
      ]
    : [
        { id: 'upload', num: 1, title: 'Upload files', hint: 'PDF, images, or notes' },
        { id: 'chat', num: 2, title: 'Ask AI', hint: 'Try 3 free messages' },
        { id: 'plan', num: 3, title: 'Study plan', hint: 'Tailored to your time' },
        { id: 'exam', num: 4, title: 'Quick quiz', hint: 'Instant feedback' },
      ];

  const quickPrompts = isRtl
    ? [
        'لخّصلي قانون أوم في 3 نقط',
        'اعملّي خطة مذاكرة ليلة الامتحان',
        'اسألني سؤال اختياري في الفيزياء',
      ]
    : [
        "Summarize Ohm's law in 3 bullets",
        'Build an exam-night study plan',
        'Ask me a physics MCQ',
      ];

  const [messages, setMessages] = useState<DemoMessage[]>([
    {
      id: 'welcome',
      role: 'ai',
      text: isRtl
        ? `أهلاً بيك في ماجيكلي! دي تجربة سريعة: عندك ${FREE_CHAT_LIMIT} محاولات مجانية قبل التسجيل — ابعتلي أي سؤال أو اختار من الاقتراحات تحت.`
        : `Welcome to Magicly! Quick trial: you have ${FREE_CHAT_LIMIT} free messages before signing up — ask anything or pick a prompt below.`,
      meta: isRtl
        ? `Magicly AI · تجربة مجانية (${FREE_CHAT_LIMIT} محاولات)`
        : `Magicly AI · Free trial (${FREE_CHAT_LIMIT} tries)`,
    },
  ]);

  // Detect logged-in student (greet by name & route to /chat)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase.auth.getUser();
        const user = data.user;
        if (cancelled || !user || user.is_anonymous) return;
        const metaName =
          typeof user.user_metadata?.full_name === 'string'
            ? user.user_metadata.full_name.trim()
            : '';
        const displayName = metaName || user.email?.split('@')[0] || (isRtl ? 'صاحبي' : 'friend');
        setUserName(displayName);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === 'welcome'
              ? {
                  ...m,
                  text: isRtl
                    ? `أهلاً بيك تاني يا ${displayName}! إنت مسجّل بالفعل — تقدر تدخل الشات الكامل مباشرة عشان أكمل معاك من جوه ملفاتك ومحادثاتك.`
                    : `Welcome back, ${displayName}! You're already signed in — jump straight into full chat with your files and history.`,
                  meta: isRtl ? 'Magicly AI · حساب مفعّل' : 'Magicly AI · Signed in',
                }
              : m,
          ),
        );
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [isRtl]);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(STORAGE_KEY) || '0');
      if (Number.isFinite(saved) && saved > 0) {
        const clamped = Math.min(saved, FREE_CHAT_LIMIT);
        setUsedCount(clamped);
        if (clamped >= FREE_CHAT_LIMIT) setShowGate(true);
      }
    } catch {}
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/demo/chat', { method: 'GET' });
        const data = await res.json().catch(() => null);
        if (cancelled || !res.ok || typeof data?.used !== 'number') return;
        const clamped = Math.min(Math.max(0, data.used), FREE_CHAT_LIMIT);
        setUsedCount(clamped);
        try {
          window.localStorage.setItem(STORAGE_KEY, String(clamped));
        } catch {}
        if (clamped >= FREE_CHAT_LIMIT) setShowGate(true);
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const isLoggedIn = Boolean(userName);
  const remaining = Math.max(0, FREE_CHAT_LIMIT - usedCount);
  const exhausted = !isLoggedIn && remaining === 0;

  const goToNext = (where: string) => {
    trackEvent('landing_cta', { where });
    router.push(isLoggedIn ? CHAT_HREF : SIGNUP_HREF);
  };

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || isTyping) return;

    if (isLoggedIn) {
      goToNext('journey_demo_signed_in_chat');
      return;
    }

    if (exhausted) {
      setShowGate(true);
      trackEvent('landing_cta', { where: 'journey_demo_gate' });
      return;
    }

    setInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text }]);
    setIsTyping(true);

    try {
      const res = await fetch('/api/demo/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text }),
      });
      const data = await res.json().catch(() => null);
      setIsTyping(false);

      if (res.status === 429) {
        setUsedCount(FREE_CHAT_LIMIT);
        try {
          window.localStorage.setItem(STORAGE_KEY, String(FREE_CHAT_LIMIT));
        } catch {}
        setShowGate(true);
        return;
      }

      if (res.ok && typeof data?.answer === 'string') {
        const nextUsed = typeof data.used === 'number' ? data.used : usedCount + 1;
        setUsedCount(Math.min(nextUsed, FREE_CHAT_LIMIT));
        try {
          window.localStorage.setItem(STORAGE_KEY, String(nextUsed));
        } catch {}
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'ai',
            text: data.answer,
            meta: isRtl ? 'Magicly AI · استجابة تجريبية' : 'Magicly AI · Demo reply',
          },
        ]);
        if (nextUsed >= FREE_CHAT_LIMIT) setShowGate(true);
        return;
      }
    } catch {}

    setIsTyping(false);
    setMessages((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}`,
        role: 'ai',
        text: isRtl
          ? 'حصلت مشكلة مؤقتة — جرّب تاني أو سجّل حسابك مجاناً.'
          : 'Temporary issue — try again or sign up for free.',
      },
    ]);
  };

  return (
    <section id="demo" dir={t.dir} className={styles.section}>
      <div className={styles.header}>
        <span className={styles.eyebrow}>
          {isRtl ? '✨ تجربة تفاعلية مجانية' : '✨ Free interactive demo'}
        </span>
        <h2 className={styles.title}>
          {isRtl ? (
            <>
              جرّب <span className={styles.highlight}>رحلة الطالب</span> قبل ما تسجّل
            </>
          ) : (
            <>
              Try the <span className={styles.highlight}>student journey</span> before signing up
            </>
          )}
        </h2>
        <p className={styles.subtitle}>
          {isRtl
            ? 'استكشف خطوات المذاكرة جوه ماجيكلي وابعت رسالة تجريبية للمساعد الذكي مباشرة من هنا.'
            : 'Explore the study flow inside Magicly and send a demo message to the AI assistant right here.'}
        </p>
      </div>

      {/* شريط خطوات رحلة الطالب */}
      <div
        className={styles.stepsBar}
        role="tablist"
        aria-label={isRtl ? 'خطوات رحلة الطالب' : 'Student journey steps'}
      >
        {steps.map((step) => {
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
              {activeStep === 'upload' &&
                (isRtl ? 'الخطوة 1: استيراد ملفاتك الدراسية' : 'Step 1: Import your study files')}
              {activeStep === 'chat' &&
                (isRtl ? 'الخطوة 2: المساعد الذكي (تجربة حيّة)' : 'Step 2: AI Assistant (Live Demo)')}
              {activeStep === 'plan' &&
                (isRtl ? 'الخطوة 3: خطة مذاكرة ذكية' : 'Step 3: Smart study plan')}
              {activeStep === 'exam' &&
                (isRtl ? 'الخطوة 4: اختبارات وتقييم فوري' : 'Step 4: Instant quizzes & feedback')}
            </span>
          </div>
          <span className={styles.quotaBadge}>
            {isLoggedIn
              ? isRtl
                ? `مرحباً ${userName}`
                : `Hi ${userName}`
              : exhausted
                ? isRtl
                  ? 'انتهت المحاولات المجانية'
                  : 'Free tries used'
                : isRtl
                  ? `متبقي ${remaining} من ${FREE_CHAT_LIMIT} محاولات`
                  : `${remaining} of ${FREE_CHAT_LIMIT} free tries left`}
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
                  <div className={styles.typing} aria-label={isRtl ? 'جاري الكتابة' : 'Typing'}>
                    <span className={styles.typingDot} />
                    <span className={styles.typingDot} />
                    <span className={styles.typingDot} />
                  </div>
                )}
              </div>

              {!exhausted && !isLoggedIn && (
                <div className={styles.quickPrompts}>
                  {quickPrompts.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className={styles.promptChip}
                      onClick={() => void handleSend(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}

              {(showGate || isLoggedIn) && (
                <div className={styles.gate}>
                  <div className={styles.gateText}>
                    <span className={styles.gateTitle}>
                      {isLoggedIn
                        ? isRtl
                          ? `كمّل مذاكرتك في الشات الكامل يا ${userName} 🚀`
                          : `Continue studying in full chat, ${userName} 🚀`
                        : isRtl
                          ? `استخدمت محاولاتك المجانية (${FREE_CHAT_LIMIT}/${FREE_CHAT_LIMIT}) 🚀`
                          : `You used your free tries (${FREE_CHAT_LIMIT}/${FREE_CHAT_LIMIT}) 🚀`}
                    </span>
                    <span className={styles.gateDesc}>
                      {isLoggedIn
                        ? isRtl
                          ? 'ملفاتك ومحادثاتك السابقة محفوظة وجاهزة.'
                          : 'Your files and previous conversations are saved and ready.'
                        : isRtl
                          ? 'سجّل حسابك في ثواني عشان تبعت رسائل أكتر، ترفع ملفاتك، وتبني خطة مذاكرتك.'
                          : 'Sign up in seconds to send more messages, upload files, and build your study plan.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.ctaBtn}
                    onClick={() => goToNext(isLoggedIn ? 'journey_demo_to_chat' : 'journey_demo_signup')}
                  >
                    {isLoggedIn
                      ? isRtl
                        ? 'افتح الشات الكامل'
                        : 'Open full chat'
                      : isRtl
                        ? 'سجّل وكمّل مجاناً'
                        : 'Sign up & continue'}
                  </button>
                </div>
              )}

              {!isLoggedIn && (
                <form
                  className={styles.composer}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (exhausted) {
                      goToNext('journey_demo_second_send');
                      return;
                    }
                    void handleSend();
                  }}
                >
                  <input
                    type="text"
                    className={styles.input}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      exhausted
                        ? isRtl
                          ? 'سجّل مجاناً عشان تكمل المحادثة...'
                          : 'Sign up for free to continue...'
                        : isRtl
                          ? 'اكتب سؤالك هنا (مثلاً: لخّصلي الفصل الأول)...'
                          : 'Ask a question (e.g. summarize chapter 1)...'
                    }
                    aria-label={isRtl ? 'اكتب سؤالك للتجربة' : 'Type your demo question'}
                  />
                  <button type="submit" className={styles.sendBtn}>
                    {exhausted
                      ? isRtl
                        ? 'سجّل للمتابعة'
                        : 'Sign up'
                      : isRtl
                        ? 'إرسال'
                        : 'Send'}
                  </button>
                </form>
              )}
            </>
          )}

          {activeStep === 'upload' && (
            <div className={styles.previewBox}>
              <div>
                <h3 className={styles.previewTitle}>
                  {isRtl ? 'ارفع أي مذكرة أو محاضرة في ثانية' : 'Upload any note or lecture in a second'}
                </h3>
                <p className={styles.previewDesc}>
                  {isRtl
                    ? 'ماجيكلي بيقرأ ملفات PDF والصور والملاحظات، ويحوّلها لملخصات مركّزة وأسئلة تقدر تذاكر منها على طول.'
                    : 'Magicly reads PDFs, images, and notes, turning them into focused summaries and practice questions.'}
                </p>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? '📄 تلخيص ذكي' : '📄 Smart summary'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'استخراج أهم النقط والقوانين من كل صفحة.' : 'Extract key points and formulas from every page.'}
                  </span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? '🔍 شرح أي صفحة' : '🔍 Explain any page'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'اضغط على أي جزء صعب يتشرحلك ببساطة.' : 'Click any tough section for a simple explanation.'}
                  </span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? '🗂️ مكتبة منظمة' : '🗂️ Organized library'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'كل ملفاتك وموادك في مكان واحد سهل الوصول.' : 'All your files and subjects in one easy place.'}
                  </span>
                </div>
              </div>
              <div className={styles.previewFooter}>
                <span className={styles.previewNote}>
                  {isRtl ? 'لرفع ملفاتك الحقيقية، سجّل حسابك مجاناً.' : 'Sign up for free to upload your real files.'}
                </span>
                <button
                  type="button"
                  className={styles.ctaBtn}
                  onClick={() => goToNext('journey_demo_upload')}
                >
                  {isRtl ? 'ارفع ملفك الأول' : 'Upload your first file'}
                </button>
              </div>
            </div>
          )}

          {activeStep === 'plan' && (
            <div className={styles.previewBox}>
              <div>
                <h3 className={styles.previewTitle}>
                  {isRtl ? 'خطة مذاكرة متفصّلة على وقتك وهدفك' : 'A study plan built around your time and goal'}
                </h3>
                <p className={styles.previewDesc}>
                  {isRtl
                    ? 'بدل التشتت، قولي معاد امتحانك وموادك وماجيكلي بيقسملك المذاكرة لأيام ومهام واضحة.'
                    : 'Share your exam date and subjects, and Magicly breaks everything into clear daily tasks.'}
                </p>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? 'اليوم 1' : 'Day 1'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'مراجعة الفصل الأول + 10 أسئلة تطبيق.' : 'Review chapter 1 + 10 practice questions.'}
                  </span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? 'اليوم 2' : 'Day 2'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'تلخيص القوانين + حل امتحان سابق.' : 'Formula recap + solve a past exam.'}
                  </span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? 'اليوم 3' : 'Day 3'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'اختبار شامل + التركيز على نقط الضعف.' : 'Full mock exam + focus on weak spots.'}
                  </span>
                </div>
              </div>
              <div className={styles.previewFooter}>
                <span className={styles.previewNote}>
                  {isRtl ? 'ابني خطتك المخصصة في أقل من دقيقة.' : 'Build your custom plan in under a minute.'}
                </span>
                <button
                  type="button"
                  className={styles.ctaBtn}
                  onClick={() => goToNext('journey_demo_plan')}
                >
                  {isRtl ? 'ابدأ خطتك الآن' : 'Start your plan'}
                </button>
              </div>
            </div>
          )}

          {activeStep === 'exam' && (
            <div className={styles.previewBox}>
              <div>
                <h3 className={styles.previewTitle}>
                  {isRtl ? 'اختبر نفسك واعرف نقط ضعفك قبل الامتحان' : 'Test yourself and spot weak areas before the exam'}
                </h3>
                <p className={styles.previewDesc}>
                  {isRtl
                    ? 'توليد أسئلة اختيارية ومقالية من نفس منهجك مع تصحيح فوري وشرح سبب كل إجابة.'
                    : 'Generate MCQs and short answers from your syllabus with instant grading and explanations.'}
                </p>
              </div>
              <div className={styles.previewGrid}>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? '⏱️ محاكاة الامتحان' : '⏱️ Exam mode'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'مؤقت زمني عشان تتعود على ضغط الوقت.' : 'Built-in timer so you practice under pressure.'}
                  </span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? '✅ تصحيح فوري' : '✅ Instant grading'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'شرح واضح ليه الإجابة صح أو غلط.' : 'Clear feedback on why each answer is right or wrong.'}
                  </span>
                </div>
                <div className={styles.previewItem}>
                  <span className={styles.previewItemTitle}>{isRtl ? '📊 متابعة التقدم' : '📊 Progress tracking'}</span>
                  <span className={styles.previewItemText}>
                    {isRtl ? 'تعرف إنت اتحسنت قد إيه في كل مادة.' : 'See how much you improved across every subject.'}
                  </span>
                </div>
              </div>
              <div className={styles.previewFooter}>
                <span className={styles.previewNote}>
                  {isRtl ? 'ابدأ أول اختبار تجريبي مجاناً بعد التسجيل.' : 'Start your first mock exam after signing up.'}
                </span>
                <button
                  type="button"
                  className={styles.ctaBtn}
                  onClick={() => goToNext('journey_demo_exam')}
                >
                  {isRtl ? 'ابدأ اختبارك المجاني' : 'Start free quiz'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
