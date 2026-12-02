// Higgsfield 이미지 생성.
// 연결은 설정 창의 [힉스필드 연결하기] 버튼이 대신 해 준다 (lib/connect.ts):
//   Claude Code 에 "higgsfield" 서버를 등록하고 로그인 창을 연다 → 수강생은 브라우저에서 승인만 누른다.
// Claude PC앱(claude.ai)에서 힉스필드 커넥터를 연결해 둔 경우에는 그것을 찾아 쓴다.
import fs from 'fs/promises';
import { higgsfieldKey, withHiggsfieldKey } from './connect';
import { tool, toolEnv, findClaude, promptFile } from './platform';
import path from 'path';
import { execFile, spawn } from 'child_process';
import os from 'os';
import type { Progress } from './jobs';
import { HOME, OUT_DIR, exists, uniquePath, type Reply } from './paths';

const SERVER = 'higgsfield';

// 생성 모델 설정 (환경 변수로 바꿀 수 있다)
// 이미지: GPT Image 2 중간 품질 · 1k (가장 낮은 해상도) — 사용자가 고화질이 필요 없다고 정함 (2026-11-17)
export const IMAGE_MODEL = process.env.SHORTS_IMAGE_MODEL || 'gpt_image_2';
export const IMAGE_QUALITY = process.env.SHORTS_IMAGE_QUALITY || 'medium';
export const IMAGE_RESOLUTION = process.env.SHORTS_IMAGE_RESOLUTION || '1k';
export const IMAGE_CREDITS = 1.5;
// 영상: 클링 4.0 빠른 모델(Flash) 720p — 1초 약 3크레딧
export const VIDEO_MODEL = process.env.SHORTS_VIDEO_MODEL || 'kling_4_0_flash';
export const VIDEO_RESOLUTION = process.env.SHORTS_VIDEO_RESOLUTION || '720p';
export const VIDEO_CREDITS_PER_SEC = 3;
const ASPECTS = ['9:16', '16:9', '1:1', '3:4', '4:3', '2:3', '3:2'];

export const HIGGSFIELD_SETUP = `이미지·영상을 만들려면 **힉스필드를 한 번만 연결**해 주세요 🎨

메뉴의 **설정 · 연결 확인**을 열고 **[힉스필드 연결하기]** 버튼을 누르면 브라우저가 열려요. 힉스필드에 로그인하고 **승인**만 누르면 끝이에요.

연결이 끝나면 다시 "이미지 만들어줘" 라고 말씀해 주세요!`;

const LOGIN_HELP = `Higgsfield 로그인이 풀린 것 같아요 😢\n\n메뉴의 **설정 · 연결 확인**에서 **[힉스필드 연결하기]** 버튼을 눌러 다시 로그인해 주세요.`;

// 힉스필드를 쓸 수 있게 연결돼 있는지 (이 프로그램의 버튼으로 연결했거나, Claude PC앱의 커넥터로 연결)
export async function higgsfieldRegistered(): Promise<boolean> {
  return (await higgsfieldKey()) !== null;
}

function cleanEnv(): NodeJS.ProcessEnv {
  return toolEnv(/^(ANTHROPIC_|CLAUDE)/);
}

// 화면 없는 모드에서 MCP 서버를 붙이려면 새 버전의 claude 가 필요하다 (터미널의 옛 2.1.29 는 못 붙임).
// Claude 데스크탑 앱에 들어 있는 최신 버전을 먼저 찾고, 없으면 터미널의 claude 를 쓴다.
async function newestClaude(): Promise<string | null> {
  return findClaude();
}

// claude CLI 에게 Higgsfield 도구 몇 개만 허용해서 일을 시키고, 마지막에 내놓은 JSON 한 줄을 받는다
function runClaude(system: string, input: string, tools: string[], timeoutMs: number): Promise<Record<string, unknown>> {
  return new Promise(async (resolve) => {
    const bin = await newestClaude();
    if (!bin) return resolve({ error: 'Claude Code(claude) 를 찾지 못했어요' });
    // 연결된 쪽(이 프로그램으로 연결 / Claude PC앱 커넥터)에 맞춰 도구 이름을 바꾼다
    const key = await higgsfieldKey();
    const child = spawn(
      bin,
      [
        '-p',
        '--system-prompt-file', promptFile(withHiggsfieldKey(system, key)),
        '--allowedTools', withHiggsfieldKey(tools.map((t) => `mcp__${SERVER}__${t}`).join(','), key),
        '--disallowedTools', 'Bash,Read,Edit,Write,WebFetch,WebSearch,Task,NotebookEdit,Glob,Grep',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--output-format', 'json',
        '--model', process.env.SHORTS_CLAUDE_MODEL || 'claude-sonnet-5-5',
      ],
      { cwd: os.tmpdir(), env: cleanEnv() }
    );
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-1500)));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ error: String(e) });
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const text = String(JSON.parse(out).result || '');
        const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
        if (typeof data.url === 'string' && /^https:\/\//.test(data.url)) resolve(data);
        else resolve({ error: String(data.error || text || '결과를 받지 못했어요').slice(0, 400) });
      } catch {
        resolve({ error: (err || out || '응답이 없어요').slice(-400) });
      }
    });
    child.stdin.end(input);
  });
}

function runGeneration(prompt: string, aspect: string, timeoutMs: number): Promise<{ url?: string; error?: string }> {
  const system = `너는 이미지 생성 실행기야. 아래 순서를 그대로 따르고 다른 말은 하지 마.
1. mcp__${SERVER}__generate_image 를 한 번만 호출해: params = {"model":"${IMAGE_MODEL}","prompt":<주어진 프롬프트>,"aspect_ratio":<주어진 비율>,"quality":"${IMAGE_QUALITY}","resolution":"${IMAGE_RESOLUTION}","count":1,"use_unlim":false}
2. 결과가 아직 끝나지 않았으면 mcp__${SERVER}__jobs_wait 를 jobs=[{"index":0,"job_id":<받은 id>}], timeout_seconds=15 로 완료될 때까지 반복 호출해 (최대 12번).
3. 마지막에 JSON 한 줄만 출력해: 성공이면 {"url":"<결과 이미지 주소>"}, 실패면 {"error":"<이유>"}.
이미지를 다시 생성하거나 다른 도구를 쓰지 마. 크레딧이 드는 호출은 1번의 한 번뿐이야.`;
  return runClaude(system, `프롬프트: ${prompt}\n비율: ${aspect}`, ['generate_image', 'jobs_wait'], timeoutMs) as Promise<{ url?: string; error?: string }>;
}

function loginHelp(error: string | undefined): string | null {
  if (!/auth|login|unauthor|permission|not allowed|denied|mcp__/i.test(error || '')) return null;
  return `${LOGIN_HELP}\n\n(자세한 내용: ${error?.slice(0, 200)})`;
}

// 나레이션 음성 만들기: 글을 Higgsfield 목소리로 읽어 mp3 로 받는다
export async function generateSpeech(text: string, voice: string | undefined, progress: Progress): Promise<Reply> {
  if (!(await higgsfieldRegistered())) return { content: HIGGSFIELD_SETUP, chips: ['설정 확인해줘'] };
  const script = text.replace(/\s+/g, ' ').trim();
  if (script.length < 4) return { content: '읽을 문장을 알려 주세요 🙂 예: "이 대본으로 나레이션 만들어줘" 라고 하시면 방금 쓴 대본을 읽어 드려요.' };
  const started = Date.now();
  progress('Higgsfield 로 나레이션을 녹음하는 중이에요 (1분쯤 걸려요)');
  const system = `너는 나레이션 음성 생성 실행기야. 아래 순서를 그대로 따르고 다른 말은 하지 마.
1. mcp__${SERVER}__list_voices 를 size=60 으로 한 번 호출해.
2. 목소리를 하나 골라: "원하는 목소리"가 적혀 있으면 이름이 가장 비슷한 것. 없으면 voice_type 이 "element" 인 목소리(사용자가 만든 목소리) 중 첫 번째, 그것도 없으면 여성 preset 중 첫 번째.
3. mcp__${SERVER}__generate_audio 를 한 번만 호출해: params = {"model":"seed_audio","prompt":<주어진 대본 그대로>,"voice_type":<고른 voice_type>,"voice_id":<고른 voice_id>,"count":1,"use_unlim":false}
4. 결과가 아직 끝나지 않았으면 mcp__${SERVER}__jobs_wait 를 jobs=[{"index":0,"job_id":<받은 id>}], timeout_seconds=15 로 완료될 때까지 반복 호출해 (최대 12번).
5. 마지막에 JSON 한 줄만 출력해: 성공이면 {"url":"<결과 음성 주소>","voice":"<고른 목소리 이름>"}, 실패면 {"error":"<이유>"}.
대본을 고치거나 다시 생성하지 마. 크레딧이 드는 호출은 3번의 한 번뿐이야.`;
  const result = await runClaude(system, `대본: ${script}\n원하는 목소리: ${voice || '(없음)'}`, ['list_voices', 'generate_audio', 'jobs_wait'], 300000);
  if (typeof result.url !== 'string') {
    const error = String(result.error || '');
    return { content: loginHelp(error) || `앗, 나레이션을 만들지 못했어요 😢\n\n\`\`\`\n${error}\n\`\`\``, chips: ['설정 확인해줘'] };
  }
  const response = await fetch(result.url).catch(() => null);
  if (!response?.ok) return { content: `나레이션은 만들어졌는데 내려받지 못했어요 😢 아래 주소에서 직접 받으실 수 있어요.\n\n${result.url}` };
  const ext = path.extname(new URL(result.url).pathname).toLowerCase() || '.mp3';
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, `나레이션_${stamp}`, ext);
  await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
  const stat = await fs.stat(output);
  const seconds = await new Promise<number>((resolve) => {
    execFile(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output], (e, out) => resolve(e ? 0 : Number(out) || 0));
  });
  return {
    content: `나레이션 녹음했어요! 🎙️ (목소리: ${String(result.voice || '기본')}${seconds ? `, 길이 ${seconds.toFixed(1)}초` : ''})\n\n들어 보시고 괜찮으면 컷 이미지나 영상과 함께 "릴스 만들어줘" 라고 말씀해 주세요.`,
    chips: ['다른 목소리로 다시 녹음해줘', '컷 이미지 만들어줘'],
    files: [{ name: path.basename(output), path: output, kind: 'audio', size: stat.size, duration: seconds || undefined }],
  };
}

export async function generateImage(prompt: string, aspect: string | undefined, progress: Progress, label = ''): Promise<Reply> {
  if (!(await higgsfieldRegistered())) return { content: HIGGSFIELD_SETUP, chips: ['설정 확인해줘'] };
  const ratio = aspect && ASPECTS.includes(aspect) ? aspect : '9:16';
  const started = Date.now();
  progress('Higgsfield 로 이미지를 그리는 중이에요 (1분쯤 걸려요)');
  const result = await runGeneration(prompt, ratio, 300000);
  if (!result.url) {
    const needsLogin = /auth|login|unauthor|permission|not allowed|denied|mcp__/i.test(result.error || '');
    return {
      content: needsLogin
        ? `${LOGIN_HELP}\n\n(자세한 내용: ${result.error?.slice(0, 200)})`
        : `앗, 이미지를 만들지 못했어요 😢\n\n\`\`\`\n${result.error}\n\`\`\`\n\n프롬프트를 조금 바꿔서 다시 말씀해 주시겠어요?`,
      chips: ['설정 확인해줘'],
    };
  }

  // 결과 이미지를 완성본 폴더에 내려받아 채팅에 붙인다
  const response = await fetch(result.url).catch(() => null);
  if (!response?.ok) return { content: `이미지는 만들어졌는데 내려받지 못했어요 😢 아래 주소에서 직접 받으실 수 있어요.\n\n${result.url}` };
  const ext = path.extname(new URL(result.url).pathname).toLowerCase() || '.png';
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, `이미지_${stamp}${label}`, ext);
  await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
  const stat = await fs.stat(output);
  const seconds = Math.round((Date.now() - started) / 1000);
  return {
    content: `이미지 완성했어요! 🎨 (${ratio}, ${seconds}초)\n\n마음에 안 드는 부분이 있으면 "배경을 더 밝게" 처럼 말씀해 주세요. 다시 그려 드릴게요.`,
    chips: ['다른 느낌으로 한 장 더', '16:9 로 다시 만들어줘'],
    files: [{ name: path.basename(output), path: output, kind: 'image', size: stat.size }],
  };
}

// 컷마다 한 장씩, 여러 장을 한꺼번에 만든다 (동시에 3장씩)
export async function generateImages(prompts: string[], aspect: string | undefined, progress: Progress): Promise<Reply> {
  const list = prompts.map((p) => p.trim()).filter(Boolean).slice(0, 8);
  if (list.length <= 1) return generateImage(list[0] || '', aspect, progress);
  if (!(await higgsfieldRegistered())) return { content: HIGGSFIELD_SETUP, chips: ['설정 확인해줘'] };
  const started = Date.now();
  const files: NonNullable<Reply['files']> = [];
  const failed: number[] = [];
  let done = 0;
  progress(`Higgsfield 로 이미지 ${list.length}장을 그리는 중이에요 (0/${list.length})`, 0);
  const batch = Date.now().toString(36).slice(-4);
  const results: Array<Reply | null> = new Array(list.length).fill(null);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const i = cursor++;
      results[i] = await generateImage(list[i], aspect, () => {}, `_${batch}_컷${i + 1}`);
      done += 1;
      progress(`Higgsfield 로 이미지 ${list.length}장을 그리는 중이에요 (${done}/${list.length})`, (done / list.length) * 100);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  results.forEach((r, i) => {
    if (r?.files?.length) files.push(...r.files);
    else failed.push(i + 1);
  });
  if (files.length === 0) return results[0] || { content: '앗, 이미지를 만들지 못했어요 😢' };
  return {
    content: `이미지 ${files.length}장 완성했어요! 🎨 (${Math.round((Date.now() - started) / 1000)}초)${failed.length ? `\n\n${failed.join(', ')}번 컷은 만들지 못했어요. "${failed[0]}번 컷 다시 만들어줘" 라고 말씀해 주세요.` : ''}\n\n옆으로 넘겨서 확인해 보세요. 마음에 안 드는 컷은 "3번 컷 다시 만들어줘" 처럼 말씀해 주시면 그 장만 다시 그려요.`,
    chips: ['이 이미지들과 나레이션으로 릴스 만들어줘', '나레이션 음성 만들어줘'],
    files,
  };
}

// 배경음악 만들기 (가사 없는 연주곡)
export async function generateMusic(style: string, seconds: number, progress: Progress): Promise<Reply> {
  if (!(await higgsfieldRegistered())) return { content: HIGGSFIELD_SETUP, chips: ['설정 확인해줘'] };
  const duration = Math.min(120, Math.max(15, Math.round(seconds || 30)));
  progress('Higgsfield 로 배경음악을 만드는 중이에요 (1~2분 걸려요)');
  const system = `너는 배경음악 생성 실행기야. 아래 순서를 그대로 따르고 다른 말은 하지 마.
1. mcp__${SERVER}__generate_audio 를 한 번만 호출해: params = {"model":"suno_music","prompt":<주어진 분위기>,"style":<주어진 분위기>,"instrumental":true,"duration":<주어진 길이(정수)>,"count":1,"use_unlim":false}
   모델이나 파라미터 오류가 나면 mcp__${SERVER}__models_explore 를 type "audio" 로 한 번 불러 음악 모델의 정확한 파라미터를 확인하고, 딱 한 번만 다시 호출해.
2. 결과가 아직 끝나지 않았으면 mcp__${SERVER}__jobs_wait 를 jobs=[{"index":0,"job_id":<받은 id>}], timeout_seconds=15 로 완료될 때까지 반복 호출해 (최대 16번).
3. 마지막에 JSON 한 줄만 출력해: 성공이면 {"url":"<결과 음악 주소>"}, 실패면 {"error":"<이유>"}.`;
  const result = await runClaude(system, `분위기: ${style || 'bright upbeat acoustic background music, no vocals'}\n길이: ${duration}`, ['generate_audio', 'jobs_wait', 'models_explore'], 420000);
  if (typeof result.url !== 'string') {
    const error = String(result.error || '');
    return { content: loginHelp(error) || `앗, 배경음악을 만들지 못했어요 😢\n\n\`\`\`\n${error}\n\`\`\`\n\n가지고 계신 음악 파일을 채팅창에 보내 주시면 그걸로 깔아 드릴게요.` };
  }
  const response = await fetch(result.url).catch(() => null);
  if (!response?.ok) return { content: `음악은 만들어졌는데 내려받지 못했어요 😢\n\n${result.url}` };
  const ext = path.extname(new URL(result.url).pathname).toLowerCase() || '.mp3';
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, `배경음악_${stamp}`, ext);
  await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
  const stat = await fs.stat(output);
  return {
    content: `배경음악을 만들었어요! 🎵`,
    chips: ['이 음악을 영상에 넣어줘'],
    files: [{ name: path.basename(output), path: output, kind: 'audio', size: stat.size }],
  };
}

// ───────────── 클링 4.0 영상 생성 ─────────────
// 이미지 한 장을 움직이는 영상 클립으로 바꾸거나(이미지→영상), 글만으로 영상을 만든다(글→영상).
// 5초 1080p 한 컷에 약 16크레딧이 든다.
export const KLING_CREDITS_PER_5S = 15;

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

export async function generateVideo(
  image: { path: string; name: string } | null,
  prompt: string,
  seconds: number | undefined,
  aspect: string | undefined,
  progress: Progress,
  label = ''
): Promise<Reply> {
  if (!(await higgsfieldRegistered())) return { content: HIGGSFIELD_SETUP, chips: ['설정 확인해줘'] };
  const ratio = aspect && ['9:16', '16:9', '1:1'].includes(aspect) ? aspect : '9:16';
  const duration = Math.min(15, Math.max(3, Math.round(seconds || 5)));
  const started = Date.now();
  let mediaId = '';

  if (image) {
    // 1) 올릴 주소를 받는다 → 2) 앱이 직접 이미지를 올린다 → 3) 확인 후 영상 생성
    progress(`클링에 ${image.name} 을 올리는 중이에요`);
    const ext = path.extname(image.name).toLowerCase();
    const slotSystem = `너는 업로드 주소 발급기야. mcp__${SERVER}__media_upload 를 filename=<주어진 파일 이름>, content_type=<주어진 형식> 으로 한 번만 호출하고, 받은 결과에서 올릴 주소와 media id 를 찾아 JSON 한 줄만 출력해: {"url":"<upload_url>","media_id":"<media id>","content_type":"<결과가 알려 준 올릴 때의 Content-Type, 없으면 주어진 형식>"}. 실패하면 {"error":"<이유>"}. 다른 말은 하지 마.`;
    const slotInput = `파일 이름: clip${ext || '.png'}\n형식: ${MIME[ext] || 'image/png'}`;
    const slot = await runClaude(slotSystem, slotInput, ['media_upload'], 120000);
    if (typeof slot.url !== 'string' || typeof slot.media_id !== 'string') {
      const error = String(slot.error || '');
      return { content: loginHelp(error) || `앗, 이미지를 클링에 올리지 못했어요 😢\n\n\`\`\`\n${error}\n\`\`\`` };
    }
    // 올리기: 서명된 주소는 약속한 형식(Content-Type)과 다르면 403 으로 거절한다.
    // 형식을 붙여서 → 형식 없이 → 주소를 새로 받아서, 순서대로 시도한다.
    const bytes = await fs.readFile(image.path);
    const tryPut = async (url: string, type: string | null) =>
      fetch(url, { method: 'PUT', headers: type ? { 'content-type': type } : {}, body: bytes }).catch(() => null);
    const wanted = typeof slot.content_type === 'string' && slot.content_type ? slot.content_type : MIME[ext] || 'image/png';
    let put = await tryPut(slot.url, wanted);
    if (!put?.ok) put = await tryPut(slot.url, null);
    let slotId = slot.media_id;
    if (!put?.ok) {
      const again = await runClaude(slotSystem, slotInput, ['media_upload'], 120000);
      if (typeof again.url === 'string' && typeof again.media_id === 'string') {
        slotId = again.media_id;
        put = await tryPut(again.url, typeof again.content_type === 'string' && again.content_type ? again.content_type : wanted);
        if (!put?.ok) put = await tryPut(again.url, null);
      }
    }
    if (!put?.ok) return { content: `앗, 이미지를 클링에 올리지 못했어요 😢 (업로드 응답 ${put?.status ?? '없음'})` };
    mediaId = slotId;
  }

  progress(`클링 4.0 빠른 모델로 영상을 만드는 중이에요 (${duration}초, 몇 분 걸려요)`);
  const medias = mediaId ? `,"medias":[{"role":"start_image","value":"${mediaId}"}]` : '';
  const system = `너는 클링 영상 생성 실행기야. 아래 순서를 그대로 따르고 다른 말은 하지 마.
${mediaId ? `0. mcp__${SERVER}__media_confirm 를 media_id="${mediaId}", type="image" 로 한 번 호출해.\n` : ''}1. mcp__${SERVER}__generate_video 를 한 번만 호출해: params = {"model":"${VIDEO_MODEL}","mode":"${mediaId ? 'image-to-video' : 'text-to-video'}","resolution":"${VIDEO_RESOLUTION}","duration":${duration},"aspect_ratio":"${ratio}","prompt":<주어진 프롬프트>${medias},"count":1,"use_unlim":false}
2. 결과가 아직 끝나지 않았으면 mcp__${SERVER}__jobs_wait 를 jobs=[{"index":0,"job_id":<받은 id>}], timeout_seconds=15 로 완료될 때까지 반복 호출해 (최대 60번).
3. 마지막에 JSON 한 줄만 출력해: 성공이면 {"url":"<결과 영상 주소>"}, 실패면 {"error":"<이유>"}.
영상을 다시 생성하거나 다른 도구를 쓰지 마. 크레딧이 드는 호출은 1번의 한 번뿐이야.`;
  const result = await runClaude(system, `프롬프트: ${prompt || 'subtle natural motion, slow cinematic camera push in'}`, ['media_confirm', 'generate_video', 'jobs_wait'], 1200000);
  if (typeof result.url !== 'string') {
    const error = String(result.error || '');
    return { content: loginHelp(error) || `앗, 클링 영상을 만들지 못했어요 😢\n\n\`\`\`\n${error}\n\`\`\`` };
  }
  const response = await fetch(result.url).catch(() => null);
  if (!response?.ok) return { content: `영상은 만들어졌는데 내려받지 못했어요 😢\n\n${result.url}` };
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, `클링_${stamp}${label}`, '.mp4');
  await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
  const stat = await fs.stat(output);
  return {
    content: `클링 4.0 영상 완성했어요! 🎬 (${duration}초, ${ratio}, 걸린 시간 ${Math.round((Date.now() - started) / 1000)}초)`,
    chips: ['이 영상에 자막 넣어줘', '완성본 폴더 보여줘'],
    files: [{ name: path.basename(output), path: output, kind: 'video', size: stat.size, duration }],
  };
}

// 이미지 여러 장을 각각 클링 영상으로 (동시에 2개씩)
export async function generateVideos(
  images: Array<{ path: string; name: string }>,
  prompts: string[],
  seconds: number | undefined,
  aspect: string | undefined,
  progress: Progress,
  cutNumber?: number
): Promise<Reply> {
  if (images.length <= 1) return generateVideo(images[0] || null, prompts[0] || '', seconds, aspect, progress, cutNumber ? `_컷${cutNumber}` : '');
  const batch = Date.now().toString(36).slice(-4);
  const results: Array<Reply | null> = new Array(images.length).fill(null);
  let cursor = 0;
  let done = 0;
  progress(`클링 4.0 으로 영상 ${images.length}개를 만드는 중이에요 (0/${images.length})`, 0);
  const worker = async () => {
    while (cursor < images.length) {
      const i = cursor++;
      // 파일 이름의 컷 번호는 원본 이미지의 번호를 따른다 (컷1·컷6만 만들면 컷1·컷6 으로)
      const cut = images[i].name.match(/컷(\d+)/)?.[1] || String(i + 1);
      results[i] = await generateVideo(images[i], prompts[i] || prompts[0] || '', seconds, aspect, () => {}, `_${batch}_컷${cut}`);
      done += 1;
      progress(`클링 4.0 으로 영상 ${images.length}개를 만드는 중이에요 (${done}/${images.length})`, (done / images.length) * 100);
    }
  };
  await Promise.all([worker(), worker()]);
  // 실패한 컷은 하나씩 한 번 더 시도한다
  for (let i = 0; i < images.length; i++) {
    if (results[i]?.files?.length) continue;
    console.warn(`클링 컷 ${i + 1} 실패, 다시 시도:`, results[i]?.content?.slice(0, 300));
    progress(`컷 ${i + 1} 을 다시 만드는 중이에요`, 95);
    const cut = images[i].name.match(/컷(\d+)/)?.[1] || String(i + 1);
    const again = await generateVideo(images[i], prompts[i] || prompts[0] || '', seconds, aspect, () => {}, `_${batch}_컷${cut}`);
    if (again.files?.length) results[i] = again;
    else console.warn(`클링 컷 ${i + 1} 재시도도 실패:`, again.content?.slice(0, 300));
  }
  const files = results.flatMap((r) => r?.files || []);
  const failed = results.map((r, i) => (r?.files?.length ? 0 : i + 1)).filter(Boolean);
  const reasons = results.map((r, i) => (r?.files?.length ? '' : `컷 ${i + 1}: ${(r?.content || '이유를 받지 못했어요').replace(/[`*]/g, '').replace(/\s+/g, ' ').slice(0, 160)}`)).filter(Boolean);
  if (files.length === 0) return results[0] || { content: '앗, 클링 영상을 만들지 못했어요 😢' };
  return {
    content: `클링 4.0 영상 ${files.length}개 완성했어요! 🎬${failed.length ? `\n\n${failed.join(', ')}번 컷은 두 번 시도했는데 만들지 못했어요.\n${reasons.join('\n')}` : ''}\n\n옆으로 넘겨서 확인해 보세요.`,
    chips: ['이 영상들과 나레이션으로 릴스 만들어줘'],
    files,
  };
}
