import { NextRequest, NextResponse } from 'next/server';
import { runTool } from '@/lib/tools';
import { agentProgress } from '@/lib/agentBrain';
import { slashPaths } from '@/lib/platform';
import { decodeBody } from '@/lib/bodyText';

// 에이전트가 부르는 편집 도구 (이 Mac 안에서만 쓰는 주소)
export async function POST(request: NextRequest) {
  const host = request.headers.get('host') || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return NextResponse.json({ ok: false, message: '이 Mac 에서만 쓸 수 있어요', files: [] }, { status: 403 });
  // request.json() 은 무조건 UTF-8 로 읽어서, 윈도우 curl 이 CP949 로 바꿔 보낸 한글이 깨진다 → 직접 읽는다
  const decoded = decodeBody(new Uint8Array(await request.arrayBuffer().catch(() => new ArrayBuffer(0))));
  if (decoded.encoding !== 'utf-8') console.warn(`편집 도구 요청이 UTF-8 이 아니어서 ${decoded.encoding} 로 읽었어요`);
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(decoded.text);
    if (parsed && typeof parsed === 'object') body = parsed;
  } catch {}
  try {
    // 윈도우 경로의 역슬래시는 AI 가 다음 명령(JSON)에 옮겨 적다가 깨지므로 슬래시로 바꿔서 돌려준다
    const fix = (v: unknown): unknown => (typeof v === 'string' ? slashPaths(v) : Array.isArray(v) ? v.map(fix) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)])) : v);
    return NextResponse.json(fix(await runTool(body, agentProgress)));
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : String(error), files: [] });
  }
}
