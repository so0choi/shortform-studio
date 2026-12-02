// update.mjs 통합 시험 (강사용: 프로그램 zip 에는 들어가지 않는다)
//   실행: node --test scripts/update.integration.test.mjs
// 실제 폴더는 건드리지 않는다. 임시 폴더에 가짜 앱을 만들고, release.mjs 가 만든 릴리스를
// 로컬 HTTP 서버로 내준다. 빌드는 SHORTS_UPDATE_BUILD_CMD 로 가짜 빌드 스크립트를 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REAL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
const r = (p) => fs.readFileSync(p, 'utf8');
const ex = (p) => fs.existsSync(p);

// 가짜 ROOT 를 만든다 (실제 실행기·안내 문서는 복사, 앱은 아주 작은 가짜)
function makeRoot(version, { lock = 'LOCK-A', failBuild = false, extra = {}, current = version } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-root-'));
  fs.cpSync(path.join(REAL, 'scripts', 'release.mjs'), path.join(root, 'scripts', 'release.mjs'));
  fs.cpSync(path.join(REAL, 'app', 'scripts', 'ziplib.mjs'), path.join(root, 'app', 'scripts', 'ziplib.mjs'));
  fs.cpSync(path.join(REAL, 'app', 'scripts', 'update.mjs'), path.join(root, 'app', 'scripts', 'update.mjs'));
  for (const n of ['실행하기 (맥).command', '실행하기 (윈도우).bat', 'CLAUDE.md', '시작하기_먼저_읽어_주세요.html']) fs.cpSync(path.join(REAL, n), path.join(root, n));
  const app = path.join(root, 'app');
  w(path.join(app, 'VERSION'), current + '\n');
  w(path.join(app, 'package.json'), JSON.stringify({ name: 'fake', version: '1.0.0', private: true, scripts: { build: 'node fake-build.mjs' } }));
  w(path.join(app, 'package-lock.json'), JSON.stringify({ name: 'fake', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'fake', version: '1.0.0' } }, note: lock }));
  w(path.join(app, 'release.json'), JSON.stringify({ repo: 'example/none' }));
  w(path.join(app, 'fake-build.mjs'), `import fs from 'node:fs';\nif (fs.existsSync('FAIL_BUILD')) { console.log('가짜 빌드 실패'); process.exit(1); }\nfs.mkdirSync('.next.nosync', { recursive: true }); fs.writeFileSync('.next.nosync/built-for', fs.readFileSync('VERSION', 'utf8'));\n`);
  w(path.join(app, 'code.txt'), `code of ${version}`);
  w(path.join(app, '한글폴더', '한글.txt'), '한글 폴더 파일');
  if (failBuild) w(path.join(app, 'FAIL_BUILD'), '1');
  for (const [k, v] of Object.entries(extra)) w(path.join(app, k), v);
  return root;
}
// 설치된 상태로 만든다 (node_modules·demo·빌드 결과·.env 포함)
function makeInstalled(version, opts) {
  const root = makeRoot(version, opts);
  const app = path.join(root, 'app');
  w(path.join(app, 'node_modules', 'marker.txt'), 'OLD-NODE-MODULES');
  w(path.join(app, 'demo', 'ad', 'clip.mp4'), 'DEMO-BYTES');
  w(path.join(app, '.env.local'), 'KEY=secret');
  w(path.join(app, '.next.nosync', 'built-for'), version + '\n');
  w(path.join(app, '.installed'), version);
  return root;
}
// release.mjs 로 릴리스를 만들어 dist 경로를 돌려준다
function makeRelease(version, opts = {}) {
  const root = makeRoot(version, { current: '1', ...opts });
  const args = ['scripts/release.mjs', '--version', version, ...(opts.releaseArgs || [])];
  const res = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  return path.join(root, 'dist');
}

function serve(dist, { redirect = false, status = 200, rawLatest, githubLike = false } = {}) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url);
    if (status !== 200) { res.writeHead(status); return res.end('nope'); }
    if (githubLike) {
      // GitHub 처럼: …/latest/download/<파일> 은 서명된 임시 주소(/signed/…)로 넘기고, 그 임시 주소는 그 파일 하나만 준다.
      const m = req.url.match(/^\/latest\/download\/([^?]+)$/);
      if (m) { res.writeHead(302, { Location: `/signed/${Date.now()}/${m[1]}?sig=abc` }); return res.end(); }
      const s = req.url.match(/^\/signed\/\d+\/([^?]+)\?sig=abc$/);
      const f = s && path.join(dist, path.basename(decodeURIComponent(s[1])));
      if (!f || !ex(f)) { res.writeHead(404); return res.end('no'); }
      res.writeHead(200); return res.end(fs.readFileSync(f));
    }
    if (redirect && req.url === '/latest/download/latest.json') { res.writeHead(302, { Location: '/download/v1/latest.json' }); return res.end(); }
    const file = path.join(dist, path.basename(decodeURIComponent(req.url.split('?')[0])));
    if (rawLatest !== undefined && req.url.endsWith('latest.json')) { res.writeHead(200); return res.end(rawLatest); }
    if (!ex(file)) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200); res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, hits, close: () => srv.close() })));
}

function runUpdate(root, env = {}, script = path.join(root, 'app', 'scripts', 'update.mjs')) {
  return new Promise((resolve) => {
    const started = Date.now();
    const p = spawn(process.execPath, [script], { cwd: root, env: { ...process.env, SHORTS_UPDATE_BUILD_CMD: 'node fake-build.mjs', ...env } });
    let out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out, ms: Date.now() - started }));
  });
}
const noLeftovers = (root) => { for (const n of ['app.new', 'app.prev', '.update.lock']) assert.equal(ex(path.join(root, n)), false, `${n} 가 남아 있어요`); };

test('성공: 새 버전으로 바꾸고 demo·node_modules·.env 를 보존한다 (리다이렉트도 따라감)', async () => {
  const dist = makeRelease('3');
  const s = await serve(dist, { redirect: true });
  const root = makeInstalled('20261202'); // 예전 날짜 버전이 깔린 PC 도 번호 버전으로 넘어간다
  const launcherBefore = r(path.join(root, '실행하기 (맥).command'));
  // 새 릴리스의 안내 문서가 바뀌었음을 확인하려고 릴리스 쪽 CLAUDE.md 를 다르게 만든 릴리스를 쓴다 (아래 별도 시험)
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest/download/latest.json` });
  s.close();
  assert.equal(res.code, 0, res.out);
  const app = path.join(root, 'app');
  assert.equal(r(path.join(app, 'VERSION')).trim(), '3');
  assert.equal(r(path.join(app, '.installed')), '3');
  assert.equal(r(path.join(app, 'code.txt')), 'code of 3');
  assert.equal(r(path.join(app, '.next.nosync', 'built-for')).trim(), '3'); // 새로 빌드된 것
  assert.equal(r(path.join(app, 'demo', 'ad', 'clip.mp4')), 'DEMO-BYTES');
  assert.equal(r(path.join(app, 'node_modules', 'marker.txt')), 'OLD-NODE-MODULES'); // 잠금 파일이 같아서 재사용
  assert.equal(r(path.join(app, '.env.local')), 'KEY=secret');
  assert.equal(r(path.join(app, '한글폴더', '한글.txt')), '한글 폴더 파일');
  noLeftovers(root);
  assert.equal(r(path.join(root, '실행하기 (맥).command')), launcherBefore); // 실행기는 안 바뀜
  const log = r(path.join(root, '업데이트기록.txt'));
  assert.match(log, /업데이트 완료! 버전 3/);
  const last = JSON.parse(r(path.join(root, '.update-state.json'))).last; // 화면이 "업데이트 완료"를 보여 줄 때 읽는 기록
  assert.equal(last.version, '3'); assert.equal(last.ok, true);
  assert.match(log, /옮겼어요: demo/);
  assert.match(log, /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\]/m);
});

test('성공: GitHub 처럼 latest.json 이 서명된 임시 주소로 넘어가도 zip 은 처음 주소 기준으로 받는다', async () => {
  const dist = makeRelease('3');
  const s = await serve(dist, { githubLike: true });
  const root = makeInstalled('2');
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest/download/latest.json` });
  s.close();
  assert.equal(res.code, 0, res.out);
  assert.equal(r(path.join(root, 'app', '.installed')), '3', res.out);
  assert.ok(s.hits.some((h) => /^\/latest\/download\/program-v3\.zip$/.test(h)), `zip 요청 주소: ${s.hits.join(', ')}`);
  noLeftovers(root);
});

test('성공: 잠금 파일이 다르면 새로 npm ci 한다 (옛 node_modules 는 버려짐)', async () => {
  const dist = makeRelease('3', { lock: 'LOCK-B' });
  const s = await serve(dist);
  const root = makeInstalled('2', { lock: 'LOCK-A' });
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0, res.out);
  const app = path.join(root, 'app');
  assert.equal(r(path.join(app, 'VERSION')).trim(), '3');
  assert.equal(ex(path.join(app, 'node_modules', 'marker.txt')), false);
  assert.equal(r(path.join(app, 'demo', 'ad', 'clip.mp4')), 'DEMO-BYTES');
  assert.match(r(path.join(root, '업데이트기록.txt')), /부품이 바뀌었어요/);
  noLeftovers(root);
});

test('성공: 루트 안내 문서(CLAUDE.md)는 갱신하고 실행기는 건드리지 않는다', async () => {
  const relRoot = makeRoot('3', { current: '1' });
  w(path.join(relRoot, 'CLAUDE.md'), '새 안내 문서');
  w(path.join(relRoot, '실행하기 (맥).command'), '#!/bin/bash\necho NEW LAUNCHER\n');
  assert.equal(spawnSync(process.execPath, ['scripts/release.mjs', '--version', '3'], { cwd: relRoot }).status, 0);
  const s = await serve(path.join(relRoot, 'dist'));
  const root = makeInstalled('2');
  const before = r(path.join(root, '실행하기 (맥).command'));
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0, res.out);
  assert.equal(r(path.join(root, 'CLAUDE.md')), '새 안내 문서');
  assert.equal(r(path.join(root, '실행하기 (맥).command')), before);
});

test('빌드 실패: 옛 앱 그대로, 실패 버전 기록, 다음 실행에서는 다시 시도하지 않는다', async () => {
  const dist = makeRelease('3', { failBuild: true });
  const s = await serve(dist);
  const root = makeInstalled('2');
  const url = `${s.url}/latest.json`;
  const first = await runUpdate(root, { SHORTS_UPDATE_URL: url });
  assert.equal(first.code, 0, first.out);
  const app = path.join(root, 'app');
  assert.equal(r(path.join(app, 'VERSION')).trim(), '2');
  assert.equal(r(path.join(app, '.installed')), '2');
  assert.equal(r(path.join(app, 'code.txt')), 'code of 2');
  assert.equal(r(path.join(app, 'node_modules', 'marker.txt')), 'OLD-NODE-MODULES'); // 되돌려 놓음
  assert.equal(r(path.join(app, 'demo', 'ad', 'clip.mp4')), 'DEMO-BYTES');
  assert.equal(r(path.join(app, '.env.local')), 'KEY=secret');
  noLeftovers(root);
  assert.ok(JSON.parse(r(path.join(root, '.update-state.json'))).failed['3']);
  assert.deepEqual([JSON.parse(r(path.join(root, '.update-state.json'))).last.ok, JSON.parse(r(path.join(root, '.update-state.json'))).last.retry], [false, false]);
  assert.match(first.out, /업데이트에 실패해서 지금 버전으로 켤게요/);
  assert.match(r(path.join(root, '업데이트기록.txt')), /업데이트에 실패해서 지금 버전으로 켤게요/);
  const zipHits = s.hits.filter((h) => h.endsWith('.zip')).length;
  assert.equal(zipHits, 1);
  const second = await runUpdate(root, { SHORTS_UPDATE_URL: url });
  s.close();
  assert.equal(second.code, 0);
  assert.equal(s.hits.filter((h) => h.endsWith('.zip')).length, zipHits, '실패한 버전을 다시 받으면 안 돼요');
  assert.match(second.out, /지난번에 업데이트하다 실패해서 건너뛰어요/);
});

test('오프라인(연결 거부)·404·이상한 JSON → 빨리 건너뛰고 exit 0', async () => {
  const root = makeInstalled('2');
  const dead = http.createServer(); await new Promise((ok) => dead.listen(0, '127.0.0.1', ok));
  const port = dead.address().port; await new Promise((ok) => dead.close(ok));
  const a = await runUpdate(root, { SHORTS_UPDATE_URL: `http://127.0.0.1:${port}/latest.json` });
  assert.equal(a.code, 0); assert.ok(a.ms < 7000, `느려요 ${a.ms}ms`);
  assert.match(a.out, /가져오지 못했어요/);
  const s404 = await serve('.', { status: 404 });
  const b = await runUpdate(root, { SHORTS_UPDATE_URL: `${s404.url}/latest.json` });
  s404.close();
  assert.equal(b.code, 0); assert.ok(b.ms < 7000);
  const sBad = await serve('.', { rawLatest: '<html>not json' });
  const c = await runUpdate(root, { SHORTS_UPDATE_URL: `${sBad.url}/latest.json` });
  sBad.close();
  assert.equal(c.code, 0);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '2');
  noLeftovers(root);
  assert.ok(ex(path.join(root, '업데이트기록.txt')));
});

test('주소가 아예 없어도(release.json 없음) exit 0', async () => {
  const root = makeInstalled('2');
  fs.rmSync(path.join(root, 'app', 'release.json'));
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: '' });
  assert.equal(res.code, 0, res.out);
});

test('같은 버전 → 내려받지 않고 건너뜀', async () => {
  const dist = makeRelease('2');
  const s = await serve(dist);
  const root = makeInstalled('2');
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0);
  assert.equal(s.hits.filter((h) => h.endsWith('.zip')).length, 0);
  assert.match(res.out, /이미 가장 새 버전/);
});

test('.git / app/.git / .no-update / SHORTS_NO_UPDATE=1 → 건너뜀 (서버에 묻지도 않음)', async () => {
  const dist = makeRelease('3');
  const s = await serve(dist);
  for (const setup of [(r0) => fs.mkdirSync(path.join(r0, '.git')), (r0) => fs.mkdirSync(path.join(r0, 'app', '.git')), (r0) => w(path.join(r0, '.no-update'), ''), () => {}]) {
    const root = makeInstalled('2');
    setup(root);
    const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json`, ...(setup.length === 0 ? { SHORTS_NO_UPDATE: '1' } : {}) });
    assert.equal(res.code, 0);
    assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '2');
  }
  s.close();
  assert.equal(s.hits.length, 0);
});

test('중단 복구: app.new 에 옮겨 둔 node_modules/demo 를 되돌리고 app.new 삭제 + 남은 app.prev 삭제', async () => {
  const root = makeInstalled('2');
  const app = path.join(root, 'app');
  // 업데이트가 8단계(보존)까지 하다 죽은 모습
  fs.mkdirSync(path.join(root, 'app.new'));
  fs.renameSync(path.join(app, 'node_modules'), path.join(root, 'app.new', 'node_modules'));
  fs.renameSync(path.join(app, 'demo'), path.join(root, 'app.new', 'demo'));
  w(path.join(root, 'app.new', 'half-extracted.txt'), 'x');
  fs.mkdirSync(path.join(root, 'app.prev')); w(path.join(root, 'app.prev', 'old.txt'), 'x');
  const s = await serve(makeRelease('2'));
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0, res.out);
  assert.equal(r(path.join(app, 'node_modules', 'marker.txt')), 'OLD-NODE-MODULES');
  assert.equal(r(path.join(app, 'demo', 'ad', 'clip.mp4')), 'DEMO-BYTES');
  noLeftovers(root);
  assert.match(r(path.join(root, '업데이트기록.txt')), /app\.new/);
});

test('중단 복구: 맞바꾼 직후 멈춤(app 도 app.prev 도 있고 .installed 없음) → app.prev 삭제, .installed 채움', async () => {
  const root = makeInstalled('2');
  fs.rmSync(path.join(root, 'app', '.installed'));
  fs.mkdirSync(path.join(root, 'app.prev')); w(path.join(root, 'app.prev', 'old.txt'), 'x');
  const s = await serve(makeRelease('2'));
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0);
  assert.equal(ex(path.join(root, 'app.prev')), false);
  assert.equal(r(path.join(root, 'app', '.installed')), '2');
});

test('중단 복구: app 이 없고 app.prev 만 있으면(맞바꾸다 멈춤) app.prev 의 업데이터가 이름을 되돌린다', async () => {
  const root = makeInstalled('2');
  fs.renameSync(path.join(root, 'app'), path.join(root, 'app.prev'));
  fs.mkdirSync(path.join(root, 'app.new')); w(path.join(root, 'app.new', 'half.txt'), 'x');
  const s = await serve(makeRelease('2'));
  // 실행기는 app 이 없으면 app.prev/scripts/update.mjs 를 대신 부른다 (ROOT 계산은 같다)
  const p = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` }, path.join(root, 'app.prev', 'scripts', 'update.mjs'));
  s.close();
  assert.equal(p.code, 0, p.out);
  assert.ok(p.ms < 5000, `느려요 ${p.ms}ms`);
  assert.equal(r(path.join(root, 'app', 'code.txt')), 'code of 2');
  assert.equal(r(path.join(root, 'app', 'node_modules', 'marker.txt')), 'OLD-NODE-MODULES');
  noLeftovers(root);
  assert.match(r(path.join(root, '업데이트기록.txt')), /이전 프로그램을 되돌렸어요/);
});

test('동시 실행 잠금: 이미 잠겨 있으면 건너뛰고 잠금을 지우지 않는다', async () => {
  const s = await serve(makeRelease('3'));
  const root = makeInstalled('2');
  fs.mkdirSync(path.join(root, '.update.lock'));
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  assert.equal(res.code, 0);
  assert.match(res.out, /다른 업데이트가 이미 돌고 있어서/);
  assert.equal(ex(path.join(root, '.update.lock')), true);
  assert.equal(s.hits.length, 0);
  // 30분이 지난 오래된 잠금은 지우고 진행한다
  const old = new Date(Date.now() - 31 * 60 * 1000);
  fs.utimesSync(path.join(root, '.update.lock'), old, old);
  const res2 = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res2.code, 0, res2.out);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '3');
  noLeftovers(root);
});

test('진짜 동시에 두 개를 돌리면 한쪽만 업데이트하고 둘 다 exit 0', async () => {
  const s = await serve(makeRelease('3'));
  const root = makeInstalled('2');
  const env = { SHORTS_UPDATE_URL: `${s.url}/latest.json` };
  const [a, b] = await Promise.all([runUpdate(root, env), runUpdate(root, env)]);
  s.close();
  assert.equal(a.code, 0); assert.equal(b.code, 0);
  assert.equal(s.hits.filter((h) => h.endsWith('.zip')).length, 1);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '3');
  assert.ok(/다른 업데이트가 이미 돌고 있어서/.test(a.out + b.out));
  noLeftovers(root);
});

test('minUpdater 가 더 크면 안내 문구를 보여 주고 건너뜀', async () => {
  const dist = makeRelease('3', { releaseArgs: ['--min-updater', '99', '--message', '새 압축 파일을 다시 받아 주세요'] });
  const s = await serve(dist);
  const root = makeInstalled('2');
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0);
  assert.match(res.out, /새 압축 파일을 다시 받아 주세요/);
  assert.equal(s.hits.filter((h) => h.endsWith('.zip')).length, 0);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '2');
});

test('내려받은 파일이 망가졌으면(sha256 불일치) 설치하지 않고 건너뜀', async () => {
  const dist = makeRelease('3');
  const f = fs.readdirSync(dist).find((n) => n.startsWith('program-'));
  const buf = fs.readFileSync(path.join(dist, f)); buf[buf.length >> 1] ^= 0xff; fs.writeFileSync(path.join(dist, f), buf);
  const s = await serve(dist);
  const root = makeInstalled('2');
  const res = await runUpdate(root, { SHORTS_UPDATE_URL: `${s.url}/latest.json` });
  s.close();
  assert.equal(res.code, 0);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '2');
  assert.match(res.out, /내려받기에 실패했어요/);
  const state = JSON.parse(r(path.join(root, '.update-state.json')));
  assert.equal(state.failed['3'], undefined); // 잠깐의 문제는 실패로 못 박지 않는다
  assert.deepEqual([state.last.version, state.last.ok, state.last.retry], ['3', false, true]);
  noLeftovers(root);
});

test('부품 받기(npm ci) 실패는 잠깐의 문제로 보고 다음에 다시 시도한다', async () => {
  const dist = makeRelease('3', { lock: 'LOCK-B' });
  const s = await serve(dist);
  const root = makeInstalled('2', { lock: 'LOCK-A' });
  const url = `${s.url}/latest.json`;
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'nopath-'));
  const first = await runUpdate(root, { SHORTS_UPDATE_URL: url, PATH: empty, Path: empty }); // npm 을 못 찾게
  assert.equal(first.code, 0, first.out);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '2');
  assert.equal(r(path.join(root, 'app', 'node_modules', 'marker.txt')), 'OLD-NODE-MODULES');
  assert.equal(r(path.join(root, 'app', 'demo', 'ad', 'clip.mp4')), 'DEMO-BYTES');
  let state = JSON.parse(r(path.join(root, '.update-state.json')));
  assert.equal(state.failed['3'], undefined);
  assert.equal(state.last.retry, true);
  assert.match(first.out, /다시 시도해요/);
  noLeftovers(root);
  const second = await runUpdate(root, { SHORTS_UPDATE_URL: url });
  s.close();
  assert.equal(second.code, 0, second.out);
  assert.equal(r(path.join(root, 'app', 'VERSION')).trim(), '3', second.out);
  state = JSON.parse(r(path.join(root, '.update-state.json')));
  assert.equal(state.last.ok, true);
});

test('릴리스 스크립트: 번호 버전 — 기본은 지금 번호 + 1, v3 도 받고, 이름은 program-v<번호>.zip · 숏폼스튜디오_v<번호>.zip', () => {
  const rel = (root, ...a) => spawnSync(process.execPath, ['scripts/release.mjs', ...a], { cwd: root, encoding: 'utf8' });
  // 지금 2 → 아무것도 안 주면 3
  const a = makeRoot('x', { current: '2' });
  const ra = rel(a);
  assert.equal(ra.status, 0, ra.stdout + ra.stderr);
  const files = fs.readdirSync(path.join(a, 'dist')).filter((n) => !n.startsWith('.')).sort();
  assert.deepEqual(files, ['latest.json', 'program-v3.zip', '숏폼스튜디오_v3.zip']);
  const latest = JSON.parse(r(path.join(a, 'dist', 'latest.json')));
  assert.equal(latest.version, '3');
  assert.equal(latest.file, 'program-v3.zip');
  assert.equal(r(path.join(a, 'app', 'VERSION')).trim(), '2'); // 드라이 런은 VERSION 을 안 바꾼다
  // v 를 붙여도 된다
  const b = makeRoot('x', { current: '2' });
  assert.equal(rel(b, '--version', 'v5').status, 0);
  assert.ok(ex(path.join(b, 'dist', 'program-v5.zip')));
  // 지금이 날짜 버전이면 번호를 직접 정하라고 멈춘다
  const c = makeRoot('x', { current: '20261202' });
  const rc = rel(c);
  assert.notEqual(rc.status, 0);
  assert.match(rc.stderr, /--version 3 처럼/);
  assert.equal(rel(c, '--version', '3').status, 0);
  // 이상한 값·지금과 같은 번호는 거절
  assert.notEqual(rel(c, '--version', '2026.12').status, 0);
  const d = makeRoot('x', { current: '3' });
  assert.notEqual(rel(d, '--version', '3').status, 0);
});
