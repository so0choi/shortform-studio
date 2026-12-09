// 데스크톱 앱 자동 업데이트 시험 (가짜 업데이트 서버 + 가짜 프로그램 zip). 실행: cd desktop && npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const U = require('../updater');

const mac = process.platform === 'darwin';
const KEY = U.platformKey();

function tmpdir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `shorts-upd-${name}-`));
}

// 서버를 켤 수 있는 모양의 가짜 프로그램 폴더
function fakeApp(dir, version, { demo = false } = {}) {
  const app = path.join(dir, 'app');
  fs.mkdirSync(path.join(app, 'node_modules', 'next', 'dist', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(app, '.next.nosync'), { recursive: true });
  fs.writeFileSync(path.join(app, 'VERSION'), `${version}\n`);
  fs.writeFileSync(path.join(app, 'node_modules', 'next', 'dist', 'bin', 'next'), '// next');
  fs.writeFileSync(path.join(app, '.next.nosync', 'BUILD_ID'), `build-${version}`);
  const tool = path.join(app, 'node_modules', 'tool.sh');
  fs.writeFileSync(tool, '#!/bin/sh\necho ok\n', { mode: 0o755 });
  if (demo) {
    fs.mkdirSync(path.join(app, 'demo', 'drama'), { recursive: true });
    fs.writeFileSync(path.join(app, 'demo', 'drama', 'pack.json'), '{}');
  }
  return app;
}

// release.mjs 가 만드는 것과 같은 모양의 zip (맨 위 폴더 app/)
function fakeZip(version, out, { versionInside = version } = {}) {
  const dir = tmpdir('zip');
  const app = fakeApp(dir, versionInside);
  execFileSync('ditto', ['-c', '-k', '--keepParent', app, out]);
  const buf = fs.readFileSync(out);
  return { file: path.basename(out), size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), minShell: 1 };
}

// latest.json 과 zip 을 내 주는 가짜 GitHub. hits 로 몇 번 받았는지 센다.
function fakeServer(files) {
  const hits = {};
  const srv = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('?')[0].slice(1));
    hits[name] = (hits[name] || 0) + 1;
    const body = files[name];
    if (body === undefined) return res.writeHead(404).end();
    res.writeHead(200).end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}/latest.json` })));
}

function newStore(bundledVersion, opts) {
  const root = tmpdir('store');
  const bundledApp = fakeApp(path.join(root, 'bundle'), bundledVersion, opts);
  return new U.ProgramStore({ dir: path.join(root, 'program'), bundledApp });
}

// ── 새 버전 고르기 ───────────────────────────────────────────
test('pickUpdate: 같은 버전·옛 버전·맥용 zip 이 없는 릴리스는 "받을 것 없음"', () => {
  const entry = { file: 'd.zip', sha256: 'a'.repeat(64), minShell: 1 };
  assert.equal(U.pickUpdate({ version: '7', desktop: { [KEY]: entry } }, { current: '7', shellVersion: 1 }).kind, 'none');
  assert.equal(U.pickUpdate({ version: '6', desktop: { [KEY]: entry } }, { current: '7', shellVersion: 1 }).kind, 'none');
  assert.equal(U.pickUpdate({ version: '8' }, { current: '7', shellVersion: 1 }).kind, 'none', '맥 앱용 zip 없이 올린 릴리스');
  assert.equal(U.pickUpdate({ version: '8', desktop: { 'win32-x64': entry } }, { current: '7', shellVersion: 1 }).kind, 'none', '다른 운영체제용만 있음');
  assert.equal(U.pickUpdate({ version: '8', desktop: { [KEY]: { ...entry, sha256: 'xyz' } } }, { current: '7', shellVersion: 1 }).kind, 'none', 'sha256 모양이 이상함');
  assert.equal(U.pickUpdate(null, { current: '7', shellVersion: 1 }).kind, 'none');
});

test('pickUpdate: 새 버전이면 받고, 껍데기(앱)를 새로 깔아야 하면 안내만 한다', () => {
  const entry = { file: 'd.zip', sha256: 'a'.repeat(64), minShell: 1 };
  const ok = U.pickUpdate({ version: '8', desktop: { [KEY]: entry } }, { current: '7', shellVersion: 1 });
  assert.equal(ok.kind, 'program');
  assert.equal(ok.version, '8');
  const shell = U.pickUpdate({ version: '9', desktop: { [KEY]: { ...entry, minShell: 2 } } }, { current: '8', shellVersion: 1 });
  assert.equal(shell.kind, 'shell');
  assert.match(shell.message, /새 설치 파일/);
});

test('programLatest: 프로그램 화면에는 받을 수 있을 때만 새 버전으로 보이고, 앱을 새로 깔아야 하면 막힌 안내(minUpdater)로 보인다', () => {
  const latest = { version: '8', notes: '자막 고침' };
  assert.deepEqual(U.programLatest(latest, { kind: 'program', version: '8' }, '7'), { version: '8', notes: '자막 고침' });
  assert.equal(U.programLatest(latest, { kind: 'none', version: '8' }, '7').version, '7');
  const blocked = U.programLatest(latest, { kind: 'shell', version: '8', message: '다시 받아 주세요' }, '7');
  assert.equal(blocked.minUpdater, 999999);
  assert.equal(blocked.message, '다시 받아 주세요');
});

// ── 처음 켤 때 ───────────────────────────────────────────────
test('처음 켜면 앱 안의 프로그램을 복사해서 쓰고, 예시 자료는 복사하지 않고 연결만 한다', async () => {
  const store = newStore('7', { demo: true });
  assert.deepEqual(store.choose(), { version: '7', needsCopy: true });
  await store.installBundled();
  assert.equal(store.current(), '7');
  assert.deepEqual(store.choose(), { version: '7', needsCopy: false });
  const demo = path.join(store.appDir('7'), 'demo');
  assert.ok(fs.lstatSync(demo).isSymbolicLink(), 'demo 는 앱 안의 것을 가리키는 연결');
  assert.ok(fs.existsSync(path.join(demo, 'drama', 'pack.json')));
  assert.equal(fs.statSync(path.join(store.appDir('7'), 'node_modules', 'tool.sh')).mode & 0o111, 0o111, '실행 권한이 남는다(ffmpeg 등)');
});

test('새 dmg 로 다시 깔아서 앱 안의 것이 받아 둔 것보다 새것이면 앱 안의 것을 쓴다', async () => {
  const store = newStore('7');
  await store.installBundled();
  // 받아 둔 8 이 있는 상태에서 앱을 9 로 다시 깜
  const zipFile = path.join(tmpdir('z'), 'd8.zip');
  fakeZip('8', zipFile);
  await U.installZip(store, zipFile, '8');
  assert.equal(store.choose().version, '8');
  fs.writeFileSync(path.join(store.bundledApp, 'VERSION'), '9\n');
  assert.deepEqual(store.choose(), { version: '9', needsCopy: true });
});

test('다 풀리지 않은(.ready 없는) 버전은 쓰지 않는다', async () => {
  const store = newStore('7');
  await store.installBundled();
  fs.mkdirSync(path.join(store.dir, '8', 'app'), { recursive: true });
  fs.writeFileSync(path.join(store.dir, 'current.json'), JSON.stringify({ version: '8' }));
  assert.equal(store.current(), null);
  assert.equal(store.choose().version, '7');
});

// ── 업데이트 ────────────────────────────────────────────────
test('업데이트: 새 버전을 받아 풀고 바꾼다. 바로 전 버전 하나는 남긴다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const zipDir = tmpdir('z');
  const e8 = fakeZip('8', path.join(zipDir, 'desktop-v8.zip'));
  const e9 = fakeZip('9', path.join(zipDir, 'desktop-v9.zip'));
  let latest = { version: '8', notes: 'v8', desktop: { [KEY]: e8 } };
  const files = { 'desktop-v8.zip': fs.readFileSync(path.join(zipDir, 'desktop-v8.zip')), 'desktop-v9.zip': fs.readFileSync(path.join(zipDir, 'desktop-v9.zip')) };
  const { srv, url } = await fakeServer(new Proxy(files, { get: (t, k) => (k === 'latest.json' ? latest : t[k]) }));
  try {
    const r8 = await U.applyUpdate({ store, latestUrl: url, shellVersion: 1 });
    assert.deepEqual(r8, { ok: true, version: '8' });
    assert.equal(store.current(), '8');
    const state = JSON.parse(fs.readFileSync(path.join(store.versionDir('8'), '.update-state.json'), 'utf8'));
    assert.equal(state.last.ok, true);
    latest = { version: '9', notes: 'v9', desktop: { [KEY]: e9 } };
    const r9 = await U.applyUpdate({ store, latestUrl: url, shellVersion: 1 });
    assert.equal(r9.ok, true);
    assert.equal(store.current(), '9');
    assert.ok(fs.existsSync(store.versionDir('8')), '바로 전 버전은 남는다');
    assert.ok(!fs.existsSync(store.versionDir('7')), '그 전 것은 지운다');
  } finally {
    srv.close();
  }
});

test('업데이트: 받은 파일이 망가졌으면(sha256 다름) 지금 버전 그대로, 그 버전은 다시 시도하지 않게 적어 둔다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const zipFile = path.join(tmpdir('z'), 'd.zip');
  const entry = fakeZip('8', zipFile);
  const { srv, url } = await fakeServer({ 'latest.json': { version: '8', desktop: { [KEY]: { ...entry, sha256: 'b'.repeat(64) } } }, 'd.zip': fs.readFileSync(zipFile) });
  try {
    const r = await U.applyUpdate({ store, latestUrl: url, shellVersion: 1 });
    assert.equal(r.ok, false);
    assert.match(r.reason, /sha256/);
    assert.equal(store.current(), '7');
    const state = JSON.parse(fs.readFileSync(path.join(store.versionDir('7'), '.update-state.json'), 'utf8'));
    assert.ok(state.failed['8'], '프로그램 화면이 "이 버전은 실패" 로 보여 준다');
    assert.equal(state.last.retry, false);
    assert.equal(await U.prefetch({ store, latestUrl: url, shellVersion: 1 }), null, '실패한 버전은 미리 받지도 않는다');
  } finally {
    srv.close();
  }
});

test('업데이트: 인터넷이 끊겼으면 지금 버전 그대로, 다음에 다시 시도한다', async () => {
  const store = newStore('7');
  await store.installBundled();
  const r = await U.applyUpdate({ store, latestUrl: 'http://127.0.0.1:9/latest.json', shellVersion: 1 });
  assert.equal(r.ok, false);
  assert.equal(store.current(), '7');
  assert.ok(!fs.existsSync(path.join(store.versionDir('7'), '.update-state.json')) || !JSON.parse(fs.readFileSync(path.join(store.versionDir('7'), '.update-state.json'), 'utf8')).failed);
});

test('업데이트: zip 을 다 받은 뒤 끊기면(크기 다름) 다시 시도할 수 있게 둔다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const zipFile = path.join(tmpdir('z'), 'd.zip');
  const entry = fakeZip('8', zipFile);
  const half = fs.readFileSync(zipFile).subarray(0, 100);
  const { srv, url } = await fakeServer({ 'latest.json': { version: '8', desktop: { [KEY]: entry } }, 'd.zip': half });
  try {
    const r = await U.applyUpdate({ store, latestUrl: url, shellVersion: 1 });
    assert.equal(r.ok, false);
    const state = JSON.parse(fs.readFileSync(path.join(store.versionDir('7'), '.update-state.json'), 'utf8'));
    assert.equal(state.last.retry, true);
    assert.ok(!state.failed, '다시 시도할 수 있는 실패는 failed 에 적지 않는다');
    assert.ok(!fs.readdirSync(path.join(store.dir, '.downloads')).some((f) => f.endsWith('.part')), '반쯤 받은 파일은 지운다');
  } finally {
    srv.close();
  }
});

test('업데이트: zip 안의 버전이 안내와 다르면 바꾸지 않는다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const zipFile = path.join(tmpdir('z'), 'd.zip');
  const entry = fakeZip('8', zipFile, { versionInside: '6' });
  const { srv, url } = await fakeServer({ 'latest.json': { version: '8', desktop: { [KEY]: entry } }, 'd.zip': fs.readFileSync(zipFile) });
  try {
    const r = await U.applyUpdate({ store, latestUrl: url, shellVersion: 1 });
    assert.equal(r.ok, false);
    assert.match(r.reason, /버전이 달라요/);
    assert.equal(store.current(), '7');
    assert.ok(!fs.existsSync(store.versionDir('8')));
  } finally {
    srv.close();
  }
});

test('미리 받기: 켜 둔 동안 받아 두면 버튼을 눌렀을 때 다시 받지 않는다. 동시에 받아도 한 번만 받는다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const zipFile = path.join(tmpdir('z'), 'd.zip');
  const entry = fakeZip('8', zipFile);
  const { srv, url, hits } = await fakeServer({ 'latest.json': { version: '8', desktop: { [KEY]: entry } }, 'd.zip': fs.readFileSync(zipFile) });
  try {
    const [a, b] = await Promise.all([U.prefetch({ store, latestUrl: url, shellVersion: 1 }), U.prefetch({ store, latestUrl: url, shellVersion: 1 })]);
    assert.ok(a && a === b);
    assert.equal(hits['d.zip'], 1);
    const r = await U.applyUpdate({ store, latestUrl: url, shellVersion: 1 });
    assert.equal(r.ok, true);
    assert.equal(hits['d.zip'], 1, '버튼을 눌렀을 때 다시 받지 않았다');
  } finally {
    srv.close();
  }
});

test('assetUrl: latest.json 과 같은 릴리스의 파일 주소를 만든다', () => {
  assert.equal(U.assetUrl('https://github.com/a/b/releases/latest/download/latest.json', 'desktop-v8-darwin-arm64.zip'), 'https://github.com/a/b/releases/latest/download/desktop-v8-darwin-arm64.zip');
});

// ── 켤 때 자동 업데이트 (B 방식) ──────────────────────────────
test('켤 때: 미리 받아 둔 새 버전이 있으면 인터넷 없이도 바꾸고, 화면이 "바뀌었어요" 를 띄울 기록을 남긴다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  assert.equal(U.pendingDownload(store), null, '받아 둔 것이 없으면 아무것도 안 한다');
  assert.equal(await U.applyDownloaded({ store }), null);
  const zipFile = path.join(tmpdir('z'), 'd.zip');
  const entry = fakeZip('8', zipFile);
  const { srv, url } = await fakeServer({ 'latest.json': { version: '8', desktop: { [KEY]: entry } }, 'd.zip': fs.readFileSync(zipFile) });
  await U.prefetch({ store, latestUrl: url, shellVersion: 1 });
  srv.close(); // 다음에 켤 때는 인터넷이 없다고 치자
  assert.equal(U.pendingDownload(store).version, '8');
  const r = await U.applyDownloaded({ store });
  assert.deepEqual(r, { ok: true, version: '8' });
  assert.equal(store.current(), '8');
  const state = JSON.parse(fs.readFileSync(path.join(store.versionDir('8'), '.update-state.json'), 'utf8'));
  assert.equal(state.last.ok, true);
  assert.equal(state.last.version, '8');
  assert.ok(Date.now() - state.last.ts < 60000, '최근 기록이라 프로그램 화면이 읽는다');
  assert.equal(U.pendingDownload(store), null, '바꾼 뒤에는 받아 둔 zip 을 지운다');
});

test('켤 때: 받아 둔 파일이 망가졌으면 바꾸지 않고, 그 파일은 지우고, 실패로 적어 둔다', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const zipFile = path.join(tmpdir('z'), 'd.zip');
  const entry = fakeZip('8', zipFile);
  const { srv, url } = await fakeServer({ 'latest.json': { version: '8', desktop: { [KEY]: entry } }, 'd.zip': fs.readFileSync(zipFile) });
  const got = await U.prefetch({ store, latestUrl: url, shellVersion: 1 });
  srv.close();
  fs.appendFileSync(got, 'broken');
  const r = await U.applyDownloaded({ store });
  assert.equal(r.ok, false);
  assert.equal(store.current(), '7');
  assert.ok(!fs.existsSync(got));
  const state = JSON.parse(fs.readFileSync(path.join(store.versionDir('7'), '.update-state.json'), 'utf8'));
  assert.ok(state.failed['8']);
});

test('켤 때: 받아 둔 것이 지금 버전과 같거나 옛것이면 그대로 둔다 (새 dmg 로 다시 깐 경우)', { skip: !mac }, async () => {
  const store = newStore('7');
  await store.installBundled();
  const dl = path.join(store.dir, '.downloads');
  fs.mkdirSync(dl, { recursive: true });
  const zipFile = path.join(dl, '6-aaaaaaaaaaaa.zip');
  fakeZip('6', zipFile);
  fs.writeFileSync(`${zipFile}.json`, JSON.stringify({ version: '6', sha256: 'a'.repeat(64) }));
  assert.equal(U.pendingDownload(store), null);
});
