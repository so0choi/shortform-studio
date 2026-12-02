import { NextRequest, NextResponse } from 'next/server';
import { requestUpdate, updateInfo } from '@/lib/selfUpdate';

// 새 버전이 있는지 (fresh=1 이면 지금 바로 다시 확인)
export async function GET(request: NextRequest) {
  return NextResponse.json(await updateInfo(request.nextUrl.searchParams.get('fresh') === '1'));
}

// [업데이트] 버튼: 프로그램을 잠깐 끄고 실행기가 새 버전으로 바꿔 다시 켠다
export async function POST(request: NextRequest) {
  // 다른 웹사이트가 몰래 누르지 못하게, 이 프로그램 화면에서 온 요청만 받는다
  const host = request.headers.get('host') || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return NextResponse.json({ ok: false }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return NextResponse.json({ ok: false }, { status: 403 });
  return NextResponse.json(await requestUpdate());
}
