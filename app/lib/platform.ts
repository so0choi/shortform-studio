// 맥과 윈도우에서 똑같이 돌게 하는 공통 부분: 홈 폴더, 도구(ffmpeg 등) 찾기, 프로그램 실행 환경.
// 수강생 컴퓨터마다 설치 위치가 달라서, 위치를 글자로 박아 두지 않고 여기서 찾아 쓴다.
import os from 'os';
import path from 'path';
import fs from 'fs';

export const IS_WIN = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';
export const HOME = os.homedir();
const EXE = IS_WIN ? '.exe' : '';

// 프로그램을 찾을 때 먼저 둘러보는 폴더들
const EXTRA_DIRS: string[] = IS_WIN
  ? [path.join(HOME, '.local', 'bin'), path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'npm'), path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'Programs', 'claude')]
  : [path.join(HOME, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];

// 영상·사진을 두는 기본 폴더 (맥: 동영상(Movies), 윈도우: 동영상(Videos))
export function mediaHome(): string {
  if (process.env.SHORTS_STUDIO_DIR) return process.env.SHORTS_STUDIO_DIR;
  return path.join(HOME, IS_WIN ? 'Videos' : 'Movies', '숏폼스튜디오');
}

// 다른 프로그램을 띄울 때 쓰는 환경: PATH 앞에 도구 폴더들을 붙인다.
// 윈도우는 PATH 이름이 'Path' 로 들어 있어서, 대소문자 다른 것을 모두 지우고 하나로 만든다.
export function toolEnv(clean?: RegExp): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {};
  let current = '';
  for (const [key, value] of Object.entries(process.env)) {
    if (/^path$/i.test(key)) {
      current = value || current;
      continue;
    }
    if (clean && clean.test(key)) continue;
    env[key] = value;
  }
  const bundled = [path.dirname(bundledTool('ffmpeg') || ''), path.dirname(bundledTool('ffprobe') || ''), path.join(mediaHome(), '도구')].filter((d) => d && d !== '.');
  env[IS_WIN ? 'Path' : 'PATH'] = [...bundled, ...EXTRA_DIRS, current].filter(Boolean).join(path.delimiter);
  return env as NodeJS.ProcessEnv;
}

// 프로그램과 함께 설치되는 ffmpeg · ffprobe (설치 파일이 받아 둔 것). 없으면 null.
function bundledTool(name: string): string | null {
  const root = process.cwd();
  const candidates =
    name === 'ffmpeg'
      ? [path.join(root, 'node_modules', 'ffmpeg-static', `ffmpeg${EXE}`)]
      : name === 'ffprobe'
        ? [path.join(root, 'node_modules', 'ffprobe-static', 'bin', process.platform, process.arch, `ffprobe${EXE}`)]
        : [];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

const found = new Map<string, string>();

// 도구의 실제 위치. 프로그램과 함께 받은 것 → 스튜디오의 도구 폴더 → 컴퓨터에 설치된 것 순서로 찾는다.
// 못 찾으면 이름만 돌려준다 (PATH 에서 찾아 보게).
export function tool(name: 'ffmpeg' | 'ffprobe' | 'whisper-cli' | 'python3' | 'claude' | string): string {
  const cached = found.get(name);
  if (cached) return cached;
  const names = name === 'python3' && IS_WIN ? ['python.exe', 'python3.exe'] : name === 'whisper-cli' ? [`whisper-cli${EXE}`, `whisper-cpp${EXE}`, `main${EXE}`] : [`${name}${EXE}`];
  const dirs = [path.join(mediaHome(), '도구'), ...EXTRA_DIRS, ...(process.env.PATH || process.env.Path || '').split(path.delimiter)].filter(Boolean);
  const bundled = bundledTool(name);
  let hit = bundled;
  if (!hit) {
    outer: for (const dir of dirs) {
      for (const file of names) {
        const p = path.join(dir, file);
        if (fs.existsSync(p)) {
          hit = p;
          break outer;
        }
      }
    }
  }
  if (hit) found.set(name, hit);
  return hit || name;
}

// 그 도구가 이 컴퓨터에 있는지
export const hasTool = (name: string): boolean => tool(name) !== name;

// Claude Code 실행 파일. 맥의 Claude 데스크탑 앱 안에 든 최신판 → 따로 설치한 claude 순서로 찾는다.
export function findClaude(): string | null {
  if (process.env.SHORTS_CLAUDE_BIN && fs.existsSync(process.env.SHORTS_CLAUDE_BIN)) return process.env.SHORTS_CLAUDE_BIN;
  if (IS_MAC) {
    const root = path.join(HOME, 'Library/Application Support/Claude/claude-code');
    let versions: string[] = [];
    try {
      versions = fs.readdirSync(root).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    } catch {
      versions = [];
    }
    for (const version of versions) {
      let builds: string[] = [];
      try {
        builds = fs.readdirSync(path.join(root, version));
      } catch {
        builds = [];
      }
      for (const build of builds) {
        const bin = path.join(root, version, build, 'claude.app/Contents/MacOS/claude');
        if (fs.existsSync(bin)) return bin;
      }
    }
  }
  const dirs = [...EXTRA_DIRS, ...(process.env.PATH || process.env.Path || '').split(path.delimiter)].filter(Boolean);
  for (const dir of dirs) {
    for (const file of IS_WIN ? ['claude.exe'] : ['claude']) {
      const p = path.join(dir, file);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

// 파일이 있는 폴더를 열어서 그 파일을 보여 주는 명령 (맥: Finder, 윈도우: 탐색기)
export function revealCommand(file: string): { cmd: string; args: string[] } {
  if (IS_WIN) return { cmd: 'explorer.exe', args: [`/select,${file}`] };
  if (IS_MAC) return { cmd: '/usr/bin/open', args: ['-R', file] };
  return { cmd: 'xdg-open', args: [path.dirname(file)] };
}

// 압축 파일 안의 목록 보기 / 풀기 (pptx·docx 읽기용). 윈도우 10 이상에는 tar 가 들어 있다.
export function unzipList(file: string): { cmd: string; args: string[] } {
  return IS_WIN ? { cmd: 'tar', args: ['-tf', file] } : { cmd: '/usr/bin/unzip', args: ['-Z1', file] };
}
export function unzipPrint(file: string, entry: string): { cmd: string; args: string[] } {
  return IS_WIN ? { cmd: 'tar', args: ['-xOf', file, entry] } : { cmd: '/usr/bin/unzip', args: ['-p', file, entry] };
}
export function unzipExtract(file: string, entries: string[], dir: string): { cmd: string; args: string[] } {
  return IS_WIN ? { cmd: 'tar', args: ['-xf', file, '-C', dir, ...entries] } : { cmd: '/usr/bin/unzip', args: ['-o', '-j', file, ...entries, '-d', dir] };
}

// 긴 지시문은 파일로 넘긴다. 윈도우는 명령 한 줄이 3만 자를 넘으면 실행 자체가 안 되는데, 지시문이 그보다 길다.
export function promptFile(text: string): string {
  const dir = path.join(os.tmpdir(), 'shorts-agent');
  fs.mkdirSync(dir, { recursive: true });
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  const file = path.join(dir, `prompt_${(hash >>> 0).toString(36)}_${text.length}.txt`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, text, 'utf-8');
  return file;
}

// 윈도우 경로(C:\Users\…)를 슬래시로 바꾼다. AI 가 이 경로를 JSON 에 옮겨 적을 때 역슬래시 때문에 깨지지 않게.
export function slashPaths(text: string): string {
  if (!IS_WIN) return text;
  return text.replace(/[A-Za-z]:\\[^\s"'`<>|*?)]+/g, (m) => m.replace(/\\/g, '/'));
}

// ffmpeg 필터 안에 넣는 파일 경로. 스튜디오 폴더 안의 파일은 상대 경로(슬래시)로 바꾼다.
// 윈도우의 'C:\…' 는 필터 안에서 ':' 와 '\' 때문에 깨지므로 드라이브 글자가 아예 안 들어가게 하고,
// ffmpeg 는 항상 스튜디오 폴더(ffCwd)에서 실행한다.
export function filterPath(p: string): string {
  const rel = path.relative(mediaHome(), p);
  const use = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p;
  return use.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/,/g, '\\,');
}
export function ffCwd(): string | undefined {
  const dir = mediaHome();
  return fs.existsSync(dir) ? dir : undefined;
}
