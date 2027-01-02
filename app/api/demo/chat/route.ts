import { NextResponse, type NextRequest } from 'next/server';

const DEMO_CHAT_LIMIT = 3;
const COOKIE_NAME = 'magicly_demo_chat_used';
const WINDOW_MS = 24 * 60 * 60 * 1000; // 24h

// In-memory IP tracker (best-effort alongside HttpOnly cookie)
const ipCounts = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]?.trim() || 'unknown';
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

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

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const now = Date.now();
  const ipEntry = ipCounts.get(ip);
  const ipUsed = ipEntry && ipEntry.resetAt > now ? ipEntry.count : 0;
  const cookieVal = Number(req.cookies.get(COOKIE_NAME)?.value || '0');
  const cookieUsed = Number.isFinite(cookieVal) && cookieVal > 0 ? Math.floor(cookieVal) : 0;
  const used = Math.min(DEMO_CHAT_LIMIT, Math.max(ipUsed, cookieUsed));
  return NextResponse.json({
    used,
    limit: DEMO_CHAT_LIMIT,
    remaining: Math.max(0, DEMO_CHAT_LIMIT - used),
  });
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const now = Date.now();

  let ipEntry = ipCounts.get(ip);
  if (!ipEntry || ipEntry.resetAt <= now) {
    ipEntry = { count: 0, resetAt: now + WINDOW_MS };
    ipCounts.set(ip, ipEntry);
  }

  const cookieVal = Number(req.cookies.get(COOKIE_NAME)?.value || '0');
  const cookieUsed = Number.isFinite(cookieVal) && cookieVal > 0 ? Math.floor(cookieVal) : 0;
  const used = Math.max(ipEntry.count, cookieUsed);

  if (used >= DEMO_CHAT_LIMIT) {
    return NextResponse.json(
      {
        error: 'limit_reached',
        used,
        limit: DEMO_CHAT_LIMIT,
        remaining: 0,
      },
      { status: 429 },
    );
  }

  let prompt = '';
  try {
    const body = (await req.json()) as { prompt?: unknown };
    prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 500) : '';
  } catch {
    prompt = '';
  }

  if (!prompt) {
    return NextResponse.json({ error: 'empty_prompt' }, { status: 400 });
  }

  const nextUsed = used + 1;
  ipEntry.count = nextUsed;
  const remaining = Math.max(0, DEMO_CHAT_LIMIT - nextUsed);

  const res = NextResponse.json({
    answer: buildDemoReply(prompt),
    used: nextUsed,
    limit: DEMO_CHAT_LIMIT,
    remaining,
  });

  res.cookies.set(COOKIE_NAME, String(nextUsed), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24,
  });

  return res;
}
