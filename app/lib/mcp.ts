// 편집 도구를 Claude Code 에 정식 도구(MCP)로 내주는 부분 — 주고받는 말(JSON-RPC)만 다룬다.
// 다른 파일을 불러오지 않는 순수 함수라서 단위 시험(tests/)에서 그대로 시험한다.
//
// 예전에는 에이전트가 Bash 로 curl 명령을 써서 편집 도구를 불렀다. 그런데 Claude Code 의 Bash 보안 검사가
// 명령 속의 { 와 따옴표를 의심해서("Contains brace with quote character") 저장이 통째로 막히는 일이 있었다.
// 버전마다 검사 기준이 달라 명령 모양을 바꾸는 것으로는 막을 수 없으므로, 셸을 거치지 않는 MCP 로 부른다.
// 셸을 안 거치니 윈도우에서 한글이 깨지는 문제(CP949)도 생기지 않는다.

export const MCP_SERVER = 'shorts';
export const MCP_TOOL = 'edit';
export const MCP_TOOL_NAME = `mcp__${MCP_SERVER}__${MCP_TOOL}`;

// 영상 편집은 몇 분씩 걸린다. 에이전트 전체 제한 시간(45분)과 같게 둔다.
export const MCP_TIMEOUT_MS = 45 * 60 * 1000;

// lib/tools.ts 의 runTool 이 아는 작업들 (tests/mcp.test.mjs 가 서로 맞는지 확인한다)
export const OPS = [
  'save', 'save_all', 'set_refs', 'read_doc', 'product_page', 'characters', 'character_save', 'character_delete',
  'mute', 'narration', 'voice_clone', 'voice_recommend', 'voice_browse', 'voice_set', 'voices',
  'endcard', 'logo', 'motion', 'reel', 'merge', 'finish', 'tighten', 'style', 'note', 'duration',
  'listen', 'edit', 'subtitle', 'fix_subtitle', 'overlay', 'bgm', 'sound', 'look', 'sfx', 'analyze', 'emphasis',
  'cut', 'speed', 'trim', 'silence', 'vertical', 'capcut',
];

// 글자가 아닌 값들의 종류. 여기에 없는 값은 모두 글자다.
const FIELD_TYPES: Record<string, 'array' | 'object' | 'number' | 'boolean'> = {
  items: 'array', cuts: 'array', clips: 'array', files: 'array', weights: 'array', sfx: 'array', cues: 'array',
  replacements: 'array', lines: 'array', words: 'array',
  refs: 'object', look: 'object',
  speed: 'number', from: 'number', seconds: 'number', width: 'number', volume: 'number', at: 'number', index: 'number',
  to: 'number', factor: 'number', start: 'number', end: 'number',
  mute: 'boolean', subtitles: 'boolean', subtitle: 'boolean', tighten: 'boolean', clear: 'boolean', clean: 'boolean',
};

const TOOL = {
  name: MCP_TOOL,
  description: '이 컴퓨터의 숏폼 편집 도구. op 에 작업 이름을, 나머지 칸에 그 작업의 값을 넣는다. 작업마다 넣을 값은 지시문의 편집 도구 목록을 따른다.',
  inputSchema: {
    type: 'object',
    properties: {
      op: { type: 'string', enum: OPS },
      ...Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, type]) => [k, type === 'array' ? { type, items: {} } : { type }])),
    },
    required: ['op'],
    additionalProperties: true,
  },
};

// AI 가 목록·숫자를 글자로 감싸 보내는 일이 있다 ("[…]", "0.14"). 도구가 못 알아듣고 조용히 무시하지 않게 풀어 준다.
export function normalizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args };
  for (const [key, type] of Object.entries(FIELD_TYPES)) {
    const value = out[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(value);
      const kind = Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed;
      if (kind === type) out[key] = parsed;
    } catch {
      // 풀리지 않으면 받은 그대로 둔다
    }
  }
  return out;
}

export type McpReply =
  | { kind: 'none' } // 답이 필요 없는 알림
  | { kind: 'json'; body: unknown }
  | { kind: 'call'; id: string | number; args: Record<string, unknown>; progressToken?: string | number };

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const rpcError = (id: unknown, code: number, message: string): McpReply => ({ kind: 'json', body: { jsonrpc: '2.0', id: id ?? null, error: { code, message } } });

export function readMcp(message: unknown): McpReply {
  if (!isObject(message) || typeof message.method !== 'string') {
    // 우리가 물어본 적이 없으니 답(result)이 와도 할 일이 없다
    if (isObject(message) && ('result' in message || 'error' in message)) return { kind: 'none' };
    return rpcError(null, -32600, '알 수 없는 요청이에요');
  }
  const { id, method } = message;
  if (typeof id !== 'string' && typeof id !== 'number') return { kind: 'none' };
  const params = isObject(message.params) ? message.params : {};
  const ok = (result: unknown): McpReply => ({ kind: 'json', body: { jsonrpc: '2.0', id, result } });

  if (method === 'initialize') {
    const wanted = String(params.protocolVersion || '');
    return ok({
      protocolVersion: PROTOCOLS.includes(wanted) ? wanted : PROTOCOLS[0],
      capabilities: { tools: {} },
      serverInfo: { name: MCP_SERVER, version: '1.0.0' },
    });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: [TOOL] });
  if (method === 'tools/call') {
    if (params.name !== MCP_TOOL) return rpcError(id, -32602, `모르는 도구예요: ${String(params.name)}`);
    const token = isObject(params._meta) ? params._meta.progressToken : undefined;
    return {
      kind: 'call',
      id,
      args: normalizeArgs(isObject(params.arguments) ? params.arguments : {}),
      progressToken: typeof token === 'string' || typeof token === 'number' ? token : undefined,
    };
  }
  return rpcError(id, -32601, `모르는 요청이에요: ${method}`);
}

export const callResult = (id: string | number, result: unknown) => ({
  jsonrpc: '2.0',
  id,
  result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
});

export const progressNote = (token: string | number, progress: number) => ({
  jsonrpc: '2.0',
  method: 'notifications/progress',
  params: { progressToken: token, progress },
});

// Claude Code 에 넘기는 연결 정보 (--mcp-config)
export const mcpConfig = (port: string | number) =>
  JSON.stringify({ mcpServers: { [MCP_SERVER]: { type: 'http', url: `http://127.0.0.1:${port}/api/mcp`, timeout: MCP_TIMEOUT_MS, alwaysLoad: true } } });
