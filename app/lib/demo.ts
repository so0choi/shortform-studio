// 빠른 시연: 미리 만들어 둔 예시 자료로 6단계를 몇 초씩만에 넘기며 보여 준다.
// 이미지·영상을 새로 만들지 않으므로 크레딧이 들지 않고 기다리는 시간도 없다. 마지막 편집만 실제로 돌린다.
// 자료 묶음: ~/Movies/숏폼스튜디오/시연/pack.json (+ 같은 폴더의 파일들)
import fs from 'fs/promises';
import path from 'path';
import type { Progress } from './jobs';
import { STUDIO_PATH, META_DIR, exists, type Attachment, type Reply } from './paths';
import { attach, fileFromPath, doReel, doOverlay, doMerge, doSubtitle, doBgm, doFixSubtitle, setDesign, setFont, type MediaFile } from './engine';
import { updateProject } from './project';

export const DEMO_DIR = path.join(STUDIO_PATH, '시연');
const PACK_FILE = path.join(DEMO_DIR, 'pack.json');
export const DEMO_CHIP = '⚡ 빠른 시연 (예시 자료)';
const NEXT = '다음 단계 ▶';

interface Pack {
  topic: string;
  script: string; // 1단계에서 보여 줄 대본표 (마크다운)
  imageNote: string; // 2단계 설명 + 실제로 쓴 프롬프트
  images: string[];
  voiceNote: string;
  narration: string;
  clipNote: string;
  clips: string[]; // 컷 순서대로 (캐릭터 영상 + 모션그래픽)
  title: string;
  design?: string;
  font?: string;
  // 캐릭터가 직접 말하는 컷(소리째 쓰는 컷)의 파일 이름들. 나머지 컷에만 나레이션을 입힌다.
  spoken?: string[];
  weights?: number[]; // 나레이션을 입히는 컷마다 읽는 글자 수
  music?: string; // 배경음악 파일 이름 (있으면 마지막에 깐다)
  fixes?: Array<{ from: string; to: string }>; // 받아쓰기가 틀리는 낱말 바로잡기 (브랜드 이름 등)
  label?: string; // 고르는 버튼에 쓰는 이름 (숏드라마형 등)
  audio?: string[]; // 3단계에서 들려 줄 소리 파일들 (없으면 나레이션만)
  final?: string; // 미리 만들어 둔 완성본. 있으면 6단계에서 편집을 다시 돌리지 않고 이것을 보여 준다
  finalNote?: string; // 완성본에 들어간 것 설명
  plan?: string; // 1단계에서 같이 주는 기획안 파일 (크게 보기·저장용)
}

// 예시 묶음: 시연/<key>/pack.json. 순서가 고르는 버튼 순서다.
const KINDS = [
  { key: 'drama', label: '숏드라마형' },
  { key: 'review', label: '리뷰형' },
  { key: 'ad', label: '제품광고형' },
] as const;
const PICK = '⚡ 시연:';
const pickChip = (label: string) => `${PICK} ${label}`;

// 지금 대화에서 만든 결과물을 시연 자료로 저장한다 (파일은 시연 폴더로 복사)
export async function saveDemoPack(input: Omit<Pack, 'images' | 'clips' | 'narration' | 'spoken'> & { images: string[]; clips: string[]; narration: string; spoken?: string[] }): Promise<{ ok: boolean; message: string }> {
  await fs.mkdir(DEMO_DIR, { recursive: true });
  const copy = async (p: string) => {
    const name = path.basename(p);
    await fs.copyFile(p, path.join(DEMO_DIR, name));
    return name;
  };
  try {
    const pack: Pack = {
      ...input,
      images: await Promise.all(input.images.map(copy)),
      clips: await Promise.all(input.clips.map(copy)),
      narration: await copy(input.narration),
      spoken: (input.spoken || []).map((p) => path.basename(p)),
    };
    await fs.writeFile(PACK_FILE, JSON.stringify(pack, null, 2), 'utf-8');
    return { ok: true, message: `시연 자료를 저장했어요 (이미지 ${pack.images.length}장, 클립 ${pack.clips.length}개)` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function demoReady(): Promise<boolean> {
  await (installing ??= installBundled().catch(() => {}));
  if (await exists(PACK_FILE)) return true;
  for (const kind of KINDS) if (await exists(path.join(DEMO_DIR, kind.key, 'pack.json'))) return true;
  return false;
}

// key 가 있으면 그 예시 묶음(시연/<key>/), 없으면 예전 방식의 한 묶음(시연/pack.json)
async function loadPack(key?: string): Promise<{ pack: Pack; dir: string } | null> {
  const dir = key ? path.join(DEMO_DIR, key) : DEMO_DIR;
  try {
    return { pack: JSON.parse(await fs.readFile(path.join(dir, 'pack.json'), 'utf-8')) as Pack, dir };
  } catch {
    return null;
  }
}

// 배포판에 같이 온 예시 자료(프로그램 폴더의 demo/)를 처음 한 번 스튜디오 폴더로 옮겨 놓는다.
// 완성본을 "자세히 수정"에서 고칠 수 있도록, 편집 기록도 이 컴퓨터의 경로로 다시 적어 준다.
const BUNDLED = path.join(process.cwd(), 'demo');
let installing: Promise<void> | null = null;
async function installBundled(): Promise<void> {
  if (!(await exists(BUNDLED))) return;
  for (const kind of KINDS) {
    const from = path.join(BUNDLED, kind.key);
    const to = path.join(DEMO_DIR, kind.key);
    if (!(await exists(path.join(from, 'pack.json'))) || (await exists(path.join(to, 'pack.json')))) continue;
    await fs.mkdir(to, { recursive: true });
    for (const name of await fs.readdir(from)) {
      if (name === 'pack.json' || name.startsWith('.')) continue;
      await fs.copyFile(path.join(from, name), path.join(to, name)).catch(() => {});
    }
    try {
      const record = JSON.parse(await fs.readFile(path.join(to, '편집기록.json'), 'utf-8')) as { final: string; meta: Record<string, unknown> & { base?: string; source?: string } };
      const meta = { ...record.meta };
      if (meta.base) meta.base = path.join(to, path.basename(String(meta.base)));
      meta.source = path.join(to, record.final);
      await fs.mkdir(META_DIR, { recursive: true });
      await fs.writeFile(path.join(META_DIR, `${record.final}.json`), JSON.stringify(meta), 'utf-8');
    } catch {
      // 편집 기록이 없으면 완성본은 보기만 된다
    }
    // pack.json 을 맨 마지막에 둔다 (복사가 중간에 끊기면 다음에 다시 하게)
    await fs.copyFile(path.join(from, 'pack.json'), path.join(to, 'pack.json'));
  }
}

async function readyKinds(): Promise<Array<{ key: string; label: string }>> {
  await (installing ??= installBundled().catch(() => {}));
  const out: Array<{ key: string; label: string }> = [];
  for (const kind of KINDS) if (await exists(path.join(DEMO_DIR, kind.key, 'pack.json'))) out.push({ key: kind.key, label: kind.label });
  return out;
}

// 실제로 만드는 것처럼 진행 표시를 잠깐 보여 준다
async function pretend(progress: Progress, label: string, seconds: number): Promise<void> {
  const steps = Math.max(2, Math.round(seconds * 4));
  for (let i = 0; i <= steps; i++) {
    progress(label, (i / steps) * 100);
    await new Promise((resolve) => setTimeout(resolve, (seconds * 1000) / steps));
  }
}

async function attachAll(dir: string, names: string[]): Promise<Attachment[]> {
  const out: Attachment[] = [];
  for (const name of names) {
    const made = await attach(path.join(dir, name));
    if (made) out.push(made);
  }
  return out;
}

const TAG = '· 시연 모드 (미리 만들어 둔 예시 자료)';

export function isDemoMessage(text: string, project: Record<string, unknown> | null): boolean {
  return text === DEMO_CHIP || /^⚡\s*(빠른 )?시연/.test(text) || (Boolean(project?.demo) && text.startsWith(NEXT));
}

export async function demoReply(text: string, project: Record<string, unknown> | null, progress: Progress): Promise<Reply> {
  const starting = !text.startsWith(NEXT);
  const kinds = await readyKinds();
  // 처음 누르면 어떤 예시를 볼지부터 고른다 (숏드라마형 · 리뷰형 · 제품광고형)
  if (starting && !text.startsWith(PICK) && kinds.length > 0) {
    await updateProject(null);
    return {
      content: `**⚡ 빠른 시연** ${TAG}\n\n미리 만들어 둔 완성 영상이 어떤 단계를 거쳐 만들어졌는지 **기획 → 이미지 → 소리 → 영상화 → 확인 → 편집** 순서로 보여 드려요. 버튼만 누르면 다음 단계로 넘어가요.\n\n어떤 예시로 볼까요?\n\n${kinds.map((k, i) => `${i + 1}. **${k.label}**`).join('\n')}`,
      chips: kinds.map((k) => pickChip(k.label)),
    };
  }
  const picked = starting ? kinds.find((k) => text.includes(k.label))?.key : typeof project?.demoKey === 'string' ? project.demoKey : undefined;
  const loaded = await loadPack(picked);
  if (!loaded) {
    return { content: '시연용 예시 자료가 아직 없어요 🙏 "예시로 만들어 보기"로 한 번 끝까지 만든 뒤에 쓸 수 있어요.', chips: ['예시: 흑당 버블티 CF 단계별로 만들기'] };
  }
  const { pack, dir } = loaded;
  const step = starting ? 1 : Math.min(6, (Number(project?.demoStep) || 1) + 1);
  await updateProject(starting ? null : {});
  await updateProject({ stage: step, demo: true, demoStep: step, demoKey: picked || '', topic: pack.topic });
  const next = (label: string) => [`${NEXT} ${label}`];

  if (step === 1) {
    await pretend(progress, '대본을 쓰고 있어요', 3);
    return { content: `**[1/6 기획]** ${TAG}\n\n${pack.script}`, chips: next('이미지'), files: pack.plan ? await attachAll(dir, [pack.plan]) : undefined };
  }
  if (step === 2) {
    await pretend(progress, '컷 이미지를 그리는 중이에요', 4);
    return { content: `**[2/6 이미지 제작]** ${TAG}\n\n${pack.imageNote}`, chips: next('소리'), files: await attachAll(dir, pack.images) };
  }
  if (step === 3) {
    await pretend(progress, '나레이션을 녹음하는 중이에요', 3);
    return { content: `**[3/6 소리 정하기]** ${TAG}\n\n${pack.voiceNote}`, chips: next('영상화'), files: await attachAll(dir, pack.audio?.length ? pack.audio : [pack.narration]) };
  }
  if (step === 4) {
    await pretend(progress, '컷을 영상으로 만드는 중이에요', 5);
    return { content: `**[4/6 영상화]** ${TAG}\n\n${pack.clipNote}`, chips: next('확인'), files: await attachAll(dir, pack.clips) };
  }
  if (step === 5) {
    return {
      content: `**[5/6 영상 확인]** ${TAG}\n\n컷 ${pack.clips.length}개가 모두 준비됐어요. 위에서 옆으로 넘겨 확인해 보세요. 실제로 만들 때는 여기서 마음에 안 드는 컷만 골라 다시 만들 수 있어요.\n\n다음은 마지막 편집이에요.${pack.final ? '' : ' 이 단계는 **지금 바로 실제로** 돌려요.'}`,
      chips: next('편집'),
    };
  }
  // 6단계: 완성본을 미리 만들어 둔 예시는 그것을 보여 준다 (시연 중에 편집이 틀어지지 않게)
  if (pack.final) {
    await pretend(progress, '컷을 이어 붙이고 템포를 조이는 중이에요', 2);
    await pretend(progress, '자막과 효과음을 넣는 중이에요', 2);
    await pretend(progress, '배경음악을 까는 중이에요', 1.5);
    await updateProject({ stage: 6, demo: false });
    return {
      content: `**[6/6 편집]** ${TAG}\n\n완성했어요! 🎉 ${pack.label ? `**${pack.label}** 예시예요.` : ''}\n\n${pack.finalNote || ''}\n\n자막 글자나 디자인은 "자세히 수정"에서 바로 고칠 수 있어요.`,
      chips: [...kinds.filter((k) => k.key !== picked).map((k) => pickChip(k.label)), '🎬 영상 만들기 시작'],
      files: await attachAll(dir, [pack.final]),
    };
  }
  // 편집은 실제로 한다 (나레이션에 맞춰 컷 배치 → 자막 → 제목)
  if (pack.design) await setDesign(pack.design);
  if (pack.font) await setFont(pack.font);
  const narration = await fileFromPath(path.join(dir, pack.narration));
  const clips: MediaFile[] = [];
  for (const name of pack.clips) {
    const clip = await fileFromPath(path.join(dir, name));
    if (clip) clips.push(clip);
  }
  if (!narration || clips.length === 0) return { content: '시연 자료 파일을 찾지 못했어요 😢' };
  const spoken = new Set(pack.spoken || []);
  let files: Attachment[] = [];
  if (spoken.size === 0) {
    // 전체를 나레이션 하나로
    const reel = await doReel(narration, clips, { progress: (t, p) => progress(t, (p ?? 50) * 0.85) }, true, pack.weights);
    files = reel.files || [];
  } else {
    // 캐릭터가 말하는 컷은 소리째 두고, 그 사이 컷들에만 나레이션을 입힌 뒤 이어 붙여 자막을 단다
    const head = clips.filter((c, i) => spoken.has(c.name) && clips.slice(0, i).every((x) => spoken.has(x.name)));
    const tail = clips.filter((c, i) => spoken.has(c.name) && clips.slice(i + 1).every((x) => spoken.has(x.name)) && !head.includes(c));
    const middle = clips.filter((c) => !head.includes(c) && !tail.includes(c));
    const mid = await doReel(narration, middle, { progress: (t, p) => progress(t, (p ?? 50) * 0.45) }, false, pack.weights);
    const midFile = mid.files?.find((f) => f.kind === 'video');
    const midClip = midFile ? await fileFromPath(midFile.path) : null;
    if (!midClip) return { content: `시연 편집 중에 문제가 생겼어요 😢\n\n${mid.content.slice(0, 300)}` };
    const merged = await doMerge([...head, midClip, ...tail], { progress: (t, p) => progress(t, 45 + (p ?? 50) * 0.2) });
    const mergedFile = merged.files?.find((f) => f.kind === 'video');
    const mergedClip = mergedFile ? await fileFromPath(mergedFile.path) : null;
    if (!mergedClip) return { content: `시연 편집 중에 문제가 생겼어요 😢\n\n${merged.content.slice(0, 300)}` };
    const subbed = await doSubtitle(mergedClip, true, { progress: (t, p) => progress(t, 65 + (p ?? 50) * 0.2) });
    files = (subbed.files || []).filter((f) => f.kind === 'video');
    if (files.length === 0) files = [mergedFile!];
  }
  const made = files.find((f) => f.kind === 'video');
  if (made && pack.title) {
    const video = await fileFromPath(made.path);
    if (video) {
      const titled = await doOverlay(video, { title: pack.title }, { progress: (t, p) => progress(t, 85 + (p ?? 50) * 0.15) });
      if (titled.files?.length) files = titled.files;
    }
  }
  if (pack.fixes?.length) {
    const now = files.find((f) => f.kind === 'video');
    const video = now ? await fileFromPath(now.path) : null;
    if (video) {
      const fixed = await doFixSubtitle(video, pack.fixes, { progress: (t, p) => progress(t, 86 + (p ?? 50) * 0.04) });
      const fixedVideo = (fixed.files || []).filter((f) => f.kind === 'video');
      if (fixedVideo.length) files = fixedVideo;
    }
  }
  if (pack.music) {
    const now = files.find((f) => f.kind === 'video');
    const video = now ? await fileFromPath(now.path) : null;
    const music = await fileFromPath(path.join(dir, pack.music));
    if (video && music) {
      const mixed = await doBgm(video, music, { progress: (t, p) => progress(t, 90 + (p ?? 50) * 0.1) });
      const mixedVideo = (mixed.files || []).filter((f) => f.kind === 'video');
      if (mixedVideo.length) files = mixedVideo;
    }
  }
  await updateProject({ stage: 6, demo: false });
  return {
    content: `**[6/6 편집]**\n\n완성했어요! 🎉 나레이션에 맞춰 컷 ${clips.length}개를 이어 붙이고, 자막${pack.title ? `과 제목 "${pack.title}"` : ''}${pack.music ? ', 배경음악' : ''}까지 넣었어요. 이 편집은 방금 실제로 돌린 거예요.\n\n자막 글자나 디자인은 "자세히 수정"에서 바로 고칠 수 있어요.`,
    chips: ['자막 디자인 보여줘', '캡컷으로 보내줘', '🎬 영상 만들기 시작'],
    files,
  };
}
