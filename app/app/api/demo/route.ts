import { NextRequest, NextResponse } from 'next/server';
import { saveDemoPack } from '@/lib/demo';

// 지금 대화에서 만든 결과물을 "빠른 시연" 자료로 저장한다 (이 Mac 안에서만)
export async function POST(request: NextRequest) {
  const host = request.headers.get('host') || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return NextResponse.json({ ok: false, message: '이 Mac 에서만 쓸 수 있어요' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.clips) || typeof body.narration !== 'string') return NextResponse.json({ ok: false, message: '자료가 부족해요' }, { status: 400 });
  return NextResponse.json(await saveDemoPack(body));
}
