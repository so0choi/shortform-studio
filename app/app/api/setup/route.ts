import { NextRequest, NextResponse } from 'next/server';
import { checkSetup, saveAgentModel, saveKey, MODELS } from '@/lib/status';
import { connectHiggsfield, currentTask, installClaude, loginClaude } from '@/lib/connect';

// 설정 창: 준비 상태 확인 (task=1 이면 버튼으로 띄운 작업의 진행 상황만 빠르게)
export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get('task') === '1') return NextResponse.json({ task: currentTask() });
  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  return NextResponse.json({ ...(await checkSetup(fresh)), models: MODELS });
}

// 설정 창: 나레이션 키 저장 · AI 모델 고르기 · Claude 설치/로그인 · 힉스필드 연결
export async function POST(request: NextRequest) {
  const host = request.headers.get('host') || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return NextResponse.json({ ok: false }, { status: 403 });
  // 다른 웹사이트가 몰래 이 버튼들을 누르지 못하게, 이 프로그램 화면에서 온 요청만 받는다
  const origin = request.headers.get('origin');
  if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return NextResponse.json({ ok: false }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (body?.action === 'key' && (body.kind === 'fish' || body.kind === 'typecast') && typeof body.value === 'string') {
    await saveKey(body.kind, body.value);
    return NextResponse.json({ ok: true });
  }
  if (body?.action === 'model' && typeof body.model === 'string') return NextResponse.json({ ok: await saveAgentModel(body.model) });
  if (body?.action === 'install-claude') return NextResponse.json({ ok: true, task: installClaude() });
  if (body?.action === 'login-claude') {
    const task = loginClaude();
    return NextResponse.json({ ok: Boolean(task), task });
  }
  if (body?.action === 'connect-higgsfield') {
    const task = connectHiggsfield();
    return NextResponse.json({ ok: Boolean(task), task });
  }
  return NextResponse.json({ ok: false }, { status: 400 });
}
