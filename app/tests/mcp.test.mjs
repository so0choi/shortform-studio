import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MCP_TOOL, MCP_TOOL_NAME, OPS, callResult, mcpConfig, normalizeArgs, readMcp } from '../lib/mcp.ts';

const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });

test('연결 인사: 아는 버전은 그대로, 모르는 버전이면 우리가 아는 최신 버전으로 답한다', () => {
  assert.equal(readMcp(rpc('initialize', { protocolVersion: '2025-06-18' })).body.result.protocolVersion, '2025-06-18');
  assert.equal(readMcp(rpc('initialize', { protocolVersion: '1999-01-01' })).body.result.protocolVersion, '2025-11-25');
});

test('알림과 답에는 대답하지 않고, 모르는 요청은 오류로 답한다', () => {
  assert.equal(readMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }).kind, 'none');
  assert.equal(readMcp({ jsonrpc: '2.0', id: 3, result: {} }).kind, 'none');
  assert.equal(readMcp(rpc('resources/list')).body.error.code, -32601);
  assert.equal(readMcp(null).body.error.code, -32600);
  assert.equal(readMcp(rpc('tools/call', { name: '없는도구' })).body.error.code, -32602);
});

test('막히던 모양(중괄호·따옴표·작은따옴표·한글·이모지)이 글자 그대로 전달된다', () => {
  const args = { op: 'save_all', items: [{ url: 'https://example.com/a.png', name: `컷1 it's "{강조}" 똠 🎁` }] };
  const call = readMcp(rpc('tools/call', { name: MCP_TOOL, arguments: args, _meta: { progressToken: 0 } }, 'a'));
  assert.deepEqual(call, { kind: 'call', id: 'a', args, progressToken: 0 });
});

test('글자로 감싸 온 목록·숫자·참거짓은 풀고, 원래 글자인 값은 건드리지 않는다', () => {
  assert.deepEqual(
    normalizeArgs({ op: 'bgm', volume: '0.14', files: '["/a","/b"]', subtitle: 'false', look: '{"motion":"push"}', text: '123', title: '[공지]', lines: '깨진 [' }),
    { op: 'bgm', volume: 0.14, files: ['/a', '/b'], subtitle: false, look: { motion: 'push' }, text: '123', title: '[공지]', lines: '깨진 [' }
  );
});

test('도구 목록의 작업 이름이 runTool 이 아는 작업·안내문의 작업과 같다', () => {
  const source = fs.readFileSync(new URL('../lib/tools.ts', import.meta.url), 'utf-8');
  const run = source.slice(source.indexOf('export async function runTool'));
  const known = new Set([...run.matchAll(/\bop === '([a-z_]+)'|^    case '([a-z_]+)':/gm)].map((m) => m[1] || m[2]));
  assert.deepEqual([...OPS].sort(), [...known].sort());
  const guide = source.slice(source.indexOf('export const TOOL_GUIDE'), source.indexOf('export async function runTool'));
  for (const [, op] of guide.matchAll(/\{"op":"([a-z_]+)"/g)) assert.ok(OPS.includes(op), op);
});

test('Claude Code 에 넘기는 연결 정보와 결과 모양', () => {
  const server = JSON.parse(mcpConfig('3123')).mcpServers.shorts;
  assert.equal(server.url, 'http://127.0.0.1:3123/api/mcp');
  assert.equal(MCP_TOOL_NAME, 'mcp__shorts__edit');
  assert.equal(JSON.parse(callResult(1, { ok: true }).result.content[0].text).ok, true);
});
