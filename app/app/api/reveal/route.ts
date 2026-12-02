import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { resolveServable } from '@/lib/paths';
import { revealCommand } from '@/lib/platform';

// Finder 에서 파일 위치를 열어 준다 (이 Mac 에서만 쓰는 앱이라 가능한 기능)
export async function POST(request: NextRequest) {
  const { path: target } = await request.json().catch(() => ({ path: '' }));
  const file = await resolveServable(String(target || ''));
  if (!file) return NextResponse.json({ ok: false }, { status: 404 });
  const { cmd, args } = revealCommand(file);
  execFile(cmd, args, () => null);
  return NextResponse.json({ ok: true });
}
