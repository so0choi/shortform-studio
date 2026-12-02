import { NextRequest, NextResponse } from 'next/server';
import { getJob } from '@/lib/jobs';

// 진행 중인 작업의 상태를 알려 준다 (브라우저가 1초마다 묻는다)
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') || '';
  const job = getJob(id);
  if (!job) return NextResponse.json({ missing: true });
  if (job.status === 'done') return NextResponse.json({ done: true, reply: job.reply });
  return NextResponse.json({
    done: false,
    text: job.text,
    percent: job.percent,
    elapsed: Math.round((Date.now() - job.startedAt) / 1000),
  });
}
