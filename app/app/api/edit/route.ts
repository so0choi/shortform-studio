import { NextRequest, NextResponse } from 'next/server';
import { resolveServable } from '@/lib/paths';
import { startJob } from '@/lib/jobs';
import { doApplyEdit, doCutEdit, doCutRanges, doEditSilence, editState, fileFromPath, type CutAction, type EditInput } from '@/lib/engine';

async function target(p: string) {
  const real = await resolveServable(p);
  const file = real ? await fileFromPath(real) : null;
  return file && file.kind === 'video' ? file : null;
}

// 세부 수정 창: 현재 자막·문구·글꼴·디자인을 알려 준다
export async function GET(request: NextRequest) {
  const file = await target(request.nextUrl.searchParams.get('p') || '');
  if (!file) return NextResponse.json({ error: '영상을 찾지 못했어요' }, { status: 404 });
  return NextResponse.json(await editState(file));
}

// 고친 내용으로 다시 만들기를 시작한다 (진행은 /api/job 으로 묻는다)
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const file = await target(String(body.path || ''));
  if (!file) return NextResponse.json({ error: '영상을 찾지 못했어요' }, { status: 404 });
  if (body.action === 'silence') {
    const job = startJob((progress) => doEditSilence(file, { progress }));
    return NextResponse.json({ jobId: job.id });
  }
  const input: EditInput = {
    subs: Array.isArray(body.subs) ? body.subs : undefined,
    title: typeof body.title === 'string' ? body.title : undefined,
    notice: typeof body.notice === 'string' ? body.notice : undefined,
    font: typeof body.font === 'string' ? body.font : undefined,
    design: typeof body.design === 'string' ? body.design : undefined,
    subY: body.subY === null ? null : typeof body.subY === 'number' ? body.subY : undefined,
    subScale: body.subScale === null ? null : typeof body.subScale === 'number' ? body.subScale : undefined,
    subColor: body.subColor === null ? null : typeof body.subColor === 'string' ? body.subColor : undefined,
    accentColor: body.accentColor === null ? null : typeof body.accentColor === 'string' ? body.accentColor : undefined,
    edgeColor: body.edgeColor === null ? null : typeof body.edgeColor === 'string' ? body.edgeColor : undefined,
    fx: body.fx && typeof body.fx === 'object' ? body.fx : undefined,
  };
  // 고른 구간(말 없는 구간) 잘라 내기
  if (body.action === 'ranges') {
    const ranges = Array.isArray(body.ranges) ? body.ranges : [];
    const job = startJob((progress) => doCutRanges(file, ranges, input, { progress }));
    return NextResponse.json({ jobId: job.id });
  }
  // 컷 바꾸기·빼기·옮기기
  if (body.action === 'cut') {
    const index = Number(body.index);
    if (!Number.isInteger(index) || index < 0) return NextResponse.json({ error: '컷 번호가 없어요' }, { status: 400 });
    let action: CutAction;
    if (body.op === 'replace') {
      const real = await resolveServable(String(body.media || ''));
      const media = real ? await fileFromPath(real) : null;
      if (!media) return NextResponse.json({ error: '바꿀 파일을 찾지 못했어요' }, { status: 404 });
      action = { op: 'replace', index, media };
    } else if (body.op === 'move') action = { op: 'move', index, to: Number(body.to) || 0 };
    else action = { op: 'remove', index };
    const job = startJob((progress) => doCutEdit(file, action, input, { progress }));
    return NextResponse.json({ jobId: job.id });
  }
  const job = startJob((progress) => doApplyEdit(file, input, { progress }));
  return NextResponse.json({ jobId: job.id });
}
