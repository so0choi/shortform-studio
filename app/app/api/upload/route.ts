import { NextRequest, NextResponse } from 'next/server';
import { createWriteStream } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { UPLOAD_DIR, ensureStudio, safeName, uniquePath } from '@/lib/paths';
import { attach } from '@/lib/engine';

// 채팅으로 보낸 파일을 받아 "받은파일" 폴더에 저장한다.
// 큰 영상도 메모리에 올리지 않도록 본문을 그대로 파일로 흘려보낸다.
//   POST /api/upload?name=<파일명>   (본문 = 파일 내용)
export async function POST(request: NextRequest) {
  const rawName = request.nextUrl.searchParams.get('name') || 'file';
  if (!request.body) return NextResponse.json({ error: '파일 내용이 비어 있어요' }, { status: 400 });

  await ensureStudio();
  const name = safeName(rawName);
  const ext = path.extname(name);
  const target = await uniquePath(UPLOAD_DIR, path.basename(name, ext), ext.toLowerCase());

  try {
    // Web 스트림 → Node 스트림으로 바꿔 그대로 디스크에 쓴다
    const source = Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(source, createWriteStream(target));
  } catch (error) {
    await fs.rm(target, { force: true });
    console.error('업로드 실패:', error);
    return NextResponse.json({ error: '파일을 저장하지 못했어요' }, { status: 500 });
  }

  const file = await attach(target);
  if (!file || file.size === 0) {
    await fs.rm(target, { force: true });
    return NextResponse.json({ error: '빈 파일이에요' }, { status: 400 });
  }
  return NextResponse.json({ file });
}
