// 데스크톱 앱의 프로그램 업데이트 (Electron 껍데기는 그대로 두고, 안쪽 프로그램(app/)만 바꾼다)
//
// 폴더 (userData/program):
//   <버전>/app/        실제로 서버를 켜는 프로그램 (앱 안의 것을 처음 한 번 복사하거나, 새 버전을 받아 푼 것)
//   <버전>/.ready      다 풀고 확인까지 끝났다는 표시. 없으면 쓰지 않는다
//   current.json       지금 쓰는 버전 { version }
//   .downloads/        받아 둔 zip (미리 받기)
//
// 새 버전 안내는 GitHub 의 latest.json 에 적힌 desktop["darwin-arm64"] = { file, size, sha256, minShell } 를 본다.
// 프로그램 화면의 [지금 업데이트] 버튼은 그대로 쓴다: 서버가 <버전>/.update-requested 를 만들고 꺼지면
// main.js 가 그걸 보고 applyUpdate() 를 부른 뒤 다시 켠다.
// 이 파일은 electron 을 불러오지 않는다 (시험: desktop/tests/updater.test.js).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const isNum = (v) => /^\d{1,6}$/.test(String(v));
const readTrim = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } };
const platformKey = (platform = process.platform, arch = process.arch) => `${platform}-${arch}`;

// 두 버전 중 어느 쪽이 새것인지 (번호끼리만 크기 비교, 아니면 같은지만)
function newer(a, b) {
  if (isNum(a) && isNum(b)) return Number(a) > Number(b);
  return false;
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

class ProgramStore {
  constructor({ dir, bundledApp, log = () => {} }) {
    this.dir = dir;
    this.bundledApp = bundledApp;
    this.log = log;
  }

  versionDir(v) { return path.join(this.dir, String(v)); }
  appDir(v) { return path.join(this.versionDir(v), 'app'); }
  bundledVersion() { return readTrim(path.join(this.bundledApp, 'VERSION')); }

  isReady(v) {
    if (!v) return false;
    const app = this.appDir(v);
    return fs.existsSync(path.join(this.versionDir(v), '.ready'))
      && readTrim(path.join(app, 'VERSION')) === String(v)
      && fs.existsSync(path.join(app, 'node_modules', 'next', 'dist', 'bin', 'next'));
  }

  current() {
    const v = readJson(path.join(this.dir, 'current.json'))?.version;
    return v && this.isReady(v) ? String(v) : null;
  }

  setCurrent(v) {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, 'current.json');
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ version: String(v), at: new Date().toISOString() }));
    fs.renameSync(`${file}.tmp`, file);
  }

  // 켤 때 쓸 버전. 받아 둔 것이 앱 안의 것보다 새것이면 그것, 아니면(처음 켰거나 새 dmg 로 다시 깔았으면) 앱 안의 것.
  choose() {
    const bundled = this.bundledVersion();
    const cur = this.current();
    if (cur && (cur === bundled || newer(cur, bundled))) return { version: cur, needsCopy: false };
    return { version: bundled, needsCopy: !this.isReady(bundled) };
  }

  // 앱 안의 프로그램(읽기 전용)을 쓸 수 있는 곳으로 복사한다. 예시 자료(demo)는 복사하지 않고 연결만 한다.
  async installBundled() {
    const v = this.bundledVersion();
    if (!v) throw new Error('앱 안의 프로그램 버전(VERSION)을 읽지 못했어요');
    if (this.isReady(v)) { this.setCurrent(v); return v; }
    const tmp = path.join(this.dir, `.tmp-${v}-${process.pid}`);
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.mkdir(tmp, { recursive: true });
    const demo = path.join(this.bundledApp, 'demo');
    await fsp.cp(this.bundledApp, path.join(tmp, 'app'), { recursive: true, verbatimSymlinks: true, filter: (src) => src !== demo });
    await this.finish(tmp, v);
    return v;
  }

  linkDemo(app) {
    const demo = path.join(app, 'demo');
    const bundledDemo = path.join(this.bundledApp, 'demo');
    if (!fs.existsSync(demo) && fs.existsSync(bundledDemo)) {
      try { fs.symlinkSync(bundledDemo, demo, 'dir'); } catch (e) { this.log(`demo link: ${e.message}`); }
    }
  }

  // 임시 폴더를 확인한 뒤 <버전> 폴더로 옮기고 지금 버전으로 정한다
  async finish(tmp, v) {
    const app = path.join(tmp, 'app');
    const got = readTrim(path.join(app, 'VERSION'));
    if (got !== String(v)) throw permanent(`받은 프로그램의 버전이 달라요 (${got || '없음'} ≠ ${v})`);
    if (!fs.existsSync(path.join(app, 'node_modules', 'next', 'dist', 'bin', 'next'))) throw permanent('받은 프로그램에 필요한 부품이 빠져 있어요');
    if (!fs.existsSync(path.join(app, '.next.nosync', 'BUILD_ID'))) throw permanent('받은 프로그램이 조립되어 있지 않아요');
    this.linkDemo(app);
    fs.writeFileSync(path.join(tmp, '.ready'), new Date().toISOString());
    const target = this.versionDir(v);
    await fsp.rm(target, { recursive: true, force: true });
    await fsp.rename(tmp, target);
    this.setCurrent(v);
    this.log(`program ${v} ready`);
  }

  // 지금 것과 바로 전 것만 남기고 지운다 (되돌릴 수 있게 하나는 남긴다)
  async prune(keep) {
    let names = [];
    try { names = await fsp.readdir(this.dir); } catch { return; }
    const versions = names.filter(isNum).sort((a, b) => Number(b) - Number(a));
    const keepSet = new Set([String(keep), ...versions.filter((v) => v !== String(keep)).slice(0, 1)]);
    for (const n of names) {
      if (isNum(n) && !keepSet.has(n)) await fsp.rm(path.join(this.dir, n), { recursive: true, force: true }).catch(() => {});
      if (n.startsWith('.tmp-')) await fsp.rm(path.join(this.dir, n), { recursive: true, force: true }).catch(() => {});
    }
    // 받아 둔 zip 은 지금 버전보다 새것만 남긴다 (이미 푼 것은 필요 없다)
    const dl = path.join(this.dir, '.downloads');
    for (const f of await fsp.readdir(dl).catch(() => [])) {
      if (!newer(f.split('-')[0], keep)) await fsp.rm(path.join(dl, f), { force: true }).catch(() => {});
    }
  }
}

// 다시 시도해도 소용없는 실패 (받은 파일 자체가 잘못됨). 이 버전은 다시 시도하지 않는다.
function permanent(message) { const e = new Error(message); e.permanent = true; return e; }

// latest.json 에서 이 앱이 받을 것을 고른다
//  → { kind: 'none' } | { kind: 'shell', version, message } (껍데기 자체를 새로 깔아야 함) | { kind: 'program', version, entry }
function pickUpdate(latest, { current, shellVersion, key = platformKey() }) {
  const version = String(latest?.version ?? '');
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(version) || version === String(current)) return { kind: 'none', version };
  if (isNum(version) && isNum(current) && !newer(version, current)) return { kind: 'none', version };
  const entry = latest?.desktop?.[key];
  if (!entry || typeof entry.file !== 'string' || !/^[0-9a-f]{64}$/.test(String(entry.sha256 || ''))) return { kind: 'none', version };
  if (Number(entry.minShell || 1) > shellVersion) {
    return { kind: 'shell', version, message: typeof entry.message === 'string' ? entry.message : '새 앱이 나왔어요. 강사님께 받은 새 설치 파일로 다시 설치해 주세요. 만든 영상과 설정은 그대로 남아요.' };
  }
  return { kind: 'program', version, entry };
}

// 프로그램 화면(selfUpdate.ts)에 보여 줄 latest.json. 프로그램은 이 주소(SHORTS_UPDATE_URL)를 본다.
// 받을 수 없는 경우에는 새 버전이 없는 것처럼, 껍데기를 새로 깔아야 하면 안내 문구(minUpdater)로 바꿔서 준다.
function programLatest(latest, pick, current) {
  if (pick.kind === 'program') return { version: pick.version, notes: latest.notes };
  if (pick.kind === 'shell') return { version: pick.version, notes: latest.notes, minUpdater: 999999, message: pick.message };
  return { version: String(current), notes: latest?.notes };
}

async function fetchJson(url, timeoutMs = 8000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow', cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// zip 을 받아 .downloads 에 둔다. 이미 받아 둔 것이 맞으면 그대로 쓴다.
// 미리 받기와 버튼이 겹쳐도 한 번만 받는다.
const inflight = new Map();
function download(store, url, entry, version, log = () => {}) {
  const key = `${store.dir}|${entry.sha256}`;
  if (!inflight.has(key)) inflight.set(key, downloadOnce(store, url, entry, version, log).finally(() => inflight.delete(key)));
  return inflight.get(key);
}
async function downloadOnce(store, url, entry, version, log) {
  const dl = path.join(store.dir, '.downloads');
  await fsp.mkdir(dl, { recursive: true });
  const file = path.join(dl, `${version}-${entry.sha256.slice(0, 12)}.zip`);
  if (fs.existsSync(file) && (await sha256File(file)) === entry.sha256) {
    if (!fs.existsSync(`${file}.json`)) fs.writeFileSync(`${file}.json`, JSON.stringify({ version: String(version), sha256: entry.sha256, size: entry.size }));
    return file;
  }
  const part = `${file}.part`;
  log(`download ${url}`);
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60000) });
  if (!res.ok || !res.body) throw new Error(`받기 실패 (HTTP ${res.status})`);
  const out = fs.createWriteStream(part);
  const { Readable } = require('stream');
  const { pipeline } = require('stream/promises');
  await pipeline(Readable.fromWeb(res.body), out);
  const size = (await fsp.stat(part)).size;
  if (entry.size && size !== Number(entry.size)) { await fsp.rm(part, { force: true }); throw new Error(`받은 크기가 달라요 (${size} ≠ ${entry.size})`); }
  if ((await sha256File(part)) !== entry.sha256) { await fsp.rm(part, { force: true }); throw permanent('받은 파일이 올린 것과 달라요 (sha256)'); }
  await fsp.rename(part, file);
  // 다음에 켤 때 인터넷 없이도 바꿀 수 있게, 무엇을 받았는지 옆에 적어 둔다
  fs.writeFileSync(`${file}.json`, JSON.stringify({ version: String(version), sha256: entry.sha256, size: entry.size }));
  return file;
}

function unzip(zip, dest) {
  return new Promise((resolve, reject) => {
    const [cmd, args] = process.platform === 'darwin' ? ['/usr/bin/ditto', ['-x', '-k', zip, dest]] : ['tar', ['-xf', zip, '-C', dest]];
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (e, _o, err) => (e ? reject(permanent(`압축을 풀지 못했어요: ${String(err || e.message).slice(0, 200)}`)) : resolve()));
  });
}

// 받은 zip 을 풀어 새 버전으로 바꾼다
async function installZip(store, zip, version) {
  const tmp = path.join(store.dir, `.tmp-${version}-${process.pid}`);
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  try {
    await unzip(zip, tmp);
    await store.finish(tmp, version);
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

function assetUrl(latestUrl, file) {
  return new URL(file, latestUrl).toString();
}

// 결과를 프로그램이 읽는 기록 파일(<버전>/.update-state.json, selfUpdate.ts 와 같은 모양)에 남긴다
function recordResult(store, fromVersion, { version, ok, reason, retry }) {
  const file = path.join(store.versionDir(fromVersion), '.update-state.json');
  const state = readJson(file) || {};
  const now = new Date();
  state.last = { version, ok, reason, retry, at: now.toLocaleString('ko-KR'), ts: now.getTime() };
  if (!ok && !retry) state.failed = { ...(state.failed || {}), [version]: { reason } };
  try { fs.writeFileSync(file, JSON.stringify(state, null, 2)); } catch {}
}

// [지금 업데이트]를 눌렀을 때: 받고(미리 받아 뒀으면 그대로) 풀고 바꾼다. 실패하면 지금 버전 그대로.
async function applyUpdate({ store, latestUrl, shellVersion, log = () => {} }) {
  const from = store.current() || store.bundledVersion();
  let pick;
  try {
    const latest = await fetchJson(latestUrl);
    pick = pickUpdate(latest, { current: from, shellVersion });
    if (pick.kind !== 'program') return { ok: false, version: from, reason: pick.kind === 'shell' ? pick.message : '받을 새 버전이 없어요' };
    const zip = await download(store, assetUrl(latestUrl, pick.entry.file), pick.entry, pick.version, log);
    await installZip(store, zip, pick.version);
    recordResult(store, pick.version, { version: pick.version, ok: true, reason: '새 버전으로 바꿨어요', retry: false });
    await store.prune(pick.version);
    return { ok: true, version: pick.version };
  } catch (e) {
    const reason = e && e.message ? e.message : String(e);
    log(`update failed: ${reason}`);
    if (pick?.version) recordResult(store, from, { version: pick.version, ok: false, reason, retry: !e?.permanent });
    return { ok: false, version: from, reason };
  }
}

// 켜 둔 동안 새 버전이 있으면 미리 받아 둔다 (버튼을 누르면 바로 바뀌게). 실패해도 조용히 넘어간다.
async function prefetch({ store, latestUrl, shellVersion, log = () => {} }) {
  try {
    const from = store.current() || store.bundledVersion();
    const latest = await fetchJson(latestUrl);
    const pick = pickUpdate(latest, { current: from, shellVersion });
    if (pick.kind !== 'program') return null;
    const failed = readJson(path.join(store.versionDir(from), '.update-state.json'))?.failed || {};
    if (failed[pick.version]) return null;
    return await download(store, assetUrl(latestUrl, pick.entry.file), pick.entry, pick.version, log);
  } catch (e) {
    log(`prefetch: ${e.message}`);
    return null;
  }
}

// 미리 받아 둔 것 중 지금보다 새 버전 (켤 때 자동으로 바꾸는 데 쓴다)
function pendingDownload(store) {
  const from = store.current() || store.bundledVersion();
  const dl = path.join(store.dir, '.downloads');
  let best = null;
  for (const f of fs.existsSync(dl) ? fs.readdirSync(dl) : []) {
    if (!f.endsWith('.zip.json')) continue;
    const meta = readJson(path.join(dl, f));
    const zip = path.join(dl, f.slice(0, -'.json'.length));
    if (!meta || !isNum(meta.version) || !/^[0-9a-f]{64}$/.test(String(meta.sha256 || '')) || !fs.existsSync(zip)) continue;
    if (!newer(meta.version, from)) continue;
    if (!best || newer(meta.version, best.version)) best = { zip, version: String(meta.version), sha256: meta.sha256 };
  }
  return best;
}

// 앱을 켤 때: 미리 받아 둔 새 버전이 있으면 서버를 켜기 전에 바꾼다 (인터넷 없어도 된다).
// 바꾸면 기록(.update-state.json 의 last.ok)이 남아서 프로그램 화면이 "새 버전으로 바뀌었어요" 를 띄운다.
async function applyDownloaded({ store, log = () => {} }) {
  const from = store.current() || store.bundledVersion();
  const pending = pendingDownload(store);
  if (!pending) return null;
  const failed = readJson(path.join(store.versionDir(from), '.update-state.json'))?.failed || {};
  if (failed[pending.version]) return null;
  try {
    if ((await sha256File(pending.zip)) !== pending.sha256) throw permanent('받아 둔 파일이 망가졌어요 (sha256)');
    await installZip(store, pending.zip, pending.version);
    recordResult(store, pending.version, { version: pending.version, ok: true, reason: '켤 때 새 버전으로 바꿨어요', retry: false });
    await store.prune(pending.version);
    log(`applied downloaded ${pending.version} at launch`);
    return { ok: true, version: pending.version };
  } catch (e) {
    const reason = e && e.message ? e.message : String(e);
    log(`apply at launch failed: ${reason}`);
    recordResult(store, from, { version: pending.version, ok: false, reason, retry: !e?.permanent });
    if (e?.permanent) {
      await fsp.rm(pending.zip, { force: true }).catch(() => {});
      await fsp.rm(`${pending.zip}.json`, { force: true }).catch(() => {});
    }
    return { ok: false, version: from, reason };
  }
}

module.exports = { pendingDownload, applyDownloaded, ProgramStore, pickUpdate, programLatest, applyUpdate, prefetch, download, installZip, sha256File, platformKey, newer, fetchJson, assetUrl };
