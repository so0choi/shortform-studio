import { NextResponse } from 'next/server';
import { loadProject, updateProject } from '@/lib/project';
import { cancelAgent } from '@/lib/agentBrain';

// 단계별 제작이 지금 몇 단계인지 (채팅 화면 위의 단계 표시줄이 묻는다)
export async function GET() {
  const project = await loadProject();
  return NextResponse.json({
    stage: typeof project?.stage === 'number' ? project.stage : null,
    topic: typeof project?.topic === 'string' ? project.topic : '',
  });
}

// 새 채팅을 시작하면 진행 중이던 제작 기억을 지운다. ?stop=1 이면 돌고 있던 작업도 멈춘다.
export async function DELETE(request: Request) {
  if (new URL(request.url).searchParams.get('stop') === '1') await cancelAgent();
  await updateProject(null);
  return NextResponse.json({ ok: true });
}
