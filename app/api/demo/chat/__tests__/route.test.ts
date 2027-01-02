import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '../route';

function makeReq(method: 'GET' | 'POST', ip: string, body?: unknown, cookie?: string) {
  const headers: Record<string, string> = { 'x-forwarded-for': ip };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest('http://localhost/api/demo/chat', {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('/api/demo/chat', () => {
  it('returns 400 for empty prompt', async () => {
    const res = await POST(makeReq('POST', '10.0.0.10', { prompt: '   ' }));
    expect(res.status).toBe(400);
  });

  it('tracks 3 free tries per IP and returns 429 on the 4th try', async () => {
    const ip = '10.0.0.20';

    const g0 = await GET(makeReq('GET', ip));
    expect(await g0.json()).toEqual({ used: 0, limit: 3, remaining: 3 });

    const r1 = await POST(makeReq('POST', ip, { prompt: 'لخّصلي قانون أوم' }));
    expect(r1.status).toBe(200);
    const d1 = await r1.json();
    expect(d1.used).toBe(1);
    expect(d1.remaining).toBe(2);
    expect(typeof d1.answer).toBe('string');

    const r2 = await POST(makeReq('POST', ip, { prompt: 'اعملّي خطة' }));
    expect(r2.status).toBe(200);
    expect((await r2.json()).remaining).toBe(1);

    const r3 = await POST(makeReq('POST', ip, { prompt: 'سؤال فيزياء' }));
    expect(r3.status).toBe(200);
    expect((await r3.json()).remaining).toBe(0);

    const r4 = await POST(makeReq('POST', ip, { prompt: 'محاولة رابعة' }));
    expect(r4.status).toBe(429);
    expect((await r4.json()).error).toBe('limit_reached');
  });

  it('respects HttpOnly cookie count even from a different IP', async () => {
    const r = await POST(
      makeReq('POST', '10.0.0.30', { prompt: 'اختبار' }, 'magicly_demo_chat_used=3'),
    );
    expect(r.status).toBe(429);
  });
});
