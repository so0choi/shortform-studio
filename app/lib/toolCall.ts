// 에이전트가 부른 편집 도구를 실행하고 결과를 돌려준다. (/api/mcp 와 /api/tool 이 같이 쓴다)
import { runTool, type ToolResult } from './tools';
import { agentProgress } from './agentBrain';
import { slashPaths } from './platform';

// 윈도우 경로의 역슬래시는 AI 가 다음 요청(JSON)에 옮겨 적다가 깨지므로 슬래시로 바꿔서 돌려준다
const fix = (v: unknown): unknown =>
  typeof v === 'string' ? slashPaths(v) : Array.isArray(v) ? v.map(fix) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)])) : v;

export async function callTool(body: Record<string, unknown>): Promise<ToolResult> {
  try {
    return fix(await runTool(body, agentProgress)) as ToolResult;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error), files: [] };
  }
}

// 이 컴퓨터 안에서 온 요청인지
export const isLocalHost = (host: string | null): boolean => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '');
