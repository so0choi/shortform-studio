import { NextRequest } from 'next/server';
import { createReadStream } from 'fs';
import { tool, toolEnv } from '@/lib/platform';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { Readable } from 'stream';
import { execFile } from 'child_process';
import { resolveServable, kindOf, THUMB_DIR, exists } from '@/lib/paths';

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic',
  '.srt': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json',
};

const notFound = () => new Response('파일을 찾을 수 없어요', { status: 404 });

// 영상의 한 장면을 미리보기 이미지로 (한 번 만들면 캐시)
async function thumbnail(file: string, mtimeMs: number, at = 0.5): Promise<string | null> {
  const key = crypto.createHash('sha1').update(`${file}:${mtimeMs}${at === 0.5 ? '' : `:${at.toFixed(2)}`}`).digest('hex');
  const out = path.join(THUMB_DIR, `${key}.jpg`);
  if (await exists(out)) return out;
  await fs.mkdir(THUMB_DIR, { recursive: true });
  const ok = await new Promise<boolean>((resolve) => {
    execFile(
      tool('ffmpeg'),
      ['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', out],
      { timeout: 30000, env: toolEnv() },
      (error) => resolve(!error)
    );
  });
  return ok && (await exists(out)) ? out : null;
}

// 채팅 말풍선에서 영상을 재생하거나 내려받을 때 쓰는 주소
//   /api/file?p=<경로>            재생용 (구간 요청 지원)
//   /api/file?p=<경로>&download=1 내려받기
//   /api/file?p=<경로>&thumb=1    미리보기 이미지
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const file = await resolveServable(params.get('p') || '');
  if (!file) return notFound();
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return notFound();

  if (params.get('thumb')) {
    if (kindOf(file) !== 'video') return notFound();
    const at = Number(params.get('t'));
    const thumb = await thumbnail(file, stat.mtimeMs, Number.isFinite(at) && at > 0 ? at : 0.5);
    if (!thumb) return notFound();
    const data = await fs.readFile(thumb);
    return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } });
  }

  const name = path.basename(file).normalize('NFC');
  const headers: Record<string, string> = {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-cache',
  };
  if (params.get('download')) {
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }

  // 영상 재생은 "여기부터 여기까지" 요청(Range)으로 온다
  const range = request.headers.get('range')?.match(/bytes=(\d*)-(\d*)/);
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else {
      start = Math.max(0, stat.size - Number(range[2]));
    }
    if (start > end || start >= stat.size) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['Content-Length'] = String(end - start + 1);

  const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(stream, { status, headers });
}
