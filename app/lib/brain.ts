// 대화 두뇌: 이 Mac 에 로그인돼 있는 Claude Code(claude CLI)를 도구 없이 "글쓰기 전용"으로 부른다.
// API 키가 없어도 사용자의 Claude 로그인으로 동작한다. 파일을 건드리는 일은 전부 engine.ts 가 한다.
import { spawn } from 'child_process';
import { findClaude, toolEnv, promptFile } from './platform';
import os from 'os';
import path from 'path';
import { HOME, exists } from './paths';

const MODEL = process.env.SHORTS_CLAUDE_MODEL || 'claude-sonnet-5-5';

let cachedBin: string | null | undefined;

async function claudeBin(): Promise<string | null> {
  // 못 찾았을 때는 기억하지 않는다 — 설정 창에서 방금 설치했을 수 있다
  if (cachedBin) return cachedBin;
  return (cachedBin = findClaude());
}

export async function brainAvailable(): Promise<boolean> {
  return (await claudeBin()) !== null;
}

// 부모(개발 서버)가 물려준 Claude/Anthropic 환경변수는 CLI 로그인과 충돌할 수 있어 지운다
function cleanEnv(): NodeJS.ProcessEnv {
  return toolEnv(/^(ANTHROPIC_|CLAUDE)/);
}

export interface BrainResult {
  text: string | null;
  error?: string;
}

export async function askBrain(system: string, prompt: string, timeoutMs = 240000): Promise<BrainResult> {
  const bin = await claudeBin();
  if (!bin) return { text: null, error: 'Claude Code(claude) 가 설치돼 있지 않아요' };

  const attempt = (model: string | null) =>
    new Promise<BrainResult>((resolve) => {
      const args = [
        '-p',
        '--system-prompt-file', promptFile(system),
        '--tools', '',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--setting-sources', '',
        '--no-session-persistence',
        '--output-format', 'json',
        ...(model ? ['--model', model] : []),
      ];
      const child = spawn(bin, args, { cwd: os.tmpdir(), env: cleanEnv() });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.stdout.on('data', (c: Buffer) => (out += c.toString()));
      child.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-2000)));
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ text: null, error: String(e) });
      });
      child.on('close', () => {
        clearTimeout(timer);
        try {
          const data = JSON.parse(out);
          if (data.is_error || typeof data.result !== 'string' || !data.result.trim()) {
            resolve({ text: null, error: String(data.result || err || '빈 응답') });
          } else {
            resolve({ text: data.result.trim() });
          }
        } catch {
          resolve({ text: null, error: (err || out || '응답 없음').slice(-500) });
        }
      });
      child.stdin.end(prompt);
    });

  const first = await attempt(MODEL);
  if (first.text) return first;
  // 지정한 모델을 못 쓰는 계정이면 기본 모델로 한 번 더
  const second = await attempt(null);
  return second.text ? second : { text: null, error: second.error || first.error };
}
