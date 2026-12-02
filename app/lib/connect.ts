// 설정 창의 버튼이 터미널 대신 해 주는 일: Claude Code 설치 · Claude 로그인 · 힉스필드 연결.
// 수강생이 명령어를 치지 않아도 되게, 프로그램이 claude 명령을 대신 실행하고 브라우저 승인만 남긴다.
import fs from 'fs';
import path from 'path';
import { execFile, spawn, type ChildProcess } from 'child_process';
import { HOME, IS_WIN, findClaude, toolEnv } from './platform';
import { SETTINGS_PATH, STUDIO_PATH } from './paths';

export const HF_URL = 'https://mcp.higgsfield.ai/mcp';
export const HF_NAME = 'higgsfield';

const env = () => toolEnv(/^(ANTHROPIC_|CLAUDE)/);
const sh = (cmd: string, args: string[], timeout = 20000) =>
  new Promise<string>((resolve) => execFile(cmd, args, { timeout, env: env(), maxBuffer: 1024 * 1024, windowsHide: true }, (_e, out, err) => resolve(`${out || ''}${err || ''}`.trim())));

// ── claude mcp list (몇 초 걸려서 잠깐 기억해 둔다) ─────────────────────────
let listCache: { at: number; text: string } | null = null;
export async function mcpList(fresh = false): Promise<string> {
  const claude = findClaude();
  if (!claude) return '';
  if (!fresh && listCache && Date.now() - listCache.at < 60000) return listCache.text;
  const text = await sh(claude, ['mcp', 'list'], 40000);
  listCache = { at: Date.now(), text };
  return text;
}
export const forgetMcpList = () => (listCache = null);

export interface HiggsfieldState {
  registered: boolean; // Claude Code 에 직접 등록돼 있음
  connected: boolean; // 로그인까지 끝나서 쓸 수 있음
  key: string | null; // 도구 이름 앞부분 (mcp__<key>__generate_image)
  via: 'code' | 'app' | null; // code: 이 프로그램 버튼으로 연결 · app: Claude PC앱의 커넥터로 연결
}

const isConnected = (line: string) => /connected/i.test(line) && !/needs|fail|error|not connected|pending/i.test(line);

// claude mcp list 결과에서 힉스필드 연결 상태를 읽는다.
// Claude PC앱(claude.ai)에서 힉스필드 커넥터를 연결해 둔 경우 "claude.ai Higgsfield" 로 나오고, 도구 이름은 mcp__claude_ai_Higgsfield__… 가 된다.
export function readHiggsfield(list: string): HiggsfieldState {
  const lines = list.split('\n').map((l) => l.trim());
  const own = lines.find((l) => /^higgsfield:/i.test(l)) || '';
  if (own && isConnected(own)) return { registered: true, connected: true, key: HF_NAME, via: 'code' };
  const appLine = lines.find((l) => /^claude\.ai [^:]*higgsfield[^:]*:/i.test(l) && isConnected(l));
  if (appLine) {
    const name = appLine.slice(0, appLine.indexOf(':'));
    return { registered: Boolean(own), connected: true, key: name.replace(/[^A-Za-z0-9_-]/g, '_'), via: 'app' };
  }
  return { registered: Boolean(own), connected: false, key: own ? HF_NAME : null, via: null };
}

function readSettings(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
  } catch {
    return {};
  }
}
function saveHfKey(key: string | null) {
  const settings = readSettings();
  if (settings.higgsfieldKey === key) return;
  fs.mkdirSync(STUDIO_PATH, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify({ ...settings, higgsfieldKey: key }), 'utf-8');
}

// 설정 확인 때마다 불러서, 어느 쪽 힉스필드를 쓸지 기억해 둔다
export async function higgsfieldState(fresh = false): Promise<HiggsfieldState> {
  const state = readHiggsfield(await mcpList(fresh));
  if (state.connected) saveHfKey(state.key);
  return state;
}

function registeredInConfig(): boolean {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(HOME, '.claude.json'), 'utf-8'));
    return Boolean(config?.mcpServers?.[HF_NAME]);
  } catch {
    return false;
  }
}

// AI 를 부를 때 쓸 힉스필드 도구 이름 앞부분. 없으면 null (연결 안 됨).
// 마지막 설정 확인에서 연결돼 있던 쪽 → Claude Code 에 등록된 것 → 한 번 직접 확인 순서.
let detected: { at: number; key: string | null } | null = null;
export async function higgsfieldKey(): Promise<string | null> {
  const saved = readSettings().higgsfieldKey;
  if (typeof saved === 'string' && saved) return saved;
  if (registeredInConfig()) return HF_NAME;
  if (detected && Date.now() - detected.at < 10 * 60000) return detected.key;
  const state = await higgsfieldState(true);
  detected = { at: Date.now(), key: state.connected ? state.key : null };
  return detected.key;
}

// 지시문·허용 도구에 적힌 mcp__higgsfield__ 를 실제로 연결된 쪽 이름으로 바꾼다
export function withHiggsfieldKey(text: string, key: string | null): string {
  return !key || key === HF_NAME ? text : text.split(`mcp__${HF_NAME}__`).join(`mcp__${key}__`);
}

// ── Claude 로그인 상태 ────────────────────────────────────────────────
export async function claudeLogin(): Promise<{ loggedIn: boolean; email?: string }> {
  const claude = findClaude();
  if (!claude) return { loggedIn: false };
  const out = await sh(claude, ['auth', 'status', '--json'], 20000);
  try {
    const data = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    return { loggedIn: Boolean(data.loggedIn), email: typeof data.email === 'string' ? data.email : undefined };
  } catch {
    // 옛 버전이라 auth status 가 없으면 로그인돼 있다고 보고, 실제로 부를 때 오류를 안내한다
    return { loggedIn: !/not logged in|login/i.test(out) };
  }
}

// ── 버튼이 띄우는 작업 (설치 · 로그인) ─────────────────────────────────────
export type TaskKind = 'install-claude' | 'login-claude' | 'connect-higgsfield';
export interface TaskState {
  kind: TaskKind;
  running: boolean;
  ok?: boolean;
  url?: string; // 브라우저가 저절로 안 열렸을 때 눌러 볼 주소
  message?: string;
  startedAt: number;
}

const store = globalThis as unknown as { __shortsSetupTask?: { state: TaskState; child?: ChildProcess } };
export const currentTask = (): TaskState | null => store.__shortsSetupTask?.state || null;

// tty: 터미널(대화형 창)에서만 도는 명령. `claude mcp login` 은 출력을 파이프로 받으면
// "this isn't an interactive terminal" 로 바로 끝나 버려서, 진짜 터미널을 붙여 준다.
//  · 윈도우: `start /wait` 로 새 콘솔 창에서 띄우고 끝날 때까지 기다린다. 출력은 못 읽는다.
//    (detached + stdio:'ignore' 는 새 창이 떠도 입출력이 NUL 이라 여전히 터미널이 아니다)
//  · 맥: /usr/bin/script 로 가짜 터미널(pty)을 붙인다. 출력도 그대로 읽힌다.
function spawnTask(cmd: string, args: string[], tty: boolean): ChildProcess {
  if (tty && IS_WIN) {
    const line = `/d /s /c "start "Shorts Studio" /wait "${cmd}" ${args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ')}"`;
    return spawn(process.env.ComSpec || 'cmd.exe', [line], { env: env(), cwd: HOME, windowsHide: true, windowsVerbatimArguments: true });
  }
  if (tty) return spawn('/usr/bin/script', ['-q', '/dev/null', cmd, ...args], { env: env(), cwd: HOME });
  return spawn(cmd, args, { env: env(), windowsHide: true, cwd: HOME });
}

function run(kind: TaskKind, cmd: string, args: string[], timeoutMs: number, after?: (ok: boolean, out: string) => Promise<boolean> | boolean, tty = false): TaskState {
  const prev = store.__shortsSetupTask;
  if (prev?.state.running) {
    if (prev.state.kind === kind) return prev.state;
    prev.child?.kill();
  }
  const state: TaskState = { kind, running: true, startedAt: Date.now() };
  let out = '';
  const child = spawnTask(cmd, args, tty);
  store.__shortsSetupTask = { state, child };
  const timer = setTimeout(() => child.kill(), timeoutMs);
  const onData = (chunk: Buffer) => {
    out = (out + chunk.toString()).slice(-8000);
    const url = out.match(/https:\/\/[^\s"'<>]+/g)?.find((u) => /oauth|authorize|login|auth/i.test(u));
    if (url && !state.url) state.url = url;
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.on('error', (e) => {
    clearTimeout(timer);
    Object.assign(state, { running: false, ok: false, message: String(e).slice(0, 300) });
  });
  child.on('close', async (code) => {
    clearTimeout(timer);
    forgetMcpList();
    let ok = code === 0;
    try {
      if (after) ok = await after(ok, out);
    } catch {
      ok = false;
    }
    Object.assign(state, { running: false, ok, message: ok ? undefined : out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim().slice(-400) || '끝까지 마치지 못했어요' });
  });
  return state;
}

// Claude Code 설치 (공식 설치 스크립트). 몇 분 걸린다.
export function installClaude(): TaskState {
  if (IS_WIN) {
    return run('install-claude', 'powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], 10 * 60000, () => Boolean(findClaude()));
  }
  return run('install-claude', '/bin/bash', ['-c', 'curl -fsSL https://claude.ai/install.sh | bash'], 10 * 60000, () => Boolean(findClaude()));
}

// Claude 로그인: 브라우저가 열리고, 승인하면 끝난다
export function loginClaude(): TaskState | null {
  const claude = findClaude();
  if (!claude) return null;
  return run('login-claude', claude, ['auth', 'login', '--claudeai'], 10 * 60000, async () => (await claudeLogin()).loggedIn);
}

// 힉스필드 연결: (필요하면) Claude Code 에 등록 → 로그인 창 열기 → 브라우저에서 승인
export function connectHiggsfield(): TaskState | null {
  const claude = findClaude();
  if (!claude) return null;
  if (!registeredInConfig()) {
    // 등록은 금방 끝나므로 먼저 하고, 이어서 로그인 창을 연다
    const state: TaskState = { kind: 'connect-higgsfield', running: true, startedAt: Date.now() };
    store.__shortsSetupTask = { state };
    sh(claude, ['mcp', 'add', '--transport', 'http', '--scope', 'user', HF_NAME, HF_URL], 30000).then(() => {
      if (!registeredInConfig()) {
        Object.assign(state, { running: false, ok: false, message: '힉스필드를 Claude Code 에 등록하지 못했어요' });
        return;
      }
      // 위에서 넣어 둔 '진행 중' 자리를 비워야 run() 이 같은 작업으로 보고 그냥 돌려주지 않고 실제로 로그인을 띄운다
      store.__shortsSetupTask = undefined;
      const next = loginHiggsfield(claude);
      Object.assign(state, next);
      store.__shortsSetupTask!.state = next;
    });
    return state;
  }
  return loginHiggsfield(claude);
}

const loginHiggsfield = (claude: string) =>
  run('connect-higgsfield', claude, ['mcp', 'login', HF_NAME], 10 * 60000, async () => (await higgsfieldState(true)).via === 'code', true);
