// 이 컴퓨터가 영상을 만들 준비가 됐는지 확인한다 (설정 창과 "설정 확인해줘"가 같이 쓴다).
import fs from 'fs/promises';
import path from 'path';
import { execFile } from 'child_process';
import { SETTINGS_PATH, STUDIO_PATH, exists } from './paths';
import { HOME, IS_WIN, findClaude, hasTool, tool, toolEnv } from './platform';
import { claudeLogin, currentTask, higgsfieldState, type TaskKind, type TaskState } from './connect';

export const KEY_FILE = path.join(STUDIO_PATH, 'tts-keys.json');
export const MODELS = [
  { key: 'claude-sonnet-5-5', label: '소넷 (빠르고 넉넉함 · 추천)' },
  { key: 'claude-opus-5-5', label: '오퍼스 (가장 똑똑하지만 사용량을 많이 씀)' },
] as const;

const sh = (cmd: string, args: string[], timeout = 20000) =>
  new Promise<string>((resolve) => execFile(cmd, args, { timeout, env: toolEnv(/^(ANTHROPIC_|CLAUDE)/), maxBuffer: 1024 * 1024 }, (_e, out, err) => resolve(`${out || ''}${err || ''}`.trim())));

async function readJson(file: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf-8'));
  } catch {
    return {};
  }
}

// 기획·진행을 맡는 AI 모델. 설정에서 고르지 않았으면 소넷.
export async function agentModel(): Promise<string> {
  if (process.env.SHORTS_AGENT_MODEL) return process.env.SHORTS_AGENT_MODEL;
  const saved = (await readJson(SETTINGS_PATH)).agentModel;
  return typeof saved === 'string' && MODELS.some((m) => m.key === saved) ? saved : MODELS[0].key;
}

export async function saveAgentModel(key: string): Promise<boolean> {
  if (!MODELS.some((m) => m.key === key)) return false;
  await fs.mkdir(STUDIO_PATH, { recursive: true });
  await fs.writeFile(SETTINGS_PATH, JSON.stringify({ ...(await readJson(SETTINGS_PATH)), agentModel: key }), 'utf-8');
  return true;
}

// 나레이션 키 저장 (이 컴퓨터의 스튜디오 폴더에만 둔다). 빈 글자를 주면 지운다.
export async function saveKey(kind: 'fish' | 'typecast', value: string): Promise<void> {
  await fs.mkdir(STUDIO_PATH, { recursive: true });
  const keys = await readJson(KEY_FILE);
  if (value.trim()) keys[kind] = value.trim();
  else delete keys[kind];
  await fs.writeFile(KEY_FILE, JSON.stringify(keys, null, 2), 'utf-8');
}

export interface SetupItem {
  key: string;
  label: string;
  ok: boolean;
  required: boolean;
  state: string; // 지금 상태 한 줄
  fix?: string[]; // 안 됐을 때 할 일 (순서대로)
  action?: TaskKind; // 안 됐을 때 누를 버튼 (터미널 대신 프로그램이 해 준다)
}

export async function checkSetup(fresh = false): Promise<{ ready: boolean; items: SetupItem[]; model: string; folder: string; platform: string; tools: Record<string, string>; task: TaskState | null }> {
  const claude = findClaude();
  // 로그인은 `claude auth status`, 힉스필드 연결은 `claude mcp list` 로 본다 (mcp list 는 몇 초 걸려서 1분 동안 기억해 둔다)
  const [version, login, hf] = claude
    ? await Promise.all([sh(claude, ['--version'], 15000).then((v) => v.split(/\r?\n/)[0].slice(0, 40)), claudeLogin(), higgsfieldState(fresh)])
    : ['', { loggedIn: false, email: undefined }, null];
  const keys = await readJson(KEY_FILE);
  const ffmpeg = hasTool('ffmpeg') && hasTool('ffprobe');
  const whisper = hasTool('whisper-cli') && (await Promise.all([path.join(STUDIO_PATH, '도구'), path.join(HOME, '.whisper-models')].map((d) => fs.readdir(d).catch(() => [] as string[])))).flat().some((n) => /^ggml-.*\.bin$/.test(n));

  const items: SetupItem[] = [
    {
      key: 'claude',
      label: 'Claude (기획하고 진행하는 AI)',
      required: true,
      ok: Boolean(claude) && login.loggedIn,
      state: !claude ? '아직 설치되지 않았어요' : !login.loggedIn ? '설치는 됐어요. 내 Claude 계정으로 로그인만 하면 돼요' : `준비됨 · 로그인됨${login.email ? ` (${login.email})` : ''}${version ? ` · ${version}` : ''}`,
      action: !claude ? 'install-claude' : !login.loggedIn ? 'login-claude' : undefined,
    },
    {
      key: 'higgsfield',
      label: '힉스필드 (이미지·영상을 만드는 곳)',
      required: true,
      ok: Boolean(hf?.connected),
      state: !claude ? 'Claude 를 먼저 준비해 주세요' : !login.loggedIn ? 'Claude 로그인을 먼저 해 주세요' : hf?.connected ? (hf.via === 'app' ? '연결됨 (Claude 앱에서 연결한 힉스필드를 써요)' : '연결됨') : '아직 연결하지 않았어요',
      action: claude && login.loggedIn && !hf?.connected ? 'connect-higgsfield' : undefined,
    },
    {
      key: 'ffmpeg',
      label: '영상 편집 도구',
      required: true,
      ok: ffmpeg,
      state: ffmpeg ? '준비됨' : '없어요',
      fix: ffmpeg ? undefined : ['프로그램 폴더의 "실행하기" 파일을 닫았다가 다시 더블클릭하면 자동으로 받아요. 인터넷이 연결돼 있어야 해요.'],
    },
    {
      key: 'voice',
      label: '나레이션 목소리 (피시오디오)',
      required: false,
      ok: typeof keys.fish === 'string' && keys.fish.length > 8,
      state: typeof keys.fish === 'string' && keys.fish.length > 8 ? '키가 들어 있어요' : '키 없음 — 없어도 힉스필드 목소리로 나레이션이 돼요',
    },
    {
      key: 'whisper',
      label: '받아쓰기 (내가 찍은 영상의 말을 자막으로)',
      required: false,
      ok: whisper,
      state: whisper ? '준비됨' : '없음 — 영상 만들기에는 필요 없어요. 내가 찍은 영상에 자동 자막을 넣을 때만 써요',
    },
  ];
  // tools: 문의가 왔을 때 어떤 도구를 쓰고 있는지 보려고 같이 돌려준다
  return { ready: items.filter((i) => i.required).every((i) => i.ok), items, model: await agentModel(), folder: STUDIO_PATH, platform: IS_WIN ? 'windows' : 'mac', tools: { ffmpeg: tool('ffmpeg'), ffprobe: tool('ffprobe'), claude: claude || '' }, task: currentTask() };
}

export { tool, exists };
