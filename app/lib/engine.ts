// 실행 엔진: 채팅에서 받은 요청을 ffmpeg / whisper / 캡컷 내보내기로 실제 실행한다.
// 모든 동작은 Reply(말 + 다음 선택지 + 첨부 파일)를 돌려준다.

import fs from 'fs/promises';
import path from 'path';
import { execFile, spawn } from 'child_process';
import fsSync from 'fs';
import { tool, toolEnv, hasTool, filterPath, IS_WIN } from './platform';
import { buildDraft, usableReference, parseDraftPath, type DraftClip, type DraftAudio } from './capcutDraft';
import type { Progress } from './jobs';
import { askBrain, brainAvailable } from './brain';
import { syncGuideFiles } from './guideSync';
import {
  HOME, WORK_PATH, STUDIO_PATH, UPLOAD_DIR, OUT_DIR, TMP_DIR, META_DIR, PLAN_DIR, FONTS_DIR, GUIDE_DIR, GUIDE_SOURCE, SUB_FONTS, SUB_DESIGNS, SETTINGS_PATH, type SubFont, type SubDesign,
  CAPCUT_DATA,
  type Attachment, type Reply, type FileKind,
  kindOf, nfc, short, exists, fmtSize, uniquePath, ensureStudio,
} from './paths';

const W = 1080;
const H = 1920;

// 편집 확정 수치 (README 기준)
const ENCODE = [
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart',
];
// 중간 파일용: 빠르게, 화질 손실은 거의 없게
const ENCODE_BASE = [
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart',
];

// 도구는 컴퓨터마다 위치가 달라 platform.ts 에서 찾아 쓴다. 자막·글꼴 경로를 짧게(상대 경로로) 넘기려고 스튜디오 폴더에서 실행한다.
const ENV = toolEnv();
const CWD = STUDIO_PATH;

export interface Ctx {
  progress: Progress;
}

export interface MediaFile {
  name: string;
  path: string;
  dir: string; // 사람이 읽는 위치 이름
  kind: FileKind;
  size: number;
  mtime: number;
  cloudOnly?: boolean;
}

export interface Segment {
  start: number;
  end: number;
  text: string;
  // 이 문장 안의 낱말이 실제로 들리는 시각 (받아쓰기를 낱말 단위로 한 번 더 해서 얻는다). 자막을 소리에 맞춰 나눌 때 쓴다.
  words?: Array<{ start: number; end: number }>;
  // 강조 줄: 더 크고 굵게, 강조색으로, 톡 튀어나오며 나온다. (낱말만 강조할 때는 글자를 *별표*로 감싼다)
  strong?: boolean;
}

const norm = (s: string) => nfc(s).toLowerCase();
const stemOf = (file: { name: string }) => path.parse(file.name).name;
const took = (start: number) => {
  const s = (Date.now() - start) / 1000;
  return s >= 60 ? `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : `${s.toFixed(1)}초`;
};

// ───────────────────────── 프로세스 실행 ─────────────────────────

function run(cmd: string, args: string[], timeout = 1800000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(tool(cmd), args, { timeout, maxBuffer: 64 * 1024 * 1024, env: ENV, cwd: fsSync.existsSync(CWD) ? CWD : undefined }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: `${stdout}${stderr}`.trim() });
    });
  });
}

// ffmpeg 를 돌리면서 진행률(%)을 알려 준다
function runFfmpeg(
  args: string[],
  totalSec: number,
  ctx: Ctx,
  label: string,
  range: [number, number] = [0, 100]
): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    ctx.progress(label, range[0]);
    const child = spawn(tool('ffmpeg'), ['-y', '-v', 'error', '-nostats', '-progress', 'pipe:1', ...args], { env: ENV, cwd: fsSync.existsSync(CWD) ? CWD : undefined });
    let err = '';
    let buffer = '';
    let best = 0; // 진행률이 뒤로 가지 않게 최댓값만 쓴다
    // ffmpeg 는 0.5초마다 진행 상황을 내보낸다. 2분 동안 아무 소식이 없으면 멈춘 것
    // (iCloud 가 비운 파일을 읽으려고 기다리는 경우)이라 끝내고 알려 준다.
    let lastBeat = Date.now();
    let stalled = false;
    const watchdog = setInterval(() => {
      if (Date.now() - lastBeat > 120000) {
        stalled = true;
        child.kill('SIGKILL');
      }
    }, 5000);
    child.stdout.on('data', (chunk: Buffer) => {
      lastBeat = Date.now();
      buffer += chunk.toString();
      const matches = [...buffer.matchAll(/out_time_(?:us|ms)=(\d+)/g)];
      buffer = buffer.slice(-200);
      const last = matches.at(-1);
      if (last && totalSec > 0) {
        best = Math.max(best, Math.min(0.99, Number(last[1]) / 1e6 / totalSec));
        ctx.progress(label, range[0] + (range[1] - range[0]) * best);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString()).slice(-4000);
    });
    child.on('error', (e) => {
      clearInterval(watchdog);
      resolve({ ok: false, out: String(e) });
    });
    child.on('close', (code) => {
      clearInterval(watchdog);
      if (code === 0) ctx.progress(label, range[1]);
      if (stalled) return resolve({ ok: false, out: '2분 동안 진행이 없어서 중단했어요. 파일이 iCloud 에만 있고 이 Mac 에 내려받아지지 않은 것 같아요.' });
      resolve({ ok: code === 0, out: err.trim() });
    });
  });
}

function failure(title: string, out: string): Reply {
  const tail = out.split('\n').filter(Boolean).slice(-6).join('\n');
  return {
    content: `앗, ${title} 😢${tail ? `\n\n\`\`\`\n${tail}\n\`\`\`` : ''}\n\n다른 파일로 해 보거나, 어떤 상황인지 말씀해 주시면 다시 도와드릴게요.`,
    chips: ['폴더 확인해줘', '뭐 할 수 있어?'],
  };
}

// ───────────────────────── iCloud 전용 파일 ─────────────────────────

// iCloud 가 "클라우드 전용"으로 비운 파일인지 (SF_DATALESS). 읽으면 ffmpeg 가 멈춘다.
async function cloudOnlySet(paths: string[]): Promise<Set<string>> {
  const result = new Set<string>();
  if (paths.length === 0) return result;
  const { out } = await run('/usr/bin/stat', ['-f', '%Xf\t%N', ...paths], 15000);
  for (const line of out.split('\n')) {
    const [flags, name] = line.split('\t');
    if (name && (parseInt(flags, 16) & 0x40000000) !== 0) result.add(name);
  }
  return result;
}

function cloudOnlyReply(file: { name: string; path: string }): Reply {
  run('/usr/bin/brctl', ['download', file.path], 10000); // 요청만 해 두고 기다리지 않는다
  return {
    content: `☁️ **${file.name}** 은 지금 iCloud 에만 있고 이 Mac 에는 내용이 없어요.\n\n방금 내려받기를 요청해 뒀어요. Finder 에서 파일 옆 구름 아이콘이 사라지면 다시 말씀해 주세요!\n\n급하시면 그 파일을 이 채팅창에 끌어다 놓아 주셔도 돼요. 채팅으로 받은 파일은 iCloud 영향을 받지 않는 곳에 보관해요.`,
    chips: ['폴더 확인해줘', '다른 파일로 할게'],
  };
}

// ───────────────────────── 파일 찾기 ─────────────────────────

const SOURCES: Array<{ dir: string; label: string }> = [
  { dir: UPLOAD_DIR, label: '받은파일' },
  { dir: OUT_DIR, label: '완성본' },
  { dir: path.join(WORK_PATH, 'clips'), label: 'clips' },
  { dir: path.join(WORK_PATH, '녹음'), label: '녹음' },
  { dir: path.join(WORK_PATH, 'out'), label: 'out' },
  { dir: WORK_PATH, label: '작업 폴더' },
];

export async function listMedia(): Promise<MediaFile[]> {
  await ensureStudio();
  const files: MediaFile[] = [];
  for (const { dir, label } of SOURCES) {
    const items = await fs.readdir(dir).catch(() => [] as string[]);
    for (const raw of items) {
      if (raw.startsWith('.')) continue;
      const kind = kindOf(raw);
      if (kind === 'file') continue;
      const p = path.join(dir, raw);
      const stat = await fs.stat(p).catch(() => null);
      if (!stat?.isFile()) continue;
      files.push({ name: nfc(raw), path: p, dir: label, kind, size: stat.size, mtime: stat.mtimeMs });
    }
  }
  const cloud = await cloudOnlySet(files.map((f) => f.path));
  for (const file of files) file.cloudOnly = cloud.has(file.path);
  return files;
}

async function toMediaFile(p: string): Promise<MediaFile | null> {
  const stat = await fs.stat(p).catch(() => null);
  if (!stat?.isFile()) return null;
  const cloudOnly = (await cloudOnlySet([p])).has(p);
  return { name: nfc(path.basename(p)), path: p, dir: short(path.dirname(p)), kind: kindOf(p), size: stat.size, mtime: stat.mtimeMs, cloudOnly };
}

// 메시지에서 파일을 찾는다 (전체 경로 → 파일명 → 확장자 뺀 이름)
export async function findFiles(message: string, all: MediaFile[]): Promise<MediaFile[]> {
  const found: Array<{ pos: number; file: MediaFile }> = [];
  let text = norm(message);

  const pathRe = /(?:~|\/)[^\s"'`]*\.[A-Za-z0-9]{2,4}/g;
  for (const m of nfc(message).match(pathRe) || []) {
    const p = m.startsWith('~') ? path.join(HOME, m.slice(1)) : m;
    const file = (await toMediaFile(p)) || (await toMediaFile(p.normalize('NFD')));
    if (file) {
      found.push({ pos: text.indexOf(norm(m)), file });
      text = text.replace(norm(m), ' '.repeat(m.length));
    }
  }

  // 같은 이름이 여러 폴더에 있으면 받은파일·완성본(앞쪽 폴더)을 우선한다
  const byLength = [...all].sort((a, b) => b.name.length - a.name.length);
  const seen = new Set<string>(found.map((f) => f.file.path));
  const taken = new Set<string>();
  for (const pass of ['full', 'stem'] as const) {
    for (const file of byLength) {
      const key = norm(pass === 'full' ? file.name : stemOf(file));
      if (key.length < 3 || seen.has(file.path) || taken.has(norm(file.name))) continue;
      const pos = text.indexOf(key);
      if (pos === -1) continue;
      seen.add(file.path);
      taken.add(norm(file.name));
      found.push({ pos, file });
      text = text.slice(0, pos) + ' '.repeat(key.length) + text.slice(pos + key.length);
    }
  }
  return found.sort((a, b) => a.pos - b.pos).map((f) => f.file);
}

export async function fileFromPath(p: string): Promise<MediaFile | null> {
  return toMediaFile(p);
}

// ───────────────────────── 미디어 정보 ─────────────────────────

interface Probe {
  duration: number;
  width: number;
  height: number;
  fps: number;
  vcodec: string;
  acodec: string;
  hasVideo: boolean;
  hasAudio: boolean;
  bitrate: number;
}

async function probe(filePath: string): Promise<Probe | null> {
  const { ok, out } = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath], 60000);
  if (!ok) return null;
  try {
    const data = JSON.parse(out);
    const streams: Array<Record<string, unknown>> = data.streams || [];
    const v = streams.find((s) => s.codec_type === 'video' && (s.disposition as Record<string, number>)?.attached_pic !== 1);
    const a = streams.find((s) => s.codec_type === 'audio');
    let width = Number(v?.width || 0);
    let height = Number(v?.height || 0);
    const side = (v?.side_data_list as Array<Record<string, unknown>> | undefined) || [];
    const rotation = Math.abs(Number(side.find((d) => d.rotation !== undefined)?.rotation || 0));
    if (rotation === 90 || rotation === 270) [width, height] = [height, width];
    const [num, den] = String(v?.avg_frame_rate || '0/1').split('/').map(Number);
    return {
      duration: Number(data.format?.duration || 0),
      width,
      height,
      fps: den ? num / den : 0,
      vcodec: String(v?.codec_name || ''),
      acodec: String(a?.codec_name || ''),
      hasVideo: Boolean(v),
      hasAudio: Boolean(a),
      bitrate: Number(data.format?.bit_rate || 0),
    };
  } catch {
    return null;
  }
}

// 채팅에 붙일 파일 정보
export async function attach(filePath: string): Promise<Attachment | null> {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) return null;
  const kind = kindOf(filePath);
  const base: Attachment = { name: nfc(path.basename(filePath)), path: filePath, kind, size: stat.size };
  if (kind === 'video' || kind === 'audio') {
    const info = await probe(filePath);
    if (info) {
      base.duration = info.duration;
      if (info.hasVideo) {
        base.width = info.width;
        base.height = info.height;
      }
    }
  }
  return base;
}

async function withFiles(reply: Reply, ...paths: string[]): Promise<Reply> {
  const files = (await Promise.all(paths.map(attach))).filter((f): f is Attachment => f !== null);
  return { ...reply, files: [...(reply.files || []), ...files] };
}

export async function doProbe(file: MediaFile): Promise<Reply> {
  const info = await probe(file.path);
  if (!info) return failure(`${file.name} 정보를 읽지 못했어요`, '');
  const rows = [
    `| 파일 | ${file.name} |`,
    `| 위치 | ${file.dir} |`,
    `| 용량 | ${fmtSize(file.size)} |`,
    `| 길이 | ${info.duration.toFixed(2)}초 |`,
  ];
  if (info.hasVideo) {
    const shape = info.width > info.height ? '가로' : info.width < info.height ? '세로' : '정사각';
    rows.push(`| 해상도 | ${info.width}×${info.height} (${shape}) |`);
    rows.push(`| 프레임 | ${info.fps.toFixed(2)}fps |`);
    rows.push(`| 영상 코덱 | ${info.vcodec} |`);
  }
  rows.push(`| 오디오 | ${info.hasAudio ? info.acodec : '없음'} |`);
  if (info.bitrate) rows.push(`| 비트레이트 | ${(info.bitrate / 1e6).toFixed(2)}Mbps |`);
  const chips = info.hasVideo
    ? [`이 영상 편집해줘 ${file.name}`, `자막 넣어줘 ${file.name}`, `캡컷으로 보내줘 ${file.name}`]
    : [`받아쓰기 해줘 ${file.name}`, `무음 제거해줘 ${file.name}`];
  return { content: `확인해 봤어요! 📋\n\n| 항목 | 값 |\n|---|---|\n${rows.join('\n')}`, chips };
}

// ───────────────────────── 폴더 ─────────────────────────

export async function doFolder(message: string): Promise<Reply> {
  await ensureStudio();
  const m = norm(message);
  let target: string | null = null;
  const pathMatch = nfc(message).match(/(?:~|\/)[^\s"'`]+/);
  if (pathMatch) {
    target = pathMatch[0].startsWith('~') ? path.join(HOME, pathMatch[0].slice(1)) : pathMatch[0];
  } else if (/완성본|결과물|만든\s*영상/.test(m)) {
    target = OUT_DIR;
  } else if (/받은\s*파일|업로드|올린/.test(m)) {
    target = UPLOAD_DIR;
  } else if (/기획|대본|캡션/.test(m)) {
    target = PLAN_DIR;
  } else {
    const dirs = (await fs.readdir(WORK_PATH, { withFileTypes: true }).catch(() => []))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => b.length - a.length);
    const hit = dirs.find((d) => m.includes(norm(d)));
    if (hit) target = path.join(WORK_PATH, hit);
  }

  // 폴더를 콕 집지 않았으면 전체 지도를 보여 준다
  if (!target) {
    const count = async (dir: string) => (await fs.readdir(dir).catch(() => [])).filter((n) => !n.startsWith('.')).length;
    return {
      content: `폴더는 이렇게 쓰고 있어요 📁\n\n| 폴더 | 내용 | 개수 |\n|---|---|---|\n| 받은파일 | 채팅으로 주신 파일 | ${await count(UPLOAD_DIR)} |\n| 완성본 | 제가 만든 결과물 | ${await count(OUT_DIR)} |\n| 기획 | 기획안·대본 | ${await count(PLAN_DIR)} |\n| clips | 원본 클립 (달려라홍반장) | ${await count(path.join(WORK_PATH, 'clips'))} |\n| 녹음 | 나레이션 (달려라홍반장) | ${await count(path.join(WORK_PATH, '녹음'))} |\n\n받은파일·완성본·기획은 \`${short(STUDIO_PATH)}\` 에 있어요. 어느 폴더를 볼까요?`,
      chips: ['완성본 폴더 보여줘', '받은파일 폴더 보여줘', '기획 폴더 보여줘', 'clips 폴더 보여줘', '녹음 폴더 보여줘'],
    };
  }

  let items;
  try {
    items = await fs.readdir(target, { withFileTypes: true });
  } catch {
    return { content: `음, \`${short(target)}\` 폴더를 찾지 못했어요. 폴더 이름을 다시 확인해 주시겠어요?`, chips: ['폴더 확인해줘'] };
  }
  const visible = items.filter((i) => !i.name.startsWith('.'));
  const lines: string[] = [];
  for (const item of visible.filter((i) => i.isDirectory())) lines.push(`📁 ${nfc(item.name)}/`);
  const fileItems = visible.filter((i) => !i.isDirectory());
  const cloud = await cloudOnlySet(fileItems.map((i) => path.join(target, i.name)));
  for (const item of fileItems) {
    const full = path.join(target, item.name);
    const stat = await fs.stat(full).catch(() => null);
    const kind = kindOf(item.name);
    const icon = kind === 'video' ? '🎬' : kind === 'audio' ? '🎧' : kind === 'image' ? '🖼️' : '📄';
    lines.push(`${icon} ${nfc(item.name)}${stat ? ` (${fmtSize(stat.size)})` : ''}${cloud.has(full) ? ' ☁️' : ''}`);
  }
  if (cloud.size > 0) lines.push('', '☁️ 표시는 iCloud 에만 있는 파일이에요. 내려받아야 편집할 수 있어요.');

  // 완성본 폴더는 최근 결과물을 바로 다시 받을 수 있게 말풍선에 붙여 준다
  if (target === OUT_DIR && fileItems.length > 0) {
    const recent = (
      await Promise.all(
        fileItems
          .filter((i) => ['video', 'audio', 'image'].includes(kindOf(i.name)))
          .map(async (i) => ({ p: path.join(target, i.name), t: (await fs.stat(path.join(target, i.name)).catch(() => null))?.mtimeMs || 0 }))
      )
    )
      .sort((a, b) => b.t - a.t)
      .slice(0, 5)
      .map((f) => f.p);
    return withFiles(
      {
        content: `지금까지 만든 완성본이에요 📥\n\n${lines.join('\n')}\n\n${fileItems.length > recent.length ? `최근 ${recent.length}개를 아래에 붙여 드렸어요. 다른 파일은 이름을 말씀해 주세요.` : '아래에서 바로 재생하거나 저장하실 수 있어요.'}`,
        chips: ['다른 영상도 편집해줘', '폴더 확인해줘'],
      },
      ...recent
    );
  }
  return {
    content: `**${short(target)}** 폴더예요 📁\n\n${lines.join('\n') || '(아직 비어 있어요)'}\n\n파일 이름을 말씀해 주시면 바로 작업해 드릴게요.`,
    chips: ['이 영상 편집해줘', '영상 정보 확인해줘', '클립 합쳐줘'],
  };
}

// ───────────────────────── 세로 변환 ─────────────────────────

function verticalFilter(mode: string): string {
  if (mode === 'blur') {
    return `split[bg][fg];[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:5[bgb];[fg]scale=${W}:${H}:force_original_aspect_ratio=decrease[fgs];[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1`;
  }
  if (mode === 'fit') {
    return `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
  }
  return `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`;
}

export function modeOf(message: string): 'crop' | 'blur' | 'fit' {
  const m = norm(message);
  if (/blur|블러|흐리/.test(m)) return 'blur';
  if (/fit|레터|맞춤|여백|전체\s*(가|를)?\s*보이/.test(m)) return 'fit';
  return 'crop';
}

const MODE_LABEL = { crop: '꽉 채우기', blur: '블러 배경', fit: '여백 넣기' };

export async function doVertical(file: MediaFile, mode: 'crop' | 'blur' | 'fit', ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const before = await probe(file.path);
  if (!before?.hasVideo) return failure(`${file.name} 은 영상이 아니라서 세로로 바꿀 수 없어요`, '');
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_세로_${mode}`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', file.path, '-vf', `${verticalFilter(mode)},fps=30`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    before.duration, ctx, '세로로 바꾸는 중이에요'
  );
  if (!ok) return failure('세로 변환에 실패했어요', out);
  const already = before.width === W && before.height === H ? '\n\n원본이 이미 세로(1080×1920)라서 화면은 그대로고, 인코딩만 맞췄어요.' : '';
  const name = path.basename(output);
  return withFiles(
    {
      content: `세로 영상 완성했어요! 🎬 (${MODE_LABEL[mode]})\n\n• 원본 ${before.width}×${before.height} → ${W}×${H}\n• 걸린 시간 ${took(started)}${already}\n\n아래 영상을 눌러서 확인하고, 저장 버튼으로 내려받으실 수 있어요.`,
      chips: [`자막 넣어줘 ${name}`, `캡컷으로 보내줘 ${name}`, mode === 'crop' ? `세로로 변환해줘 ${file.name} 블러로` : `세로로 변환해줘 ${file.name}`],
    },
    output
  );
}

// ───────────────────────── 클립 합치기 ─────────────────────────

export async function doMerge(files: MediaFile[], ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const inputs: string[] = [];
  const filters: string[] = [];
  let concatIn = '';
  let total = 0;
  for (let i = 0; i < files.length; i++) {
    const info = await probe(files[i].path);
    if (!info?.hasVideo) return failure(`${files[i].name} 은 영상이 아니라서 합칠 수 없어요`, '');
    total += info.duration;
    inputs.push('-i', files[i].path);
    filters.push(`[${i}:v:0]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p[v${i}]`);
    filters.push(
      info.hasAudio
        ? `[${i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
        : `anullsrc=r=48000:cl=stereo,atrim=0:${info.duration.toFixed(3)}[a${i}]`
    );
    concatIn += `[v${i}][a${i}]`;
  }
  filters.push(`${concatIn}concat=n=${files.length}:v=1:a=1[vout][aout]`);
  const output = await uniquePath(OUT_DIR, `합본_${files.length}클립`, '.mp4');
  const { ok, out } = await runFfmpeg(
    [...inputs, '-filter_complex', filters.join(';'), '-map', '[vout]', '-map', '[aout]', ...ENCODE, output],
    total, ctx, `클립 ${files.length}개를 이어 붙이는 중이에요`
  );
  if (!ok) return failure('클립 합치기에 실패했어요', out);
  const name = path.basename(output);
  return withFiles(
    {
      content: `클립 ${files.length}개를 순서대로 이어 붙였어요! 🎬\n\n${files.map((f, i) => `${i + 1}. ${f.name}`).join('\n')}\n\n• 전체 길이 ${total.toFixed(1)}초, 세로 ${W}×${H}\n• 걸린 시간 ${took(started)}`,
      chips: [`이 영상 편집해줘 ${name}`, `자막 넣어줘 ${name}`, `캡컷으로 보내줘 ${name}`],
    },
    output
  );
}

// ───────────────────────── 무음 제거 ─────────────────────────

async function keepIntervals(filePath: string, duration: number): Promise<Array<[number, number]>> {
  const { out } = await run('ffmpeg', ['-hide_banner', '-i', filePath, '-vn', '-af', 'silencedetect=noise=-32dB:d=0.18', '-f', 'null', '-']);
  const starts = [...out.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...out.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const keep: Array<[number, number]> = [];
  let cursor = 0;
  // 무음마다 앞뒤 0.05초씩(합 0.10초)만 남긴다
  starts.forEach((s, i) => {
    const e = ends[i] ?? duration;
    const cutFrom = s + 0.05;
    const cutTo = e - 0.05;
    if (cutTo <= cutFrom) return;
    if (cutFrom > cursor) keep.push([cursor, cutFrom]);
    cursor = cutTo;
  });
  if (cursor < duration) keep.push([cursor, duration]);
  return keep.filter(([a, b]) => b - a > 0.01);
}

const keepExpr = (keep: Array<[number, number]>) =>
  keep.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+') || '1';

export async function doSilence(file: MediaFile, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const info = await probe(file.path);
  if (!info?.hasAudio) {
    return { content: `**${file.name}** 에는 소리가 없어서 무음을 자를 게 없어요. 다른 파일로 해 볼까요?`, chips: ['폴더 확인해줘'] };
  }
  ctx.progress('말소리가 없는 구간을 찾고 있어요', 5);
  const keep = await keepIntervals(file.path, info.duration);
  const cuts = Math.max(0, keep.length - 1);
  if (cuts === 0) {
    return {
      content: `**${file.name}** 을 들어 봤는데 잘라낼 무음 구간이 없었어요. 이미 템포가 딱 좋아요! 👍`,
      chips: info.hasVideo ? [`자막 넣어줘 ${file.name}`, `캡컷으로 보내줘 ${file.name}`] : [`받아쓰기 해줘 ${file.name}`],
    };
  }
  const keptAll = keep.reduce((n, [a, b]) => n + (b - a), 0);
  if (keptAll < info.duration * 0.3) {
    return {
      content: `**${file.name}** 은 거의 전체가 조용한 파일이에요 (말소리가 ${keptAll.toFixed(1)}초뿐). 무음을 자르면 영상이 거의 다 사라져서 그대로 뒀어요 🙏\n\n나레이션이 들어간 영상에서 쓰면 효과가 좋아요.`,
      chips: info.hasVideo ? [`세로로 변환해줘 ${file.name}`, `캡컷으로 보내줘 ${file.name}`] : ['폴더 확인해줘'],
    };
  }
  const expr = keepExpr(keep);
  const audio = `aselect='${expr}',asetpts=N/SR/TB,aresample=48000`;
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_무음제거`, info.hasVideo ? '.mp4' : '.wav');
  const args = info.hasVideo
    ? ['-i', file.path, '-filter_complex', `[0:v:0]fps=30,select='${expr}',setpts=N/30/TB[v];[0:a:0]${audio}[a]`, '-map', '[v]', '-map', '[a]', ...ENCODE, output]
    : ['-i', file.path, '-vn', '-af', audio, '-ar', '48000', output];
  const kept = keep.reduce((n, [a, b]) => n + (b - a), 0);
  const { ok, out } = await runFfmpeg(args, kept, ctx, '무음 구간을 잘라 붙이는 중이에요', [10, 100]);
  if (!ok) return failure('무음 제거에 실패했어요', out);
  const after = (await probe(output))?.duration || 0;
  const name = path.basename(output);
  return withFiles(
    {
      content: `무음 구간을 정리했어요! ✂️ 템포가 훨씬 빨라졌을 거예요.\n\n• ${info.duration.toFixed(1)}초 → **${after.toFixed(1)}초** (${(info.duration - after).toFixed(1)}초 줄었어요)\n• 무음 ${cuts}곳을 0.10초만 남기고 잘랐어요\n• 걸린 시간 ${took(started)}`,
      chips: info.hasVideo ? [`자막 넣어줘 ${name}`, `캡컷으로 보내줘 ${name}`] : [`받아쓰기 해줘 ${name}`, `자막 만들어줘 ${name}`],
    },
    output
  );
}

// ───────────────────────── 받아쓰기 ─────────────────────────

async function whisperModel(): Promise<string | null> {
  const names = ['ggml-large-v3-turbo.bin', 'ggml-large-v3.bin', 'ggml-medium.bin', 'ggml-small.bin', 'ggml-base.bin'];
  for (const dir of [path.join(STUDIO_PATH, '도구'), path.join(HOME, '.whisper-models'), path.join(HOME, '.cache', 'whisper')]) {
    for (const name of names) {
      const p = path.join(dir, name);
      if (await exists(p)) return p;
    }
  }
  return null;
}

function parseSrt(srt: string): Segment[] {
  const toSec = (t: string) => {
    const [h, m, rest] = t.split(':');
    return Number(h) * 3600 + Number(m) * 60 + Number(rest.replace(',', '.'));
  };
  const segments: Segment[] = [];
  for (const block of srt.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.trim().split('\n');
    const timeLine = lines.find((l) => l.includes('-->'));
    if (!timeLine) continue;
    const [a, b] = timeLine.split('-->').map((s) => s.trim());
    const text = lines.slice(lines.indexOf(timeLine) + 1).join(' ').trim();
    // 말이 없는 구간에서 whisper 가 지어내는 "[음악]", "(박수)" 류는 버린다
    if (!text || /^[\[(（【].*[\])）】]$/.test(text)) continue;
    // 음악·현장음뿐인 구간에서 자주 지어내는 문장들
    if (/구독.{0,6}좋아요|좋아요.{0,6}구독|시청해\s*주셔서\s*감사|자막\s*(제공|제작)|한글\s*자막|다음\s*영상에서\s*만나/.test(text)) continue;
    segments.push({ start: toSec(a), end: toSec(b), text });
  }
  return segments;
}

function toSrt(segments: Segment[]): string {
  const ts = (t: number) => {
    const ms = Math.round(t * 1000);
    const pad = (n: number, l = 2) => String(n).padStart(l, '0');
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  return segments.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${s.text}\n`).join('\n');
}

async function transcribe(filePath: string, ctx: Ctx, range: [number, number] = [0, 100]): Promise<Segment[] | { error: string }> {
  const model = await whisperModel();
  if (!model || !hasTool('whisper-cli')) return { error: '이 컴퓨터에는 받아쓰기 도구가 아직 없어요. 올린 영상의 말을 글자로 바꾸는 기능에만 필요하고, 영상 만들기(기획안 대사로 자막 넣기)는 없어도 돼요. 설치 방법은 "시작하기" 안내서의 "선택 설치: 받아쓰기"에 있어요.' };
  await ensureStudio();
  // 소리가 거의 없는 파일을 받아쓰면 whisper 가 "구독과 좋아요 부탁드려요" 같은 말을 지어낸다 → 아예 건너뛴다
  const info = await probe(filePath);
  if (info?.hasAudio) {
    const loud = (await keepIntervals(filePath, info.duration)).reduce((n, [a, b]) => n + (b - a), 0);
    if (loud < 1.0) return [];
  }
  const id = `stt_${Date.now()}`;
  const wav = path.join(TMP_DIR, `${id}.wav`);
  const base = path.join(TMP_DIR, id);
  ctx.progress('말소리를 듣고 받아 적는 중이에요', range[0]);
  const extract = await run('ffmpeg', ['-y', '-v', 'error', '-i', filePath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  if (!extract.ok) {
    await fs.rm(wav, { force: true });
    return { error: `오디오를 꺼내지 못했어요.\n${extract.out}` };
  }
  const stt = await run('whisper-cli', ['-m', model, '-l', 'ko', '-osrt', '-of', base, '-np', wav]);
  // 낱말이 들리는 시각도 따로 받아 둔다. 글자 수로 시간을 나누면 "24,900원"처럼 짧게 적히지만 길게 읽는 말에서 자막이 소리와 어긋난다.
  const wordBase = `${base}_w`;
  await run('whisper-cli', ['-m', model, '-l', 'ko', '-ml', '1', '-sow', '-osrt', '-of', wordBase, '-np', wav]);
  let wordTimes: Array<{ start: number; end: number }> = [];
  if (await exists(`${wordBase}.srt`)) {
    wordTimes = parseSrt(await fs.readFile(`${wordBase}.srt`, 'utf-8')).filter((w) => w.text.trim() && w.end > w.start).map((w) => ({ start: w.start, end: w.end }));
    await fs.rm(`${wordBase}.srt`, { force: true });
  }
  await fs.rm(wav, { force: true });
  const srtTmp = `${base}.srt`;
  if (!(await exists(srtTmp))) return { error: `받아쓰기 실행에 실패했어요.\n${stt.out.split('\n').slice(-5).join('\n')}` };
  const srt = await fs.readFile(srtTmp, 'utf-8');
  await fs.rm(srtTmp, { force: true });
  const segments = await proofread(parseSrt(srt), ctx);
  for (const seg of segments) {
    const inside = wordTimes.filter((w) => (w.start + w.end) / 2 >= seg.start - 0.05 && (w.start + w.end) / 2 <= seg.end + 0.05);
    if (inside.length > 0) seg.words = inside;
  }
  ctx.progress('받아쓰기를 마쳤어요', range[1]);
  return segments;
}

// 받아쓰기는 가끔 비슷한 소리로 잘못 듣는다 ("저축" → "졌죠"). 두뇌(Claude)에게 문맥으로 고쳐 달라고 한다.
// 줄 수가 달라지거나 응답이 이상하면 원본을 그대로 쓴다.
async function proofread(segments: Segment[], ctx: Ctx): Promise<Segment[]> {
  if (segments.length === 0 || !(await brainAvailable())) return segments;
  ctx.progress('받아 적은 글자를 다듬는 중이에요');
  const system = `너는 한국어 영상 자막 교정자야. 음성 인식 결과(문장 배열)를 받아 잘못 들은 단어를 고쳐.
음성 인식 오류는 "발음이 비슷한 엉뚱한 단어"로 나타나. 앞뒤 문맥상 뜻이 통하지 않는 단어는, 발음이 비슷하면서 문맥에 맞는 단어로 바꿔.
규칙:
- 줄 수와 순서를 절대 바꾸지 마. 줄을 합치거나 나누지 마.
- 말투·어미·말한 내용은 그대로 둬. 오인식, 맞춤법, 띄어쓰기만 고쳐. 뜻이 통하는 문장은 건드리지 마.
- 설명 없이 JSON 문자열 배열만 출력해. 입력과 길이가 같아야 해.`;
  const result = await askBrain(system, JSON.stringify(segments.map((s) => s.text)), 90000);
  if (!result.text) {
    console.warn('자막 교정 건너뜀:', result.error);
    return segments;
  }
  try {
    const fixed = JSON.parse(result.text.slice(result.text.indexOf('['), result.text.lastIndexOf(']') + 1));
    if (!Array.isArray(fixed) || fixed.length !== segments.length) {
      console.warn('자막 교정 건너뜀: 줄 수가 달라요', Array.isArray(fixed) ? fixed.length : typeof fixed, segments.length);
      return segments;
    }
    let changed = 0;
    const out = segments.map((seg, i) => {
      const text = typeof fixed[i] === 'string' ? fixed[i].trim() : '';
      // 길이가 크게 달라졌으면 고친 게 아니라 다시 쓴 것이라 버린다
      if (!text || text === seg.text || Math.abs(text.length - seg.text.length) > Math.max(4, seg.text.length * 0.5)) return seg;
      changed += 1;
      return { ...seg, text };
    });
    console.log(`자막 교정: ${changed}줄 고침`);
    return out;
  } catch (error) {
    console.warn('자막 교정 건너뜀: 응답을 읽지 못했어요', error);
    return segments;
  }
}

const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export async function doTranscribe(file: MediaFile, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const segments = await transcribe(file.path, ctx);
  if ('error' in segments) return failure('받아쓰기에 실패했어요', segments.error);
  if (segments.length === 0) {
    return { content: `**${file.name}** 을 들어 봤는데 말소리를 찾지 못했어요. 음악이나 현장음만 있는 파일일 수 있어요.`, chips: ['폴더 확인해줘'] };
  }
  const srtPath = await uniquePath(OUT_DIR, `${stemOf(file)}_받아쓰기`, '.srt');
  await fs.writeFile(srtPath, toSrt(segments), 'utf-8');
  const txtPath = await uniquePath(OUT_DIR, `${stemOf(file)}_받아쓰기`, '.txt');
  await fs.writeFile(txtPath, segments.map((s) => s.text).join('\n'), 'utf-8');
  const lines = segments.map((s) => `\`${clock(s.start)}\` ${s.text}`);
  return withFiles(
    {
      content: `다 받아 적었어요! 📝 (${segments.length}문장, ${took(started)})\n\n${lines.join('\n')}\n\n자막 파일(SRT)과 텍스트 파일도 같이 드려요. 틀린 글자가 보이면 알려 주세요!`,
      chips: file.kind === 'video' ? [`자막 넣어줘 ${file.name}`, `캡컷으로 보내줘 ${file.name}`] : [`무음 제거해줘 ${file.name}`],
    },
    srtPath, txtPath
  );
}

// ───────────────────────── 자막 ─────────────────────────

// 긴 문장은 띄어쓰기 기준 14자 안팎으로 나누고 시간은 글자 수 비율로 배분
function splitForSubtitle(segments: Segment[], maxLen = 14): Segment[] {
  const result: Segment[] = [];
  for (const seg of segments) {
    const words = seg.text.split(/\s+/).filter(Boolean);
    const chunks: string[] = [];
    let current = '';
    let closed = false; // 바로 앞 단어에서 문장이 끝났는지
    for (const word of words) {
      if (current && (closed || (current + ' ' + word).length > maxLen)) {
        // "세 / 가지" 처럼 한 글자 낱말이 줄 끝에 혼자 남지 않게 다음 줄로 넘긴다
        const parts = current.split(' ');
        const lastWord = parts[parts.length - 1];
        if (!closed && parts.length > 1 && lastWord.length === 1) {
          chunks.push(parts.slice(0, -1).join(' '));
          current = `${lastWord} ${word}`;
        } else {
          chunks.push(current);
          current = word;
        }
      } else {
        current = current ? `${current} ${word}` : word;
      }
      // 문장이 끝나는 단어 뒤에서는 줄을 바꾼다 ("…값이에요" 다음 줄에 새 문장이 붙지 않게)
      closed = /[.!?。]$/.test(word) || (/(요|니다|세요|죠|까요|네요|군요)[,]?$/.test(word) && !/(필요|중요|주요|수요|소요)$/.test(word));
    }
    if (current) chunks.push(current);
    // 마지막 줄이 "때" 처럼 너무 짧으면 앞줄과 합치거나 단어 하나를 넘겨 균형을 맞춘다
    if (chunks.length > 1 && chunks[chunks.length - 1].length <= 3) {
      const tail = chunks.pop()!;
      const prev = chunks.pop()!;
      const prevWords = prev.split(' ');
      if ((prev + ' ' + tail).length <= maxLen + 4 || prevWords.length === 1) {
        chunks.push(`${prev} ${tail}`);
      } else {
        const moved = prevWords.pop()!;
        chunks.push(prevWords.join(' '), `${moved} ${tail}`);
      }
    }
    // 줄마다 나오는 시각: 낱말이 실제로 들리는 시각이 있으면 그것에 맞추고, 없으면 글자 수 비율로 나눈다
    const heard = seg.words || [];
    if (heard.length >= 2 && chunks.length > 1) {
      const total = words.length;
      let index = 0; // 이 줄이 시작하는 낱말 번호
      const starts = chunks.map((chunk) => {
        // 받아쓴 글자를 고치면서 낱말 수가 달라졌을 수 있어 비율로 짝을 맞춘다
        const at = heard[Math.min(heard.length - 1, Math.round((index * heard.length) / total))].start;
        index += chunk.split(' ').length;
        return at;
      });
      starts[0] = Math.min(starts[0], Math.max(seg.start, heard[0].start));
      for (let i = 0; i < chunks.length; i++) {
        const start = Math.max(i > 0 ? starts[i - 1] + 0.2 : seg.start, starts[i]);
        starts[i] = start;
      }
      for (let i = 0; i < chunks.length; i++) {
        const end = i + 1 < chunks.length ? starts[i + 1] : Math.max(starts[i] + 0.3, seg.end);
        result.push({ start: Number(starts[i].toFixed(3)), end: Number(end.toFixed(3)), text: chunks[i] });
      }
      continue;
    }
    const totalChars = chunks.reduce((n, c) => n + c.length, 0) || 1;
    let t = seg.start;
    for (const chunk of chunks) {
      const dur = ((seg.end - seg.start) * chunk.length) / totalChars;
      result.push({ start: Number(t.toFixed(3)), end: Number((t + dur).toFixed(3)), text: chunk });
      t += dur;
    }
  }
  return result;
}

// ───────────────────────── 자막 글꼴 ─────────────────────────

// 글꼴 파일이 실제로 준비된 것만
export async function availableFonts(): Promise<SubFont[]> {
  await ensureStudio();
  const out: SubFont[] = [];
  for (const f of SUB_FONTS) if (await exists(path.join(FONTS_DIR, f.file))) out.push(f);
  return out;
}

export function fontFromText(text: string): SubFont | null {
  return SUB_FONTS.find((f) => f.words.test(text)) || null;
}

export async function currentFont(): Promise<SubFont> {
  try {
    const key = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8')).font;
    const font = SUB_FONTS.find((f) => f.key === key);
    if (font && (await exists(path.join(FONTS_DIR, font.file)))) return font;
  } catch {}
  return SUB_FONTS[0];
}

export async function setFont(key: string): Promise<void> {
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8'));
  } catch {}
  await fs.mkdir(STUDIO_PATH, { recursive: true });
  await fs.writeFile(SETTINGS_PATH, JSON.stringify({ ...settings, font: key }), 'utf-8');
}

const ASS_STYLE = (name: string, font: string, d: SubDesign = SUB_DESIGNS[0]) =>
  `Style: ${name},${d.font && font === SUB_FONTS[0].name ? d.font : font},${d.size},${d.text},&H00FFFFFF,${d.edge},${d.box ? d.edge : '&H80000000'},0,0,0,0,100,100,0,0,${d.box ? 3 : 1},${d.outline},${d.shadow},5,60,60,0,1`;

// ───────────────────────── 자막 디자인 ─────────────────────────

export function designFromText(text: string): SubDesign | null {
  const byWord = SUB_DESIGNS.find((d) => d.words.test(text));
  if (byWord) return byWord;
  const n = Number(text.match(/(\d)\s*번/)?.[1] ?? NaN);
  return Number.isNaN(n) ? null : SUB_DESIGNS[n - 1] || null;
}

export async function currentDesign(): Promise<SubDesign> {
  try {
    const key = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8')).design;
    return SUB_DESIGNS.find((d) => d.key === key) || SUB_DESIGNS[0];
  } catch {
    return SUB_DESIGNS[0];
  }
}

export async function setDesign(key: string): Promise<void> {
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8'));
  } catch {}
  await fs.mkdir(STUDIO_PATH, { recursive: true });
  await fs.writeFile(SETTINGS_PATH, JSON.stringify({ ...settings, design: key }), 'utf-8');
}

// 고를 수 있는 자막 디자인을 한 장에 모아 보여 주는 예시 이미지
export async function doDesignList(): Promise<Reply> {
  await ensureStudio();
  const now = await currentDesign();
  const font = await currentFont();
  const rowH = 230;
  const height = 110 + SUB_DESIGNS.length * rowH;
  const lines = SUB_DESIGNS.map((d, i) => {
    const y = 110 + i * rowH;
    return [
      `Dialogue: 0,0:00:00.00,0:00:05.00,Label,,0,0,0,,{\\an5\\pos(540,${y + 30})}${i + 1}. ${d.label}`,
      `Dialogue: 0,0:00:00.00,0:00:05.00,D${i},,0,0,0,,{\\an5\\pos(540,${y + 135})}오늘도 숏폼 한 편 완성!`,
    ].join('\n');
  });
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: ${height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Label,Pretendard ExtraBold,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,4,0,5,60,60,0,1
${SUB_DESIGNS.map((d, i) => ASS_STYLE(`D${i}`, font.name, d)).join('\n')}

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
${lines.join('\n')}
`;
  const assPath = path.join(TMP_DIR, `designs_${Date.now()}.ass`);
  const output = path.join(TMP_DIR, '자막디자인_예시.png');
  await fs.writeFile(assPath, ass, 'utf-8');
  // 어두운 화면과 밝은 화면에서 어떻게 보이는지 함께 볼 수 있게 왼쪽은 어둡고 오른쪽은 밝은 배경
  const { ok } = await run(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'lavfi', '-i', `gradients=s=1080x${height}:c0=0x26323F:c1=0xE8D9C3:x0=0:y0=0:x1=1080:y1=0:d=1`, '-vf', await assFilter(assPath), '-frames:v', '1', output],
    60000
  );
  await fs.rm(assPath, { force: true });
  const list = SUB_DESIGNS.map((d, i) => `${i + 1}. **${d.label}** — ${d.hint}${d.key === now.key ? ' ← 지금 디자인' : ''}`).join('\n');
  const files: Attachment[] = [];
  if (ok && (await exists(output))) {
    const stat = await fs.stat(output);
    files.push({ name: '자막디자인_예시.png', path: output, kind: 'image', size: stat.size });
  }
  return {
    content: `자막 디자인은 이 중에서 고르실 수 있어요 🎨\n\n${list}\n\n예시 이미지를 보시고 "3번 디자인으로 해줘" 처럼 말씀해 주세요. 방금 만든 영상이 있으면 그 영상도 바로 다시 만들어 드려요. 글꼴은 "글꼴 뭐 있어?" 로 따로 고를 수 있어요.`,
    chips: SUB_DESIGNS.filter((d) => d.key !== now.key).slice(0, 4).map((d, i) => `${SUB_DESIGNS.indexOf(d) + 1}번 디자인으로 해줘`),
    files,
  };
}

// 디자인을 바꾸고, 방금 자막을 넣은 영상이 있으면 그 디자인으로 다시 만든다
export async function doSetDesign(design: SubDesign, file: MediaFile | undefined, ctx: Ctx): Promise<Reply> {
  await setDesign(design.key);
  const meta = file ? await loadMeta(file) : null;
  if (!file || !meta || meta.subs.length === 0) {
    return {
      content: `자막 디자인을 **${design.label}** 로 바꿨어요 🎨 다음에 넣는 자막부터 이 디자인으로 나와요.`,
      chips: ['이 영상 편집해줘', '자막 디자인 보여줘'],
    };
  }
  const started = Date.now();
  const total = (await probe(meta.base))?.duration || 0;
  const assPath = await writeAss(meta.subs, meta);
  const stem = stemOf(file).replace(/_(디자인|글꼴)(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_디자인`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', meta.base, '-vf', `fps=30,${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    total, ctx, `${design.label} 디자인으로 자막을 다시 입히는 중이에요`
  );
  await fs.rm(assPath, { force: true });
  if (!ok) return failure('디자인을 바꿔서 다시 만드는 데 실패했어요', out);
  await saveMeta(output, meta);
  return withFiles(
    {
      content: `자막 디자인을 **${design.label}** 로 바꿔서 다시 만들었어요! 🎨\n\n• 자막 ${meta.subs.length}줄, 걸린 시간 ${took(started)}\n\n앞으로 넣는 자막도 이 디자인으로 나와요.`,
      chips: ['자막 디자인 보여줘', '글꼴 뭐 있어?'],
    },
    output
  );
}

// 고를 수 있는 글꼴을 한 장에 모아 보여 주는 미리보기 이미지
export async function doFontList(): Promise<Reply> {
  const fonts = await availableFonts();
  const now = await currentFont();
  const rowH = 250;
  const height = 120 + fonts.length * rowH;
  const lines = fonts.map((f, i) => {
    const y = 120 + i * rowH;
    return [
      `Dialogue: 0,0:00:00.00,0:00:05.00,Label,,0,0,0,,{\\an5\\pos(540,${y + 40})}${i + 1}. ${f.label}`,
      `Dialogue: 0,0:00:00.00,0:00:05.00,F${i},,0,0,0,,{\\an5\\pos(540,${y + 150})}오늘도 숏폼 한 편 완성!`,
    ].join('\n');
  });
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: ${height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Label,Pretendard ExtraBold,44,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,60,60,0,1
${fonts.map((f, i) => ASS_STYLE(`F${i}`, f.name)).join('\n')}

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
${lines.join('\n')}
`;
  const assPath = path.join(TMP_DIR, `fonts_${Date.now()}.ass`);
  const output = path.join(TMP_DIR, '글꼴_미리보기.png');
  await fs.writeFile(assPath, ass, 'utf-8');
  const { ok } = await run(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x2B2F3A:s=1080x${height}:d=1`, '-vf', await assFilter(assPath), '-frames:v', '1', output],
    60000
  );
  await fs.rm(assPath, { force: true });
  const list = fonts.map((f, i) => `${i + 1}. **${f.label}** — ${f.hint}${f.key === now.key ? ' ← 지금 글꼴' : ''}`).join('\n');
  const files: Attachment[] = [];
  if (ok && (await exists(output))) {
    const stat = await fs.stat(output);
    files.push({ name: '글꼴_미리보기.png', path: output, kind: 'image', size: stat.size });
  }
  return {
    content: `자막 글꼴은 이 중에서 고르실 수 있어요 ✍️

${list}

"명조체로 바꿔줘" 처럼 말씀해 주시면 다음 자막부터 그 글꼴로 넣어 드려요. 방금 만든 영상이 있으면 그 영상도 바로 다시 만들어 드릴게요.`,
    chips: fonts.filter((f) => f.key !== now.key).slice(0, 4).map((f) => `${f.label}로 바꿔줘`),
    files,
  };
}

// 글꼴을 바꾸고, 방금 자막을 넣은 영상이 있으면 그 글꼴로 다시 만든다
export async function doSetFont(font: SubFont, file: MediaFile | undefined, ctx: Ctx): Promise<Reply> {
  if (!(await availableFonts()).some((f) => f.key === font.key)) {
    return { content: `**${font.label}** 글꼴 파일(${font.file})이 이 Mac 에 없어서 쓸 수가 없어요 😢 다른 글꼴을 골라 주시겠어요?`, chips: ['글꼴 뭐 있어?'] };
  }
  await setFont(font.key);
  const meta = file ? await loadMeta(file) : null;
  if (!file || !meta || meta.subs.length === 0) {
    return {
      content: `자막 글꼴을 **${font.label}** 로 바꿨어요 ✍️ 다음에 넣는 자막부터 이 글꼴로 나와요.`,
      chips: ['이 영상 편집해줘', '글꼴 뭐 있어?'],
    };
  }
  const started = Date.now();
  const total = (await probe(meta.base))?.duration || 0;
  const assPath = await writeAss(meta.subs, meta);
  const stem = stemOf(file).replace(/_글꼴(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_글꼴`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', meta.base, '-vf', `fps=30,${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    total, ctx, `${font.label}로 자막을 다시 입히는 중이에요`
  );
  await fs.rm(assPath, { force: true });
  if (!ok) return failure('글꼴을 바꿔서 다시 만드는 데 실패했어요', out);
  await saveMeta(output, meta);
  return {
    content: `자막 글꼴을 **${font.label}** 로 바꿔서 다시 만들었어요! ✍️

• 자막 ${meta.subs.length}줄, 걸린 시간 ${took(started)}

앞으로 넣는 자막도 이 글꼴로 나와요. 다른 글꼴도 보고 싶으시면 말씀해 주세요.`,
    chips: ['글꼴 뭐 있어?', `캡컷으로 보내줘 ${path.basename(output)}`],
    files: [await attach(output)].filter((f): f is Attachment => f !== null),
  };
}

function buildAss(segments: Segment[], fontName: string, extra: { title?: string; notice?: string; subY?: number; subScale?: number; subColor?: string; accentColor?: string; edgeColor?: string; fx?: Fx } = {}, design: SubDesign = SUB_DESIGNS[0]): string {
  const ts = (t: number) =>
    `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
${ASS_STYLE('Sub', fontName, design)}
Style: Title,Pretendard ExtraBold,92,&H00FFFFFF,&H00FFFFFF,&H001A1A1B,&H001A1A1B,0,0,0,0,100,100,0,0,3,14,0,8,70,70,205,1
Style: Notice,Pretendard ExtraBold,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,4,0,2,60,60,150,1

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
`;
  // 글꼴에 이모지가 없어 네모로 깨지므로, 영상에 입히는 글자에서는 이모지를 뺀다
  const noEmoji = (t: string) => t.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '').replace(/ {2,}/g, ' ').trim();
  // 강조색·강조 줄 모양은 디자인마다 다르다. 스타일 줄의 색(&H00BBGGRR)을 글자 안에서 쓰는 꼴(&HBBGGRR&)로 바꾼다
  const inline = (c: string) => `&H${c.slice(4)}&`;
  // 사용자가 편집 창에서 고른 색(#RRGGBB)이 있으면 디자인 색 대신 쓴다
  const picked = (hex?: string) => (hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase() : '');
  const accent = picked(extra.accentColor) || inline(design.accent);
  const strongColor = picked(extra.accentColor) || (design.strongText ? inline(design.strongText) : accent);
  const baseColor = picked(extra.subColor); // 보통 줄 글자색 (비면 디자인 색)
  // 테두리(상자 디자인이면 상자) 색. 상자는 테두리색과 그림자색을 함께 바꿔야 한 가지 색으로 보인다
  const edge = picked(extra.edgeColor) ? `\\3c${picked(extra.edgeColor)}${design.box ? `\\4c${picked(extra.edgeColor)}` : ''}` : '';
  const strongEdge = design.strongEdge ? `\\3c${inline(design.strongEdge)}` : '';
  // 사용자가 편집 창에서 정한 위치(세로)와 크기 배율. 없으면 디자인 기본값
  const y = Math.round(Math.min(H - 120, Math.max(160, extra.subY ?? design.y)));
  const scale = Math.min(1.6, Math.max(0.6, extra.subScale ?? 1));
  const fs = scale === 1 ? '' : `\\fs${Math.round(design.size * scale)}`;
  // 보통 줄의 등장 효과 (강조 줄은 원래 톡 튀어나온다)
  const sub = extra.fx?.subAnim || '';
  const anim =
    sub === 'pop' ? '\\fscx86\\fscy86\\t(0,110,\\fscx100\\fscy100)'
    : sub === 'fade' ? '\\fad(130,60)'
    : sub === 'bounce' ? '\\fscx60\\fscy60\\t(0,110,\\fscx114\\fscy114)\\t(110,200,\\fscx96\\fscy96)\\t(200,270,\\fscx100\\fscy100)'
    : sub === 'zoom' ? '\\fscx126\\fscy126\\alpha&H80&\\t(0,150,\\fscx100\\fscy100\\alpha&H00&)'
    : sub === 'blur' ? '\\blur14\\alpha&H60&\\t(0,180,\\blur0\\alpha&H00&)'
    : sub === 'slide' || sub === 'drop' ? '\\fad(90,0)'
    : '';
  // 자리: 올라오거나 내려오는 효과는 살짝 떨어진 곳에서 제자리로 움직인다
  const place = sub === 'slide' ? `\\move(${W / 2},${y + 46},${W / 2},${y},0,170)` : sub === 'drop' ? `\\move(${W / 2},${y - 46},${W / 2},${y},0,170)` : `\\pos(${W / 2},${y})`;
  // 한 글자씩: 글자마다 조금씩 늦게 나타난다 (색 표시 같은 꼬리표는 그대로 둔다)
  const typed = (body: string, seconds: number): string => {
    if (sub !== 'type') return body;
    const count = body.replace(/\{[^}]*\}/g, '').length || 1;
    const step = Math.max(20, Math.min(45, Math.round((seconds * 1000 * 0.3) / count)));
    let n = 0;
    return body.replace(/(\{[^}]*\})|([\s\S])/gu, (m, tag: string | undefined, ch: string | undefined) => {
      if (tag) return tag;
      const at = n++ * step;
      return ch === ' ' ? ' ' : `{\\alpha&HFF&\\t(${at},${at + 1},\\alpha&H00&)}${ch}`;
    });
  };
  const events = segments
    .map((s) => {
      const text = noEmoji(s.text.replace(/[{}]/g, ''));
      const plain = text.replace(/\*/g, '');
      if (s.strong) {
        // 강조 줄: 굵은 글꼴로 크게, 강조색으로, 작게 시작해 톡 커지며 나온다. 그 안에서 *감싼 낱말*은 흰색으로 대비를 준다
        const size = Math.round(design.size * scale * (plain.length > 8 ? 1 + (design.strongScale - 1) * 0.45 : design.strongScale));
        const body = text.replace(/\*([^*\n]+)\*/g, '{\\c&HFFFFFF&}$1{\\c' + strongColor + '}').replace(/\*/g, '');
        return `Dialogue: 0,${ts(s.start)},${ts(s.end)},Sub,,0,0,0,,{\\pos(${W / 2},${y})\\fn${design.strongFont}\\fs${size}\\c${strongColor}${edge || strongEdge}\\fscx72\\fscy72\\t(0,130,\\fscx100\\fscy100)}${body}`;
      }
      // 보통 줄: *감싼 낱말*만 강조색
      const body = text.replace(/\*([^*\n]+)\*/g, '{\\c' + accent + '}$1{\\c' + baseColor + '}').replace(/\*/g, '');
      return `Dialogue: 0,${ts(s.start)},${ts(s.end)},Sub,,0,0,0,,{${place}${fs}${baseColor ? `\\c${baseColor}` : ''}${edge}${anim}}${typed(body, s.end - s.start)}`;
    })
    .join('\n');
  const clean = (t: string) => noEmoji(t.replace(/[{}]/g, '')).replace(/\n/g, '\\N');
  const fixed = [
    extra.title ? `Dialogue: 1,0:00:00.00,9:59:59.00,Title,,0,0,0,,${clean(extra.title)}` : '',
    extra.notice ? `Dialogue: 1,0:00:00.00,9:59:59.00,Notice,,0,0,0,,${clean(extra.notice)}` : '',
  ].filter(Boolean).join('\n');
  return `${header}${events}\n${fixed}\n`;
}

// 자막 내용을 보여 주고, 틀린 글자를 말로 고칠 수 있다고 알려 준다
function subtitleNote(subs: Segment[]): string {
  if (subs.length === 0) return '';
  const lines = subs.slice(0, 8).map((s) => `\`${clock(s.start)}\` ${s.text}`).join('\n');
  const more = subs.length > 8 ? `\n… 외 ${subs.length - 8}줄` : '';
  return `\n\n**자막 내용**\n${lines}${more}\n\n틀린 글자가 있으면 "○○를 △△로 바꿔줘" 라고 말씀해 주세요. 바로 고쳐서 다시 만들어 드려요.`;
}


async function writeAss(subs: Segment[], extra: { title?: string; notice?: string; subY?: number; subScale?: number; subColor?: string; accentColor?: string; edgeColor?: string; fx?: Fx } = {}): Promise<string> {
  // ffmpeg 필터 경로에 공백·특수문자가 들어가지 않도록 안전한 이름으로 저장
  const assPath = path.join(TMP_DIR, `sub_${Date.now()}.ass`);
  await fs.writeFile(assPath, buildAss(subs, (await currentFont()).name, extra, await currentDesign()), 'utf-8');
  return assPath;
}

async function assFilter(assPath: string): Promise<string> {
  await ensureStudio(); // 글꼴 사본 준비
  const fonts = (await exists(FONTS_DIR)) ? `:fontsdir=${filterPath(FONTS_DIR)}` : '';
  return `ass=${filterPath(assPath)}${fonts}`;
}

// 편집 결과마다 "자막 없는 원본 + 자막 목록"을 기록해 둔다 → 캡컷으로 보낼 때 그대로 쓴다
interface EditMeta {
  font?: string; // 이 영상에 쓴 자막 글꼴 (영상마다 기억해서, 다른 영상에서 바꾼 글꼴이 섞이지 않게)
  design?: string; // 이 영상에 쓴 자막 디자인
  title?: string; // 화면 위쪽 제목
  notice?: string; // 화면 아래 작은 고지 문구
  source: string;
  base: string; // 자막을 굽지 않은 세로 영상
  subs: Segment[];
  // 나레이션 릴스일 때: 컷별 영상과 나레이션 (캡컷에서 컷을 따로 만질 수 있게)
  cuts?: Array<{ path: string; at: number; duration: number; name: string }>;
  narration?: string;
  // 세부 수정 창에서 컷을 바꾸거나 빼거나 옮긴 뒤의 컷 시작 시각들 (있으면 이것이 기준)
  marks?: number[];
  // 사용자가 정한 자막 위치(세로, 1920 기준)와 크기 배율. 없으면 디자인 기본값
  subY?: number;
  subScale?: number;
  // 사용자가 고른 글자색·강조색 (#RRGGBB). 없으면 디자인 색
  subColor?: string;
  accentColor?: string;
  edgeColor?: string;
  // 캡컷식 효과: 색감 필터 · 화면 움직임 · 컷 전환 · 자막 등장 · 소리 정리
  fx?: Fx;
}

export interface Fx {
  motion?: string; // push(컷마다 천천히 다가가기) | punch(컷 시작에 툭 당기기)
  transition?: string; // flash | dip | zoom | shake | blur | glitch
  subAnim?: string; // pop | fade | slide | drop | bounce | zoom | blur | type
  clean?: boolean; // 잡음 줄이고 소리 크기 고르게
}
// 편집 창과 홍아린에게 보여 줄 이름
export const FX_TRANSITIONS: Array<{ key: string; label: string }> = [
  { key: 'flash', label: '흰 번쩍' },
  { key: 'dip', label: '검게 잠깐' },
  { key: 'zoom', label: '확 당기기' },
  { key: 'shake', label: '흔들림' },
  { key: 'blur', label: '흐려졌다 또렷' },
  { key: 'glitch', label: '지직(색 번짐)' },
];
export const FX_SUB_ANIMS: Array<{ key: string; label: string }> = [
  { key: 'pop', label: '톡' },
  { key: 'fade', label: '스르륵' },
  { key: 'slide', label: '아래에서 올라오기' },
  { key: 'drop', label: '위에서 내려오기' },
  { key: 'bounce', label: '통통' },
  { key: 'zoom', label: '크게 시작' },
  { key: 'blur', label: '흐릿하게 시작' },
  { key: 'type', label: '한 글자씩' },
];

// 효과를 영상 필터로 바꾼다. 길이는 바꾸지 않는다 (소리·자막과 어긋나지 않게).
function fxVideo(fx: Fx | undefined, cuts: Array<{ start: number; end: number }>, width: number, height: number): string {
  const parts = ['fps=30'];
  if (!fx) return `${parts.join(',')},`;
  const list = cuts.slice(0, 40);
  const inner = list.map((c) => c.start).filter((t) => t > 0.2); // 컷이 바뀌는 시각들
  // 컷이 바뀌는 순간 앞뒤로 0~1 로 솟는 값 (half 초 동안)
  const bump = (half: number) => (inner.length ? `min(1,${inner.map((m) => `max(0,1-abs(t-${m.toFixed(3)})/${half})`).join('+')})` : '0');
  const near = (half: number) => inner.map((m) => `between(t,${(m - half).toFixed(3)},${(m + half).toFixed(3)})`).join('+') || '0';

  // 화면을 키웠다가 가운데를 잘라 쓰는 효과들 (움직임 · 확 당기기 · 흔들림)을 한 번에 계산한다
  const zoomTerms: string[] = [];
  if (fx.motion === 'push' || fx.motion === 'punch') {
    for (const c of list) {
      const d = Math.max(0.2, c.end - c.start);
      const inside = `between(t,${c.start.toFixed(3)},${c.end.toFixed(3)})`;
      zoomTerms.push(fx.motion === 'push' ? `${inside}*0.05*(t-${c.start.toFixed(3)})/${d.toFixed(3)}` : `${inside}*0.07*max(0,1-(t-${c.start.toFixed(3)})/0.22)`);
    }
  }
  if (fx.transition === 'zoom' && inner.length) zoomTerms.push(`0.14*${bump(0.14)}`);
  const shake = fx.transition === 'shake' && inner.length > 0;
  if (shake) zoomTerms.push('0.06');
  if (zoomTerms.length) {
    const z = `(1+${zoomTerms.join('+')})`;
    parts.push(`scale=w='trunc(${width}*${z}/2)*2':h='trunc(${height}*${z}/2)*2':eval=frame`);
    parts.push(shake ? `crop=${width}:${height}:x='(iw-${width})/2+16*sin(85*t)*${bump(0.2)}':y='(ih-${height})/2+12*cos(97*t)*${bump(0.2)}'` : `crop=${width}:${height}`);
  }
  if (inner.length) {
    if (fx.transition === 'flash' || fx.transition === 'dip') parts.push(`eq=brightness='${fx.transition === 'flash' ? '' : '-'}0.6*${bump(0.1)}':eval=frame`);
    if (fx.transition === 'blur') parts.push(`gblur=sigma=16:enable='${near(0.08)}'`);
    if (fx.transition === 'glitch') parts.push(`rgbashift=rh=14:bh=-14:gv=4:enable='${near(0.09)}'`, `eq=contrast=1.25:enable='${near(0.05)}'`);
  }
  return `${parts.join(',')},`;
}
const fxAudio = (fx: Fx | undefined): string[] => (fx?.clean ? ['-af', 'highpass=f=70,afftdn=nf=-28,acompressor=threshold=0.1:ratio=3:attack=10:release=200,loudnorm=I=-15:TP=-1.5:LRA=11'] : []);

const metaPath = (output: string) => path.join(META_DIR, `${path.basename(output)}.json`);

async function saveMeta(output: string, meta: EditMeta): Promise<void> {
  await fs.mkdir(META_DIR, { recursive: true });
  // 만들 때 쓴 글꼴·디자인을 같이 적어 둔다 (자세히 수정 창이 그 영상의 것으로 열리게)
  const stamped: EditMeta = { ...meta, font: (await currentFont()).key, design: (await currentDesign()).key };
  await fs.writeFile(metaPath(output), JSON.stringify(stamped), 'utf-8');
}

async function loadMeta(file: MediaFile): Promise<EditMeta | null> {
  try {
    const meta = JSON.parse(await fs.readFile(metaPath(file.path), 'utf-8')) as EditMeta;
    return (await exists(meta.base)) ? meta : null;
  } catch {
    return null;
  }
}

// 이미 자막까지 입힌 완성본인지 (다시 편집하면 자막이 두 겹이 된다)
// withSubs=false 면 "편집을 거친 결과물인지"만 본다
export async function alreadyEdited(file: MediaFile, withSubs = true): Promise<boolean> {
  const meta = await loadMeta(file);
  return Boolean(meta && (!withSubs || meta.subs.length > 0));
}

export async function doSubtitle(file: MediaFile, burn: boolean, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const info = await probe(file.path);
  if (!info?.hasAudio) {
    return { content: `**${file.name}** 에는 소리가 없어서 받아쓸 말이 없어요. 나레이션이 들어간 파일로 해 볼까요?`, chips: ['폴더 확인해줘'] };
  }
  const segments = await transcribe(file.path, ctx, [0, burn && info.hasVideo ? 25 : 90]);
  if ('error' in segments) return failure('자막 만들기에 실패했어요', segments.error);
  const subs = splitForSubtitle(segments, (await currentDesign()).max);
  if (subs.length === 0) {
    return { content: `**${file.name}** 에서 말소리를 찾지 못해서 자막을 만들 수 없었어요.`, chips: ['폴더 확인해줘'] };
  }
  const srtPath = await uniquePath(OUT_DIR, `${stemOf(file)}_자막`, '.srt');
  await fs.writeFile(srtPath, toSrt(subs), 'utf-8');
  const preview = subs.slice(0, 5).map((s) => `\`${clock(s.start)}\` ${s.text}`).join('\n');
  const more = subs.length > 5 ? `\n… 외 ${subs.length - 5}줄` : '';

  if (!burn || !info.hasVideo) {
    const note = burn ? '\n\n소리만 있는 파일이라 영상에 넣지는 못했어요.' : '';
    return withFiles(
      {
        content: `자막 ${subs.length}줄을 만들었어요! 📝\n\n${preview}${more}\n\nSRT 파일로 드릴게요.${note}`,
        chips: info.hasVideo ? [`자막 넣어줘 ${file.name}`, `캡컷으로 보내줘 ${file.name}`] : ['폴더 확인해줘'],
      },
      srtPath
    );
  }

  // 자막을 굽지 않은 세로 바탕을 따로 남겨 둔다 (자막 수정·캡컷 내보내기에 쓴다)
  const isVertical = info.width === W && info.height === H;
  let base = file.path;
  if (!isVertical) {
    base = path.join(TMP_DIR, `base_${Date.now()}.mp4`);
    const conv = await runFfmpeg(
      ['-i', file.path, '-vf', `${verticalFilter('crop')},fps=30`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE_BASE, base],
      info.duration, ctx, '세로로 맞추는 중이에요', [25, 55]
    );
    if (!conv.ok) return failure('세로로 맞추는 단계에서 실패했어요', conv.out);
  }
  const assPath = await writeAss(subs);
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_자막`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', base, '-vf', `fps=30,${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    info.duration, ctx, '영상에 자막을 입히는 중이에요', [isVertical ? 25 : 55, 100]
  );
  await fs.rm(assPath, { force: true });
  if (!ok) return failure('자막을 영상에 넣는 데 실패했어요', out);
  await saveMeta(output, { source: file.path, base, subs });
  const name = path.basename(output);
  return withFiles(
    {
      content: `자막을 넣었어요! 🎬\n\n• 자막 ${subs.length}줄 (${(await currentDesign()).label}, ${(await currentFont()).label})\n• 걸린 시간 ${took(started)}${subtitleNote(subs)}`,
      chips: [`캡컷으로 보내줘 ${name}`, '완성본 폴더 보여줘'],
    },
    output, srtPath
  );
}

// 이미 만든 편집본의 자막 글자를 고쳐서 다시 렌더한다
export async function doFixSubtitle(
  file: MediaFile,
  replacements: Array<{ from: string; to: string }>,
  ctx: Ctx
): Promise<Reply> {
  const started = Date.now();
  const meta = await loadMeta(file);
  if (!meta || meta.subs.length === 0) {
    return {
      content: `**${file.name}** 은 제가 자막을 넣은 영상이 아니라서 글자만 따로 고칠 수가 없어요 🙏\n\n원본 영상으로 "자막 넣어줘" 를 먼저 해 주시면 그다음부터는 글자를 고칠 수 있어요.`,
      chips: [`자막 넣어줘 ${file.name}`],
    };
  }
  let changed = 0;
  const missed: string[] = [];
  let subs = meta.subs;
  for (const { from, to } of replacements) {
    if (!from) continue;
    const before = changed;
    subs = subs.map((s) => {
      if (!s.text.includes(from)) return s;
      changed += 1;
      return { ...s, text: s.text.split(from).join(to) };
    });
    if (changed === before) missed.push(from);
  }
  subs = subs.filter((s) => s.text.trim());
  if (changed === 0) {
    const lines = meta.subs.map((s) => `\`${clock(s.start)}\` ${s.text}`).join('\n');
    return {
      content: `자막에서 **${missed.join(', ')}** 을(를) 찾지 못했어요 🤔 지금 자막은 이래요.\n\n${lines}\n\n위에 적힌 그대로 "○○를 △△로 바꿔줘" 라고 말씀해 주세요.`,
      chips: [`캡컷으로 보내줘 ${file.name}`],
    };
  }
  const total = (await probe(meta.base))?.duration || 0;
  const assPath = await writeAss(subs, meta);
  const stem = stemOf(file).replace(/_수정(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_수정`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', meta.base, '-vf', `fps=30,${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    total, ctx, '고친 자막으로 다시 만드는 중이에요'
  );
  await fs.rm(assPath, { force: true });
  if (!ok) return failure('자막을 고쳐서 다시 만드는 데 실패했어요', out);
  await saveMeta(output, { ...meta, subs });
  const name = path.basename(output);
  const note = missed.length ? `\n\n참고로 **${missed.join(', ')}** 은(는) 자막에 없어서 건너뛰었어요.` : '';
  return withFiles(
    {
      content: `자막을 고쳐서 다시 만들었어요! ✏️ (${changed}곳, ${took(started)})\n\n${replacements.filter((r) => !missed.includes(r.from)).map((r) => `• ${r.from} → ${r.to || '(삭제)'}`).join('\n')}${note}`,
      chips: [`캡컷으로 보내줘 ${name}`, '완성본 폴더 보여줘'],
    },
    output
  );
}

// ───────────────────────── 한 번에 편집 ─────────────────────────

export async function doEdit(file: MediaFile, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const info = await probe(file.path);
  if (!info?.hasVideo) return failure(`${file.name} 은 영상이 아니에요`, '');
  await ensureStudio();
  const steps: string[] = [];

  // 1) 무음 컷 + 세로 변환을 한 번에 → 자막 없는 바탕 영상
  let keep: Array<[number, number]> = [];
  if (info.hasAudio) {
    ctx.progress('말소리가 없는 구간을 찾고 있어요', 2);
    keep = await keepIntervals(file.path, info.duration);
  }
  // 남는 길이가 절반도 안 되면 나레이션 영상이 아니라 현장음·B롤이다 → 자르면 영상이 망가지니 건너뛴다
  const quiet = info.hasAudio && keep.reduce((n, [a, b]) => n + (b - a), 0) < info.duration * 0.5;
  if (quiet) keep = [];
  const cuts = Math.max(0, keep.length - 1);
  const base = path.join(TMP_DIR, `base_${Date.now()}.mp4`);
  const vchain = `fps=30${cuts > 0 ? `,select='${keepExpr(keep)}',setpts=N/30/TB` : ''},${verticalFilter('crop')}`;
  const baseArgs =
    cuts > 0
      ? ['-i', file.path, '-filter_complex', `[0:v:0]${vchain}[v];[0:a:0]aselect='${keepExpr(keep)}',asetpts=N/SR/TB,aresample=48000[a]`, '-map', '[v]', '-map', '[a]', ...ENCODE_BASE, base]
      : ['-i', file.path, '-vf', vchain, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE_BASE, base];
  const keptSec = cuts > 0 ? keep.reduce((n, [a, b]) => n + (b - a), 0) : info.duration;
  const first = await runFfmpeg(baseArgs, keptSec, ctx, cuts > 0 ? '무음을 자르고 세로로 맞추는 중이에요' : '세로로 맞추는 중이에요', [5, 40]);
  if (!first.ok) return failure('영상을 다듬는 단계에서 실패했어요', first.out);
  steps.push(
    !info.hasAudio
      ? '무음 컷: 소리가 없는 영상이라 건너뛰었어요'
      : quiet
        ? '무음 컷: 말소리가 거의 없는 영상이라 자르지 않았어요'
        : cuts > 0
          ? `무음 컷: ${info.duration.toFixed(1)}초 → ${keptSec.toFixed(1)}초 (${cuts}곳)`
          : '무음 컷: 잘라낼 곳이 없었어요'
  );
  steps.push(info.width === W && info.height === H ? '세로 변환: 원본이 이미 세로였어요' : `세로 변환: ${info.width}×${info.height} → ${W}×${H}`);

  // 2) 받아쓰기 → 자막
  let subs: Segment[] = [];
  if (info.hasAudio) {
    const segments = await transcribe(base, ctx, [40, 55]);
    if (!('error' in segments)) subs = splitForSubtitle(segments, (await currentDesign()).max);
  }
  steps.push(subs.length > 0 ? `자막: ${subs.length}줄 (${(await currentDesign()).label}, ${(await currentFont()).label})` : '자막: 말소리가 없어서 넣지 않았어요');

  // 3) 최종 렌더
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_편집`, '.mp4');
  let vf = 'null';
  let assPath: string | null = null;
  if (subs.length > 0) {
    assPath = await writeAss(subs);
    vf = await assFilter(assPath);
  }
  const last = await runFfmpeg(
    ['-i', base, '-vf', vf, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    keptSec, ctx, subs.length > 0 ? '자막을 입혀 마무리하는 중이에요' : '마무리 렌더 중이에요', [55, 100]
  );
  if (assPath) await fs.rm(assPath, { force: true });
  if (!last.ok) return failure('마무리 렌더에서 실패했어요', last.out);
  await saveMeta(output, { source: file.path, base, subs });

  const name = path.basename(output);
  return withFiles(
    {
      content: `편집 끝났어요! 🎉\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n• 최종 ${keptSec.toFixed(1)}초, ${W}×${H}, 30fps\n• 걸린 시간 ${took(started)}${subtitleNote(subs)}\n\n아래 영상을 확인해 보세요. 컷이나 자막 위치를 직접 손보고 싶으시면 캡컷 프로젝트로 보내 드릴게요!`,
      chips: [`캡컷으로 보내줘 ${name}`, '완성본 폴더 보여줘', '다른 영상도 편집해줘'],
    },
    output
  );
}

// ───────────────────────── 나레이션 + 클립 → 릴스 ─────────────────────────

// 나레이션 길이에 맞춰 클립을 문장 경계에서 나눠 붙이고 자막을 입힌다
// weights: 컷마다 읽는 글의 길이(글자 수). 주면 그 비율대로 나레이션을 나눠서, 각 컷이 자기 문장이 나올 때 화면에 나온다.
export async function doReel(narration: MediaFile, clips: MediaFile[], ctx: Ctx, withSubs = true, weights?: number[]): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  const stamp = Date.now();
  const narrInfo = await probe(narration.path);
  if (!narrInfo?.hasAudio) return failure(`${narration.name} 에서 소리를 찾지 못했어요`, '');

  // 1) 나레이션 무음 정리 (템포)
  ctx.progress('나레이션 템포를 다듬는 중이에요', 3);
  const keep = await keepIntervals(narration.path, narrInfo.duration);
  const kept = keep.reduce((n, [a, b]) => n + (b - a), 0);
  const tighten = keep.length > 1 && kept >= narrInfo.duration * 0.5;
  const voice = path.join(TMP_DIR, `reel_${stamp}_voice.wav`);
  const voiceRun = await run('ffmpeg', [
    '-y', '-v', 'error', '-i', narration.path, '-vn',
    '-af', `${tighten ? `aselect='${keepExpr(keep)}',asetpts=N/SR/TB,` : ''}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000`,
    '-ar', '48000', '-ac', '2', voice,
  ]);
  if (!voiceRun.ok) return failure('나레이션을 다듬는 데 실패했어요', voiceRun.out);
  const total = (await probe(voice))?.duration || 0;
  if (total < 1) return failure('나레이션이 너무 짧아요', '');

  // 2) 받아쓰기 → 자막
  const segments = await transcribe(voice, ctx, [8, 25]);
  const sentences = 'error' in segments ? [] : segments;
  // withSubs=false 면 자막은 넣지 않는다 (다른 클립과 이어 붙인 뒤 한꺼번에 자막을 달 때)
  const subs = withSubs ? splitForSubtitle(sentences, (await currentDesign()).max) : [];

  // 3) 컷 나누기: 클립 수만큼 균등하게 나누되, 가까운 문장 끝에 맞춘다
  const n = clips.length;
  const bounds: number[] = [0];
  const useWeights = Array.isArray(weights) && weights.length === n && weights.every((w) => w > 0);
  const weightSum = useWeights ? weights!.reduce((a, b) => a + b, 0) : 0;
  let cumulative = 0;
  for (let i = 1; i < n; i++) {
    if (useWeights) cumulative += weights![i - 1];
    const ideal = useWeights ? (total * cumulative) / weightSum : (total * i) / n;
    const share = total / n;
    const snap = sentences.map((s) => s.end).filter((t) => Math.abs(t - ideal) <= share * 0.35 && t > bounds[bounds.length - 1] + 0.8 && t < total - 0.8);
    bounds.push(snap.length ? snap.reduce((best, t) => (Math.abs(t - ideal) < Math.abs(best - ideal) ? t : best)) : ideal);
  }
  // 마지막 컷은 말이 끝난 뒤에도 잠깐 더 보여 준다 (끝 장면이 뚝 끊기지 않게)
  const tail = 0.7;
  bounds.push(total + tail);

  // 4) 컷마다 세로 영상 조각을 만든다 (짧은 클립은 느리게, 그래도 모자라면 반복)
  const cuts: NonNullable<EditMeta['cuts']> = [];
  for (let i = 0; i < n; i++) {
    const clip = clips[i];
    const at = bounds[i];
    const d = Number((bounds[i + 1] - at).toFixed(3));
    const out = path.join(TMP_DIR, `reel_${stamp}_cut${String(i + 1).padStart(2, '0')}.mp4`);
    const scale = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`;
    let args: string[];
    if (clip.kind === 'image') {
      // 사진은 멈춰 있으면 밋밋해서 천천히 다가가거나(짝수 컷) 물러나는(홀수 컷) 움직임을 준다
      const frames = Math.max(2, Math.round(d * 30));
      const zoom = i % 2 === 0 ? `1+0.10*on/${frames}` : `1.10-0.10*on/${frames}`;
      const big = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},setsar=1`;
      args = [
        '-i', clip.path,
        '-vf', `${big},zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30,format=yuv420p`,
        '-frames:v', String(frames), '-an', ...ENCODE_BASE.slice(0, 8), out,
      ];
    } else {
      const info = await probe(clip.path);
      if (!info?.hasVideo) return failure(`${clip.name} 을 영상으로 읽지 못했어요`, '');
      // 1=그대로, 2=절반 속도(짧은 클립을 늘림), 1보다 작으면 빠르게(긴 클립을 줄여 끝까지 보여 줌, 최대 2배속)
      const speed = Math.min(2, Math.max(0.5, d / Math.max(0.1, info.duration)));
      const loop = d / speed > info.duration ? ['-stream_loop', '-1'] : [];
      args = [...loop, '-i', clip.path, '-vf', `setpts=${speed.toFixed(4)}*PTS,fps=30,${scale},format=yuv420p`, '-t', d.toFixed(3), '-an', ...ENCODE_BASE.slice(0, 8), out];
    }
    const cut = await runFfmpeg(args, d, ctx, `컷 ${i + 1}/${n} 준비 중이에요`, [25 + (35 * i) / n, 25 + (35 * (i + 1)) / n]);
    if (!cut.ok) return failure(`${clip.name} 컷을 만드는 데 실패했어요`, cut.out);
    cuts.push({ path: out, at, duration: d, name: clip.name });
  }

  // 5) 이어 붙이고 나레이션을 얹은 바탕 영상 → 자막을 입혀 완성
  const base = path.join(TMP_DIR, `reel_${stamp}_base.mp4`);
  const inputs = cuts.flatMap((c) => ['-i', c.path]);
  const concat = `${cuts.map((_, i) => `[${i}:v:0]`).join('')}concat=n=${n}:v=1:a=0[v];[${n}:a:0]apad=pad_dur=${tail}[a]`;
  const join = await runFfmpeg(
    [...inputs, '-i', voice, '-filter_complex', concat, '-map', '[v]', '-map', '[a]', '-t', (total + tail).toFixed(3), ...ENCODE_BASE, base],
    total, ctx, '컷을 이어 붙이는 중이에요', [60, 75]
  );
  if (!join.ok) return failure('컷을 이어 붙이는 데 실패했어요', join.out);

  const output = await uniquePath(OUT_DIR, `릴스_${stemOf(narration).slice(0, 24)}`, '.mp4');
  let assPath: string | null = null;
  let vf = 'null';
  if (subs.length > 0) {
    assPath = await writeAss(subs);
    vf = await assFilter(assPath);
  }
  const last = await runFfmpeg(
    ['-i', base, '-vf', vf, '-map', '0:v:0', '-map', '0:a:0', ...ENCODE, output],
    total, ctx, subs.length > 0 ? '자막을 입혀 마무리하는 중이에요' : '마무리 렌더 중이에요', [75, 100]
  );
  if (assPath) await fs.rm(assPath, { force: true });
  if (!last.ok) return failure('마무리 렌더에서 실패했어요', last.out);
  await saveMeta(output, { source: narration.path, base, subs, cuts, narration: voice });

  const table = cuts.map((c, i) => `| ${i + 1} | ${clock(c.at)}~${clock(c.at + c.duration)} | ${c.name} |`).join('\n');
  const name = path.basename(output);
  return withFiles(
    {
      content: `릴스 완성했어요! 🎉\n\n• 나레이션 ${narrInfo.duration.toFixed(1)}초${tighten ? ` → ${total.toFixed(1)}초 (무음 정리)` : ''}\n• 컷 ${n}개를 문장 끝에 맞춰 붙였어요\n• 걸린 시간 ${took(started)}\n\n| 컷 | 구간 | 클립 |\n|---|---|---|\n${table}${subtitleNote(subs)}\n\n컷 순서나 길이를 바꾸고 싶으시면 캡컷 프로젝트로 보내 드릴게요. 컷이 하나씩 따로 들어가요!`,
      chips: [`캡컷으로 보내줘 ${name}`, '완성본 폴더 보여줘'],
    },
    output
  );
}

// ───────────────────────── 제목·고지 문구 / 배경음악 / 속도 ─────────────────────────

// 화면 위 제목과 아래 작은 고지 문구를 입힌다. 자막을 넣은 편집본이면 자막과 함께 다시 렌더한다.
export async function doOverlay(file: MediaFile, text: { title?: string; notice?: string }, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  if (text.title === undefined && text.notice === undefined) {
    return { content: '어떤 문구를 넣을지 알려 주세요 🙂\n\n예: "제목 \'하루 97원 비타민C\' 넣어줘", "아래에 \'광고 포함\' 문구 넣어줘"' };
  }
  const old = await loadMeta(file);
  const meta: EditMeta = old
    ? { ...old, title: (text.title ?? old.title) || undefined, notice: (text.notice ?? old.notice) || undefined }
    : { source: file.path, base: file.path, subs: [], title: text.title || undefined, notice: text.notice || undefined };
  const removedOnly = !meta.title && !meta.notice;
  if (removedOnly && !old) return { content: '이 영상에는 뺄 제목이 없어요 🙂 (제목이 이미 구워진 다른 파일이면, 제목을 넣기 전 파일을 알려 주세요.)' };
  const total = (await probe(meta.base))?.duration || 0;
  const assPath = await writeAss(meta.subs, meta);
  const stem = stemOf(file).replace(/_문구(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_문구`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', meta.base, '-vf', `fps=30,${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output],
    total, ctx, '문구를 입히는 중이에요'
  );
  await fs.rm(assPath, { force: true });
  if (!ok) return failure('문구를 넣는 데 실패했어요', out);
  await saveMeta(output, meta);
  const lines = [meta.title ? `• 위쪽 제목: ${meta.title}` : '• 위쪽 제목: 없음 (뺐어요)', meta.notice ? `• 아래 문구: ${meta.notice}` : ''].filter(Boolean).join('\n');
  return withFiles(
    { content: `${text.title === '' ? '제목을 뺐어요! ✂️' : '문구를 넣었어요! ✍️'}\n\n${lines}\n• 걸린 시간 ${took(started)}\n\n문구를 바꾸고 싶으면 다시 말씀해 주세요. 같은 자리에 새 문구로 바꿔 드려요.`, chips: ['배경음악 넣어줘', `캡컷으로 보내줘 ${path.basename(output)}`] },
    output
  );
}

// 배경음악을 목소리보다 작게 깔아 준다 (영상 길이에 맞춰 반복, 끝은 서서히 줄임)
export async function doBgm(file: MediaFile, music: MediaFile, ctx: Ctx, volume = 0.14, once?: { at: number }): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  const info = await probe(file.path);
  if (!info?.hasVideo) return failure(`${file.name} 을 영상으로 읽지 못했어요`, '');
  const total = info.duration;
  // once: 나레이션·효과음처럼 한 번만, 정해진 시각(at 초)부터 얹는다 (반복·페이드 없음)
  const delay = once ? Math.max(0, Math.round(once.at * 1000)) : 0;
  const fade = once
    ? `volume=${volume},adelay=${delay}:all=1,apad`
    : `volume=${volume},afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, total - 1.8).toFixed(2)}:d=1.8`;
  const mixArgs = (src: string, hasAudio: boolean, out: string) => [
    '-i', src, ...(once ? [] : ['-stream_loop', '-1']), '-i', music.path,
    '-filter_complex', hasAudio
      ? once
        ? `[1:a]${fade}[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]`
        : // 말소리가 나올 때는 음악이 저절로 작아지게 (캡컷의 '오디오 더킹')
          `[1:a]${fade}[m];[0:a]asplit[v1][v2];[m][v2]sidechaincompress=threshold=0.02:ratio=5:attack=15:release=350[md];[v1][md]amix=inputs=2:duration=first:normalize=0[a]`
      : `[1:a]${fade}[a]`,
    '-map', '0:v:0', '-map', '[a]', '-t', total.toFixed(3), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', out,
  ];
  const tag = once ? '소리' : '배경음';
  const stem = stemOf(file).replace(/_(배경음|소리)(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_${tag}`, '.mp4');
  const { ok, out } = await runFfmpeg(mixArgs(file.path, info.hasAudio, output), total, ctx, '배경음악을 까는 중이에요', [0, 70]);
  if (!ok) return failure('배경음악을 넣는 데 실패했어요', out);
  // 자막을 고치거나 글꼴을 바꿔 다시 만들 때도 음악이 남도록, 바탕 영상에도 같은 음악을 넣어 둔다
  const meta = await loadMeta(file);
  if (meta) {
    const baseInfo = await probe(meta.base);
    const newBase = path.join(TMP_DIR, `bgm_${Date.now()}_base.mp4`);
    const again = await runFfmpeg(mixArgs(meta.base, Boolean(baseInfo?.hasAudio), newBase), total, ctx, '바탕 영상에도 음악을 넣는 중이에요', [70, 100]);
    if (again.ok) await saveMeta(output, { ...meta, base: newBase });
  }
  return withFiles(
    once ? { content: `소리를 얹었어요! 🔊\n\n• ${music.name} — ${once.at}초부터, 크기 ${volume}\n• 걸린 시간 ${took(started)}` } : { content: `배경음악을 넣었어요! 🎵\n\n• 음악: ${music.name} (목소리보다 작게, 끝은 서서히 줄였어요)\n• 걸린 시간 ${took(started)}\n\n음악이 크거나 작으면 "음악 더 작게" 처럼 말씀해 주세요.`, chips: ['음악 더 작게', '음악 더 크게'] },
    output
  );
}

// 재생 속도 바꾸기 (0.5 ~ 2배)
export async function doSpeed(file: MediaFile, factor: number, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  const f = Math.min(2, Math.max(0.5, factor));
  const info = await probe(file.path);
  if (!info) return failure(`${file.name} 을 읽지 못했어요`, '');
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_${f}배속`, '.mp4');
  const graph = info.hasAudio
    ? ['-filter_complex', `[0:v]setpts=PTS/${f},fps=30[v];[0:a]atempo=${f}[a]`, '-map', '[v]', '-map', '[a]']
    : ['-vf', `setpts=PTS/${f},fps=30`];
  const { ok, out } = await runFfmpeg(['-i', file.path, ...graph, ...ENCODE, output], info.duration / f, ctx, `${f}배속으로 바꾸는 중이에요`);
  if (!ok) return failure('속도를 바꾸는 데 실패했어요', out);
  return withFiles(
    { content: `${f}배속으로 바꿨어요! ⏩\n\n• ${info.duration.toFixed(1)}초 → ${(info.duration / f).toFixed(1)}초\n• 걸린 시간 ${took(started)}`, chips: ['완성본 폴더 보여줘'] },
    output
  );
}

// ───────────────────────── 세부 수정 창 ─────────────────────────

export interface EditInput {
  subs?: Segment[];
  title?: string;
  notice?: string;
  font?: string;
  design?: string;
  subY?: number | null; // null 이면 디자인 기본 위치로 되돌림
  subScale?: number | null;
  subColor?: string | null; // null 이면 디자인 색으로 되돌림
  accentColor?: string | null;
  edgeColor?: string | null;
  fx?: Fx; // 준 항목만 바꾼다 (빈 글자면 그 효과를 끔)
}

function mergeFx(old: Fx | undefined, next: Fx | undefined): Fx | undefined {
  if (!next) return old;
  const fx: Fx = { ...(old || {}) };
  for (const key of ['motion', 'transition', 'subAnim'] as const) {
    if (typeof next[key] === 'string') fx[key] = next[key] && next[key] !== 'none' ? next[key] : undefined;
  }
  if (typeof next.clean === 'boolean') fx.clean = next.clean || undefined;
  return Object.values(fx).some(Boolean) ? fx : undefined;
}

// 편집 창에서 보낸 위치·크기를 기록에 반영한다
function placed(input: EditInput, old: EditMeta | null): { subY?: number; subScale?: number; subColor?: string; accentColor?: string; edgeColor?: string; fx?: Fx } {
  const color = (v: string | null | undefined, was?: string) => (v === null ? undefined : typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : was);
  const subY = input.subY === null ? undefined : typeof input.subY === 'number' ? input.subY : old?.subY;
  const subScale = input.subScale === null ? undefined : typeof input.subScale === 'number' ? input.subScale : old?.subScale;
  return { subY, subScale, subColor: color(input.subColor, old?.subColor), accentColor: color(input.accentColor, old?.accentColor), edgeColor: color(input.edgeColor, old?.edgeColor), fx: mergeFx(old?.fx, input.fx) };
}

// 세부 수정 창이 처음 열릴 때 보여 줄 현재 상태
export async function editState(file: MediaFile) {
  const meta = await loadMeta(file);
  const info = await probe(meta?.base || file.path);
  return {
    name: file.name,
    path: file.path,
    hasMeta: Boolean(meta),
    duration: info?.duration || 0,
    cuts: await cutsOf(meta, meta?.base || file.path, info?.duration || 0),
    silences: await silencesOf(meta?.base || file.path, info?.duration || 0),
    subY: meta?.subY ?? null,
    subScale: meta?.subScale ?? null,
    subColor: meta?.subColor ?? null,
    accentColor: meta?.accentColor ?? null,
    edgeColor: meta?.edgeColor ?? null,
    fx: meta?.fx || {},
    transitions: FX_TRANSITIONS,
    subAnims: FX_SUB_ANIMS,
    narrated: Boolean(meta?.narration),
    subs: meta?.subs || [],
    title: meta?.title || '',
    notice: meta?.notice || '',
    font: meta?.font && SUB_FONTS.some((f) => f.key === meta.font) ? meta.font : (await currentFont()).key,
    design: meta?.design && SUB_DESIGNS.some((d) => d.key === meta.design) ? meta.design : (await currentDesign()).key,
    fonts: (await availableFonts()).map((f) => ({ key: f.key, label: f.label, name: f.name, file: path.join(FONTS_DIR, f.file) })),
    designs: SUB_DESIGNS.map((d) => ({ key: d.key, label: d.label, hint: d.hint, text: d.text, edge: d.edge, box: d.box, outline: d.outline, shadow: d.shadow, size: d.size, y: d.y, font: d.font, accent: d.accent, strongFont: d.strongFont, strongText: d.strongText, strongEdge: d.strongEdge, strongScale: d.strongScale })),
    // 미리보기용: 자막을 입히기 전의 바탕 영상과, 제목에 쓰는 글꼴 파일
    base: meta?.base && (await exists(meta.base)) ? meta.base : file.path,
    burned: !meta, // 바탕이 없으면 지금 영상에 이미 자막이 구워져 있을 수 있다
    width: info?.width || 1080,
    height: info?.height || 1920,
    titleFont: path.join(FONTS_DIR, 'Pretendard-ExtraBold.otf'),
    extraFonts: [
      { name: 'Black Han Sans', file: path.join(FONTS_DIR, 'BlackHanSans-Regular.ttf') },
      { name: 'Nanum Brush Script', file: path.join(FONTS_DIR, 'NanumBrushScript-Regular.ttf') },
      { name: 'Pretendard Bold', file: path.join(FONTS_DIR, 'Pretendard-Bold.otf') },
      { name: 'Pretendard Black', file: path.join(FONTS_DIR, 'Pretendard-Black.otf') },
    ],
  };
}

// ── 컷 단위 편집 ──
// 영상이 어디에서 컷이 바뀌는지 찾는다. 릴스처럼 컷 기록이 있으면 그것을 쓰고, 없으면 화면이 확 바뀌는 지점을 찾는다.
async function detectMarks(base: string, total: number): Promise<number[]> {
  const cache = path.join(META_DIR, `${path.basename(base)}.marks.json`);
  try {
    const saved = JSON.parse(await fs.readFile(cache, 'utf-8'));
    if (Array.isArray(saved.marks) && Math.abs(saved.total - total) < 0.05) return saved.marks;
  } catch {
    // 처음 보는 영상이면 새로 찾는다
  }
  const { out } = await run('ffmpeg', ['-hide_banner', '-i', base, '-vf', "select='gt(scene,0.30)',showinfo", '-an', '-f', 'null', '-'], 180000);
  const marks = [0];
  for (const m of out.matchAll(/pts_time:([\d.]+)/g)) {
    const t = Number(m[1]);
    if (t - marks[marks.length - 1] >= 0.7 && total - t >= 0.5) marks.push(Number(t.toFixed(3)));
  }
  await fs.mkdir(META_DIR, { recursive: true });
  await fs.writeFile(cache, JSON.stringify({ total, marks }), 'utf-8').catch(() => null);
  return marks;
}

async function cutsOf(meta: EditMeta | null, base: string, total: number): Promise<Array<{ start: number; end: number }>> {
  if (total <= 0) return [];
  let marks = meta?.marks?.length ? meta.marks : meta?.cuts?.length ? meta.cuts.map((c) => c.at) : await detectMarks(base, total);
  marks = marks.filter((t) => t >= 0 && t < total - 0.05).sort((a, b) => a - b);
  if (marks[0] !== 0) marks = [0, ...marks];
  return marks.map((start, i) => ({ start: Number(start.toFixed(3)), end: Number((i + 1 < marks.length ? marks[i + 1] : total).toFixed(3)) }));
}

// 말이 없는 구간(0.35초 이상)을 찾는다. 편집 창에서 보여 주고 골라서 자를 수 있게.
async function silencesOf(base: string, total: number): Promise<Array<{ start: number; end: number }>> {
  if (total <= 0) return [];
  const { out } = await run('ffmpeg', ['-hide_banner', '-i', base, '-vn', '-af', 'silencedetect=noise=-32dB:d=0.35', '-f', 'null', '-'], 120000);
  const starts = [...out.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...out.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  return starts
    .map((s, i) => ({ start: Number(s.toFixed(2)), end: Number(Math.min(total, ends[i] ?? total).toFixed(2)) }))
    .filter((r) => r.end - r.start >= 0.35);
}

// ── 템포 조이기: 컷마다 말이 시작되기 직전부터 끝난 직후까지만 남긴다 (AI 영상은 말 앞뒤로 멍하니 있는 시간이 길다) ──
// talk=true 인 컷은 말소리가 들리는 구간에 맞춰 자르고, 말이 없는 컷은 keep 초만 남긴다.
export async function doTighten(items: Array<{ file: MediaFile; talk: boolean; keep?: number }>, ctx: Ctx): Promise<Reply> {
  await ensureStudio();
  const model = await whisperModel();
  const outputs: string[] = [];
  const lines: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const { file, talk } = items[i];
    const info = await probe(file.path);
    const total = info?.duration || 0;
    if (!info?.hasVideo || total <= 0) return failure(`${file.name} 을 영상으로 읽지 못했어요`, '');
    let from = 0;
    let to = Math.min(total, Math.max(0.8, items[i].keep ?? 1.6));
    if (talk && info.hasAudio && model && hasTool('whisper-cli')) {
      // 낱말 단위로 받아써서 첫 낱말이 시작하는 때와 마지막 낱말이 끝나는 때를 찾는다
      const id = path.join(TMP_DIR, `tight_${Date.now()}_${i}`);
      await run('ffmpeg', ['-y', '-v', 'error', '-i', file.path, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', `${id}.wav`]);
      await run('whisper-cli', ['-m', model, '-l', 'ko', '-ml', '1', '-sow', '-osrt', '-of', id, '-np', `${id}.wav`]);
      const words = (await exists(`${id}.srt`)) ? parseSrt(await fs.readFile(`${id}.srt`, 'utf-8')).filter((w) => w.text.trim() && w.end > w.start) : [];
      await fs.rm(`${id}.wav`, { force: true });
      await fs.rm(`${id}.srt`, { force: true });
      if (words.length > 0) {
        from = Math.max(0, words[0].start - 0.25);
        to = Math.min(total, words[words.length - 1].end + 0.45);
      } else {
        to = total; // 말을 못 찾았으면 자르지 않는다
      }
    }
    else if (talk && info.hasAudio) {
      // 받아쓰기 도구가 없는 컴퓨터: 소리가 나는 구간(무음이 아닌 곳)의 처음과 끝으로 맞춘다
      const loud = await keepIntervals(file.path, total);
      if (loud.length > 0) {
        from = Math.max(0, loud[0][0] - 0.2);
        to = Math.min(total, loud[loud.length - 1][1] + 0.35);
        if (to - from < 0.6) {
          from = 0;
          to = total;
        }
      } else {
        to = total;
      }
    }
    const d = Number((to - from).toFixed(3));
    const out = await uniquePath(OUT_DIR, `${stemOf(file)}_조임`, '.mp4');
    const cut = await runFfmpeg(
      ['-ss', from.toFixed(3), '-i', file.path, '-t', d.toFixed(3), '-vf', 'fps=30,format=yuv420p', '-map', '0:v:0', '-map', '0:a:0?', '-af', `afade=t=in:d=0.04,afade=t=out:st=${Math.max(0, d - 0.06).toFixed(3)}:d=0.06`, ...ENCODE_BASE, out],
      d, ctx, `컷 ${i + 1}/${items.length} 길이를 조이는 중이에요`, [(100 * i) / items.length, (100 * (i + 1)) / items.length]
    );
    if (!cut.ok) return failure(`${file.name} 을 자르는 데 실패했어요`, cut.out);
    outputs.push(out);
    lines.push(`${i + 1}. ${file.name}: ${total.toFixed(1)}초 → ${d.toFixed(1)}초${talk ? ' (말에 맞춤)' : ''}`);
  }
  const before = (await Promise.all(items.map((it) => probe(it.file.path)))).reduce((n, p) => n + (p?.duration || 0), 0);
  const after = (await Promise.all(outputs.map((p) => probe(p)))).reduce((n, p) => n + (p?.duration || 0), 0);
  return withFiles({ content: `컷 ${items.length}개의 길이를 조였어요. 합계 ${before.toFixed(1)}초 → ${after.toFixed(1)}초\n${lines.join('\n')}\n\n이 파일들을 같은 순서로 merge 해.` }, ...outputs);
}

// ── 효과음: 크레딧 없이 바로 만들어 넣는 기본 효과음 ──
// whoosh(휙, 컷 전환) · pop(뿅, 등장) · ding(딩, 반전·깨달음) · thud(쿵, 강조) · click(딸깍) · wind(바람, 길이 지정) · riser(올라가는 긴장음) · sparkle(반짝)
const SFX: Record<string, (d: number) => { src: string; len: number }> = {
  whoosh: () => ({ len: 0.4, src: "anoisesrc=d=0.4:c=pink:a=0.9,bandpass=f=1400:w=1800,afade=t=in:d=0.22,afade=t=out:st=0.24:d=0.16,volume=1.6" }),
  pop: () => ({ len: 0.14, src: "sine=f=520:d=0.14,asetrate=44100*1.5,aresample=44100,afade=t=out:st=0.03:d=0.1,volume=1.4" }),
  ding: () => ({ len: 0.9, src: "sine=f=1568:d=0.9,afade=t=out:st=0.02:d=0.88,volume=0.9" }),
  thud: () => ({ len: 0.3, src: "sine=f=70:d=0.3,afade=t=out:st=0.03:d=0.27,volume=2.2" }),
  click: () => ({ len: 0.04, src: "anoisesrc=d=0.04:c=white:a=0.8,highpass=f=2500,afade=t=out:st=0.005:d=0.035,volume=1.2" }),
  wind: (d) => ({ len: d, src: `anoisesrc=d=${d.toFixed(2)}:c=brown:a=0.9,lowpass=f=520,tremolo=f=0.4:d=0.6,afade=t=in:d=${Math.min(0.8, d / 3).toFixed(2)},afade=t=out:st=${Math.max(0, d - Math.min(0.9, d / 3)).toFixed(2)}:d=${Math.min(0.9, d / 3).toFixed(2)},volume=1.3` }),
  riser: (d) => ({ len: d, src: `anoisesrc=d=${d.toFixed(2)}:c=pink:a=0.8,highpass=f=600,afade=t=in:d=${d.toFixed(2)}:curve=exp,volume=1.2` }),
  sparkle: () => ({ len: 0.7, src: "sine=f=2637:d=0.7,tremolo=f=18:d=0.8,afade=t=out:st=0.05:d=0.65,volume=0.6" }),
};
export const SFX_TYPES = Object.keys(SFX);

export async function doSfx(file: MediaFile, cues: Array<{ at: number; type: string; volume?: number; seconds?: number }>, ctx: Ctx): Promise<Reply> {
  await ensureStudio();
  const list = cues.filter((c) => SFX[c.type] && Number.isFinite(Number(c.at))).slice(0, 40);
  if (list.length === 0) return failure('넣을 효과음이 없어요', `쓸 수 있는 종류: ${SFX_TYPES.join(', ')}`);
  const mix = async (input: string, output: string, range: [number, number]): Promise<{ ok: boolean; out: string }> => {
    const info = await probe(input);
    const total = info?.duration || 0;
    const parts: string[] = [];
    const labels: string[] = [];
    list.forEach((c, n) => {
      const made = SFX[c.type](Math.min(8, Math.max(0.5, Number(c.seconds) || 2)));
      const delay = Math.max(0, Math.round(Number(c.at) * 1000));
      parts.push(`${made.src},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${Math.min(2, Math.max(0.1, c.volume ?? 0.5))},adelay=${delay}|${delay}[s${n}]`);
      labels.push(`[s${n}]`);
    });
    const voice = info?.hasAudio ? '[0:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[v0];' : `anullsrc=r=48000:cl=stereo,atrim=0:${total.toFixed(3)}[v0];`;
    const graph = `${voice}${parts.join(';')};[v0]${labels.join('')}amix=inputs=${labels.length + 1}:duration=first:normalize=0,alimiter=limit=0.95[a]`;
    return runFfmpeg(['-i', input, '-filter_complex', graph, '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', output], total, ctx, '효과음을 넣는 중이에요', range);
  };
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_효과음`, '.mp4');
  const meta = await loadMeta(file);
  const done = await mix(file.path, output, [0, meta ? 60 : 100]);
  if (!done.ok) return failure('효과음을 넣는 데 실패했어요', done.out);
  if (meta) {
    // 자막을 입히기 전 바탕에도 같은 효과음을 넣어 둔다 (나중에 자막을 고쳐 다시 만들어도 효과음이 남게)
    const newBase = path.join(TMP_DIR, `sfx_${Date.now()}_base.mp4`);
    const based = await mix(meta.base, newBase, [60, 100]);
    if (based.ok) await saveMeta(output, { ...meta, base: newBase });
  }
  return withFiles({ content: `효과음 ${list.length}개를 넣었어요: ${list.map((c) => `${clock(Number(c.at))} ${c.type}`).join(', ')}` }, output);
}

// 참고 영상 뜯어 보기: "이 영상처럼 만들고 싶어요"라고 영상을 줬을 때, 컷이 어디서 바뀌는지·컷마다 어떤 화면인지·무슨 말을 하는지를 뽑는다.
// 컷마다 한 장씩 뽑아 번호와 시간을 적은 모아보기 그림을 만들어 주면, 홍아린이 그 그림을 보고 구도와 자막 스타일을 읽는다.
export async function doAnalyzeReference(file: MediaFile, ctx: Ctx): Promise<Reply> {
  await ensureStudio();
  const info = await probe(file.path);
  const total = info?.duration || 0;
  if (!info?.hasVideo || total <= 0) return failure(`${file.name} 을 영상으로 읽지 못했어요`, '');
  ctx.progress('컷이 바뀌는 곳을 찾는 중이에요', 10);
  let marks = await detectMarks(file.path, total);
  // 한 컷으로만 잡히는 영상(말하는 사람을 길게 찍은 영상)은 3초마다 한 장씩 본다
  if (marks.length < 3) marks = Array.from({ length: Math.max(2, Math.ceil(total / 3)) }, (_, i) => Number((i * 3).toFixed(2))).filter((t) => t < total - 0.3);
  const cuts = marks.map((start, i) => ({ start, end: i + 1 < marks.length ? marks[i + 1] : total }));
  // 그림은 24장까지만 (컷이 더 많으면 고르게 골라서)
  const step = Math.max(1, Math.ceil(cuts.length / 24));
  const shown = cuts.map((c, i) => ({ ...c, n: i + 1 })).filter((_, i) => i % step === 0);
  const stamp = Date.now();
  const font = filterPath(path.join(FONTS_DIR, 'Pretendard-Bold.otf'));
  const frames: string[] = [];
  for (let i = 0; i < shown.length; i++) {
    const c = shown[i];
    const out = path.join(TMP_DIR, `ref_${stamp}_${String(i).padStart(2, '0')}.jpg`);
    const label = `${c.n}  ${clock(c.start)}  ${(c.end - c.start).toFixed(1)}s`.replace(/:/g, '\\:');
    const made = await run('ffmpeg', ['-y', '-v', 'error', '-ss', ((c.start + c.end) / 2).toFixed(2), '-i', file.path, '-frames:v', '1', '-vf', `scale=360:640:force_original_aspect_ratio=decrease,pad=360:640:(ow-iw)/2:(oh-ih)/2:black,drawbox=x=0:y=0:w=iw:h=44:color=black@0.75:t=fill,drawtext=fontfile='${font}':text='${label}':fontcolor=white:fontsize=28:x=10:y=8`, '-q:v', '3', out], 60000);
    if (made.ok) frames.push(out);
    ctx.progress('컷마다 장면을 뽑는 중이에요', 15 + (45 * (i + 1)) / shown.length);
  }
  if (frames.length === 0) return failure('장면을 뽑지 못했어요', '');
  const cols = Math.min(6, frames.length);
  const sheet = path.join(TMP_DIR, `참고영상_컷모음_${stamp.toString(36)}.jpg`);
  const tiled = await run('ffmpeg', ['-y', '-v', 'error', '-framerate', '1', '-i', path.join(TMP_DIR, `ref_${stamp}_%02d.jpg`), '-vf', `tile=${cols}x${Math.ceil(frames.length / cols)}`, '-frames:v', '1', '-q:v', '3', sheet], 60000);
  await Promise.all(frames.map((f) => fs.rm(f, { force: true })));
  // 무슨 말을 하는지
  let lines = '';
  if (info.hasAudio) {
    const heard = await transcribe(file.path, ctx, [60, 98]);
    if (!('error' in heard)) lines = heard.map((s) => `${clock(s.start)} ${s.text}`).join('\n');
  }
  const lengths = cuts.map((c) => c.end - c.start);
  const table = cuts.slice(0, 40).map((c, i) => `${i + 1}. ${clock(c.start)}~${clock(c.end)} (${(c.end - c.start).toFixed(1)}초)`).join('\n');
  const content = [
    `참고 영상 분석: ${file.name}`,
    `• 길이 ${total.toFixed(1)}초, ${info.width}×${info.height}, 컷 ${cuts.length}개, 컷 평균 ${(total / cuts.length).toFixed(1)}초 (가장 짧은 컷 ${Math.min(...lengths).toFixed(1)}초, 가장 긴 컷 ${Math.max(...lengths).toFixed(1)}초)`,
    `• 처음 3초 안의 컷 수: ${cuts.filter((c) => c.start < 3).length}개`,
    '',
    '컷 구간:',
    table,
    '',
    lines ? `들리는 말:\n${lines}` : '말소리는 찾지 못했어요 (음악만 있거나 소리가 없음).',
    '',
    `컷 모음 그림: ${tiled.ok ? sheet : '(만들지 못함)'} — Read 로 열어서 컷마다 구도·자막 모양·화면 구성을 직접 봐.`,
  ].join('\n');
  return tiled.ok ? withFiles({ content }, sheet) : { content };
}

// 편집 창에서 고른 구간들을 잘라 낸다 (소리와 그림을 함께). 자막과 컷 위치는 당겨진 만큼 따라온다.
export async function doCutRanges(file: MediaFile, ranges: Array<{ start: number; end: number }>, input: EditInput, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  const old = await loadMeta(file);
  const base = old?.base || file.path;
  const info = await probe(base);
  const total = info?.duration || 0;
  if (!info?.hasVideo || total <= 0) return failure(`${file.name} 을 읽지 못했어요`, '');
  // 말이 뚝 끊기지 않게 자르는 구간 양 끝을 0.08초씩 남긴다
  const cut = ranges
    .map((r) => ({ start: Math.max(0, Number(r.start) + 0.08), end: Math.min(total, Number(r.end) - 0.08) }))
    .filter((r) => r.end - r.start > 0.1)
    .sort((a, b) => a.start - b.start);
  if (cut.length === 0) return failure('자를 구간이 없어요', '');
  const keep: Array<[number, number]> = [];
  let cursor = 0;
  for (const r of cut) {
    if (r.start > cursor + 0.02) keep.push([cursor, r.start]);
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < total - 0.02) keep.push([cursor, total]);
  if (keep.length === 0) return failure('전부 잘려서 남는 부분이 없어요', '');
  const removedBefore = (t: number) => cut.reduce((n, r) => n + Math.max(0, Math.min(t, r.end) - r.start), 0);
  const moved = (t: number) => Number(Math.max(0, t - removedBefore(t)).toFixed(3));
  const newTotal = keep.reduce((n, [a, b]) => n + (b - a), 0);
  const stamp = Date.now();
  const newBase = path.join(TMP_DIR, `cutedit_${stamp}_base.mp4`);
  const parts: string[] = [];
  keep.forEach(([a, b], n) => {
    parts.push(`[0:v:0]trim=${a.toFixed(3)}:${b.toFixed(3)},setpts=PTS-STARTPTS,fps=30,format=yuv420p,setsar=1[v${n}]`);
    if (info.hasAudio) parts.push(`[0:a:0]atrim=${a.toFixed(3)}:${b.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000[a${n}]`);
  });
  parts.push(`${keep.map((_, n) => `[v${n}]${info.hasAudio ? `[a${n}]` : ''}`).join('')}concat=n=${keep.length}:v=1:a=${info.hasAudio ? 1 : 0}[v]${info.hasAudio ? '[a]' : ''}`);
  const joined = await runFfmpeg(['-i', base, '-filter_complex', parts.join(';'), '-map', '[v]', ...(info.hasAudio ? ['-map', '[a]'] : []), ...ENCODE_BASE, newBase], total, ctx, `말 없는 구간 ${cut.length}곳을 자르는 중이에요`, [0, 60]);
  if (!joined.ok) return failure('구간을 자르는 데 실패했어요', joined.out);
  if (input.font && SUB_FONTS.some((f) => f.key === input.font)) await setFont(input.font);
  if (input.design && SUB_DESIGNS.some((d) => d.key === input.design)) await setDesign(input.design);
  const subs: Segment[] = (input.subs ?? old?.subs ?? [])
    .map((s) => ({ start: moved(Number(s.start) || 0), end: moved(Number(s.end) || 0), text: String(s.text || '').trim(), ...(s.strong ? { strong: true } : {}) }))
    .filter((s) => s.text && s.end - s.start > 0.05)
    .sort((a, b) => a.start - b.start);
  const marks = (await cutsOf(old, base, total)).map((c) => moved(c.start)).filter((t, i, arr) => i === 0 || t - arr[i - 1] > 0.2);
  const meta: EditMeta = {
    ...(old || { source: file.path, base: newBase }),
    base: newBase,
    subs,
    title: (input.title ?? old?.title ?? '').trim() || undefined,
    notice: (input.notice ?? old?.notice ?? '').trim() || undefined,
    ...placed(input, old),
    marks,
    cuts: undefined,
  };
  const assPath = await writeAss(subs, meta);
  const stem = stemOf(file).replace(/_(수정|디자인|글꼴|문구|컷수정|무음컷)(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_무음컷`, '.mp4');
  const last = await runFfmpeg(['-i', newBase, '-vf', `${fxVideo(meta.fx, marks.map((m, k) => ({ start: m, end: k + 1 < marks.length ? marks[k + 1] : newTotal })), info.width || W, info.height || H)}${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...fxAudio(meta.fx), ...ENCODE, output], newTotal, ctx, '자막을 입혀 마무리하는 중이에요', [60, 100]);
  await fs.rm(assPath, { force: true });
  if (!last.ok) return failure('마무리에서 실패했어요', last.out);
  await saveMeta(output, meta);
  return withFiles({ content: `말 없는 구간 ${cut.length}곳을 잘랐어요. 길이 ${total.toFixed(1)}초 → ${newTotal.toFixed(1)}초 (${took(started)})` }, output);
}

export type CutAction = { op: 'replace'; index: number; media: MediaFile } | { op: 'remove'; index: number } | { op: 'move'; index: number; to: number };

// 세부 수정 창의 컷 편집: 한 컷을 다른 사진·영상으로 바꾸거나, 빼거나, 순서를 옮긴다.
// 바꾸기는 그 컷의 길이를 그대로 지키고 소리도 그대로 둔다 (나레이션·대사와 어긋나지 않게).
export async function doCutEdit(file: MediaFile, action: CutAction, input: EditInput, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  const old = await loadMeta(file);
  const base = old?.base || file.path;
  const info = await probe(base);
  const total = info?.duration || 0;
  if (!info?.hasVideo || total <= 0) return failure(`${file.name} 을 읽지 못했어요`, '');
  const cuts = await cutsOf(old, base, total);
  const i = action.index;
  if (!cuts[i]) return failure(`${i + 1}번째 컷이 없어요 (컷은 ${cuts.length}개예요)`, '');
  if (input.font && SUB_FONTS.some((f) => f.key === input.font)) await setFont(input.font);
  if (input.design && SUB_DESIGNS.some((d) => d.key === input.design)) await setDesign(input.design);
  let subs: Segment[] = (input.subs ?? old?.subs ?? [])
    .map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim(), ...(s.strong ? { strong: true } : {}) }))
    .filter((s) => s.text)
    .sort((a, b) => a.start - b.start);

  const stamp = Date.now();
  const newBase = path.join(TMP_DIR, `cutedit_${stamp}_base.mp4`);
  const width = info.width || W;
  const height = info.height || H;
  const vfix = 'fps=30,format=yuv420p,setsar=1';
  let marks = cuts.map((c) => c.start);
  let newTotal = total;
  let summary = '';

  if (action.op === 'replace') {
    const { start: a, end: b } = cuts[i];
    const d = Number((b - a).toFixed(3));
    const piece = path.join(TMP_DIR, `cutedit_${stamp}_piece.mp4`);
    const scale = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
    let args: string[];
    if (action.media.kind === 'image') {
      // 사진은 천천히 다가가는 움직임을 줘서 멈춘 화면처럼 보이지 않게 한다
      const frames = Math.max(2, Math.round(d * 30));
      const big = `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,crop=${width * 2}:${height * 2},setsar=1`;
      args = ['-i', action.media.path, '-vf', `${big},zoompan=z='1+0.08*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=30,format=yuv420p`, '-frames:v', String(frames), '-an', ...ENCODE_BASE.slice(0, 8), piece];
    } else if (action.media.kind === 'video') {
      const m = await probe(action.media.path);
      if (!m?.hasVideo) return failure(`${action.media.name} 을 영상으로 읽지 못했어요`, '');
      // 길이가 다르면 속도를 조금 바꿔 맞추고(0.5~2배), 그래도 모자라면 반복한다
      const speed = Math.min(2, Math.max(0.5, d / Math.max(0.1, m.duration)));
      const loop = d / speed > m.duration ? ['-stream_loop', '-1'] : [];
      args = [...loop, '-i', action.media.path, '-vf', `setpts=${speed.toFixed(4)}*PTS,fps=30,${scale},format=yuv420p`, '-t', d.toFixed(3), '-an', ...ENCODE_BASE.slice(0, 8), piece];
    } else {
      return failure('사진이나 영상으로만 바꿀 수 있어요', '');
    }
    const made = await runFfmpeg(args, d, ctx, `${i + 1}번째 컷에 넣을 화면을 준비하는 중이에요`, [0, 25]);
    if (!made.ok) return failure('바꿀 화면을 만드는 데 실패했어요', made.out);
    const parts: string[] = [];
    const labels: string[] = [];
    if (a > 0.02) {
      parts.push(`[0:v:0]trim=0:${a.toFixed(3)},setpts=PTS-STARTPTS,${vfix}[p0]`);
      labels.push('[p0]');
    }
    parts.push(`[1:v:0]${vfix}[p1]`);
    labels.push('[p1]');
    if (b < total - 0.02) {
      parts.push(`[0:v:0]trim=start=${b.toFixed(3)},setpts=PTS-STARTPTS,${vfix}[p2]`);
      labels.push('[p2]');
    }
    parts.push(`${labels.join('')}concat=n=${labels.length}:v=1:a=0[v]`);
    const joined = await runFfmpeg(['-i', base, '-i', piece, '-filter_complex', parts.join(';'), '-map', '[v]', '-map', '0:a:0?', '-t', total.toFixed(3), ...ENCODE_BASE, newBase], total, ctx, `${i + 1}번째 컷을 바꾸는 중이에요`, [25, 60]);
    await fs.rm(piece, { force: true });
    if (!joined.ok) return failure('컷을 바꾸는 데 실패했어요', joined.out);
    summary = `${i + 1}번째 컷(${clock(a)}~${clock(b)})을 "${action.media.name}" (으)로 바꿨어요. 길이와 소리는 그대로예요.`;
  } else {
    if (action.op === 'remove' && cuts.length < 2) return failure('컷이 하나뿐이라 뺄 수 없어요', '');
    const order = cuts.map((_, k) => k);
    if (action.op === 'remove') order.splice(i, 1);
    else {
      const to = Math.max(0, Math.min(cuts.length - 1, action.to));
      if (to === i) return failure('같은 자리예요', '');
      order.splice(i, 1);
      order.splice(to, 0, i);
    }
    // 나레이션을 깐 영상에서 순서만 바꿀 때는 그림만 옮기고 소리는 그대로 둔다 (말 순서가 뒤섞이지 않게)
    const pictureOnly = action.op === 'move' && Boolean(old?.narration);
    const withAudio = info.hasAudio && !pictureOnly;
    const parts: string[] = [];
    order.forEach((k, n) => {
      const { start: s, end: e } = cuts[k];
      parts.push(`[0:v:0]trim=${s.toFixed(3)}:${e.toFixed(3)},setpts=PTS-STARTPTS,${vfix}[v${n}]`);
      if (withAudio) parts.push(`[0:a:0]atrim=${s.toFixed(3)}:${e.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000[a${n}]`);
    });
    parts.push(`${order.map((_, n) => `[v${n}]${withAudio ? `[a${n}]` : ''}`).join('')}concat=n=${order.length}:v=1:a=${withAudio ? 1 : 0}[v]${withAudio ? '[a]' : ''}`);
    const maps = withAudio ? ['-map', '[v]', '-map', '[a]'] : ['-map', '[v]', '-map', '0:a:0?'];
    const joined = await runFfmpeg(['-i', base, '-filter_complex', parts.join(';'), ...maps, ...ENCODE_BASE, newBase], total, ctx, action.op === 'remove' ? `${i + 1}번째 컷을 빼는 중이에요` : '컷 순서를 바꾸는 중이에요', [0, 60]);
    if (!joined.ok) return failure(action.op === 'remove' ? '컷을 빼는 데 실패했어요' : '컷 순서를 바꾸는 데 실패했어요', joined.out);
    // 새 컷 시작 시각과, 컷마다 얼마나 옮겨졌는지
    const shift = new Map<number, number>();
    marks = [];
    let t = 0;
    for (const k of order) {
      marks.push(Number(t.toFixed(3)));
      shift.set(k, t - cuts[k].start);
      t += cuts[k].end - cuts[k].start;
    }
    newTotal = t;
    if (!pictureOnly) {
      // 자막도 자기 컷을 따라간다 (뺀 컷의 자막은 사라진다)
      subs = subs
        .map((s) => {
          const mid = (s.start + s.end) / 2;
          const k = cuts.findIndex((c) => mid >= c.start && mid < c.end);
          const move = shift.get(k);
          return move === undefined ? null : { ...s, start: Number(Math.max(0, s.start + move).toFixed(3)), end: Number(Math.min(newTotal, s.end + move).toFixed(3)) };
        })
        .filter((s): s is Segment => Boolean(s))
        .sort((a, b) => a.start - b.start);
    }
    summary = action.op === 'remove' ? `${i + 1}번째 컷을 뺐어요. 길이 ${total.toFixed(1)}초 → ${newTotal.toFixed(1)}초` : `${i + 1}번째 컷을 ${marks.length ? order.indexOf(i) + 1 : 1}번째로 옮겼어요.${pictureOnly ? ' 나레이션은 그대로 두고 그림만 옮겼어요.' : ''}`;
  }

  const meta: EditMeta = {
    ...(old || { source: file.path, base: newBase }),
    base: newBase,
    subs,
    title: (input.title ?? old?.title ?? '').trim() || undefined,
    notice: (input.notice ?? old?.notice ?? '').trim() || undefined,
    ...placed(input, old),
    marks,
    cuts: undefined, // 컷 파일 기록은 이제 맞지 않으니 지운다
  };
  const assPath = await writeAss(subs, meta);
  const stem = stemOf(file).replace(/_(수정|디자인|글꼴|문구|컷수정)(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_컷수정`, '.mp4');
  const last = await runFfmpeg(['-i', newBase, '-vf', `${fxVideo(meta.fx, marks.map((m, k) => ({ start: m, end: k + 1 < marks.length ? marks[k + 1] : newTotal })), info.width || W, info.height || H)}${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...fxAudio(meta.fx), ...ENCODE, output], newTotal, ctx, '자막을 입혀 마무리하는 중이에요', [60, 100]);
  await fs.rm(assPath, { force: true });
  if (!last.ok) return failure('마무리에서 실패했어요', last.out);
  await saveMeta(output, meta);
  return withFiles({ content: `${summary} (${took(started)})` }, output);
}

// 세부 수정 창의 "무음 구간 자르기": 자막을 입히기 전 바탕 영상에서 말이 없는 구간을 잘라 내고,
// 길이가 바뀌었으니 자막은 다시 받아써서 입힌다 (제목·문구는 그대로 다시 올린다).
export async function doEditSilence(file: MediaFile, ctx: Ctx): Promise<Reply> {
  const old = await loadMeta(file);
  const baseFile = (old?.base && (await fileFromPath(old.base))) || file;
  const cut = await doSilence(baseFile, { progress: (t, p) => ctx.progress?.(t, (p ?? 50) * 0.5) });
  const cutVideo = cut.files?.find((f) => f.kind === 'video');
  let current = cutVideo ? await fileFromPath(cutVideo.path) : null;
  if (!current) return cut;
  let files = [cutVideo!];
  if (old?.subs?.length) {
    const subbed = await doSubtitle(current, true, { progress: (t, p) => ctx.progress?.(t, 50 + (p ?? 50) * 0.35) });
    const v = subbed.files?.find((f) => f.kind === 'video');
    const next = v ? await fileFromPath(v.path) : null;
    if (v && next) {
      files = [v];
      current = next;
    }
  }
  if (old?.title || old?.notice) {
    const titled = await doOverlay(current, { title: old.title, notice: old.notice }, { progress: (t, p) => ctx.progress?.(t, 85 + (p ?? 50) * 0.15) });
    const v = titled.files?.find((f) => f.kind === 'video');
    if (v) files = [v];
  }
  return { content: `${cut.content.split('\n')[0]}\n\n길이가 바뀌어서 자막은 다시 받아써 입혔어요. 글자를 고쳐 두셨다면 한 번 더 확인해 주세요.`, files };
}

// 자막 강조: 줄 번호(1부터)는 강조 줄로, 낱말은 그 낱말만 강조색으로 바꿔서 다시 만든다.
export async function doEmphasis(file: MediaFile, pick: { lines?: number[]; words?: string[]; clear?: boolean }, ctx: Ctx): Promise<Reply> {
  const meta = await loadMeta(file);
  if (!meta || meta.subs.length === 0) return failure('이 영상에는 고칠 수 있는 자막이 없어요', '먼저 자막을 넣어 주세요.');
  const lines = new Set((pick.lines || []).map((n) => Number(n) - 1));
  const words = (pick.words || []).map((w) => String(w).replace(/\*/g, '').trim()).filter(Boolean);
  const subs = meta.subs.map((s, i) => {
    let text = pick.clear ? s.text.replace(/\*/g, '') : s.text;
    for (const w of words) {
      if (text.replace(/\*/g, '').includes(w) && !text.includes(`*${w}*`)) text = text.replace(/\*/g, '').split(w).join(`*${w}*`);
    }
    const strong = lines.has(i) ? true : pick.clear ? false : Boolean(s.strong);
    return { start: s.start, end: s.end, text, ...(strong ? { strong: true } : {}) };
  });
  const reply = await doApplyEdit(file, { subs }, ctx);
  if (!reply.files?.length) return reply;
  const strongCount = subs.filter((s) => s.strong).length;
  return { ...reply, content: `자막에 강조를 넣었어요! ✨ 강조 줄 ${strongCount}개${words.length ? `, 강조 낱말: ${words.join(' · ')}` : ''}` };
}

// 세부 수정 창에서 고친 자막·문구·글꼴·디자인으로 다시 만든다
export async function doApplyEdit(file: MediaFile, input: EditInput, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  await ensureStudio();
  const old = await loadMeta(file);
  const base = old?.base || file.path;
  const baseInfo = await probe(base);
  const total = baseInfo?.duration || 0;
  if (total <= 0) return failure(`${file.name} 을 읽지 못했어요`, '');
  if (input.font && SUB_FONTS.some((f) => f.key === input.font)) await setFont(input.font);
  if (input.design && SUB_DESIGNS.some((d) => d.key === input.design)) await setDesign(input.design);
  // 자막 정리: 빈 줄 제거, 시간순 정렬, 영상 길이 안으로, 서로 겹치지 않게
  let subs = (input.subs ?? old?.subs ?? [])
    .map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim(), ...(s.strong ? { strong: true } : {}) }))
    .filter((s) => s.text)
    .sort((a, b) => a.start - b.start);
  subs = subs.map((s, i) => {
    const start = Math.max(0, Math.min(total - 0.1, s.start));
    const limit = i + 1 < subs.length ? Math.max(start + 0.1, subs[i + 1].start) : total;
    const end = Math.min(limit, Math.max(start + 0.1, s.end));
    return { ...s, start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) };
  });
  const meta: EditMeta = {
    ...(old || { source: file.path, base }),
    base,
    subs,
    title: (input.title ?? old?.title ?? '').trim() || undefined,
    notice: (input.notice ?? old?.notice ?? '').trim() || undefined,
    ...placed(input, old),
  };
  const assPath = await writeAss(subs, meta);
  const stem = stemOf(file).replace(/_(수정|디자인|글꼴|문구)(_\d+)?$/, '');
  const output = await uniquePath(OUT_DIR, `${stem}_수정`, '.mp4');
  const { ok, out } = await runFfmpeg(
    ['-i', base, '-vf', `${fxVideo(meta.fx, await cutsOf(meta, base, total), baseInfo?.width || W, baseInfo?.height || H)}${await assFilter(assPath)}`, '-map', '0:v:0', '-map', '0:a:0?', ...fxAudio(meta.fx), ...ENCODE, output],
    total, ctx, '고친 내용으로 다시 만드는 중이에요'
  );
  await fs.rm(assPath, { force: true });
  if (!ok) return failure('다시 만드는 데 실패했어요', out);
  await saveMeta(output, meta);
  return withFiles({ content: `고친 내용으로 다시 만들었어요! (자막 ${subs.length}줄, ${took(started)})` }, output);
}

// ───────────────────────── 캡컷 프로젝트 ─────────────────────────

export async function doCapcut(file: MediaFile, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const drafts = await capcutDrafts();
  if (!drafts) {
    return {
      content: `캡컷 프로젝트 폴더를 찾지 못했어요 😢\n\n이 컴퓨터에 캡컷(CapCut)을 설치하고 한 번 실행해 주시면, 그다음부터 프로젝트로 보내 드릴 수 있어요.`,
      chips: ['완성본 폴더 보여줘'],
    };
  }
  const info = await probe(file.path);
  if (!info?.hasVideo) return failure(`${file.name} 은 영상이 아니라서 캡컷으로 보낼 수 없어요`, '');
  await ensureStudio();

  // 편집본이면 기록해 둔 "자막 없는 바탕 + 자막 목록"을 쓰고, 아니면 새로 준비한다
  let video = file.path;
  let subs: Segment[] = [];
  let cleanup: string | null = null;
  const meta = await loadMeta(file);
  if (meta) {
    video = meta.base;
    subs = meta.subs.map((s) => ({ ...s, text: s.text.replace(/\*/g, '') })); // 강조 표시(*)는 캡컷 글자에 넣지 않는다
    ctx.progress('편집해 둔 내용을 캡컷용으로 옮기는 중이에요', 30);
  } else {
    if (info.width !== W || info.height !== H) {
      const vertical = path.join(TMP_DIR, `capcut_${Date.now()}.mp4`);
      const conv = await runFfmpeg(
        ['-i', file.path, '-vf', `${verticalFilter('crop')},fps=30`, '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE_BASE, vertical],
        info.duration, ctx, '캡컷에 넣기 좋게 세로로 맞추는 중이에요', [0, 50]
      );
      if (!conv.ok) return failure('세로로 맞추는 단계에서 실패했어요', conv.out);
      video = vertical;
      cleanup = vertical;
    }
    if (info.hasAudio) {
      const segments = await transcribe(video, ctx, [50, 85]);
      if (!('error' in segments)) subs = splitForSubtitle(segments, (await currentDesign()).max);
    }
  }

  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const draftName = `숏폼_${stemOf(file).replace(/(_편집|_자막|_수정)(_\d+)?$/g, '').slice(0, 30)}_${stamp}`;
  const cuts = meta?.cuts && (await Promise.all(meta.cuts.map((c) => exists(c.path)))).every(Boolean) ? meta.cuts : undefined;
  const narration = cuts && meta?.narration && (await exists(meta.narration)) ? meta.narration : undefined;
  ctx.progress('캡컷 프로젝트를 만드는 중이에요', 90);
  const result = await writeCapcutDraft({ drafts, name: draftName, video, subs, cuts: narration ? cuts : undefined, narration }).catch((e: unknown) => ({
    error: e instanceof Error ? e.message : String(e),
  }));
  if (cleanup) await fs.rm(cleanup, { force: true });
  if ('error' in result) return failure('캡컷 프로젝트를 만드는 데 실패했어요', result.error);

  const tracks = result.tracks.map((t) => `• ${t.name}: ${t.count}개`).join('\n');
  return {
    content: `캡컷 프로젝트로 보내 드렸어요! ✂️\n\n**프로젝트 이름: ${draftName}**\n\n${tracks}\n• 길이 ${result.duration.toFixed(1)}초, 걸린 시간 ${took(started)}\n\n**여는 방법**\n1. 캡컷을 열어요 (이미 열려 있으면 껐다가 다시 켜 주세요)\n2. 프로젝트 목록에서 위 이름을 눌러요\n\n${subs.length > 0 ? '자막이 한 줄씩 따로 들어가 있어서 글자·위치·시간을 바로 고칠 수 있어요. ' : ''}글꼴만 캡컷에서 직접 골라 주세요 (Pretendard ExtraBold 추천). 캡컷 안에서는 캡컷 내장 글꼴만 자동으로 지정할 수 있어서요.`,
    chips: ['캡컷 열어줘', '완성본 폴더 보여줘', '다른 영상도 편집해줘'],
  };
}

// 캡컷 프로젝트 폴더를 찾는다. 내보낼 때마다 새로 찾는다 — 프로그램을 켠 뒤에 캡컷을 설치하거나
// 캡컷 설정에서 저장 위치를 바꿔도 다시 켤 필요가 없게.
//   1) 캡컷 설정 파일에 적힌 위치 (사용자가 저장 위치를 옮겼으면 여기가 맞다)
//   2) 기본 위치
// 둘 다 없으면 null (캡컷이 없거나 한 번도 실행하지 않은 것).
export async function capcutDrafts(): Promise<string | null> {
  const setting = await fs.readFile(path.join(CAPCUT_DATA, 'Config', 'globalSetting'), 'utf-8').catch(() => '');
  const fromSetting = parseDraftPath(setting);
  const candidates = [fromSetting && path.normalize(fromSetting), path.join(CAPCUT_DATA, 'Projects', 'com.lveditor.draft')];
  for (const dir of candidates) {
    if (dir && (await fs.stat(dir).then((st) => st.isDirectory(), () => false))) return dir;
  }
  return null;
}

// 윈도우에서 캡컷을 여는 데 쓸 파일을 찾는다. 설치 위치는 사람마다(그리고 캡컷 버전마다) 다를 수 있어서
// 기본 설치 위치를 먼저 보고, 없으면 설치할 때 생기는 바로가기(시작 메뉴 · 바탕 화면)를 찾는다.
async function capcutLauncherWin(): Promise<string | null> {
  const local = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
  const roaming = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
  const exe = path.join(local, 'CapCut', 'Apps', 'CapCut.exe');
  if (await exists(exe)) return exe;
  const shortcutDirs = [
    path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(HOME, 'Desktop'),
    path.join(HOME, 'OneDrive', 'Desktop'),
    path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
  ];
  for (const dir of shortcutDirs) {
    // 시작 메뉴는 "CapCut" 폴더 안에 바로가기가 있을 수 있어서 한 단계 아래까지 본다
    const top = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = top.filter((e) => e.isFile()).map((e) => path.join(dir, e.name));
    for (const sub of top.filter((e) => e.isDirectory() && /capcut/i.test(e.name))) {
      for (const name of await fs.readdir(path.join(dir, sub.name)).catch(() => [] as string[])) files.push(path.join(dir, sub.name, name));
    }
    const hit = files.find((f) => /^capcut.*\.lnk$/i.test(path.basename(f)) && !/uninstall|제거/i.test(path.basename(f)));
    if (hit) return hit;
  }
  return null;
}

// 캡컷에 올릴 수 있는 길이를 잰다. 파일 전체 길이는 소리까지 포함해서 영상보다 살짝 길 수 있는데,
// 캡컷은 영상 길이를 넘는 구간을 거부한다. 그래서 영상 줄기의 길이를 우선 쓰고 프레임 하나만큼(0.04초) 여유를 뺀다.
async function capcutMeasure(filePath: string): Promise<{ width: number; height: number; fileSec: number; usableSec: number }> {
  const { out } = await run(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,duration', '-show_entries', 'format=duration', '-of', 'json', filePath],
    60000
  );
  let data: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> } = {};
  try {
    data = JSON.parse(out);
  } catch {
    return { width: 0, height: 0, fileSec: 0, usableSec: 0 };
  }
  const stream = data.streams?.[0] || {};
  const whole = Number(data.format?.duration) || 0;
  const picture = Number(stream.duration) || 0;
  const lengths = [whole, picture].filter((d) => d > 0);
  const usableSec = lengths.length > 0 ? Math.max(0, Math.min(...lengths) - 0.04) : 0;
  return { width: Number(stream.width) || 0, height: Number(stream.height) || 0, fileSec: whole || picture, usableSec };
}

// 이 컴퓨터에 있는 캡컷 프로젝트 하나를 골라 버전·플랫폼 값을 빌려 온다 (캡컷이 "다른 곳에서 온 프로젝트"로 보지 않게)
async function capcutReference(drafts: string, skipName: string): Promise<Record<string, unknown> | null> {
  const names = (await fs.readdir(drafts).catch(() => [] as string[])).sort().reverse();
  for (const name of names) {
    if (name === skipName) continue;
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(path.join(drafts, name, 'draft_info.json'), 'utf-8'));
      if (usableReference(parsed)) return parsed;
    } catch {
      // 프로젝트 폴더가 아니거나 읽을 수 없는 파일이면 다음 것을 본다
    }
  }
  return null;
}

// 캡컷 프로젝트 폴더를 만든다: 소재를 폴더 안으로 복사하고, 프로젝트 파일 세 개와 표지를 쓴다.
// 내용은 capcutDraft.ts 의 buildDraft 가 만든다. 도중에 실패하면 반쯤 만든 폴더를 지우고 오류를 던진다.
export async function writeCapcutDraft(spec: {
  drafts: string; // 캡컷 프로젝트 폴더 (capcutDrafts() 로 찾은 곳)
  name: string;
  video: string;
  subs: Segment[];
  cuts?: Array<{ path: string; duration: number }>;
  narration?: string;
}): Promise<{ duration: number; tracks: Array<{ name: string; count: number }> }> {
  const dir = path.join(spec.drafts, spec.name);
  const materials = path.join(dir, 'materials'); // 소재는 프로젝트 폴더 안에 둔다 (맥 캡컷은 샌드박스 앱이라 바깥 파일을 못 읽는다)
  const totalSec = (await capcutMeasure(spec.video)).usableSec;
  if (totalSec <= 0) throw new Error('영상 길이를 읽지 못했어요');
  await fs.rm(dir, { recursive: true, force: true });
  try {
    await fs.mkdir(materials, { recursive: true });
    const clips: DraftClip[] = [];
    let audio: DraftAudio | undefined;
    if (spec.cuts && spec.narration) {
      // 나레이션 릴스: 컷을 하나씩 따로 넣고 나레이션은 오디오 트랙으로
      for (const [i, cut] of spec.cuts.entries()) {
        const local = path.join(materials, `cut${String(i + 1).padStart(2, '0')}.mp4`);
        await fs.copyFile(cut.path, local);
        clips.push({ path: local, ...(await capcutMeasure(local)), wantSec: cut.duration, volume: 0 });
      }
      const localAudio = path.join(materials, `narration${path.extname(spec.narration) || '.wav'}`);
      await fs.copyFile(spec.narration, localAudio);
      const measured = await capcutMeasure(localAudio);
      audio = { path: localAudio, fileSec: measured.fileSec, usableSec: measured.usableSec };
    } else {
      const local = path.join(materials, 'video.mp4');
      await fs.copyFile(spec.video, local);
      clips.push({ path: local, ...(await capcutMeasure(local)), volume: 1 });
    }
    const made = buildDraft({
      name: spec.name, dir, width: W, height: H, clips, totalSec, subs: spec.subs, narration: audio,
      reference: await capcutReference(spec.drafts, spec.name),
    });
    if (made.counts.video === 0) throw new Error('캡컷에 넣을 영상 조각이 없어요');
    const text = JSON.stringify(made.content);
    await fs.writeFile(path.join(dir, 'draft_info.json'), text, 'utf-8');
    await fs.writeFile(path.join(dir, 'draft_content.json'), text, 'utf-8');
    await fs.writeFile(path.join(dir, 'draft_meta_info.json'), JSON.stringify(made.meta), 'utf-8');
    // 프로젝트 목록에 보이는 표지. 못 만들어도 프로젝트는 열린다
    await run('ffmpeg', ['-y', '-v', 'error', '-ss', '0.5', '-i', clips[0].path, '-vf', 'scale=360:-2', '-frames:v', '1', path.join(dir, 'draft_cover.jpg')], 60000);
    const tracks = [{ name: '영상 트랙(01_영상)', count: made.counts.video }];
    if (spec.subs.length > 0) tracks.push({ name: '자막 트랙(04_자막)', count: made.counts.subs });
    if (made.counts.narration > 0) tracks.push({ name: '나레이션 트랙(08_나레이션)', count: made.counts.narration });
    return { duration: made.durationSec, tracks };
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

export async function openCapcut(): Promise<Reply> {
  const opened = '캡컷을 열었어요! 프로젝트 목록 맨 위쪽에서 방금 보낸 프로젝트를 찾아 주세요 😊';
  if (IS_WIN) {
    const launcher = await capcutLauncherWin();
    if (!launcher) {
      return { content: '캡컷이 설치된 위치를 찾지 못했어요 😢\n\n시작 메뉴에서 캡컷(CapCut)을 직접 열어 주세요. 프로젝트 목록 맨 위쪽에 방금 보낸 프로젝트가 있어요.', chips: ['완성본 폴더 보여줘'] };
    }
    // 탐색기에 맡기면 실행 파일이든 바로가기든 더블클릭한 것처럼 열린다
    spawn('explorer.exe', [launcher], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return { content: opened, chips: ['다른 영상도 편집해줘'] };
  }
  const { ok, out } = await run('/usr/bin/open', ['-a', 'CapCut'], 15000);
  if (!ok) return failure('캡컷을 열지 못했어요', out);
  return { content: opened, chips: ['다른 영상도 편집해줘'] };
}

// ───────────────────────── 구간 자르기 · 썸네일 · 음성 추출 · 보내기 ─────────────────────────

export function parseRange(message: string, duration: number): [number, number] | null {
  const m = norm(message);
  const num = (s: string) => {
    const mmss = s.match(/(\d+)\s*[:분]\s*(\d+(?:\.\d+)?)/);
    return mmss ? Number(mmss[1]) * 60 + Number(mmss[2]) : Number(s.match(/\d+(?:\.\d+)?/)?.[0]);
  };
  const T = '(\\d+\\s*[:분]\\s*\\d+(?:\\.\\d+)?\\s*초?|\\d+(?:\\.\\d+)?\\s*초)';
  let hit = m.match(new RegExp(`${T}\\s*(?:부터|에서|~|-)\\s*${T}`));
  if (hit) return [num(hit[1]), Math.min(duration, num(hit[2]))];
  hit = m.match(new RegExp(`(?:앞|처음|초반)\\s*${T}\\s*(?:만|까지만)`));
  if (hit) return [0, Math.min(duration, num(hit[1]))];
  hit = m.match(new RegExp(`(?:뒤|끝|마지막)\\s*${T}\\s*만`));
  if (hit) return [Math.max(0, duration - num(hit[1])), duration];
  hit = m.match(new RegExp(`(?:앞|처음|초반)(?:에서|의|부분)?\\s*${T}`));
  if (hit) return [Math.min(duration, num(hit[1])), duration]; // "앞 3초 잘라줘" → 앞을 버린다
  hit = m.match(new RegExp(`(?:뒤|끝|마지막)(?:에서|의|부분)?\\s*${T}`));
  if (hit) return [0, Math.max(0, duration - num(hit[1]))];
  hit = m.match(new RegExp(`${T}\\s*(?:부터|이후)`));
  if (hit) return [num(hit[1]), duration];
  hit = m.match(new RegExp(`${T}\\s*까지`));
  if (hit) return [0, Math.min(duration, num(hit[1]))];
  return null;
}

export async function doTrim(file: MediaFile, start: number, end: number, ctx: Ctx): Promise<Reply> {
  const started = Date.now();
  const info = await probe(file.path);
  if (!info) return failure(`${file.name} 을 읽지 못했어요`, '');
  const a = Math.max(0, start);
  const b = Math.min(info.duration, end);
  if (!(b - a > 0.1)) {
    return { content: `자를 구간이 맞지 않아요 🤔 이 파일은 ${info.duration.toFixed(1)}초짜리예요. "3초부터 10초까지" 처럼 말씀해 주세요.`, chips: [`영상 정보 확인해줘 ${file.name}`] };
  }
  const isVideo = info.hasVideo;
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_${a.toFixed(0)}-${b.toFixed(0)}초`, isVideo ? '.mp4' : '.wav');
  const args = isVideo
    ? ['-ss', a.toFixed(3), '-t', (b - a).toFixed(3), '-i', file.path, '-vf', 'fps=30', '-map', '0:v:0', '-map', '0:a:0?', ...ENCODE, output]
    : ['-ss', a.toFixed(3), '-t', (b - a).toFixed(3), '-i', file.path, '-vn', '-ar', '48000', output];
  const { ok, out } = await runFfmpeg(args, b - a, ctx, '원하시는 구간만 잘라내는 중이에요');
  if (!ok) return failure('구간 자르기에 실패했어요', out);
  const name = path.basename(output);
  return withFiles(
    {
      content: `${a.toFixed(1)}초부터 ${b.toFixed(1)}초까지만 남겼어요! ✂️ (${(b - a).toFixed(1)}초, ${took(started)})`,
      chips: isVideo ? [`이 영상 편집해줘 ${name}`, `자막 넣어줘 ${name}`] : [`받아쓰기 해줘 ${name}`],
    },
    output
  );
}

export async function doThumbnail(file: MediaFile, at: number | null): Promise<Reply> {
  const info = await probe(file.path);
  if (!info?.hasVideo) return failure(`${file.name} 은 영상이 아니라서 장면을 뽑을 수 없어요`, '');
  const t = Math.max(0, Math.min(info.duration - 0.05, at ?? Math.min(1, info.duration / 3)));
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_장면_${t.toFixed(0)}초`, '.jpg');
  const { ok, out } = await run('ffmpeg', ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', file.path, '-frames:v', '1', '-q:v', '2', output]);
  if (!ok) return failure('장면을 뽑지 못했어요', out);
  return withFiles(
    { content: `${t.toFixed(1)}초 장면을 이미지로 뽑았어요! 🖼️ 다른 순간이 좋으시면 "5초 장면으로" 처럼 말씀해 주세요.`, chips: [`썸네일 뽑아줘 ${file.name} ${Math.round(info.duration / 2)}초`] },
    output
  );
}

export async function doExtractAudio(file: MediaFile, ctx: Ctx): Promise<Reply> {
  const info = await probe(file.path);
  if (!info?.hasAudio) return { content: `**${file.name}** 에는 소리가 없어요.`, chips: ['폴더 확인해줘'] };
  const output = await uniquePath(OUT_DIR, `${stemOf(file)}_음성`, '.mp3');
  const { ok, out } = await runFfmpeg(['-i', file.path, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '48000', output], info.duration, ctx, '소리만 꺼내는 중이에요');
  if (!ok) return failure('음성 추출에 실패했어요', out);
  const name = path.basename(output);
  return withFiles({ content: '소리만 MP3 로 꺼냈어요! 🎧', chips: [`받아쓰기 해줘 ${name}`, `무음 제거해줘 ${name}`] }, output);
}

export async function doSend(files: MediaFile[]): Promise<Reply> {
  const total = files.reduce((n, f) => n + f.size, 0);
  const content =
    files.length === 1
      ? `여기 있어요! 📎 **${files[0].name}** (${fmtSize(files[0].size)})\n\n저장 버튼을 누르면 내려받으실 수 있어요.`
      : `파일 ${files.length}개 보내 드려요! 📎 (모두 ${fmtSize(total)})`;
  const first = files[0];
  const chips = first.kind === 'video' ? [`이 영상 편집해줘 ${first.name}`, `캡컷으로 보내줘 ${first.name}`] : first.kind === 'audio' ? [`받아쓰기 해줘 ${first.name}`] : ['폴더 확인해줘'];
  return withFiles({ content, chips }, ...files.map((f) => f.path));
}

// ───────────────────────── 지침 · 기획안 ─────────────────────────

// 프로젝트 폴더의 지침 원본 중 읽을 수 있는 것(iCloud 가 비우지 않은 것)만 사본 폴더로 가져온다
async function syncGuides(): Promise<void> {
  const names = (await fs.readdir(GUIDE_SOURCE).catch(() => [] as string[])).filter((n) => n.endsWith('.md'));
  const cloud = await cloudOnlySet(names.map((n) => path.join(GUIDE_SOURCE, n)));
  await syncGuideFiles(GUIDE_SOURCE, GUIDE_DIR, (source) => cloud.has(source)).catch(() => {});
}

export async function listGuides(): Promise<Array<{ name: string; path: string }>> {
  await syncGuides();
  const items = await fs.readdir(GUIDE_DIR).catch(() => [] as string[]);
  return items.filter((n) => n.endsWith('.md')).sort().map((n) => ({ name: nfc(n), path: path.join(GUIDE_DIR, n) }));
}

export async function doGuide(message: string): Promise<Reply> {
  const guides = await listGuides();
  const m = norm(message);
  const keys: Array<[RegExp, string]> = [
    [/기획안|1단계|스토리|대본/, '01_'], [/인물|시트|3단계/, '02_'], [/프롬프트|2단계/, '03_'],
    [/검산|점검|초수|금지어/, '04_'], [/레퍼런스|분석/, '05_'], [/양식|빈/, '06_'],
    [/소구점|형식/, '07_'], [/구도|얼굴|포스터|화질|품질/, '08_'], [/템포|효과음|편집|자막/, '09_'],
  ];
  const prefix = keys.find(([re]) => re.test(m))?.[1];
  const guide = prefix ? guides.find((g) => g.name.startsWith(prefix)) : null;
  if (!guide) {
    return {
      content: `제작 지침은 이렇게 준비돼 있어요 📚\n\n${guides.map((g) => `• ${g.name.replace(/\.md$/, '')}`).join('\n')}\n\n어떤 지침을 보여 드릴까요?`,
      chips: ['기획안 지침 보여줘', '영상 프롬프트 지침 보여줘', '검산 지침 보여줘', '인물 시트 지침 보여줘'],
    };
  }
  const text = await fs.readFile(guide.path, 'utf-8');
  return { content: `**${guide.name.replace(/\.md$/, '')}** 이에요 📖\n\n${text}`, chips: ['기획안 작성해줘', '지침 보기'] };
}

export const PLAN_FORM = `좋아요, 기획안 같이 만들어 봐요! ✍️ 아래 내용만 알려 주세요.

\`\`\`
제품: (제품 이름과 한 줄 특징)
타겟: (누가, 어떤 상황에서)
유형: 제품이 해결사 / 사용 전후 / 추천받는 상황
길이: 48초 / 64초
\`\`\`

다 채우지 않아도 괜찮아요. 제품만 알려 주셔도 나머지는 제가 제안해 드릴게요.`;

// 기획안 등 긴 글을 파일로 저장해 채팅에 붙인다
export async function savePlan(title: string, markdown: string): Promise<Attachment | null> {
  const date = new Date().toLocaleDateString('sv-SE');
  const stem = `${title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30)}_${date}`;
  const output = await uniquePath(PLAN_DIR, stem, '.md');
  await fs.writeFile(output, markdown, 'utf-8');
  return attach(output);
}

// 두뇌(Claude)를 쓸 수 없을 때: 양식에 기본 정보만 채운 틀을 저장한다
export async function doPlanTemplate(message: string): Promise<Reply> {
  const field = (label: string) => message.match(new RegExp(`${label}\\s*[:：]\\s*(.+)`))?.[1]?.trim();
  const product = field('제품');
  if (!product) return { content: PLAN_FORM, chips: ['유형 설명해줘', '지침 보기'] };
  const target = field('타겟') || '(미정)';
  const type = field('유형') || '제품이 해결사';
  const seconds = Number(field('길이')?.match(/\d+/)?.[0] || 48);
  const count = Math.round(seconds / 8);
  let template: string;
  try {
    template = await fs.readFile(path.join(GUIDE_DIR, '06_기획안_빈양식.md'), 'utf-8');
  } catch {
    return failure('기획안 빈양식을 찾지 못했어요', short(GUIDE_DIR));
  }
  const name = product.split(/[,(（]/)[0].trim().slice(0, 20);
  const filled = template
    .replace('# NN. "별칭" 편 (48초)', `# 01. "${name}" 편 (${seconds}초)`)
    .replace('유형: / 길이: / 생성 수: / 비율: 9:16', `유형: ${type} / 길이: ${seconds}초 / 생성 수: ${count}생성 × 8초 / 비율: 9:16`)
    .replace('| **제품** | | (', `| **제품** | ${product} | (`)
    .replace('## 대본 (48초)', `## 대본 (${seconds}초)`)
    .replace('## 제작 안내', `타겟: ${target}\n\n## 제작 안내`);
  const file = await savePlan(`기획안_${name}`, filled);
  return {
    content: `기획안 틀을 만들어 드렸어요 📄\n\n| 항목 | 값 |\n|---|---|\n| 제품 | ${product} |\n| 타겟 | ${target} |\n| 유형 | ${type} |\n| 길이 | ${seconds}초 (${count}생성 × 8초) |\n\n지금은 글쓰기 두뇌(Claude)에 연결이 안 돼서 양식에 기본 정보만 채웠어요. 연결되면 스토리와 대사까지 써 드릴게요.`,
    chips: ['지침 보기', '유형 설명해줘'],
    files: file ? [file] : [],
  };
}

// ───────────────────────── 파일을 골라야 할 때 ─────────────────────────

export function askFile(command: string, lead: string, all: MediaFile[], kinds: FileKind[]): Reply {
  const candidates = all
    .filter((f) => kinds.includes(f.kind) && ['받은파일', '완성본', 'clips', '녹음'].includes(f.dir))
    .sort((a, b) => b.mtime - a.mtime);
  if (candidates.length === 0) {
    return {
      content: `${lead}\n\n그런데 아직 쓸 수 있는 파일이 없어요. 아래 **＋ 버튼**을 누르거나 파일을 채팅창에 끌어다 놓아서 보내 주세요! 📎`,
      chips: ['폴더 확인해줘'],
    };
  }
  const shown = candidates.slice(0, 12);
  const lines = shown.map((f) => `• ${f.name} (${f.dir}, ${fmtSize(f.size)})${f.cloudOnly ? ' ☁️' : ''}`);
  const rest = candidates.length > shown.length ? `\n… 외 ${candidates.length - shown.length}개` : '';
  const first = /받아쓰기|무음/.test(command) ? 'audio' : 'video';
  const chips = candidates
    .filter((f) => f.name.length <= 30 && !f.cloudOnly)
    .sort((a, b) => Number(b.kind === first) - Number(a.kind === first) || b.mtime - a.mtime)
    .slice(0, 4)
    .map((f) => `${command} ${f.name}`);
  return {
    content: `${lead} 어떤 파일로 할까요? 🙂\n\n${lines.join('\n')}${rest}\n\n파일 이름을 말씀해 주시거나, 새 파일을 채팅창에 보내 주셔도 돼요.`,
    chips,
  };
}

export { cloudOnlyReply, probe };
