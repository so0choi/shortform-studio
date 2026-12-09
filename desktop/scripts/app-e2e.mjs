// 만든 맥 앱을 실제로 켜서 주요 기능을 끝까지 확인하는 시험.
//   cd desktop && npm run dist:mac && npm run e2e
//
// 확인하는 것 (실제 자료와 섞이지 않게 모든 폴더를 임시 폴더로 바꿔서 한다):
//   1. 앱이 켜지고 첫 화면·설정 화면이 열린다 (처음 한 번 프로그램을 쓸 수 있는 곳으로 복사한다)
//   2. 영상 편집 도구(ffmpeg·ffprobe)가 앱 안의 것으로 잡히고 실제로 돈다
//   3. ⚡ 빠른 시연: 예시 자료 세 가지가 나온다
//   4. 힉스필드 연결 버튼: 로그인 주소를 찾아 브라우저를 열려고 한다 (가짜 'open' 으로 받아서 실제 브라우저는 안 뜬다)
//   5. 자동 업데이트: 가짜 업데이트 서버에 다음 버전을 올려 두면 화면에 [지금 업데이트]가 뜨고,
//      누르면 새 버전으로 바뀌어 다시 켜진다
//   6. 켤 때 자동 업데이트: 켜 둔 동안 그다음 버전을 미리 받아 두고, 껐다 켜면(인터넷이 끊겨도) 새 버전으로 켜지고
//      화면이 "새 버전으로 바뀌었어요" 를 띄울 기록이 남는다
import { spawn, execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const APP = path.resolve(argv[argv.indexOf('--app') + 1] && argv.includes('--app') ? argv[argv.indexOf('--app') + 1] : path.join(ROOT, 'dist', `mac-${process.arch}`, 'ShortformStudio.app'));
const BIN = path.join(APP, 'Contents', 'MacOS', 'ShortformStudio');
const KEY = `${process.platform}-${process.arch}`;
const SKIP_HIGGSFIELD = argv.includes('--no-higgsfield');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-e2e-'));
const dirs = { userData: path.join(work, 'userData'), logs: path.join(work, 'logs'), studio: path.join(work, 'studio'), release: path.join(work, 'release') };
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
const LOG = path.join(dirs.logs, 'server.log');

let failures = 0;
const ok = (name) => console.log(`  ✔ ${name}`);
const bad = (name, why) => { failures++; console.log(`  ✖ ${name}\n      ${why}`); };
const check = (name, cond, why = '') => (cond ? ok(name) : bad(name, why));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logText = () => { try { return fs.readFileSync(LOG, 'utf8'); } catch { return ''; } };

async function until(fn, ms, every = 500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return null;
}

if (!fs.existsSync(BIN)) {
  console.error(`앱이 없어요: ${APP}\n먼저 npm run dist:mac 으로 만들어 주세요.`);
  process.exit(1);
}

// ── 다음 버전(가짜) 업데이트 zip 만들기: 앱 안의 프로그램에서 VERSION 만 올린 것 ──
const bundled = path.join(APP, 'Contents', 'Resources', 'app');
const current = fs.readFileSync(path.join(bundled, 'VERSION'), 'utf8').trim();
const next = String(Number(current) + 1);
console.log(`앱: ${APP}\n지금 버전 v${current} → 시험용 새 버전 v${next}\n임시 폴더: ${work}\n`);
const stage = path.join(work, 'stage', 'app');
fs.mkdirSync(path.dirname(stage), { recursive: true });
execFileSync('ditto', [bundled, stage]);
fs.rmSync(path.join(stage, 'demo'), { recursive: true, force: true });
fs.writeFileSync(path.join(stage, 'VERSION'), `${next}\n`);
const next2 = String(Number(current) + 2);
const zips = {};
function makeZip(v) {
  fs.writeFileSync(path.join(stage, 'VERSION'), `${v}\n`);
  const name = `desktop-v${v}-${KEY}.zip`;
  execFileSync('ditto', ['-c', '-k', '--keepParent', stage, path.join(dirs.release, name)]);
  const buf = fs.readFileSync(path.join(dirs.release, name));
  zips[name] = buf;
  return { version: v, notes: `시험용 v${v}`, desktop: { [KEY]: { file: name, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), minShell: 1 } } };
}
const newLatest = makeZip(next);
const newLatest2 = makeZip(next2);
fs.rmSync(path.join(work, 'stage'), { recursive: true, force: true });
let latest = { version: current, notes: '시험' };

const fake = http.createServer((req, res) => {
  const name = decodeURIComponent((req.url || '').split('?')[0].slice(1));
  if (name === 'latest.json') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(latest));
  if (zips[name]) return res.writeHead(200).end(zips[name]);
  res.writeHead(404).end();
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const updateUrl = `http://127.0.0.1:${fake.address().port}/latest.json`;

// 가짜 'open' (힉스필드 로그인이 브라우저를 열려고 하는지 받는다). 프로그램은 스튜디오/도구 폴더를 먼저 찾는다.
const tools = path.join(dirs.studio, '도구');
fs.mkdirSync(tools, { recursive: true });
const opened = path.join(work, 'opened.log');
fs.writeFileSync(path.join(tools, 'open'), `#!/bin/sh\necho "$*" >> "${opened}"\n`, { mode: 0o755 });

let child = null;
let exited = true;
function launch() {
  child = spawn(BIN, [], {
    env: { ...process.env, SHORTS_DESKTOP_USER_DATA: dirs.userData, SHORTS_DESKTOP_LOG_DIR: dirs.logs, SHORTS_STUDIO_DIR: dirs.studio, SHORTS_DESKTOP_UPDATE_URL: updateUrl, SHORTS_SKIP_CLAUDE_INSTALL: '1', SHORTS_DESKTOP_PREFETCH_MS: '3000' },
    stdio: 'ignore',
  });
  exited = false;
  child.on('exit', () => { exited = true; });
}
launch();

let port = 0;
const url = (p) => `http://localhost:${port}${p}`;
const get = async (p, timeout = 15000) => fetch(url(p), { signal: AbortSignal.timeout(timeout), cache: 'no-store' });
const post = async (p, body, timeout = 60000) => fetch(url(p), { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://localhost:${port}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });

try {
  console.log('1. 켜기');
  const started = await until(async () => {
    const m = [...logText().matchAll(/start server on (\d+)/g)].pop();
    if (!m) return null;
    port = Number(m[1]);
    return (await get('/', 3000)).ok;
  }, 120000);
  check('앱이 켜지고 첫 화면이 열린다', started, `서버 기록:\n${logText().slice(-1500)}`);
  if (!started) throw new Error('앱이 켜지지 않음');
  check('처음 한 번 프로그램을 쓸 수 있는 곳으로 복사해서 켠다', logText().includes(path.join(dirs.userData, 'program', current, 'app')), logText().slice(-800));
  check('설정 화면이 열린다', (await get('/setup')).ok);

  console.log('2. 편집 도구');
  const setup = await (await get('/api/setup', 60000)).json();
  const tool = setup.tools || {};
  check('ffmpeg 를 앱에 든 것으로 찾는다', String(tool.ffmpeg || '').includes(path.join('program', current, 'app', 'node_modules')), JSON.stringify(tool));
  check('ffprobe 를 앱에 든 것으로 찾는다', String(tool.ffprobe || '').includes('ffprobe-static'), JSON.stringify(tool));
  let ffOk = false;
  try { ffOk = /ffmpeg version/.test(execFileSync(tool.ffmpeg, ['-version'], { encoding: 'utf8' })); } catch {}
  check('ffmpeg 가 실제로 돈다', ffOk);
  const ffItem = (setup.items || []).find((i) => i.key === 'ffmpeg');
  check('설정 화면에 "영상 편집 도구 준비됨" 으로 나온다', ffItem?.ok === true, JSON.stringify(ffItem));

  console.log('3. 빠른 시연');
  const demo = await (await post('/api/chat', { messages: [{ role: 'user', content: '⚡ 빠른 시연 (예시 자료)' }] })).json();
  const chips = demo.reply?.chips || [];
  check('예시 자료 세 가지(숏드라마형·리뷰형·제품광고형)가 나온다', ['숏드라마형', '리뷰형', '제품광고형'].every((k) => chips.some((c) => c.includes(k))), JSON.stringify(demo).slice(0, 400));
  check('예시 자료가 스튜디오 폴더로 옮겨진다', fs.existsSync(path.join(dirs.studio, '시연', 'drama', 'pack.json')));

  console.log('4. 힉스필드 연결 버튼');
  if (SKIP_HIGGSFIELD || !(setup.tools || {}).claude) {
    console.log('  - 건너뜀 (Claude Code 가 없거나 --no-higgsfield)');
  } else {
    const start = await (await post('/api/setup', { action: 'connect-higgsfield' })).json();
    check('연결 작업이 시작된다', start.ok && start.task?.running, JSON.stringify(start));
    const task = await until(async () => {
      const t = (await (await get('/api/setup?task=1')).json()).task;
      if (t && !t.running) return t; // 바로 끝나 버리면 실패 (예전: tcgetattr 오류)
      return t?.url && fs.existsSync(opened) ? t : null;
    }, 30000);
    check('바로 끝나지 않고 로그인을 기다린다 (tcgetattr 오류 없음)', task && task.running, JSON.stringify(task));
    check('브라우저로 힉스필드 로그인 주소를 연다', fs.existsSync(opened) && /higgsfield\.ai\/.*authorize/.test(fs.readFileSync(opened, 'utf8')), fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8') : 'open 이 불리지 않음');
    check('"브라우저가 안 열리면" 주소가 깨끗하다 (주소 하나)', task?.url && /^https:\/\/higgsfield\.ai\/\S+$/.test(task.url) && task.url.split('https://').length === 2 && !/\x1b/.test(task.url), String(task?.url));
    // 로그인 기다리기를 끝낸다. 진행 중인 연결이 있으면 [지금 업데이트]가 막히니(일부러 그렇게 돼 있다) 끝날 때까지 기다린다.
    try { execFileSync('pkill', ['-f', 'mcp login higgsfield']); } catch {}
    const ended = await until(async () => {
      const t = (await (await get('/api/setup?task=1')).json()).task;
      return t && !t.running;
    }, 20000);
    check('로그인 기다리기를 끄면 연결 작업도 끝난다', ended);
  }

  console.log('5. 자동 업데이트');
  latest = newLatest;
  const info = await until(async () => {
    const j = await (await get('/api/update?fresh=1')).json();
    return j.available ? j : null;
  }, 20000);
  check(`화면에 [지금 업데이트] 가 뜬다 (v${next})`, info && info.latest === `v${next}` && info.canRestart, JSON.stringify(info));
  const req = await (await post('/api/update', {})).json().catch((e) => ({ ok: false, message: String(e) }));
  check('[지금 업데이트] 를 누르면 시작된다', req.ok, JSON.stringify(req));
  const sawDown = await until(async () => { try { await get('/', 1500); return null; } catch { return true; } }, 20000, 200);
  check('프로그램이 잠깐 꺼진다', sawDown);
  const after = await until(async () => {
    const j = await (await get('/api/update', 5000)).json();
    return j.current === `v${next}` ? j : null;
  }, 120000, 1000);
  check(`새 버전(v${next})으로 바뀌어 다시 켜진다`, after, logText().slice(-1500));
  check('새 버전 폴더에서 켜졌다', logText().includes(path.join(dirs.userData, 'program', next, 'app')));
  check('같은 주소로 다시 켜져서 화면이 저절로 새로고침된다', (await get('/')).ok);
  const demo2 = await (await post('/api/chat', { messages: [{ role: 'user', content: '⚡ 빠른 시연 (예시 자료)' }] })).json();
  check('새 버전에서도 빠른 시연이 된다', (demo2.reply?.chips || []).length >= 3, JSON.stringify(demo2).slice(0, 300));
  const afterInfo = await (await get('/api/update?fresh=1')).json();
  check('새 버전으로 바꾼 뒤에는 [지금 업데이트] 가 사라진다', !afterInfo.available, JSON.stringify(afterInfo));

  console.log('6. 켤 때 자동 업데이트');
  latest = newLatest2;
  const dl = path.join(dirs.userData, 'program', '.downloads');
  const got = await until(async () => fs.existsSync(dl) && fs.readdirSync(dl).some((f) => f.startsWith(`${next2}-`) && f.endsWith('.zip.json')), 60000, 1000);
  check(`켜 둔 동안 v${next2} 를 미리 받아 둔다`, got, logText().slice(-800));
  const stillOld = await (await get('/api/update')).json();
  check('미리 받기만 하고 켜 둔 프로그램은 그대로다', stillOld.current === `v${next}`, JSON.stringify(stillOld));
  child.kill('SIGTERM');
  await until(async () => exited, 20000, 200);
  fake.closeAllConnections(); fake.close(() => {}); // 다음에 켤 때는 인터넷이 없다고 치자
  const mark = logText().length;
  launch();
  const back = await until(async () => {
    const m = [...logText().slice(mark).matchAll(/start server on (\d+)/g)].pop();
    if (!m) return null;
    port = Number(m[1]);
    return (await get('/', 3000)).ok;
  }, 120000);
  check('껐다 켜면 다시 켜진다 (인터넷 없음)', back, logText().slice(-1500));
  check('켤 때 받아 둔 새 버전으로 바꿨다', logText().slice(mark).includes(`applied downloaded ${next2} at launch`), logText().slice(mark).slice(-800));
  const auto = await (await get('/api/update')).json();
  check(`새 버전(v${next2})으로 켜졌다`, auto.current === `v${next2}`, JSON.stringify(auto));
  check('화면이 "새 버전으로 바뀌었어요" 를 띄울 기록이 있다 (성공 기록 = 지금 버전)', auto.lastResult?.ok === true && auto.lastResult.version === auto.current, JSON.stringify(auto.lastResult));
  check('맥 앱이라는 표시가 있어 까만 창 안내가 안 나온다', auto.desktop === true, JSON.stringify(auto));
} catch (e) {
  bad('시험이 중간에 멈췄어요', e.stack || String(e));
} finally {
  if (!exited) child.kill('SIGTERM');
  await sleep(1500);
  fake.closeAllConnections(); fake.close(() => {});
  if (failures === 0) fs.rmSync(work, { recursive: true, force: true });
  else console.log(`\n기록이 남아 있어요: ${LOG}`);
}

console.log(failures ? `\n✖ ${failures}개 실패` : '\n✔ 모두 통과');
process.exit(failures ? 1 : 0);
