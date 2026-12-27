import { NextRequest, NextResponse } from 'next/server';
import { callResult, progressNote, readMcp } from '@/lib/mcp';
import { callTool, isLocalHost } from '@/lib/toolCall';

// 에이전트(Claude Code)가 편집 도구를 부르는 MCP 주소 (이 컴퓨터 안에서만 쓴다)
export async function POST(request: NextRequest) {
  // 다른 웹사이트가 브라우저를 통해 몰래 부르지 못하게: 이 컴퓨터 주소 + 브라우저 출처(Origin) 없음 + JSON 만 받는다
  const json = (request.headers.get('content-type') || '').includes('application/json');
  if (!isLocalHost(request.headers.get('host')) || request.headers.has('origin') || !json) {
    return NextResponse.json({ message: '이 컴퓨터에서만 쓸 수 있어요' }, { status: 403 });
  }
  const reply = readMcp(await request.json().catch(() => null));
  if (reply.kind === 'none') return new NextResponse(null, { status: 202 });
  if (reply.kind === 'json') return NextResponse.json(reply.body);

  // 편집은 몇 분씩 걸린다. 답이 올 때까지 조용하면 연결이 끊기므로, 바로 연결을 열고 일하는 동안 신호를 보낸다.
  const { id, args, progressToken } = reply;
  const encoder = new TextEncoder();
  let beat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // 받는 쪽이 이미 끊었다 (새 채팅으로 넘어감)
        }
      };
      const event = (data: unknown) => send(`event: message\ndata: ${JSON.stringify(data)}\n\n`);
      let ticks = 0;
      send(': 시작\n\n');
      beat = setInterval(() => {
        if (progressToken === undefined) send(': 작업 중\n\n');
        else event(progressNote(progressToken, ++ticks));
      }, 10_000);
      const result = await callTool(args);
      clearInterval(beat);
      event(callResult(id, result));
      try {
        controller.close();
      } catch {
        // 이미 닫힘
      }
    },
    cancel() {
      clearInterval(beat);
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform' } });
}
