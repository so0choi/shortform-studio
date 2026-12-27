import { NextRequest, NextResponse } from 'next/server';
import { callTool, isLocalHost } from '@/lib/toolCall';
import { decodeBody } from '@/lib/bodyText';

// 편집 도구를 손으로 불러 볼 때 쓰는 주소 (이 컴퓨터 안에서만). 에이전트는 이제 /api/mcp 로 부른다.
export async function POST(request: NextRequest) {
  if (!isLocalHost(request.headers.get('host'))) return NextResponse.json({ ok: false, message: '이 Mac 에서만 쓸 수 있어요', files: [] }, { status: 403 });
  // request.json() 은 무조건 UTF-8 로 읽어서, 윈도우 curl 이 CP949 로 바꿔 보낸 한글이 깨진다 → 직접 읽는다
  const decoded = decodeBody(new Uint8Array(await request.arrayBuffer().catch(() => new ArrayBuffer(0))));
  if (decoded.encoding !== 'utf-8') console.warn(`편집 도구 요청이 UTF-8 이 아니어서 ${decoded.encoding} 로 읽었어요`);
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(decoded.text);
    if (parsed && typeof parsed === 'object') body = parsed;
  } catch {}
  return NextResponse.json(await callTool(body));
}
