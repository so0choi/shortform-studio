#!/usr/bin/env node
// 저장·편집 끝-끝 시험 (강사용, 배포판에는 안 들어감). 실제 앱 서버 + 실제 Claude Code 로
//   이미지 여러 장 저장 → 기획안 저장 → (대화를 이어서) 모션그래픽 → 합치기·자막 을 해 본다.
// AI 만 가짜다: 이 스크립트가 띄운 작은 서버가 정해진 도구 호출을 돌려준다. 그래서 로그인도 크레딧도 필요 없다.
// (진짜 AI 가 도구를 알아서 고르는지는 여기서 확인되지 않는다.)
//
//   cd app && npm ci && npm run build && cd ..
//   node scripts/mcp-e2e.mjs [--versions 2.1.346,latest] [--work <임시폴더>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');
const IS_WIN = process.platform === 'win32';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const VERSIONS = opt('versions', '2.1.346,latest').split(',');
const WORK = path.resolve(opt('work', fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-e2e-'))));
const TOOL = 'mcp__shorts__edit';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const check = (ok, what) => { console.log(`${ok ? '통과' : '실패'}: ${what}`); if (!ok) problems.push(what); return ok; };

// 막히던 글자들: 작은따옴표 · 중괄호 · 큰따옴표 · 이모지 · 셸 기호 · 드문 한글
const NOTE = '# 기획안\n1컷: "it\'s {좋아}" 😀 똠\n<<EOF $(whoami) `x`';
const NAMES = ["컷1 it's {강조} 🎁", '컷2 똠방'];
const SAVE = { op: 'save_all', items: NAMES.map((name, i) => ({ url: `https://e2e.test/${i}.png`, name })) };

// ── 가짜 이미지 한 장 (단색 PNG) ──
function png(w, h) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8);
    out.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body), 0);
    return Buffer.concat([out.subarray(0, 4), body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x80)]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

// ── 가짜 AI ── 마지막 사용자 말에 든 표시([시험:…])를 보고 정해진 순서로 도구를 부른다
const textOf = (c) => (typeof c === 'string' ? c : (c || []).map((x) => (x.type === 'text' ? x.text : x.type === 'tool_result' ? textOf(x.content) : '')).join('\n'));
const parsed = (r) => { try { return JSON.parse(textOf(r.content)); } catch { return null; } };
function brain(seen) {
  return http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      if (!req.url.includes('/messages') || req.url.includes('count_tokens')) { res.statusCode = 404; return res.end('{}'); }
      const body = JSON.parse(raw);
      const isAsk = (m) => m.role === 'user' && /\[시험:/.test(typeof m.content === 'string' ? m.content : textOf((m.content || []).filter((x) => x.type === 'text')));
      const at = body.messages.findLastIndex(isAsk);
      const kind = at < 0 ? '' : textOf(body.messages[at].content).match(/.*\[시험:(.+?)\]/s)?.[1];
      const results = body.messages.slice(at + 1).flatMap((m) => (Array.isArray(m.content) ? m.content.filter((c) => c.type === 'tool_result') : []));
      const has = (body.tools || []).some((t) => t.name === TOOL);
      if (kind) seen.push({ kind, has, results: results.map((r) => ({ error: !!r.is_error, text: textOf(r.content) })), asks: body.messages.filter(isAsk).length });
      const files = results.flatMap((r) => parsed(r)?.files || []);
      const mcp = (input) => ({ name: TOOL, input });
      const plans = {
        저장: () => [mcp(SAVE), mcp({ op: 'note', title: '기획안', text: NOTE })],
        편집: () => [
          mcp({ op: 'motion', cuts: [{ n: 1, kind: 'title', title: "*it's* {제목}", lines: ['설명 😀'], seconds: 2 }, { n: 2, kind: 'title', title: '두 번째 *컷*', lines: ['설명'], seconds: 2 }] }),
          mcp({ op: 'finish', clips: files.slice(0, 2).map((f, i) => ({ file: f.path, talk: false, keep: 1.5, line: i ? "두 번째 it's {문장}" : '첫 번째 "문장"이에요' })), subtitle: true }),
        ],
        예전방식: () => [{ name: 'Bash', input: { description: '저장', command: textOf(body.messages[at].content).split('<<<')[1].split('>>>')[0] } }],
      };
      const step = kind && plans[kind]?.()[results.length];
      const block = step ? { type: 'tool_use', id: `toolu_${Date.now()}`, name: step.name, input: {} } : { type: 'text', text: '' };
      const delta = step
        ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) }
        : { type: 'text_delta', text: `끝났어요\n<<<JSON\n${JSON.stringify({ files: files.map((f) => f.path) })}\nJSON>>>` };
      res.setHeader('content-type', 'text/event-stream');
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send('message_start', { message: { id: `m${Date.now()}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send('content_block_start', { index: 0, content_block: block });
      send('content_block_delta', { index: 0, delta });
      send('content_block_stop', { index: 0 });
      send('message_delta', { delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
      send('message_stop', {});
      res.end();
    });
  });
}

function installClaude(version) {
  const dir = path.join(WORK, `claude-${version}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}');
  const r = spawnSync(`npm install --no-audit --no-fund @anthropic-ai/claude-code@${version}`, { cwd: dir, shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Claude Code ${version} 설치 실패\n${r.stdout}\n${r.stderr}`);
  return path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
}

async function testVersion(version, index) {
  const bin = installClaude(version);
  const actual = spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout?.trim();
  console.log(`\n── Claude Code ${version} → ${actual}`);
  const port = 39520 + index;
  const seen = [];
  const ai = brain(seen);
  await new Promise((r) => ai.listen(0, '127.0.0.1', r));

  // 한글·빈칸이 든 사용자 폴더. 앱은 ANTHROPIC_* 환경변수를 지우므로, 가짜 AI 주소는 Claude 설정 파일로 준다.
  const home = path.join(WORK, `홍 길동-${index}`);
  const temp = path.join(WORK, `temp-${index}`);
  const studio = path.join(home, IS_WIN ? 'Videos' : 'Movies', '숏폼스튜디오');
  for (const d of [studio, temp, path.join(home, '.claude')]) fs.mkdirSync(d, { recursive: true });
  const fake = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${ai.address().port}`, ANTHROPIC_API_KEY: 'e2e-not-a-real-key', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: fake }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE)/i.test(k)));
  Object.assign(env, { HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp });

  // 저장 도구는 https 주소만 받는다 → 앱 서버 안에서만 e2e.test 주소를 가짜 이미지로 바꿔치기한다
  const preload = path.join(WORK, 'preload.mjs');
  fs.writeFileSync(path.join(WORK, 'e2e.png'), png(108, 192));
  fs.writeFileSync(preload, `import fs from 'node:fs';const png=fs.readFileSync(new URL('./e2e.png',import.meta.url));const real=globalThis.fetch;globalThis.fetch=(u,o)=>String(u?.url||u).startsWith('https://e2e.test/')?Promise.resolve(new Response(png)):real(u,o);`);
  const log = fs.openSync(path.join(WORK, `server-${index}.log`), 'a');
  const server = spawn(process.execPath, ['--import', pathToFileURL(preload).href, path.join(APP, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port)], {
    cwd: APP, stdio: ['ignore', log, log], env: { ...env, PORT: String(port), SHORTS_CLAUDE_BIN: bin, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
  });
  const base = `http://localhost:${port}`;
  const messages = [];
  const chat = async (content) => {
    messages.push({ role: 'user', content });
    let j = await (await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages }) })).json();
    const { jobId } = j;
    for (const end = Date.now() + 240000; !j.done && Date.now() < end; ) { await sleep(500); j = await (await fetch(`${base}/api/job?id=${jobId}`)).json(); }
    messages.push({ role: 'assistant', content: j.reply?.content || '' });
    return j.reply || { content: '(시간 초과)' };
  };
  const names = (r) => (r.files || []).map((f) => f.name.normalize('NFC'));
  try {
    for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await sleep(500); }

    const saved = await chat('이미지와 기획안을 저장해줘 [시험:저장]');
    check(seen.some((s) => s.has), `[${actual}] 편집 도구(${TOOL})가 연결됐다`);
    check(NAMES.every((n) => names(saved).includes(`${n}.png`)), `[${actual}] 이미지 2장 저장, 이름의 특수문자 그대로`);
    const note = (saved.files || []).find((f) => f.name.endsWith('.md'));
    check(!!note && fs.readFileSync(note.path, 'utf8').includes(NOTE), `[${actual}] 기획안 저장, 내용 글자 그대로`);
    if (problems.length) console.log(JSON.stringify({ saved, seen }, null, 1).slice(0, 4000));

    const before = problems.length;
    const edited = await chat('모션그래픽 두 컷을 합치고 자막을 넣어줘 [시험:편집]');
    const video = (edited.files || []).findLast((f) => f.kind === 'video');
    const last = seen.findLast((s) => s.kind === '편집');
    check(last?.results.length === 2 && last.results.every((r) => /"ok":true/.test(r.text)), `[${actual}] 모션그래픽 → 합치기·자막`);
    check(!!video && fs.statSync(video.path).size > 10000, `[${actual}] 완성 영상이 답에 붙었다`);
    check((last?.asks || 0) >= 2, `[${actual}] 두 번째 말이 앞 대화를 이어받았다`);
    if (problems.length > before) console.log(JSON.stringify({ edited, last }, null, 1).slice(0, 4000));

    // 참고용(통과·실패로 세지 않음): v6 이 쓰던 방식을 같은 Claude Code 로 불러 본다
    const note1 = (text) => `{"op":"note","title":"예전","text":"${text}"}`;
    const save1 = (name) => `{"op":"save_all","items":[{"url":"https://e2e.test/0.png","name":"${name}"}]}`;
    const post = `curl -s -m 60 -X POST ${base}/api/tool -H 'content-type: application/json; charset=utf-8' --data-binary @-`;
    const pipe = (json) => `printf '%s' '${json}' | ${post}`;
    const olds = {
      '기획안 · 보통 글': pipe(note1('안녕')),
      '이미지 · 보통 글': pipe(save1('컷1')),
      '기획안 · 작은따옴표': pipe(note1("it'\\''s 안녕")),
      '기획안 · 작은따옴표+중괄호': pipe(note1("it'\\''s {강조}")),
      '기획안 · 여러 줄(heredoc)': `${post} <<'EOF'\n${note1('안녕')}\nEOF`,
    };
    for (const [label, command] of Object.entries(olds)) {
      const mark = seen.length;
      const old = spawn(bin, ['-p', '--allowedTools', 'Bash(curl:*),Bash(printf:*)'], { cwd: temp, env });
      old.stdin.end(`[시험:예전방식] <<<${command}>>>`);
      old.stdout.resume(); old.stderr.resume();
      const timer = setTimeout(() => old.kill(), 60000);
      await new Promise((r) => old.on('close', r));
      clearTimeout(timer);
      const got = seen.slice(mark).findLast((s) => s.results.length)?.results[0];
      console.log(`참고: [${actual}] 예전 방식 · ${label} → ${!got ? '결과 없음' : got.error ? '막힘' : '실행됨'} ${(got?.text || '').replace(/\s+/g, ' ').slice(0, 160)}`);
    }
  } finally {
    server.kill();
    ai.closeAllConnections();
    ai.close();
  }
}

for (const [i, v] of VERSIONS.entries()) {
  await testVersion(v, i).catch((e) => check(false, `[${v}] 시험이 도중에 멈췄다: ${e.stack || e}`));
}
console.log(problems.length ? `\n실패 ${problems.length}개\n- ${problems.join('\n- ')}` : '\n모두 통과했어요');
process.exit(problems.length ? 1 : 0);
