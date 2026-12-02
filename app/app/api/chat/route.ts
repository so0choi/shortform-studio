import { NextRequest, NextResponse } from 'next/server';
import { handleChat, type ChatMessage } from '@/lib/agent';
import { startJob } from '@/lib/jobs';

// 채팅 한 마디를 받아 작업을 시작한다.
// 금방 끝나면 답을 바로 돌려주고, 오래 걸리면 jobId 를 돌려줘서 /api/job 으로 진행을 묻게 한다.
export async function POST(request: NextRequest) {
  let messages: ChatMessage[];
  try {
    const body = await request.json();
    messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m: ChatMessage) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m: ChatMessage) => ({
        role: m.role,
        content: typeof m.content === 'string' ? m.content : '',
        files: Array.isArray(m.files) ? m.files.filter((f) => f && typeof f.path === 'string') : undefined,
      }));
  } catch {
    return NextResponse.json({ done: true, reply: { content: '메시지를 읽지 못했어요. 다시 보내 주시겠어요? 🙏' } });
  }

  const job = startJob((progress) => handleChat(messages, { progress }));

  // 금방 끝나는 일은 기다렸다가 바로 답한다
  const deadline = Date.now() + 800;
  while (job.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  if (job.status === 'done') return NextResponse.json({ done: true, reply: job.reply });
  return NextResponse.json({ done: false, jobId: job.id, text: job.text, percent: job.percent });
}
