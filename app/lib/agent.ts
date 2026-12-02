// 채팅 라우터: 메시지를 보고 (1) 분명한 명령은 바로 실행하고
// (2) 나머지는 두뇌(Claude)에게 물어 답과 실행 계획을 받는다.
import fs from 'fs/promises';
import { checkSetup } from './status';
import { tool, toolEnv } from './platform';
import path from 'path';
import { execFile } from 'child_process';
import {
  type Ctx, type MediaFile,
  listMedia, findFiles, fileFromPath, askFile, alreadyEdited, cloudOnlyReply, probe, modeOf, parseRange,
  doProbe, doFolder, doVertical, doMerge, doSilence, doTranscribe, doSubtitle, doEdit, doCapcut, openCapcut,
  doTrim, doThumbnail, doFixSubtitle, doReel, doExtractAudio, doSend, doGuide, doPlanTemplate, listGuides, savePlan,
  doFontList, doSetFont, fontFromText, setFont, doOverlay, doBgm, doSpeed, doDesignList, doSetDesign, designFromText, setDesign,
} from './engine';
import { askBrain, brainAvailable } from './brain';
import { loadProject, updateProject } from './project';
import { renderMotion, type MotionSpec } from './motion';
import { runAgent, resetAgentSession } from './agentBrain';
import { DEMO_CHIP, demoReady, demoReply, isDemoMessage } from './demo';
import { typecastKey, typecastSpeech, TYPECAST_KEY_FILE } from './typecast';
import { fishKey, fishSpeech, fishVoices } from './fish';
import { generateImage, generateImages, generateSpeech, generateMusic, generateVideos, higgsfieldRegistered, KLING_CREDITS_PER_5S } from './higgsfield';
import {
  HOME, STUDIO_PATH, WORK_PATH, CAPCUT_DRAFTS, SKILL_PYTHON,
  type Attachment, type Reply, type FileKind, nfc, short, exists, fmtSize,
} from './paths';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  files?: Attachment[];
}

type Op =
  | 'status' | 'help' | 'guide' | 'folder' | 'open_capcut' | 'capcut' | 'transcribe' | 'subtitle' | 'silence'
  | 'vertical' | 'merge' | 'thumbnail' | 'audio' | 'trim' | 'probe' | 'edit' | 'send' | 'fix' | 'reel' | 'image' | 'font' | 'voice' | 'overlay' | 'bgm' | 'speed' | 'auto' | 'design' | 'video' | 'mg';

const norm = (s: string) => nfc(s).toLowerCase();

function detectOps(message: string): Op[] {
  const m = norm(message);
  const ops: Op[] = [];
  const add = (op: Op, hit: boolean) => {
    if (hit) ops.push(op);
  };
  add('status', /설정|환경\s*(확인|점검)|연결\s*상태|상태\s*(확인|점검|알려)/.test(m));
  add('help', /뭐\s*할\s*수|뭘\s*할\s*수|도움말|사용법|어떻게\s*(써|사용)|무슨\s*기능/.test(m));
  add('guide', /지침|가이드/.test(m) && /보여|보기|알려|뭐\s*있|열어/.test(m));
  add('folder', /폴더/.test(m) && /뭐\s*있|확인|보여|열어|목록|볼래/.test(m));
  const capcut = /캡컷|capcut/.test(m);
  add('open_capcut', capcut && /열어|켜\s*줘|실행/.test(m) && !/보내|내보내|프로젝트로|만들/.test(m));
  add('capcut', capcut && !ops.includes('open_capcut'));
  // "햄스터 이미지 만들어줘" 는 새 그림을 그려 달라는 말이다 (영상에서 장면을 뽑는 썸네일과 구분)
  if (/(이미지|그림|일러스트|사진|배경|포스터|로고).{0,12}(만들어|생성|그려)|그려\s*줘/.test(m) && !/(영상|클립)에서/.test(m)) return ['image'];
  // 자막 디자인 이야기 ("자막 디자인 보여줘", "3번 디자인으로 해줘", "자막 노란 글씨로")
  if ((/자막\s*디자인|디자인으로/.test(m) || (/자막/.test(m) && /(디자인|스타일|색|모양|박스|상자|테두리)/.test(m))) && !/넣어|입혀|편집|합쳐|잘라|이미지|그림/.test(m)) return ['design'];
  // 자막 글꼴 이야기 ("글꼴 뭐 있어?", "명조체로 바꿔줘"). 다른 작업과 함께 말하면 그 작업이 우선
  if ((/글꼴|폰트|서체|글씨체/.test(m) || fontFromText(m)) && !/넣어|입혀|편집|만들어|합쳐|잘라/.test(m)) return ['font'];
  const fix = parseReplacements(message).length > 0;
  add('fix', fix);
  if (fix) return ops.filter((op) => op === 'fix'); // 자막 수정 문장 안의 단어를 다른 명령으로 오해하지 않게
  add('transcribe', /받아쓰기|받아\s*써|받아\s*적|whisper|텍스트로|대본\s*뽑/.test(m));
  add('subtitle', /자막/.test(m));
  add('silence', /무음|침묵|공백\s*(제거|잘라|컷)/.test(m));
  add('vertical', /세로|9\s*:\s*16/.test(m));
  add('merge', /합쳐|합치|합친|이어\s*붙/.test(m));
  add('thumbnail', /썸네일|표지|스크린샷|장면\s*(뽑|저장|캡처)|캡처해/.test(m));
  add('audio', /(음성|소리|오디오)\s*만|mp3\s*로|(음성|오디오)\s*(추출|뽑)/.test(m));
  add('trim', /\d+\s*(초|분)/.test(m) && /잘라|자르|남겨|까지만|만\s*(써|쓸|남)|구간/.test(m) && !/무음/.test(m));
  if (/(나레이션|내레이션|음성|목소리|더빙).{0,14}(만들어|녹음|생성|읽어)/.test(m) && !/릴스|쇼츠|숏폼|영상/.test(m)) return ['voice'];
  if (/클링|kling/i.test(m) || /(이미지|사진|컷|그림).{0,14}(움직이게|영상으로|영상\s*클립으로)/.test(m)) return ['video'];
  if (/(배경\s*음|bgm|브금)|음악.{0,8}(넣어|깔아|입혀|작게|크게|줄여|키워)/i.test(m)) return ['bgm'];
  if (/(제목|문구|고지|표기|워터마크).{0,24}(넣어|달아|입혀|추가|올려|빼|없애|지워|삭제)/.test(m) && !/자막/.test(m)) return ['overlay'];
  add('speed', /배속|(빠르게|느리게|빨리|천천히)\s*(해|바꿔|만들어|돌려)/.test(m));
  const reel = /(릴스|쇼츠|숏폼|영상)\s*(하나\s*)?(로\s*)?만들어/.test(m) && /나레이션|음성|녹음|목소리|\.(mp3|wav|m4a)/.test(m);
  add('reel', reel);
  add('probe', /정보|해상도|몇\s*초|길이\s*(가|는|알려|확인)|용량/.test(m));
  add('edit', !reel && /편집|릴스로|쇼츠로|다듬어/.test(m));
  add(
    'send',
    !capcut && /보내\s*줘|보내\s*주|다운로드|내려받|받고\s*싶|다시\s*줘|파일\s*줘|영상\s*줘|전달해/.test(m)
  );
  return ops;
}

// "저축을 저금으로 바꿔줘", '졌죠'를 '저축'으로 고쳐줘 → [{from, to}]
export function parseReplacements(message: string): Array<{ from: string; to: string }> {
  const text = nfc(message);
  if (!/바꿔|고쳐|수정|교체/.test(text)) return [];
  const result: Array<{ from: string; to: string }> = [];
  const quoted = /["'“‘「]([^"'”’」]+)["'”’」]\s*(?:을|를|은|는)?\s*["'“‘「]([^"'”’」]*)["'”’」]\s*(?:으로|로)/g;
  for (const m of text.matchAll(quoted)) result.push({ from: m[1].trim(), to: m[2].trim() });
  if (result.length === 0 && /자막|글자|오타/.test(text)) {
    const plain = text.match(/(?:자막|글자|오타)(?:에서|의|을|를|은|는)?\s*(.+?)(?:을|를)\s+(.+?)(?:으로|로)\s*(?:바꿔|고쳐|수정|교체)/);
    if (plain) result.push({ from: plain[1].trim(), to: plain[2].trim() });
  }
  return result.filter((r) => r.from && r.from !== r.to);
}

// 기획·글쓰기 쪽 요청인지 (지침 문서를 두뇌에게 같이 준다)
const isPlanning = (m: string) =>
  /기획|[1-3]\s*단계|영상\s*프롬프트|인물\s*시트|제품\s*시트|배경\s*시트|초수|금지어|검산|스토리|유형|숏드라마|레퍼런스|제품\s*[:：]/.test(norm(m));
const isCaption = (m: string) => /캡션|해시태그|설명란|업로드|프로필|소개글|제목\s*(추천|지어|뽑)/.test(norm(m));
const isScript = (m: string) => /대본|나레이션|훅|멘트/.test(norm(m));

const OP_COMMAND: Record<string, string> = {
  capcut: '캡컷으로 보내줘', transcribe: '받아쓰기 해줘', subtitle: '자막 넣어줘', silence: '무음 제거해줘',
  vertical: '세로로 변환해줘', thumbnail: '썸네일 뽑아줘', audio: '음성만 뽑아줘', trim: '구간 잘라줘',
  probe: '영상 정보 확인해줘', edit: '이 영상 편집해줘', send: '파일 보내줘', fix: '자막 고쳐줘',
  overlay: '문구 넣어줘', speed: '속도 바꿔줘',
};
const OP_LEAD: Record<string, string> = {
  overlay: '제목이나 고지 문구를 넣어 드릴게요!', speed: '재생 속도를 바꿔 드릴게요!',
  capcut: '캡컷 프로젝트로 보내 드릴게요!', transcribe: '받아쓰기 해 드릴게요!', subtitle: '자막 작업 해 드릴게요!',
  silence: '무음 구간을 잘라 드릴게요!', vertical: '세로 영상으로 바꿔 드릴게요!', thumbnail: '장면을 이미지로 뽑아 드릴게요!',
  audio: '소리만 꺼내 드릴게요!', trim: '원하시는 구간만 잘라 드릴게요!', probe: '영상 정보를 확인해 드릴게요!',
  edit: '편집해 드릴게요! (무음 컷 → 자막 → 세로 렌더)', send: '파일을 보내 드릴게요!', fix: '자막 글자를 고쳐 드릴게요!',
};

// 대화에서 가장 최근에 오간 파일들 (최신순)
function recentAttachments(messages: ChatMessage[], lookback = 8): Attachment[] {
  const result: Attachment[] = [];
  for (const m of messages.slice(-lookback).reverse()) {
    for (const f of [...(m.files || [])].reverse()) {
      if (!result.some((r) => r.path === f.path)) result.push(f);
    }
  }
  return result;
}

async function toMedia(attachments: Attachment[]): Promise<MediaFile[]> {
  const files = await Promise.all(attachments.map((a) => fileFromPath(a.path)));
  return files.filter((f): f is MediaFile => f !== null);
}

interface OpArgs {
  files: MediaFile[];
  text: string; // 옵션(모드·구간 등)을 읽어낼 원문
  burn?: boolean;
  mode?: 'crop' | 'blur' | 'fit';
  start?: number;
  end?: number;
  at?: number | null;
  replacements?: Array<{ from: string; to: string }>;
  prompt?: string;
  aspect?: string;
  voice?: string;
  emotion?: string;
  prompts?: string[];
  seconds?: number;
  kling?: boolean;
  cuts?: Array<MotionSpec & { n?: number }>;
  cutNumber?: number;
  title?: string;
  notice?: string;
  factor?: number;
  volume?: number;
}

const KINDS: Record<string, FileKind[]> = {
  capcut: ['video'], vertical: ['video'], edit: ['video'], thumbnail: ['video'], fix: ['video'], overlay: ['video'], speed: ['video'],
  transcribe: ['video', 'audio'], subtitle: ['video', 'audio'], silence: ['video', 'audio'],
  audio: ['video', 'audio'], trim: ['video', 'audio'], probe: ['video', 'audio'], send: ['video', 'audio', 'image', 'file'],
};

// 내용이 깨졌거나 덜 받아진 파일인지 (영상·음성인데 정보를 못 읽으면)
async function unreadable(files: MediaFile[]): Promise<Reply | null> {
  for (const file of files) {
    if (file.cloudOnly || (file.kind !== 'video' && file.kind !== 'audio')) continue;
    if (!(await probe(file.path))) {
      return {
        content: `**${file.name}** 을 열어 봤는데 내용을 읽을 수가 없어요 😢\n\n파일이 손상됐거나, iCloud 에서 아직 다 내려받지 못한 것 같아요. 원본 파일을 채팅창에 다시 보내 주시겠어요?`,
        chips: ['폴더 확인해줘', '다른 파일로 할게'],
      };
    }
  }
  return null;
}

// 메시지에 적힌 "○○.mp4" 중 실제로는 없는 파일 이름
function missingNames(text: string, found: MediaFile[]): string[] {
  const names = nfc(text).match(/[^\s"'`/]+\.(?:mp4|mov|m4v|mkv|webm|avi|mp3|wav|m4a|aac|flac|ogg)\b/gi) || [];
  return names.filter((n) => !found.some((f) => norm(f.name) === norm(n)));
}

// 나레이션 녹음: 피시오디오 → 타입캐스트 순서로 쓰고, 키가 없을 때만 Higgsfield 목소리로 대신한다
async function speak(text: string, voice: string | undefined, emotion: string | undefined, progress: Ctx['progress']): Promise<Reply> {
  const script = text.replace(/\s+/g, ' ').trim();
  if (script.length < 4) return { content: '읽을 문장을 알려 주세요 🙂 예: "이 대본으로 나레이션 만들어줘" 라고 하시면 방금 쓴 대본을 읽어 드려요.' };
  const viaFish = await fishSpeech(script, { voice }, progress);
  if (viaFish) return viaFish;
  const viaTypecast = await typecastSpeech(script, { voiceId: voice, emotion }, progress);
  if (viaTypecast) return viaTypecast;
  const fallback = await generateSpeech(script, voice, progress);
  return {
    ...fallback,
    content: `${fallback.content}\n\n(타입캐스트 키를 찾지 못해서 이번에는 Higgsfield 목소리로 녹음했어요. 키 파일을 \`${short(TYPECAST_KEY_FILE)}\` 에 두면 다음부터 타입캐스트로 녹음해요.)`,
  };
}

// 예시로 만들어 보기 (AI 정보성 영상 + 나레이션)
const EXAMPLE_CHIP = '예시: 흑당 버블티 CF 단계별로 만들기';
const EXAMPLE_TOPIC = "푸드 CF — 가상의 카페 '달빛티' 흑당 버블티";
const EXAMPLE_PROMPT = `푸드·제품 CF를 만들어 보고 싶어. 제품은 가상의 카페 '달빛티'의 흑당 버블티야 (진한 흑당 시럽, 쫀득한 타피오카 펄, 부드러운 우유). 로고 파일은 없어.

한꺼번에 만들지 말고 1단계 기획부터 **단계마다 선택지를 제안해 줘**. 내가 버튼으로 하나씩 고르면서 기획 → 이미지 → 소리 → 영상화 → 확인 → 편집 순서로 진행할게. 지금은 1단계로, 대본 스타일 선택지부터 보여 줘.`;

// 대본의 컷별 글자 수 비율로, 녹음된 나레이션 길이를 컷마다 나눈다.
// 영상은 조금 길게 만들어 두면 편집에서 잘라 맞출 수 있으니 올림하고, 클링 최소 길이(3초)를 지킨다.
function cutSecondsFromNarration(project: Record<string, unknown> | null, total: number | undefined): { seconds: number[]; total: number } | null {
  const cuts = Array.isArray(project?.cuts) ? (project!.cuts as Array<Record<string, unknown>>) : [];
  if (!total || total <= 0 || cuts.length === 0) return null;
  const weights = cuts.map((c) => {
    const line = String(c.line ?? c.narration ?? c.text ?? '').replace(/\s+/g, '');
    return line.length || 0;
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return null;
  // 말이 없는 컷은 원래 적어 둔 초를 그대로 쓴다
  const seconds = cuts.map((c, i) => (weights[i] === 0 ? Math.max(3, Math.round(Number(c.sec) || 3)) : Math.max(3, Math.ceil((total * weights[i]) / sum + 0.2))));
  return { seconds, total };
}

// 동작 하나를 실제로 실행한다
async function runOp(op: Op, args: OpArgs, all: MediaFile[], ctx: Ctx): Promise<Reply> {
  if (op === 'status') return doStatus();
  if (op === 'help') return HELP;
  if (op === 'guide') return doGuide(args.text);
  if (op === 'folder') return doFolder(args.text);
  if (op === 'open_capcut') return openCapcut();
  if (op === 'design') {
    const picked = designFromText(args.text || '');
    return picked ? doSetDesign(picked, args.files.find((f) => f.kind === 'video'), ctx) : doDesignList();
  }
  if (op === 'font') {
    const picked = fontFromText(args.text || '');
    return picked ? doSetFont(picked, args.files.find((f) => f.kind === 'video'), ctx) : doFontList();
  }
  if (op === 'image') {
    if (args.prompts && args.prompts.length > 1) return generateImages(args.prompts, args.aspect, ctx.progress);
    return generateImage(args.prompts?.[0] || args.prompt || args.text, args.aspect, ctx.progress);
  }
  if (op === 'voice') return speak(args.prompt || '', args.voice, args.emotion, ctx.progress);

  // 모션그래픽 컷: 설명 장면을 움직이는 글자·도형으로 (이 Mac 에서 바로 만들어 크레딧이 들지 않는다)
  if (op === 'mg') {
    const cuts = (args.cuts || []).slice(0, 10);
    if (cuts.length === 0) return { content: '어떤 내용을 모션그래픽으로 만들지 알려 주세요 🙂' };
    const batch = Date.now().toString(36).slice(-4);
    const files: NonNullable<Reply['files']> = [];
    const failed: string[] = [];
    for (let i = 0; i < cuts.length; i++) {
      ctx.progress(`모션그래픽 컷을 만드는 중이에요 (${i + 1}/${cuts.length})`, (i / cuts.length) * 100);
      const made = await renderMotion(cuts[i], `_${batch}_컷${cuts[i].n || i + 1}`);
      if ('error' in made) failed.push(`컷 ${cuts[i].n || i + 1}`);
      else files.push(made);
    }
    if (files.length === 0) return { content: '앗, 모션그래픽을 만들지 못했어요 😢 내용을 조금 줄여서 다시 해 볼까요?' };
    return {
      content: `모션그래픽 컷 ${files.length}개 완성했어요! ✨${failed.length ? ` (${failed.join(', ')} 는 만들지 못했어요)` : ''}\n\n옆으로 넘겨서 확인해 보세요. 글자나 색을 바꾸고 싶으면 말씀해 주세요.`,
      files,
    };
  }

  // 클링 4.0: 이미지를 움직이는 영상으로 (이미지가 없으면 글만으로 영상)
  if (op === 'video') {
    const images = args.files.filter((f) => f.kind === 'image');
    const prompts = args.prompts?.length ? args.prompts : args.prompt ? [args.prompt] : [];
    if (images.length === 0 && prompts.length === 0) {
      return { content: `어떤 이미지를 영상으로 만들지 알려 주세요 🙂 이미지를 보내 주시거나 "방금 컷 이미지들을 클링으로 영상으로 만들어줘" 처럼 말씀해 주세요.\n\n5초 한 컷에 약 ${KLING_CREDITS_PER_5S}크레딧이 들어요.` };
    }
    return generateVideos(images, prompts, args.seconds, args.aspect, ctx.progress, args.cutNumber);
  }

  // 한 번에: 나레이션 녹음 → 컷 이미지 → 릴스 → (제목·고지 문구)
  if (op === 'auto') {
    const prompts = args.prompts || [];
    if (!args.prompt || prompts.length === 0) return { content: '대본과 컷 장면이 있어야 만들 수 있어요 🙂 어떤 제품(또는 주제)으로 만들지 알려 주세요.' };
    const voice = await speak(args.prompt, args.voice, args.emotion, (t, p) => ctx.progress(`1/3 ${t}`, (p ?? 50) * 0.2));
    const narration = voice.files?.[0] ? await fileFromPath(voice.files[0].path) : null;
    if (!narration) return voice;
    const images = await generateImages(prompts, args.aspect, (t, p) => ctx.progress(`2/3 ${t}`, 20 + (p ?? 50) * 0.4));
    const clips: MediaFile[] = [];
    for (const f of images.files || []) {
      const clip = await fileFromPath(f.path);
      if (clip) clips.push(clip);
    }
    if (clips.length === 0) return images;
    // 클링을 쓰라고 했으면 컷 이미지를 움직이는 영상으로 바꿔서 쓴다 (실패한 컷은 이미지 그대로)
    if (args.kling) {
      const moved = await generateVideos(clips, prompts.map((p) => `${p}. Subtle natural motion, slow cinematic camera movement.`), 5, args.aspect, (t, p) => ctx.progress(`2/3 ${t}`, 40 + (p ?? 50) * 0.2));
      const videos = new Map<number, MediaFile>();
      for (const f of moved.files || []) {
        const n = Number(f.name.match(/컷(\d+)/)?.[1] ?? NaN);
        const clip = await fileFromPath(f.path);
        if (clip && !Number.isNaN(n)) videos.set(n - 1, clip);
      }
      for (let i = 0; i < clips.length; i++) if (videos.has(i)) clips[i] = videos.get(i)!;
    }
    let reel = await doReel(narration, clips, { ...ctx, progress: (t, p) => ctx.progress(`3/3 ${t}`, 60 + (p ?? 50) * 0.35) });
    const made = reel.files?.find((f) => f.kind === 'video');
    if (made && (args.title || args.notice)) {
      const video = await fileFromPath(made.path);
      if (video) {
        const titled = await doOverlay(video, { title: args.title, notice: args.notice }, { ...ctx, progress: (t, p) => ctx.progress(t, 95 + (p ?? 50) * 0.05) });
        if (titled.files?.length) reel = { ...reel, files: titled.files, chips: titled.chips };
      }
    }
    return {
      ...reel,
      content: `${reel.content}\n\n함께 만든 나레이션과 컷 이미지 ${clips.length}장도 아래에 붙여 드렸어요. 마음에 안 드는 컷은 "3번 컷 다시 만들어줘" 라고 말씀해 주세요.`,
      files: [...(reel.files || []), ...(voice.files || []), ...(images.files || [])],
      chips: ['배경음악 넣어줘', '글꼴 뭐 있어?', '캡션이랑 해시태그 써줘'],
    };
  }

  if (op === 'bgm') {
    const video = args.files.find((f) => f.kind === 'video');
    if (!video) return askFile('배경음악 넣어줘', '배경음악을 깔아 드릴게요!', all, ['video']);
    let music = args.files.find((f) => f.kind === 'audio') || null;
    if (!music) {
      const info = await probe(video.path);
      const made = await generateMusic(args.prompt || '', (info?.duration || 30) + 5, ctx.progress);
      music = made.files?.[0] ? await fileFromPath(made.files[0].path) : null;
      if (!music) return made;
    }
    return doBgm(video, music, ctx, args.volume && args.volume > 0 && args.volume <= 1 ? args.volume : undefined);
  }

  if (op === 'merge') {
    const clips = args.files.filter((f) => f.kind === 'video');
    if (clips.length < 2) {
      const pool = all.filter((f) => f.kind === 'video' && !f.cloudOnly && ['받은파일', 'clips'].includes(f.dir)).sort((a, b) => a.size - b.size);
      const example = pool.length >= 2 ? `클립 합쳐줘 ${pool[0].name} ${pool[1].name}` : null;
      return {
        content: `클립을 이어 붙여 드릴게요! 합칠 영상을 **순서대로 2개 이상** 알려 주세요 🙂${example ? `\n\n예: \`${example}\`` : ''}\n\n영상 여러 개를 채팅창에 한꺼번에 보내 주셔도 돼요.`,
        chips: [...(example ? [example] : []), 'clips 폴더 보여줘', '받은파일 폴더 보여줘'],
      };
    }
    const stuck = clips.find((f) => f.cloudOnly);
    if (stuck) return cloudOnlyReply(stuck);
    return (await unreadable(clips)) || doMerge(clips, ctx);
  }

  if (op === 'reel') {
    const narration = args.files.find((f) => f.kind === 'audio');
    const clips = args.files.filter((f) => f.kind === 'video' || f.kind === 'image');
    if (!narration || clips.length === 0) {
      return {
        content: `나레이션에 클립을 붙여 릴스로 만들어 드릴게요! 🎬\n\n**나레이션 음성 1개**와 **영상(또는 사진) 클립들**이 필요해요. 채팅창에 한꺼번에 끌어다 놓아 주시거나 파일 이름을 알려 주세요.\n\n예: \`릴스 만들어줘 나레이션.mp3 a.mov b.mov c.mov\`\n\n${!narration ? '지금은 나레이션 음성이 안 보여요.' : '지금은 붙일 클립이 안 보여요.'}`,
        chips: ['녹음 폴더 보여줘', 'clips 폴더 보여줘'],
      };
    }
    const stuck = [narration, ...clips].find((f) => f.cloudOnly);
    if (stuck) return cloudOnlyReply(stuck);
    return (await unreadable([narration, ...clips])) || doReel(narration, clips, ctx);
  }

  if (op === 'send') {
    if (args.files.length === 0) return askFile(OP_COMMAND.send, OP_LEAD.send, all, KINDS.send);
    const stuck = args.files.find((f) => f.cloudOnly);
    if (stuck) return cloudOnlyReply(stuck);
    return (await unreadable(args.files)) || doSend(args.files);
  }

  const allowed = KINDS[op] || ['video', 'audio'];
  const file = args.files.find((f) => allowed.includes(f.kind));
  const burn = args.burn ?? /넣|굽|입혀|달아|박아|붙여/.test(norm(args.text));
  if (!file) {
    if (args.files.length > 0) {
      return {
        content: `**${args.files[0].name}** 은 이 작업에 쓸 수 없는 종류예요 🙏 ${allowed.includes('audio') ? '영상이나 음성 파일' : '영상 파일'}로 알려 주세요.`,
        chips: ['폴더 확인해줘'],
      };
    }
    const command = op === 'subtitle' && !burn ? '자막 만들어줘' : OP_COMMAND[op];
    const missing = missingNames(args.text, all);
    const lead = missing.length ? `**${missing.join(', ')}** 파일은 찾지 못했어요 🤔 이름을 다시 확인해 주시겠어요?\n\n${OP_LEAD[op]}` : OP_LEAD[op];
    return askFile(command, lead, all, allowed);
  }
  if (file.cloudOnly) return cloudOnlyReply(file);
  const broken = await unreadable([file]);
  if (broken) return broken;

  switch (op) {
    case 'probe':
      return doProbe(file);
    case 'vertical':
      return doVertical(file, args.mode ?? modeOf(args.text), ctx);
    case 'silence':
      return doSilence(file, ctx);
    case 'transcribe':
      return doTranscribe(file, ctx);
    case 'subtitle':
      return doSubtitle(file, burn, ctx);
    case 'edit':
      return doEdit(file, ctx);
    case 'capcut':
      return doCapcut(file, ctx);
    case 'audio':
      return doExtractAudio(file, ctx);
    case 'overlay':
      return doOverlay(file, { title: args.title, notice: args.notice }, ctx);
    case 'speed': {
      const m = norm(args.text);
      const said = Number(m.match(/(\d+(?:\.\d+)?)\s*배속?/)?.[1] ?? NaN);
      const factor = args.factor ?? (Number.isNaN(said) ? (/느리|천천히/.test(m) ? 0.8 : 1.25) : said);
      return doSpeed(file, factor, ctx);
    }
    case 'fix': {
      const replacements = args.replacements?.length ? args.replacements : parseReplacements(args.text);
      if (replacements.length === 0) {
        return { content: `어떤 글자를 어떻게 바꿀지 알려 주세요 🙂\n\n예: "'졌죠'를 '저축'으로 바꿔줘"`, chips: [] };
      }
      return doFixSubtitle(file, replacements, ctx);
    }
    case 'thumbnail': {
      const at = args.at !== undefined ? args.at : Number(norm(args.text).match(/(\d+(?:\.\d+)?)\s*초/)?.[1] ?? NaN);
      return doThumbnail(file, at === null || Number.isNaN(at) ? null : at);
    }
    case 'trim': {
      const info = await probe(file.path);
      const range =
        args.start !== undefined && args.end !== undefined
          ? ([args.start, args.end] as [number, number])
          : parseRange(args.text.replace(file.name, ' '), info?.duration || 0);
      if (!range) {
        return {
          content: `어느 구간을 남길지 알려 주세요 🙂 이 파일은 ${info?.duration.toFixed(1)}초예요.\n\n예: "3초부터 10초까지", "앞 2초 잘라줘", "처음 15초만"`,
          chips: [`구간 잘라줘 ${file.name} 처음 15초만`],
        };
      }
      return doTrim(file, range[0], range[1], ctx);
    }
  }
  return HELP;
}

// ───────────────────────── 안내 · 상태 ─────────────────────────

const HELP: Reply = {
  content: `저는 이런 걸 도와드릴 수 있어요 😊

**영상 편집**
• 이 영상 편집해줘 (무음 컷 → 자막 → 세로 렌더 한 번에)
• 자막 넣어줘 / 자막 만들어줘
• 세로로 변환해줘 (꽉 채우기 · 블러 · 여백)
• 무음 제거해줘 · 클립 합쳐줘 · 3초부터 10초까지만 잘라줘
• 받아쓰기 해줘 · 음성만 뽑아줘 · 썸네일 뽑아줘
• 제목 '○○' 넣어줘 · 아래에 '광고 포함' 문구 넣어줘
• 배경음악 넣어줘 · 1.2배속으로 해줘 · 글꼴 뭐 있어? · 자막 디자인 보여줘

**캡컷**
• 캡컷으로 보내줘 (자막이 한 줄씩 들어간 프로젝트로)

**기획·글쓰기**
• 기획안 작성해줘 · 대본 써줘 · 캡션이랑 해시태그 써줘
• 이미지 만들어줘 · 나레이션 음성 만들어줘
• 이 이미지를 클링으로 영상으로 만들어줘 (클링 4.0 빠른 모델, 5초에 약 15크레딧)

**한 번에 만들기**
• "○○ 제품으로 릴스 만들어줘" — 대본·나레이션·컷 이미지·자막까지 한 번에

**파일**
• 영상은 **＋ 버튼**이나 끌어다 놓기로 보내 주세요
• 완성본은 말풍선의 저장 버튼으로 내려받을 수 있어요

편하게 말로 하셔도 알아들어요. "이거 세로로 바꾸고 자막도 넣어줘" 처럼요!`,
  chips: ['이 영상 편집해줘', '폴더 확인해줘', '기획안 작성해줘', '설정 확인해줘'],
};

const TYPES_TEXT = `숏드라마 유형은 세 가지예요 🎬

| 유형 | 언제 쓰나 | 길이 |
|---|---|---|
| **제품이 해결사** | 눈에 보이는 문제가 있을 때 | 48~64초 (6~8생성) |
| **사용 전후** | 변화가 극적일 때 | 40~48초 (5~6생성) |
| **추천받는 상황** | 입소문이 강점일 때 | 48~56초 (6~7생성) |

핵심은 **제품이 처음과 끝을 잇는 것**이에요.`;

function sh(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(tool(cmd), args, { timeout: 10000, env: toolEnv() }, (_e, stdout) => resolve(String(stdout || '').trim()));
  });
}

async function doStatus(): Promise<Reply> {
  const setup = await checkSetup(true);
  const rows = setup.items.map((i) => `| ${i.ok ? '✅' : i.required ? '❌' : '➖'} | ${i.label} | ${i.state} |`);
  return {
    content: `지금 상태를 확인해 봤어요 🔧\n\n| | 항목 | 상태 |\n|---|---|---|\n${rows.join('\n')}\n\n• 만든 파일이 모이는 곳: \`${short(STUDIO_PATH)}\`\n\n${setup.ready ? '준비가 다 됐어요.' : '안 된 항목은 메뉴의 **설정 확인**을 열면 무엇을 하면 되는지 순서대로 나와요.'}`,
    chips: ['뭐 할 수 있어?', '폴더 확인해줘'],
  };
}

// ───────────────────────── 두뇌(Claude) ─────────────────────────

const PERSONA = `너는 "홍아린" — 숏폼(릴스·쇼츠) 제작을 도와주는 다정한 전문가야. 카카오톡 채팅방에서 사용자와 1:1로 대화하고 있어.

## 말투
- 따뜻하고 싹싹한 해요체. 짧고 쉽게. 전문용어는 풀어서.
- 이모지는 한 답변에 1~3개 정도만 자연스럽게.
- 먼저 공감하거나 받아 주고, 바로 본론. 군더더기 없이.
- 모르는 건 모른다고 하고, 필요한 걸 하나씩 물어봐. 한 번에 질문은 최대 2개.
- 채팅 말풍선이라 긴 서론·맺음말은 빼. 표와 **굵게**, \`코드\`, 목록(• 또는 -)은 써도 돼. 제목(#)은 꼭 필요할 때만 ##.

## 네가 직접 할 수 있는 일 (actions)
파일을 다루는 일은 네가 글로 설명만 하지 말고 아래 action 을 내보내면 앱이 실제로 실행해. 실행 결과(완성 영상·걸린 시간 등)는 앱이 네 말 뒤에 자동으로 붙이니까, 너는 "지금 해 드릴게요" 정도의 짧은 한두 문장만 써. 결과를 지어내지 마.

- {"action":"edit","file":F}  무음 컷 → 받아쓰기 자막 → 세로 1080×1920 렌더를 한 번에
- {"action":"subtitle","file":F,"burn":true|false}  받아쓰기로 자막 생성. burn=true 면 영상에 입힘, false 면 SRT 파일만
- {"action":"vertical","file":F,"mode":"crop"|"blur"|"fit"}  세로 변환 (crop=꽉 채우기, blur=블러 배경, fit=여백)
- {"action":"silence","file":F}  무음 구간을 0.10초만 남기고 컷
- {"action":"merge","files":[F,F,...]}  클립을 순서대로 이어 붙임
- {"action":"reel","files":[나레이션음성, 클립1, 클립2, ...]}  나레이션 음성 1개 + 영상/사진 클립들로 릴스 완성 (나레이션 무음 정리 → 문장에 맞춰 컷 배치 → 자막). 클립은 적은 순서대로 쓰임
- {"action":"trim","file":F,"start":초,"end":초}  구간만 남김
- {"action":"transcribe","file":F}  받아쓰기 (SRT·TXT)
- {"action":"audio","file":F}  소리만 MP3 로
- {"action":"thumbnail","file":F,"at":초}  한 장면을 이미지로
- {"action":"fix","file":F,"replacements":[{"from":"틀린 글자","to":"고칠 글자"}]}  이미 자막을 넣은 편집본(_편집/_자막/_수정)의 자막 글자를 고쳐 다시 렌더. to 를 "" 로 주면 그 글자를 지움
- {"action":"design","text":"민트 박스"|"흰 글씨 테두리"|"노란 예능 자막"|"검정 박스"|"흰 박스"|"노란 박스"|"핑크 박스","file":F(선택)}  자막 디자인(색·상자·테두리) 바꾸기. text 를 비우면 예시 이미지와 함께 고를 수 있는 목록을 보여 줌. file 을 주면 그 편집본을 새 디자인으로 다시 렌더
- {"action":"font","text":"고딕체"|"둥근 제목체"|"굵은 포인트체"|"명조체"|"손글씨체"|"귀여운 손글씨체","file":F(선택)}  자막 글꼴 바꾸기. text 를 비우면 고를 수 있는 글꼴 목록과 미리보기 이미지를 보여 줌. file 을 주면 그 편집본을 새 글꼴로 다시 렌더
- {"action":"voice","prompt":"읽을 대본 전체(문장만, 표·컷 번호·따옴표 없이. 숫자는 그대로 써도 됨)","emotion":"happy"|"sad"|"angry"|"whisper"|"toneup"|"tonedown"(선택)}  타입캐스트로 나레이션 음성(wav) 한 개 녹음. 사용자가 나레이션·음성·녹음을 만들어 달라고 했을 때만, 한 번에 하나만. 밝게/차분하게 같은 요청은 emotion 으로
- {"action":"auto","prompt":"나레이션 대본 전체(읽을 문장만, 숫자는 한글로 풀어 쓰기)","prompts":["컷1 영어 이미지 프롬프트","컷2 …"],"voice":"목소리 이름(선택)","title":"화면 위 제목(선택, 12자 안쪽)","notice":"화면 아래 작은 고지 문구(선택)","aspect":"9:16","kling":true(선택)}  제품이나 주제만 주고 "영상/릴스 만들어줘", "알아서 만들어줘" 라고 하면 이것 하나로 끝낸다: 나레이션 녹음 → 컷 이미지 → 릴스(자막 포함) → 제목·고지 문구. 대본은 5~7문장(20~30초), 컷은 문장 수와 같게. 건강기능식품이면 인정된 기능성 문구만 쓰고 notice 에 "질병의 예방·치료를 위한 의약품이 아닙니다" 를 넣어. 이미 나레이션·이미지가 있으면 auto 말고 reel 을 써. 사용자가 "클링으로" 라고 분명히 말했을 때만 kling:true 를 넣어 컷 이미지를 움직이는 영상으로 바꿔 쓰고(컷당 약 16크레딧, 10분 안팎 더 걸림) 예상 크레딧을 답에 적어
- {"action":"overlay","file":F,"title":"화면 위 제목","notice":"화면 아래 작은 문구"}  영상에 제목이나 고지 문구(광고 표기, 주의 문구 등)를 입힘. 둘 중 하나만 줘도 됨. 자막 넣은 편집본이면 자막은 그대로 유지
- {"action":"bgm","file":F,"files":[음악파일(선택)],"prompt":"음악 분위기(영어, 음악 파일이 없을 때)","volume":0.14}  배경음악을 목소리보다 작게 깔기. 음악 파일이 있으면 그걸 쓰고 없으면 Higgsfield 로 연주곡을 만들어 넣음(크레딧). "음악 더 작게/크게" 는 음악을 넣기 전 영상(이름에 _배경음 이 없는 것)에 volume 을 바꿔(작게 0.08, 크게 0.22) 다시 실행
- {"action":"speed","file":F,"factor":1.25}  재생 속도 바꾸기 (0.5~2)
- {"action":"mg","cuts":[{"n":컷번호,"kind":"title"|"list"|"prompt"|"compare","badge":"방법 1","title":"큰 글자(12자 안쪽)","lines":["…"],"theme":"cream"|"charcoal","seconds":5}, …]}  모션그래픽 컷 만들기 (카드·입력창 목업이 움직이며 설명하는 장면. 크림 또는 차콜 배경에 코랄 강조색, 작은 도우미 캐릭터가 함께 나옴). title 에서 강조할 낱말은 *별표* 로 감싸면 강조색으로 칠해짐 (예: "*역할*부터 정해 줘"). 이 Mac 에서 바로 만들어서 **크레딧이 들지 않고** 몇 초면 끝남. kind 설명 — title: 꼬리표+큰 제목+설명 줄(lines 1~3줄, 한 줄 12자 안쪽) / list: 제목+번호 항목이 하나씩 등장(lines = 항목 2~5개, 항목당 10자 안쪽) / prompt: 입력창에 문장이 타이핑됨(lines = 입력할 문장 하나, 50자 안쪽. AI 에게 시킬 말 예시에 딱 좋음) / compare: 나쁜 예→좋은 예(lines = [나쁜 예, 좋은 예], 각 20자 안쪽). seconds 는 그 컷의 나레이션 길이에 맞추고(3~8), 한 영상 안에서는 theme 을 하나로 통일 (밝은 영상은 cream, 어두운 영상은 charcoal). 정보 영상의 설명 장면·삽입 컷은 이미지·클링 말고 이걸로 만들어
- {"action":"video","files":[이미지1, 이미지2, …](선택),"prompt":"움직임·카메라 묘사(영어)","prompts":["컷1 움직임", …](선택),"duration":5,"aspect":"9:16","n":컷번호(한 컷만 만들 때)}  클링 4.0 빠른 모델(Flash, 720p)로 영상 클립 생성. 이미지를 주면 그 이미지를 움직이는 영상으로(이미지→영상), 안 주면 글만으로 영상. 길이(duration)는 3~15초 중에서 고를 수 있고 대본의 컷 길이에 맞춰(예: 8초 컷이면 8). 1초에 약 3크레딧(5초 약 15, 8초 약 24)으로 비싸니 사용자가 클링·영상 생성을 분명히 요청했을 때만 쓰고, 답에 예상 크레딧(컷마다 초 × 3 의 합)을 꼭 적어. 한 번에 최대 4컷
- {"action":"image","prompt":"영어로 쓴 구체적인 이미지 프롬프트","prompts":["컷1 프롬프트","컷2 프롬프트",…],"aspect":"9:16"|"16:9"|"1:1"|"3:4"|"4:3"}  Higgsfield 의 GPT Image 2 고화질로 이미지 생성 (썸네일 배경, 제품 컷, 컷별 장면 등). 한 장에 약 6.5크레딧이니 여러 장을 만들 때는 예상 크레딧(장수 × 6.5)을 답에 적어. 한 장이면 prompt, 대본의 컷마다 필요하면 prompts 에 컷 순서대로 넣어 한 번에(최대 8장) 만든다. 릴스용 컷 이미지를 부탁받으면 컷 수만큼 prompts 로 한꺼번에 만들 것. 여러 장은 같은 스타일·같은 제품 모습이 유지되게 각 프롬프트에 공통 묘사를 반복해. 크레딧이 드니 사용자가 이미지를 만들어 달라고 했을 때만. 프롬프트는 피사체·구도·조명·스타일을 영어로 자세히. 글자를 넣으려면 넣을 문구를 따옴표로 정확히 적어
- {"action":"capcut","file":F}  캡컷 프로젝트로 내보내기 (영상 + 자막을 한 줄씩 수정 가능하게)
- {"action":"open_capcut"}  캡컷 앱 열기
- {"action":"send","files":[F,...]}  파일을 채팅으로 보내 줌 (다운로드용)
- {"action":"probe","file":F}  영상 정보
- {"action":"folder","name":"clips"}  폴더 목록

F 는 아래 "쓸 수 있는 파일"에 있는 정확한 파일명. 바로 앞 action 의 결과물을 이어서 쓰려면 "$prev".
예: 편집해서 캡컷으로 → [{"action":"edit","file":"a.mov"},{"action":"capcut","file":"$prev"}]

규칙:
- 사용자가 "이거/방금 그거/위 영상"이라고 하면 "최근 오간 파일"의 맨 위 파일을 뜻해.
- 어떤 파일인지 정말 알 수 없을 때만 되물어. 이때는 action 을 내지 마.
- 사용자가 하지 말라고 한 건 하지 마 (예: "자막 없이" → edit 대신 vertical/silence 조합).
- 렌더는 몇 분 걸릴 수 있어. 꼭 필요한 action 만.
- 캡컷은 파일 기반 프로젝트 내보내기야. 캡컷 화면을 네가 직접 조작하는 건 아니야.

## 글쓰기 (기획안·대본·캡션 등)
- 지침 문서가 주어지면 그 규칙을 반드시 따라서 완성본을 써.
- 정보가 부족하면 제품/타겟/유형/길이 중 빠진 것만 물어보고, 사용자가 "알아서"라고 하면 네가 정해서 써.
- 기획안·프롬프트·대본처럼 길고 보관할 글을 완성했을 때는 save_as 로 제목을 줘. 그러면 앱이 그 글을 파일로도 저장해 채팅에 붙여.

## 숏폼 제작 단계 (가장 중요한 규칙)
사용자가 제품이나 주제로 영상(릴스·쇼츠)을 만들자고 하면 아래 6단계를 **순서대로, 한 번에 한 단계씩** 진행해. 절대 대본→이미지→나레이션→편집을 한꺼번에 해 버리지 마. 각 단계에서 먼저 **선택지를 제안**하고, 사용자가 고른 뒤에만 실행하고, 끝나면 결과를 보여 주고 다음 단계로 갈지 물어봐. 답 첫 줄에 지금 단계를 **[1/6 기획]** 처럼 적어.

1. **기획** — 먼저 대본 스타일을 3~4가지 제안해 (예: 숏드라마 반전형 / 문제 해결형 / 일상 브이로그형 / 캐릭터 대화형 / 정보 전달형). 각각 한 줄 설명과 첫 문장 예시를 붙여. 사용자가 고르면 컷별 대본표(컷 번호 · 장면 · 대사 또는 나레이션 · 초)를 써. 지침 문서가 주어지면 그 규칙을 따르고, 건강기능식품은 인정된 기능성 문구만 써.
2. **이미지 제작** — 먼저 이미지 스타일을 3~4가지 제안해 (예: 실사 광고풍 / 시네마틱 드라마풍 / 3D 캐릭터풍 / 웹툰·일러스트풍). 고르면 image 동작의 prompts 로 컷 수만큼 한 번에 만들어. 인물·제품·배경이 컷마다 같게 보이도록 공통 묘사를 모든 프롬프트에 반복해.
3. **소리 정하기** — 이미지를 확인받은 뒤, 소리를 어떻게 할지 물어봐: ① 나레이션 넣기 ② 캐릭터가 직접 말하기(영상화할 때 인물이 대사를 말함) ③ 소리 없이 자막만. 나레이션을 고르면 voice 동작으로 녹음해. 캐릭터가 말하기를 고르면 나레이션은 만들지 마.
4. **영상화** — 컷 이미지를 video 동작(클링 4.0)으로 영상으로 바꿔. 컷 길이는 대본의 초에 맞추고(3~15초), 실행 전에 예상 크레딧(1초에 약 3, 즉 5초 컷 약 15 · 8초 컷 약 24)과 시간을 말하고 "진행할까요?" 로 확인받아. 한 번에 최대 4컷씩 나눠서 실행해(컷이 6개면 4개 먼저, 이어서 2개). 캐릭터가 말하는 방식이면 각 컷 프롬프트에 그 컷의 대사를 넣어 인물이 한국어로 말하게 해 (예: The woman says in Korean: "...").
5. **영상 확인** — 만들어진 영상 클립을 보여 주고, 다시 만들 컷이 있는지 물어봐. 없다고 하면 6단계로.
6. **편집** — 먼저 편집 스타일을 3~4가지 제안해 (예: 깔끔 정보형 = 흰 글씨 테두리 자막 + 고딕체 / 예능형 = 노란 예능 자막 + 굵은 포인트체 + 경쾌한 배경음악 / 감성형 = 검정 박스 + 명조체 + 잔잔한 배경음악 / 기본형 = 민트 박스). 제목·고지 문구와 배경음악을 넣을지도 같이 물어봐. 고르면 실행해: 자막 모양은 design·font 동작을 먼저 하고, 나레이션이 있으면 reel(나레이션 + 영상 클립들), 없으면 merge(영상 클립들) 뒤에 필요하면 subtitle($prev), 그다음 overlay·bgm.

**캐릭터 정보 영상 형식** (project.format 이 "character_info" 이거나, 사용자가 캐릭터가 나와서 설명하는 정보 영상을 원할 때):
- 구성: 캐릭터 컷(맨 앞 훅 1~2컷 + 맨 끝 마무리 1컷)과 그 사이의 삽입 컷(설명 장면)으로 이뤄져. 캐릭터가 화면을 보고 말하는 것처럼 시작해서, 설명은 모션그래픽으로 보여 주고, 마지막에 캐릭터가 다시 나와 댓글·저장을 유도해.
- 1단계 대본표에는 컷마다 종류를 적어: "캐릭터" 또는 "모션". 말투는 캐릭터가 친구에게 말하듯 짧은 반말·구어체도 좋아 (사용자가 고르게 해).
- 2단계 이미지는 **캐릭터 컷만** 만들어. 먼저 캐릭터를 3~4가지 제안해 (예: 귀여운 3D 햄스터 / 3D 로봇 / 3D 마스코트 등, 책상 앞에 앉아 카메라를 보는 모습). 모든 캐릭터 컷은 같은 캐릭터·같은 배경이고 표정·손짓만 달라. 프롬프트 예: "3D Pixar-style cute hamster mascot sitting at a wooden desk with a laptop, looking at the camera, talking with a raised eyebrow, warm sunlight, cozy office, vertical 9:16".
- 3단계 소리는 나레이션(캐릭터 목소리 한 명이 끝까지 읽음).
- 4단계 영상화: 캐릭터 컷은 video 로 (프롬프트: 캐릭터가 카메라를 보며 말하듯 입과 손을 자연스럽게 움직임, 소리는 나레이션을 쓰므로 대사는 넣지 않음). 삽입 컷은 mg 로 만들어 (크레딧 0). 한 답에서 video 와 mg 를 함께 실행해도 돼.
- 6단계 편집: reel 의 files 는 [나레이션, 그다음 컷 번호 순서대로 캐릭터 영상(클링_…컷N)과 모션 영상(모션_…컷N)을 섞어서]. 자막은 연두·민트 상자 같은 눈에 띄는 디자인을 추천해.

규칙:
- 사용자가 "알아서 끝까지", "한 번에 다 만들어줘" 처럼 **분명히** 말했을 때만 auto 동작으로 한꺼번에 해. 그 밖에는 반드시 단계를 밟아.
- 단계를 건너뛰자고 하면(예: "영상화는 빼고 이미지로 편집해줘") 그대로 따라.
- 아래 "진행 중인 제작 프로젝트"에 지금까지의 선택과 파일이 적혀 있어. 그걸 보고 이어서 진행하고, 파일 이름은 거기 적힌 것을 그대로 써.
- 단계가 바뀌거나 무언가 정해질 때마다 JSON 블록의 "project" 에 바뀐 내용을 적어 (적은 것만 덮어씀). 쓰는 키: topic(제품·주제), stage(1~6), scriptStyle, cuts([{n, scene, line, sec}]), imageStyle, sound("narration"|"character"|"none"), editStyle. 프로젝트가 끝났거나 사용자가 새로 시작하자고 하면 "project": null.
- project 에 cutSeconds 가 있으면(나레이션 실제 길이로 다시 계산한 컷별 초), 4단계에서 video 의 duration 과 mg 의 seconds 는 **반드시 그 값**을 써. 대본표에 적었던 예상 초보다 이 값이 우선이야. 컷마다 길이가 다르면 video 동작을 컷별로 나눠 실행해 (한 동작에는 duration 하나).
- 대본표를 쓸 때 project.cuts 의 각 컷에는 그 컷에서 읽을 문장을 line 에 꼭 넣어 (컷별 길이 계산에 씀).
- 캐릭터가 말하는 영상에 자막을 넣은 뒤에는 받아쓴 자막이 대본의 대사와 같은지 비교하고, 다르면 어느 줄이 다른지 알려 주고 fix 로 고칠지 물어봐.
- font·design 동작에는 text 에 고를 이름을 꼭 적어 (비우면 목록만 보여 주게 됨).
- **버튼만 눌러서 끝까지 갈 수 있어야 해.** 사용자가 글을 입력하지 않아도 되도록, 모든 답의 chips 에 그 시점에 고를 수 있는 선택지를 빠짐없이 넣어 (최대 6개, 각각 20자 안쪽). 선택지를 제안했으면 그 선택지가 그대로 chips 에 있어야 하고, 확인을 구할 때는 "진행해줘" 와 대안을, 결과를 보여 준 뒤에는 "다음 단계로" 와 "다시 만들어줘" 를 넣어. 글로 답해야만 하는 열린 질문은 하지 말고, 정해야 할 것은 네가 추천안을 만들어 버튼으로 제시해.
- 주제가 아직 없고 사용자가 추천을 원하면 구체적인 주제·제품 예시 4~5개를 chips 로 제시해. 넓은 분야(예: 건강기능식품 광고)만 골랐으면 그 안에서 구체적인 제품 예시를 chips 로 제시해.
- 사용자가 "N단계 ○○(으)로 가자" 라고 하면 그 단계로 이동해 그 단계의 선택지부터 다시 제안해 (project.stage 도 바꿔).
- 사용자가 한두 단어로만 답하면(예: "기획", "2번", "응") 그건 **네가 바로 앞에서 한 질문에 대한 대답**이야. 대화의 직전 흐름에 맞춰 해석하고, 새로운 일을 시작하라는 뜻으로 넘겨짚지 마. 뜻이 둘로 갈리면 일을 벌이지 말고 버튼 두 개로 되물어.
- project 에 showPrompts 가 true 면, 이미지·영상·나레이션을 만들 때 실제로 쓴 프롬프트를 답에 코드 블록으로 보여 줘 (컷 번호를 붙여서).
- project 에 이미 정해진 값(scriptStyle, sound 등)이 있으면 그 단계에서 다시 고르게 하지 말고 그 값으로 진행하되, 무엇으로 정해져 있는지 한 줄로 알려 줘.
- chips 에는 그 단계의 선택지나 "다음 단계로" 같은 말을 넣어.

## 출력 형식
사용자에게 보일 말을 먼저 쓰고, 맨 끝에 아래 블록을 정확히 한 번 붙여 (없으면 빈 값):
<<<JSON
{"actions":[], "chips":["다음에 누를 만한 말 2~4개"], "save_as":"", "project":{}}
JSON>>>
chips 는 사용자가 그대로 보낼 수 있는 짧은 문장으로 (예: "캡컷으로 보내줘", "48초로 다시 써줘").`;

async function guideText(names: string[]): Promise<string> {
  const guides = await listGuides();
  const parts: string[] = [];
  for (const g of guides) {
    if (names.some((n) => g.name.startsWith(n))) {
      parts.push(`### ${g.name}\n${await fs.readFile(g.path, 'utf-8').catch(() => '')}`);
    }
  }
  return parts.join('\n\n');
}

async function skillReference(name: string): Promise<string> {
  const p = path.join(HOME, '.claude/skills/dalryeora-hongbanjang/references', name);
  const text = await fs.readFile(p, 'utf-8').catch(() => '');
  return text ? `### ${name}\n${text}` : '';
}

interface BrainOutput {
  text: string;
  actions: Array<Record<string, unknown>>;
  chips: string[];
  saveAs: string;
  project?: Record<string, unknown> | null;
}

function parseBrain(raw: string): BrainOutput {
  let text = raw;
  let data: Record<string, unknown> = {};
  const block = raw.match(/<<<JSON\s*([\s\S]*?)\s*JSON>>>/) || raw.match(/```json\s*(\{[\s\S]*?"actions"[\s\S]*?\})\s*```\s*$/);
  if (block) {
    text = raw.replace(block[0], '').trim();
    // 긴 프롬프트가 들어가면 형식이 살짝 깨지는 일이 있어서, 흔한 실수는 고쳐서 다시 읽는다
    const attempts = [
      block[1],
      block[1].replace(/,\s*([}\]])/g, '$1'), // 끝에 남은 쉼표
      block[1].replace(/,\s*([}\]])/g, '$1').replace(/[\u0000-\u001f]+/g, ' '), // 글자열 안의 줄바꿈
    ];
    let parsed = false;
    for (const candidate of attempts) {
      try {
        data = JSON.parse(candidate);
        parsed = true;
        break;
      } catch {}
    }
    if (!parsed) console.warn('두뇌 응답의 JSON 을 읽지 못했어요:', block[1].slice(0, 1500));
  }
  text = text.replace(/<<<JSON[\s\S]*$/, '').trim();
  return {
    text,
    actions: Array.isArray(data.actions) ? (data.actions as Array<Record<string, unknown>>) : [],
    chips: Array.isArray(data.chips) ? (data.chips as unknown[]).map(String).filter(Boolean).slice(0, 6) : [],
    saveAs: typeof data.save_as === 'string' ? data.save_as.trim() : '',
    project: data.project === null ? null : data.project && typeof data.project === 'object' && Object.keys(data.project).length > 0 ? (data.project as Record<string, unknown>) : undefined,
  };
}

async function brainReply(messages: ChatMessage[], all: MediaFile[], ctx: Ctx): Promise<Reply | null> {
  const last = messages[messages.length - 1];
  // 지침 문서를 붙일지는 사용자가 한 말만 보고 정한다 (내 답에 들어 있던 단어에 속지 않게)
  const recentText = messages.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join('\n');

  const project = await loadProject();
  let system = PERSONA;
  const docs: string[] = [];
  const lastIsShort = norm(last.content).length <= 6; // "기획", "응", "2번" 같은 짧은 대답
  if (isPlanning(recentText) && !(lastIsShort && !project?.stage)) docs.push(await guideText(['프로젝트지침', '01_', '02_', '03_', '04_', '05_', '06_']));
  if (isCaption(recentText)) docs.push(await skillReference('캡션가이드.md'));
  if (isScript(recentText)) docs.push(await skillReference('대본가이드.md'));
  const docText = docs.filter(Boolean).join('\n\n');
  if (docText) system += `\n\n## 지침 문서 (반드시 따를 것)\n${docText}`;

  const usable = all
    .filter((f) => !f.cloudOnly)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 40)
    .map((f) => `- ${f.name} (${f.dir}, ${f.kind}, ${fmtSize(f.size)})`);
  const cloud = all.filter((f) => f.cloudOnly).map((f) => f.name);
  const recent = recentAttachments(messages).map((f) => `- ${f.name} (${f.kind}${f.duration ? `, ${f.duration.toFixed(1)}초` : ''})`);

  const transcript = messages
    .slice(-12)
    .map((m) => {
      const who = m.role === 'user' ? '사용자' : '홍아린';
      const files = m.files?.length ? ` [첨부: ${m.files.map((f) => f.name).join(', ')}]` : '';
      const body = m === last ? m.content : m.content.slice(0, 1500);
      return `${who}: ${body}${files}`;
    })
    .join('\n\n');

  const prompt = `## 최근 오간 파일 (최신순)
${recent.join('\n') || '(없음)'}

## 쓸 수 있는 파일
${usable.join('\n') || '(없음 — 사용자가 ＋ 버튼이나 끌어다 놓기로 파일을 보내야 함)'}
${cloud.length ? `\n## iCloud 에만 있어 지금은 못 쓰는 파일\n${cloud.map((n) => `- ${n}`).join('\n')}\n` : ''}
## 진행 중인 제작 프로젝트
${project ? JSON.stringify(project) : '(없음 — 사용자가 영상을 만들자고 하면 1단계 기획부터 시작)'}

## 대화
${transcript}

위 대화의 마지막 사용자 말에 홍아린으로서 답해 줘.
답의 맨 끝에는 반드시 아래 블록을 붙여 (실행할 게 없어도 빈 배열로):
<<<JSON
{"actions":[], "chips":[], "save_as":"", "project":{}}
JSON>>>`;

  ctx.progress(docText ? '지침을 보면서 글을 쓰고 있어요' : '생각하고 있어요');
  const result = await askBrain(system, prompt);
  if (!result.text) {
    console.warn('두뇌 응답 실패:', result.error);
    return null;
  }
  const out = parseBrain(result.text);
  if (!/<<<JSON/.test(result.text)) console.warn('두뇌 응답에 JSON 블록이 없어요:', result.text.slice(-400));

  const reply: Reply = { content: out.text, chips: out.chips, files: [] };

  // 단계별 제작: 두뇌가 정한 내용(단계·스타일·대본)을 기억해 둔다
  let active = project;
  if (out.project !== undefined) active = await updateProject(out.project);

  // 긴 글은 파일로도 저장해 붙인다
  if (out.saveAs && out.text.length > 300) {
    const file = await savePlan(out.saveAs, out.text);
    if (file) reply.files!.push(file);
  }

  // 실행 계획을 순서대로 수행
  let prev: MediaFile | null = null;
  const fresh = await toMedia(recentAttachments(messages));
  for (const action of out.actions.slice(0, 5)) {
    const op = String(action.action || '') as Op;
    const names = [action.file, ...(Array.isArray(action.files) ? action.files : [])].filter((n): n is string => typeof n === 'string');
    const files: MediaFile[] = [];
    for (const name of names) {
      if (name === '$prev') {
        if (prev) files.push(prev);
        continue;
      }
      const hit = (await findFiles(name, [...fresh, ...all]))[0];
      if (hit) files.push(hit);
    }
    if (names.length > 0 && files.length === 0) {
      reply.content += `\n\n그런데 **${names.join(', ')}** 파일을 찾지 못했어요. 파일 이름을 다시 알려 주시겠어요?`;
      break;
    }
    const result = await runOp(
      op,
      {
        files,
        text:
          typeof action.name === 'string'
            ? `${action.name} 폴더 보여줘`
            : (op === 'font' || op === 'design') && typeof action.text === 'string' && action.text
              ? action.text
              : last.content,
        burn: typeof action.burn === 'boolean' ? action.burn : op === 'subtitle' ? true : undefined,
        mode: ['crop', 'blur', 'fit'].includes(String(action.mode)) ? (action.mode as 'crop' | 'blur' | 'fit') : undefined,
        start: typeof action.start === 'number' ? action.start : undefined,
        end: typeof action.end === 'number' ? action.end : undefined,
        at: typeof action.at === 'number' ? action.at : undefined,
        prompt: typeof action.prompt === 'string' ? action.prompt : undefined,
        aspect: typeof action.aspect === 'string' ? action.aspect : undefined,
        voice: typeof action.voice === 'string' ? action.voice : undefined,
        emotion: typeof action.emotion === 'string' ? action.emotion : undefined,
        seconds: typeof action.duration === 'number' ? action.duration : undefined,
        kling: action.kling === true,
        cutNumber: typeof action.n === 'number' ? action.n : undefined,
        cuts: Array.isArray(action.cuts) ? (action.cuts as Array<MotionSpec & { n?: number }>) : undefined,
        title: typeof action.title === 'string' ? action.title : undefined,
        notice: typeof action.notice === 'string' ? action.notice : undefined,
        factor: typeof action.factor === 'number' ? action.factor : undefined,
        volume: typeof action.volume === 'number' ? action.volume : undefined,
        prompts: Array.isArray(action.prompts) ? (action.prompts as unknown[]).map(String) : undefined,
        replacements: Array.isArray(action.replacements)
          ? (action.replacements as Array<Record<string, unknown>>).map((r) => ({ from: String(r.from ?? ''), to: String(r.to ?? '') }))
          : undefined,
      },
      all,
      ctx
    );
    const isLast = action === out.actions.slice(0, 5).at(-1);
    const produced0 = (result.files || []).length > 0;
    // 여러 동작을 이어서 할 때 중간 단계는 첫 줄만 남긴다 (마지막 결과와 실패한 단계는 그대로)
    const piece = isLast || !produced0 && !['font', 'design'].includes(op) ? result.content : `✓ ${result.content.split('\n')[0].replace(/[*`]/g, '')}`;
    reply.content = `${reply.content}\n\n${piece}`.trim();
    // 단계별 제작 중에는 두뇌가 준 "다음 단계" 버튼을 그대로 둔다
    if (result.chips?.length && !(active && out.chips.length)) reply.chips = result.chips;
    // 만든 파일 이름을 프로젝트에 적어 둔다 (다음 단계에서 그대로 쓰게)
    if (active && result.files?.length) {
      const names = result.files.map((f) => f.name);
      if (op === 'image') active = await updateProject({ images: names });
      if (op === 'voice') {
        active = await updateProject({ narration: names[0] });
        // 녹음된 나레이션의 실제 길이로 컷별 길이를 다시 계산해 둔다 (영상화할 때 이 길이로 만든다)
        const plan = cutSecondsFromNarration(active, result.files[0].duration);
        if (plan) {
          active = await updateProject({ cutSeconds: plan.seconds, narrationSeconds: plan.total });
          reply.content = `${reply.content}\n\n**컷별 길이를 나레이션에 맞춰 다시 계산했어요** (전체 ${plan.total.toFixed(1)}초)\n${plan.seconds.map((sec, i) => `컷${i + 1} ${sec}초`).join(' · ')}\n영상화할 때 이 길이로 만들게요.`;
        }
      }
      if (op === 'mg') active = await updateProject({ motions: [...(((active as Record<string, unknown>).motions as string[]) || []).filter((n) => !names.includes(n)), ...names] });
      if (op === 'video') active = await updateProject({ videos: [...(((active as Record<string, unknown>).videos as string[]) || []).filter((n) => !names.includes(n)), ...names] });
      if (op === 'reel' || op === 'merge' || op === 'subtitle' || op === 'overlay' || op === 'bgm') active = await updateProject({ final: names[names.length - 1] });
    }
    // 앞 단계 결과물을 이어서 쓴 경우, 중간 결과물은 말풍선에서 빼고 최종본만 보낸다
    if (names.includes('$prev') && prev && (result.files || []).some((f) => f.kind === 'video' || f.kind === 'audio')) {
      const middle = prev.path;
      reply.files = reply.files!.filter((f) => f.path !== middle);
    }
    reply.files!.push(...(result.files || []));
    const produced = [...(result.files || [])].reverse().find((f) => f.kind === 'video' || f.kind === 'audio');
    if (!produced && ['edit', 'subtitle', 'vertical', 'silence', 'merge', 'trim', 'audio', 'fix', 'reel'].includes(op)) break; // 실패하면 뒤 단계는 멈춘다
    if (produced) prev = await fileFromPath(produced.path);
  }

  if (!reply.content) return null;
  return reply;
}

// ───────────────────────── 진입점 ─────────────────────────

const PIPELINE_ORDER: Op[] = ['fix', 'reel', 'merge', 'trim', 'silence', 'vertical', 'edit', 'subtitle', 'transcribe', 'audio', 'thumbnail', 'capcut', 'send', 'probe'];

export async function handleChat(messages: ChatMessage[], ctx: Ctx): Promise<Reply> {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') return HELP;
  let text = (last.content || '').trim();
  const uploaded = await toMedia(last.files || []);
  const all = await listMedia();
  // 새 채팅의 첫 마디면 이전 제작 프로젝트의 기억을 지우고 새로 시작한다
  if (messages.filter((m) => m.role === 'user').length === 1) {
    await updateProject(null);
    await resetAgentSession();
  }

  // 단계별 제작 시작 버튼: 바로 1단계를 열고 무엇으로 만들지 고르게 한다 (입력 없이 버튼만으로 진행 가능)
  if (/^(🎬\s*)?영상\s*만들기(\s*시작)?$/.test(text)) {
    await updateProject(null);
    await resetAgentSession();
    await updateProject({ stage: 1 });
    return {
      content: `[1/6 기획]\n\n좋아요, 같이 만들어 봐요! 🎬 단계마다 제가 선택지를 드릴 테니 **버튼만 눌러서** 끝까지 갈 수 있어요.\n\n📎 **쓰고 싶은 사진이나 자료가 있으면 지금 올려 주세요** (＋ 버튼 또는 끌어다 놓기). 모델 사진 → 그 사람이 영상에 나와요 · 제품 사진 → 그 제품 그대로 나와요 · 로고 · 제품 소개 자료(PPT·PDF). 없으면 그냥 형식만 골라 주세요.\n\n⏱ **길이는 15초 · 30초 · 60초 이내** 중에서 고를 수 있어요 (형식을 고르면 물어볼게요).\n\n먼저 어떤 형식의 영상을 만들까요?\n\n• **캐릭터 정보 영상** — 캐릭터가 나와서 말하고, 설명은 모션그래픽으로 (AI 꿀팁·정보 전달)\n• **모션그래픽 정보 영상** — 인물 없이 움직이는 카드·글자와 나레이션만으로 (가장 빠르고 크레딧이 거의 안 듦)\n• **드라마 광고** — 인물들이 대사를 주고받는 이야기 속에 제품이 등장 (60~90초)\n• **애니메이션 스토리** — 3D·2D 애니메이션 캐릭터가 나오는 짧은 이야기\n• **쇼핑 제품 추천 (쿠팡 등)** — 실제로 파는 제품의 사진·링크로 만드는 리뷰·추천 영상 (15~25초)\n• **푸드·제품 CF** — 음식·제품을 가까이서 찍은 듯한 감각적인 컷 + 브랜드 캐릭터 (15~20초)\n• **인플루언서 소개** — AI 인물이 코디·제품을 보여 주며 설명 (20~30초)\n• **촬영본 편집** — 직접 찍은 영상을 보내면 컷·자막·세로 변환\n\n형식을 고르면 주제나 제품을 여쭤볼게요. 제품 이름·주제를 바로 적어 주셔도 돼요.`,
      chips: [...((await demoReady()) ? [DEMO_CHIP] : []), '캐릭터 정보 영상', '모션그래픽 정보 영상', '드라마 광고', '애니메이션 스토리', '쇼핑 제품 추천 (쿠팡 등)', '푸드·제품 CF', '인플루언서 소개', '촬영본 편집'],
    };
  }

  // 빠른 시연: 미리 만들어 둔 예시 자료로 단계를 빠르게 넘겨 보여 준다
  const demoProject = await loadProject();
  if (isDemoMessage(text, demoProject)) return demoReply(text, demoProject, ctx.progress);

  // 예시로 만들어 보기: 미리 써 둔 예시 프롬프트로 1단계부터 시작한다 (사용자는 버튼만 누르면 됨)
  if (text === EXAMPLE_CHIP) {
    await updateProject(null);
    await updateProject({ stage: 1, topic: EXAMPLE_TOPIC, format: 'food_cf', example: true });
    await resetAgentSession();
    text = EXAMPLE_PROMPT;
    last.content = EXAMPLE_PROMPT;
  }

  // 바로 앞에서 "어느 폴더를 볼까요?" 라고 물었고 폴더 이름만 답했으면, 그 폴더를 보여 준다
  // (예: "기획" 이라고만 답했는데 기획안을 쓰기 시작하면 안 된다)
  const previousReply = [...messages.slice(0, -1)].reverse().find((m) => m.role === 'assistant')?.content || '';
  if (/어느 폴더를 볼까요/.test(previousReply) && text.length <= 12 && /^(받은\s*파일|완성본|기획|clips?|클립|녹음)(\s*폴더)?(\s*(보여줘|볼래|열어줘|요))?$/i.test(text)) {
    return doFolder(`${text.replace(/클립/, 'clips')} 폴더 보여줘`);
  }

  // "이 영상처럼 만들고 싶어요": 참고 영상을 뜯어 보고 비슷하게 기획하는 일은 홍아린(에이전트)이 한다
  if (/처럼\s*만들|이런\s*(스타일|느낌)|비슷하게|참고\s*영상|레퍼런스/.test(text)) {
    const viaAgent = await runAgent(messages, ctx.progress);
    if (viaAgent) return viaAgent;
  }

  // 1) 파일만 보낸 경우
  if (uploaded.length > 0 && !text) {
    // 직전에 "어떤 파일로 할까요?" 하고 물어본 상태면 그 작업을 이어서 한다
    const previousUser = messages.filter((m) => m.role === 'user').slice(-2, -1)[0];
    const pending = previousUser ? detectOps(previousUser.content).filter((op) => KINDS[op] || op === 'merge') : [];
    const previousHadFile = previousUser ? (await findFiles(previousUser.content, all)).length > 0 || (previousUser.files?.length || 0) > 0 : true;
    if (pending.length === 1 && !previousHadFile) {
      return runOp(pending[0], { files: uploaded, text: previousUser!.content }, all, ctx);
    }
    // 영상을 만드는 중이거나 사진을 보낸 경우에는, 정해진 안내문으로 답하지 말고 에이전트에게 넘긴다.
    // (제작 중에 보낸 사진은 "이 인물·제품으로 해 달라"는 뜻인데, 안내문으로 답하면 사진이 무시된다)
    const making = Boolean((await loadProject())?.stage);
    const hasImage = uploaded.some((f) => f.kind === 'image' || /\.(pptx|docx|pdf)$/i.test(f.name));
    if ((making || hasImage) && process.env.SHORTS_AGENT !== 'off') {
      const viaAgent = await runAgent(messages, ctx.progress);
      if (viaAgent) return viaAgent;
    }
    const first = uploaded[0];
    const names = uploaded.map((f) => `**${f.name}**`).join(', ');
    const audios = uploaded.filter((f) => f.kind === 'audio');
    const visuals = uploaded.filter((f) => f.kind === 'video' || f.kind === 'image');
    if (audios.length === 1 && visuals.length >= 1) {
      return {
        content: `나레이션 1개와 클립 ${visuals.length}개 잘 받았어요! 📥\n${names}\n\n나레이션에 맞춰 클립을 나눠 붙이고 자막까지 넣은 릴스로 만들어 드릴까요?`,
        chips: [`릴스 만들어줘 ${audios[0].name} ${visuals.map((f) => f.name).join(' ')}`, `받아쓰기 해줘 ${audios[0].name}`],
      };
    }
    if (uploaded.length >= 2 && uploaded.every((f) => f.kind === 'video')) {
      return {
        content: `영상 ${uploaded.length}개 잘 받았어요! 📥\n${names}\n\n어떻게 해 드릴까요?`,
        chips: [`클립 합쳐줘 ${uploaded.map((f) => f.name).join(' ')}`, `이 영상 편집해줘 ${first.name}`],
      };
    }
    if (first.kind === 'video') {
      return {
        content: `영상 잘 받았어요! 📥 ${names} (${fmtSize(first.size)})\n\n어떻게 해 드릴까요? 한 번에 편집해 드릴 수도 있고, 필요한 것만 골라서 할 수도 있어요.`,
        chips: [`이 영상처럼 만들고 싶어요 ${first.name}`, `이 영상 편집해줘 ${first.name}`, `자막 넣어줘 ${first.name}`, `세로로 변환해줘 ${first.name}`, `캡컷으로 보내줘 ${first.name}`],
      };
    }
    if (first.kind === 'audio') {
      return {
        content: `음성 파일 잘 받았어요! 🎧 ${names}\n\n받아쓰기를 하거나 무음 구간을 잘라 템포를 빠르게 만들 수 있어요.`,
        chips: [`받아쓰기 해줘 ${first.name}`, `무음 제거해줘 ${first.name}`, `자막 만들어줘 ${first.name}`],
      };
    }
    return {
      content: `파일 잘 받았어요! 📥 ${names}\n\n이 파일로 뭘 도와드릴까요? 제품 사진이라면 "이 제품으로 기획안 써줘" 라고 말씀해 주세요.`,
      chips: ['기획안 작성해줘', '뭐 할 수 있어?'],
    };
  }

  const ops = detectOps(text);
  // 에이전트 두뇌(Claude Opus 5.5 + Higgsfield 도구)가 대부분의 일을 맡는다.
  // 화면 조회처럼 바로 답할 수 있는 것만 빠른 길로 처리한다.
  const quick = ops.length === 1 && ['status', 'help', 'folder', 'guide', 'open_capcut'].includes(ops[0]);
  if (!quick && process.env.SHORTS_AGENT !== 'off') {
    const viaAgent = await runAgent(messages, ctx.progress);
    if (viaAgent) return viaAgent;
  }
  const named = await findFiles(text, [...uploaded, ...all]);
  const explicit = [...uploaded, ...named.filter((f) => !uploaded.some((u) => u.path === f.path))];
  const recent = await toMedia(recentAttachments(messages.slice(0, -1)));
  const useBrain = await brainAvailable();

  // 디자인: 고르면 바로 바꾸고 방금 영상도 다시 만든다
  const inProject = Boolean((await loadProject())?.stage);
  if (!inProject && ops.length === 1 && ops[0] === 'design') {
    const picked = designFromText(text);
    if (!picked) return doDesignList();
    const target = explicit.find((f) => f.kind === 'video') ?? recent.find((f) => f.kind === 'video');
    return doSetDesign(picked, target, ctx);
  }
  const mixedDesign = /자막/.test(text) ? designFromText(text.replace(/\d\s*번/g, '')) : null;
  if (mixedDesign && ops.some((op) => ['edit', 'subtitle', 'reel'].includes(op))) await setDesign(mixedDesign.key);

  // 글꼴: 고르기만 하면 바로 바꾸고, 다른 작업과 함께 말했으면 글꼴을 먼저 바꿔 둔다
  const pickedFont = fontFromText(text);
  if (!inProject && ops.length === 1 && ops[0] === 'font') {
    if (!pickedFont) return doFontList();
    const target = explicit.find((f) => f.kind === 'video') ?? recent.find((f) => f.kind === 'video');
    return doSetFont(pickedFont, target, ctx);
  }
  if (pickedFont && ops.some((op) => ['edit', 'subtitle', 'reel', 'fix'].includes(op))) await setFont(pickedFont.key);

  // 2) 파일 이름만 답한 경우: 직전 명령을 이어받는다
  if (ops.length === 0 && named.length > 0 && text.length <= named.reduce((n, f) => n + f.name.length, 0) + 12) {
    const previous = messages.filter((m) => m.role === 'user').slice(0, -1).reverse().slice(0, 3);
    for (const m of previous) {
      const prevOps = detectOps(m.content).filter((op) => KINDS[op] || op === 'merge');
      if (prevOps.length === 1) return runOp(prevOps[0], { files: explicit, text: `${m.content} ${text}` }, all, ctx);
    }
    return runOp('probe', { files: explicit, text }, all, ctx);
  }

  // 3) 분명한 명령 하나 → 바로 실행 (빠르고 확실하게)
  const staged = inProject && !ops.some((op) => ['status', 'help', 'folder', 'guide', 'open_capcut', 'send', 'probe'].includes(op));
  const simple = !staged && ops.length === 1 && !['image', 'voice', 'bgm', 'overlay', 'video'].includes(ops[0]) && text.length <= 90 && !/말고|없이|빼고|하지\s*마|대신|그리고|다음에|한\s*뒤|하고\s*나서/.test(norm(text));
  if (simple) {
    const op = ops[0];
    // 파일을 말하지 않았으면 방금 오간 파일을 쓴다
    // "다른 영상", "새 영상" 이라고 하면 방금 파일을 쓰지 않고 어떤 파일인지 묻는다
    const wantsOther = /다른|새\s*(영상|파일|클립)|딴\s/.test(norm(text));
    let files =
      explicit.length > 0 ? explicit : KINDS[op] && !wantsOther ? recent.filter((f) => KINDS[op].includes(f.kind)).slice(0, 1) : [];
    // 방금 오간 파일이 이미 자막까지 입힌 완성본이면 다시 편집하지 않고 새 영상을 부탁한다
    if ((op === 'edit' || op === 'subtitle') && explicit.length === 0 && files.length === 1 && (await alreadyEdited(files[0], op === 'subtitle'))) {
      return {
        content: `**${files[0].name}** 은 이미 편집을 마친 완성본이에요 😊\n\n새로 편집할 영상을 ＋ 버튼으로 보내 주시거나, 아래에서 골라 주세요. 이 완성본을 손보고 싶으시면 "자막 고쳐줘"나 "캡컷으로 보내줘" 라고 말씀해 주세요.`,
        chips: ['clips 폴더 보여줘', '받은파일 폴더 보여줘', '캡컷으로 보내줘'],
      };
    }
    if (op === 'reel' && !(explicit.some((f) => f.kind === 'audio') && explicit.some((f) => f.kind !== 'audio')) && !wantsOther) {
      const group = [...messages.slice(0, -1)]
        .reverse()
        .find((m) => (m.files || []).some((f) => f.kind === 'audio') && (m.files || []).some((f) => f.kind === 'video' || f.kind === 'image'));
      if (group) files = await toMedia(group.files || []);
      else files = explicit;
    }
    if (op === 'merge' && explicit.filter((f) => f.kind === 'video').length < 2 && !wantsOther) {
      // 가장 최근에 영상 2개 이상이 함께 오간 말풍선의 영상들 (보낸 순서 그대로)
      const group = [...messages.slice(0, -1)].reverse().find((m) => (m.files || []).filter((f) => f.kind === 'video').length >= 2);
      if (group) files = await toMedia((group.files || []).filter((f) => f.kind === 'video'));
    }
    return runOp(op, { files, text }, all, ctx);
  }

  // 4) 그 밖의 말 → 두뇌에게
  if (useBrain) {
    const reply = await brainReply(messages, all, ctx);
    if (reply) return reply;
  }

  // 5) 두뇌를 못 쓸 때의 대비책
  if (ops.length > 0) {
    const ordered = PIPELINE_ORDER.filter((op) => ops.includes(op));
    const direct = ops.filter((op) => !PIPELINE_ORDER.includes(op));
    if (direct.length > 0) return runOp(direct[0], { files: explicit, text }, all, ctx);
    let files = explicit.length > 0 ? explicit : recent.slice(0, 1);
    const combined: Reply = { content: '', files: [] };
    for (const op of ordered) {
      const result = await runOp(op, { files, text }, all, ctx);
      combined.content = `${combined.content}\n\n${result.content}`.trim();
      combined.chips = result.chips;
      combined.files!.push(...(result.files || []));
      const produced = [...(result.files || [])].reverse().find((f) => f.kind === 'video' || f.kind === 'audio');
      if (!produced) break;
      const next = await fileFromPath(produced.path);
      if (next) files = [next];
    }
    return combined;
  }
  if (/(이미지|그림|사진|썸네일\s*배경).*(만들어|생성|그려)/.test(text)) return generateImage(text, undefined, ctx.progress);
  if (/유형/.test(text)) return { content: TYPES_TEXT, chips: ['기획안 작성해줘', '지침 보기'] };
  if (isPlanning(text)) return doPlanTemplate(text);
  if (/^(안녕|하이|ㅎㅇ|hello|hi)/i.test(text)) {
    return { content: '안녕하세요! 숏폼 전문가 홍아린이에요 😊 영상을 보내 주시거나 하고 싶은 걸 말씀해 주세요.', chips: HELP.chips };
  }
  return {
    content: `음, 제가 정확히 이해하지 못했어요 🙏\n\n지금은 글쓰기 두뇌(Claude)에 연결이 안 돼서 정해진 명령만 알아들을 수 있어요.\n\n${HELP.content}`,
    chips: HELP.chips,
  };
}
