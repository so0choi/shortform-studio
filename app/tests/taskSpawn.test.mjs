import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { taskSpawn, findLoginUrl } from '../lib/taskSpawn.ts';

const run = (plan) =>
  new Promise((resolve) => {
    const child = spawn(plan.file, plan.args, plan.options);
    let out = '';
    child.stdout?.on('data', (d) => (out += d));
    child.stderr?.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
  });

test('맥: 가짜 터미널(script)이 Node 에서 띄워도 바로 끝나지 않는다 (힉스필드 연결 버튼)', { skip: process.platform !== 'darwin' }, async () => {
  const plan = taskSpawn('/bin/echo', ['연결-시험'], true, false);
  assert.equal(plan.file, '/usr/bin/script');
  assert.equal(plan.options.stdio[0], 'ignore', '입력을 pipe(소켓)로 주면 script 가 tcgetattr 오류로 끝난다');
  const r = await run(plan);
  assert.doesNotMatch(r.out, /tcgetattr|not supported on socket/);
  assert.equal(r.code, 0);
  assert.match(r.out, /연결-시험/);
});

test('맥: 입력을 pipe 로 주면 실제로 실패한다 (위 시험이 무엇을 막는지 확인)', { skip: process.platform !== 'darwin' }, async () => {
  const plan = taskSpawn('/bin/echo', ['x'], true, false);
  const r = await run({ ...plan, options: { ...plan.options, stdio: 'pipe' } });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /tcgetattr/);
});

test('윈도우: 새 콘솔 창(start /wait)으로 띄우고, 빈칸 있는 인수는 따옴표로 감싼다', () => {
  const plan = taskSpawn('C:\\Users\\홍 길동\\claude.exe', ['mcp', 'login', 'my server'], true, true, 'cmd.exe');
  assert.equal(plan.file, 'cmd.exe');
  assert.equal(plan.args.length, 1);
  assert.equal(plan.args[0], '/d /s /c "start "Shorts Studio" /wait "C:\\Users\\홍 길동\\claude.exe" mcp login "my server""');
  assert.equal(plan.options.windowsVerbatimArguments, true);
});

test('터미널이 필요 없는 명령은 그대로 띄운다', () => {
  const plan = taskSpawn('/bin/bash', ['-c', 'echo hi'], false, false);
  assert.deepEqual([plan.file, plan.args], ['/bin/bash', ['-c', 'echo hi']]);
});

// claude mcp login 이 실제로 찍는 모양 (터미널 링크 OSC 8 로 감싼 주소)
const AUTH = 'https://higgsfield.ai/_clerk/oauth/authorize?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclaude-code-client-metadata&redirect_uri=http%3A%2F%2Flocalhost%3A54639%2Fcallback&state=abc';
const CLAUDE_OUT = `\x04\b\bStarting authentication for "higgsfield"…\r\nIf the browser didn't open, visit:\r\n  \x1b]8;;${AUTH}\x1b\\${AUTH}\x1b]8;;\x1b\\\r\nWaiting for authorization… (^C to cancel)\r\n`;

test('로그인 주소: 터미널 링크로 감싼 주소에서 주소 하나만 깨끗하게 꺼낸다', () => {
  assert.equal(findLoginUrl(CLAUDE_OUT), AUTH);
});

test('로그인 주소: 색 글자(ANSI)가 섞여도, 주소가 없으면 undefined', () => {
  assert.equal(findLoginUrl(`\x1b[32m열기:\x1b[0m ${AUTH}\x1b[0m\n`), AUTH);
  assert.equal(findLoginUrl('Waiting… https://example.com/docs'), undefined);
  assert.equal(findLoginUrl(''), undefined);
});
