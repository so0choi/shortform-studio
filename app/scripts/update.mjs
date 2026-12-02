// 숏폼 스튜디오 자동 업데이터 — 실행기가 서버를 켜기 "전에" 부른다.
// Node 내장 모듈만 쓴다(npm 부품 없음). 맥·윈도우 공통. 무슨 일이 있어도 exit 0 (켜기를 막지 않는다).
// 흐름: 새 프로그램 zip 을 받아 app.new 에서 조립(빌드)해 보고, 성공했을 때만 app 과 통째로 맞바꾼다.
//       실패하면 지금 버전을 그대로 두고 그 버전을 실패로 기록해 다시 시도하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractZip } from './ziplib.mjs';

const UPDATER_VERSION = 1;
const FETCH_TIMEOUT_MS = 8000;
const LOCK_STALE_MS = 30 * 60 * 1000;
const MIN_FREE_BYTES = 2 * 1024 ** 3;
const LOG_MAX_BYTES = 200 * 1024;
const RENAME_TRIES = 10;
const RENAME_WAIT_MS = 500;

// ROOT = app/ 을 담은 폴더 (이 파일은 ROOT/app/scripts/ 안에 있다)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = path.join(ROOT, 'app');
const APP_NEW = path.join(ROOT, 'app.new');
const APP_PREV = path.join(ROOT, 'app.prev');
const LOCK = path.join(ROOT, '.update.lock');
const STATE = path.join(ROOT, '.update-state.json');
const LOG = path.join(ROOT, '업데이트기록.txt');
let locked = false; // 이 프로세스가 잠금을 잡고 있는지
const KEEP_NAMES = ['node_modules', 'demo']; // 업데이트 때 옛 app 에서 새 app 으로 옮겨 가는 것 (+ .env*.local)

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

// 화면에 보여 주면서 업데이트기록.txt 에도 덧붙인다 (크기 상한: 넘으면 뒤쪽 절반만 남김)
function log(msg) {
  console.log(` ${msg}`);
  try {
    let old = '';
    try {
      const st = fs.statSync(LOG);
      if (st.size > LOG_MAX_BYTES) old = fs.readFileSync(LOG, 'utf8').slice(-Math.floor(LOG_MAX_BYTES / 2));
      else old = null;
    } catch { old = null; }
    if (old === null) fs.appendFileSync(LOG, `[${stamp()}] ${msg}\n`);
    else fs.writeFileSync(LOG, `(앞부분은 길어서 지웠어요)\n${old}\n[${stamp()}] ${msg}\n`);
  } catch {}
}

const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { log(`지우지 못했어요: ${p} (${e.code || e.message})`); } };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const readTrim = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } };
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// 백신·OneDrive 가 잠깐 붙잡고 있어도 되도록 500ms 간격으로 최대 10번 다시 시도
function renameRetry(from, to) {
  let last;
  for (let i = 0; i < RENAME_TRIES; i++) {
    try { fs.renameSync(from, to); return; } catch (e) { last = e; sleep(RENAME_WAIT_MS); }
  }
  throw last;
}

function readState() {
  try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); if (s && typeof s === 'object' && s.failed) return s; } catch {}
  return { failed: {} };
}
function writeState(s) { try { fs.writeFileSync(STATE, JSON.stringify(s, null, 2)); } catch {} }
function markFailed(version, reason) {
  const s = readState();
  s.failed[version] = { at: stamp(), reason: String(reason).slice(0, 300) };
  writeState(s);
}
// 마지막으로 업데이트를 해 본 결과. 프로그램 화면이 이걸 읽어 "업데이트 완료"/"받지 못했어요"를 보여 준다.
function setLast(version, ok, reason = '', retry = false) {
  const s = readState();
  s.last = { version, ok, reason: String(reason).slice(0, 300), retry, at: stamp(), ts: Date.now() };
  writeState(s);
}

// app.new 안에 옮겨 둔 것(node_modules·demo·.env*.local)을 app 으로 되돌린다
function giveBack(fromDir, toDir) {
  if (!exists(fromDir) || !exists(toDir)) return;
  let names = [];
  try { names = fs.readdirSync(fromDir); } catch {}
  for (const n of names) {
    if (!(KEEP_NAMES.includes(n) || /^\.env.*\.local$/.test(n))) continue;
    if (exists(path.join(toDir, n))) continue;
    try { renameRetry(path.join(fromDir, n), path.join(toDir, n)); log(`되돌렸어요: ${n}`); } catch (e) { log(`되돌리지 못했어요: ${n} (${e.code || e.message})`); }
  }
}

function recover() {
  if (!exists(APP) && exists(APP_PREV)) {
    try { renameRetry(APP_PREV, APP); log('지난번 업데이트가 중간에 멈춰서 이전 프로그램을 되돌렸어요.'); } catch (e) { log(`이전 프로그램을 되돌리지 못했어요: ${e.code || e.message}`); }
  }
  if (exists(APP_NEW)) {
    giveBack(APP_NEW, APP);
    rm(APP_NEW);
    log('지난번 업데이트 작업 폴더(app.new)를 정리했어요.');
  }
  if (exists(APP) && exists(APP_PREV)) {
    // 맞바꾸기는 끝났는데 뒷정리 전에 멈춘 경우. 조립은 이미 끝났으니 설치 표시만 맞춰 준다.
    if (!exists(path.join(APP, '.installed')) && exists(path.join(APP, '.next.nosync'))) {
      try { fs.writeFileSync(path.join(APP, '.installed'), readTrim(path.join(APP, 'VERSION'))); } catch {}
    }
    rm(APP_PREV);
    log('남아 있던 이전 프로그램 폴더(app.prev)를 지웠어요.');
  }
}

async function fetchWithTimeout(url, ms) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { signal: ac.signal, redirect: 'follow' }); } finally { clearTimeout(t); }
}

async function download(url, dest, size) {
  const ac = new AbortController();
  let timer = setTimeout(() => ac.abort(), 30000);
  const hash = crypto.createHash('sha256');
  let got = 0;
  const fd = fs.openSync(dest, 'w');
  try {
    const res = await fetch(url, { signal: ac.signal, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`내려받기 응답 ${res.status}`);
    for await (const chunk of res.body) {
      clearTimeout(timer); timer = setTimeout(() => ac.abort(), 30000); // 30초 동안 아무것도 안 오면 중단
      hash.update(chunk); got += chunk.length; fs.writeSync(fd, chunk);
      if (size && got > size) throw new Error('받은 파일이 안내된 크기보다 커요');
    }
  } finally { clearTimeout(timer); fs.closeSync(fd); }
  return { got, sha: hash.digest('hex') };
}

function run(cmd, args, cwd, shell) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: !!shell, env: process.env });
  return r.status === 0 && !r.error;
}

function buildNew() {
  const custom = process.env.SHORTS_UPDATE_BUILD_CMD;
  if (custom) return run(custom, [], APP_NEW, true);
  return run('npm', ['run', 'build'], APP_NEW, process.platform === 'win32');
}

function freeBytes(dir) {
  try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
}

// 새 버전 조립에 실패했을 때: 옮겨 둔 것을 돌려놓고 작업 폴더를 지운다.
// retry=false(새 버전 자체의 문제: 압축·빌드)면 그 버전을 실패로 기록해 다시 시도하지 않는다.
// retry=true(인터넷·폴더 잠김처럼 잠깐의 문제)면 기록하지 않고 다음에 다시 시도한다.
function fail(version, why, retry = false) {
  giveBack(APP_NEW, APP);
  rm(APP_NEW);
  if (!retry) markFailed(version, why);
  setLast(version, false, why, retry);
  log(`업데이트에 실패해서 지금 버전으로 켤게요. (원인: ${why})`);
  log(retry ? '다음에 켤 때(또는 화면의 [업데이트] 버튼을 누를 때) 다시 시도해요.' : '이 버전은 다시 시도하지 않아요. 더 새로운 버전이 나오면 그때 다시 시도해요.');
}

async function update() {
  // 0. 건너뛰기
  if (process.env.SHORTS_NO_UPDATE === '1') { log('SHORTS_NO_UPDATE=1 이라 업데이트를 건너뛰어요.'); return; }
  if (exists(path.join(ROOT, '.git')) || exists(path.join(APP, '.git')) || exists(path.join(ROOT, '.no-update'))) { log('개발용 폴더(.git 또는 .no-update)라서 업데이트를 건너뛰어요.'); return; }

  // 1. 잠금
  try { fs.mkdirSync(LOCK); } catch (e) {
    if (e.code !== 'EEXIST') { log(`잠금 폴더를 만들지 못해서 업데이트를 건너뛰어요. (${e.code || e.message})`); return; }
    let age = 0;
    try { age = Date.now() - fs.statSync(LOCK).mtimeMs; } catch {}
    if (age < LOCK_STALE_MS) { log('다른 업데이트가 이미 돌고 있어서 건너뛰어요.'); return; }
    rm(LOCK);
    try { fs.mkdirSync(LOCK); } catch { log('잠금을 새로 만들지 못해서 건너뛰어요.'); return; }
    log('오래된 잠금을 지우고 다시 시작해요.');
  }
  locked = true;
  const unlock = () => { locked = false; rm(LOCK); };
  try {
    // 2. 중단 복구
    recover();

    // 3. latest.json
    let repo = '';
    try { repo = JSON.parse(fs.readFileSync(path.join(APP, 'release.json'), 'utf8')).repo || ''; } catch {}
    const url = process.env.SHORTS_UPDATE_URL || (repo ? `https://github.com/${repo}/releases/latest/download/latest.json` : '');
    if (!url) { log('업데이트를 받아올 주소(app/release.json)를 찾지 못해서 건너뛰어요.'); return; }
    log('새 버전이 있는지 확인하고 있어요...');
    let latest;
    try {
      const res = await fetchWithTimeout(url, FETCH_TIMEOUT_MS);
      if (!res.ok) throw new Error(`응답 ${res.status}`);
      latest = await res.json();
    } catch (e) {
      log(`새 버전 정보를 가져오지 못했어요(인터넷이 없거나 잠시 문제). 지금 버전으로 켤게요. (${e.name === 'AbortError' ? '시간 초과' : e.cause?.code || e.message})`);
      return;
    }

    // 4. 판단
    const version = String(latest?.version ?? '');
    if (!/^[0-9A-Za-z._-]{1,40}$/.test(version) || typeof latest.file !== 'string') { log('새 버전 정보의 모양이 이상해서 건너뛰어요.'); return; }
    const current = readTrim(path.join(APP, 'VERSION'));
    if (version === current) { log(`이미 가장 새 버전이에요. (${current})`); return; }
    if (readState().failed[version]) { log(`버전 ${version} 은 지난번에 업데이트하다 실패해서 건너뛰어요. 기록: 업데이트기록.txt`); return; }
    if (latest.minUpdater !== undefined && Number(latest.minUpdater) > UPDATER_VERSION) {
      log(latest.message || '새 버전이 나왔는데, 자동 업데이트로는 받을 수 없어요. 새 압축 파일을 다시 받아 설치해 주세요.');
      return;
    }
    log(`새 버전이 있어요: ${current || '?'} → ${version}${latest.notes ? ` (${String(latest.notes).split('\n')[0]})` : ''}`);

    // 5. 디스크 여유
    const free = freeBytes(ROOT);
    if (free !== null && free < MIN_FREE_BYTES) { setLast(version, false, '저장 공간이 모자라요', true); log(`저장 공간이 모자라요(여유 ${(free / 1024 ** 3).toFixed(1)}GB, 필요 약 2GB). 공간을 비우고 다시 켜 주세요. 지금 버전으로 켤게요.`); return; }

    // 6. 내려받기
    // 처음 요청한 주소(…/releases/latest/download/latest.json)를 기준으로 zip 주소를 만든다.
    // GitHub 은 latest.json 을 서명된 임시 주소(다른 호스트)로 넘겨 주므로, 넘겨받은 최종 주소를 기준으로 하면 zip 을 못 찾는다.
    const zipUrl = new URL(latest.file, url).href;
    if (!/^https?:/.test(zipUrl)) { log('내려받을 주소가 이상해서 건너뛰어요.'); return; }
    const zipPath = path.join(LOCK, 'program.zip');
    log('새 버전을 내려받고 있어요...');
    try {
      const { got, sha } = await download(zipUrl, zipPath, Number(latest.size) || 0);
      if (latest.size && got !== Number(latest.size)) throw new Error(`크기가 달라요(${got} / ${latest.size})`);
      if (!latest.sha256 || sha !== String(latest.sha256).toLowerCase()) throw new Error('파일이 망가졌어요(sha256 불일치)');
    } catch (e) {
      setLast(version, false, `내려받기: ${e.message}`, true);
      log(`내려받기에 실패했어요. 지금 버전으로 켤게요. (${e.message})`);
      return;
    }
    log('내려받은 파일을 확인했어요.');

    // 7. 풀기 (app.new)
    rm(APP_NEW);
    const rootFilesDir = path.join(LOCK, 'rootfiles');
    try {
      fs.mkdirSync(APP_NEW);
      extractZip(zipPath, APP_NEW, { filter: (n) => !n.startsWith('root/') });
      extractZip(zipPath, rootFilesDir, { filter: (n) => n.startsWith('root/') });
      const gotVersion = readTrim(path.join(APP_NEW, 'VERSION'));
      if (gotVersion !== version) throw new Error(`zip 안의 VERSION(${gotVersion || '없음'})이 안내(${version})와 달라요`);
      if (!exists(path.join(APP_NEW, 'package.json'))) throw new Error('zip 안에 package.json 이 없어요');
    } catch (e) { fail(version, `압축 풀기: ${e.message}`); return; }
    log('압축을 풀었어요.');

    // 8. 보존
    try {
      if (exists(path.join(APP, 'demo'))) {
        rm(path.join(APP_NEW, 'demo'));
        renameRetry(path.join(APP, 'demo'), path.join(APP_NEW, 'demo'));
        log('옮겼어요: demo (예시 자료)');
      }
      for (const n of fs.readdirSync(APP)) {
        if (/^\.env.*\.local$/.test(n)) { renameRetry(path.join(APP, n), path.join(APP_NEW, n)); log(`옮겼어요: ${n}`); }
      }
      const oldLock = path.join(APP, 'package-lock.json');
      const newLock = path.join(APP_NEW, 'package-lock.json');
      const sameLock = exists(oldLock) && exists(newLock) && sha256File(oldLock) === sha256File(newLock);
      if (sameLock && exists(path.join(APP, 'node_modules'))) {
        renameRetry(path.join(APP, 'node_modules'), path.join(APP_NEW, 'node_modules'));
        log('부품(node_modules)이 그대로라 다시 받지 않고 옮겼어요.');
      } else {
        log('부품이 바뀌었어요. 새로 받고 있어요. 3~10분 걸려요...');
        if (!run('npm', ['ci', '--no-audit', '--no-fund'], APP_NEW, process.platform === 'win32')) throw new Error('부품(npm ci)을 받지 못했어요. 인터넷을 확인해 주세요');
        const ffInstall = path.join(APP_NEW, 'node_modules', 'ffmpeg-static', 'install.js');
        const ffBin = path.join(APP_NEW, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
        if (exists(ffInstall) && !exists(ffBin)) run(process.execPath, [ffInstall], APP_NEW, false);
      }
    } catch (e) { fail(version, `준비: ${e.message}`, true); return; } // 옮기기(폴더 잠김)·부품 받기(인터넷)는 잠깐의 문제

    // 9. 빌드
    log('새 버전을 조립하고 있어요(빌드). 몇 분 걸려요. 창을 닫지 마세요...');
    if (!buildNew()) { fail(version, '빌드(npm run build)가 실패했어요'); return; }
    log('조립이 끝났어요.');

    // 10. 맞바꾸기
    try {
      renameRetry(APP, APP_PREV);
    } catch (e) { fail(version, `app 폴더 이름을 바꾸지 못했어요(${e.code || e.message}). 백신이나 OneDrive 가 붙잡고 있을 수 있어요`, true); return; }
    try {
      renameRetry(APP_NEW, APP);
    } catch (e) {
      try { renameRetry(APP_PREV, APP); } catch (e2) { log(`이전 프로그램을 되돌리지 못했어요: ${e2.code || e2.message}`); }
      fail(version, `새 프로그램을 제자리에 놓지 못했어요(${e.code || e.message})`, true);
      return;
    }
    try { fs.writeFileSync(path.join(APP, '.installed'), version); } catch (e) { log(`.installed 를 쓰지 못했어요: ${e.message}`); }
    rm(APP_PREV);
    // 루트 파일(안내 문서)만 복사. 실행 중인 .command/.bat 은 절대 바꾸지 않는다.
    try {
      const rdir = path.join(rootFilesDir, 'root');
      for (const n of exists(rdir) ? fs.readdirSync(rdir) : []) {
        if (n === 'CLAUDE.md' || /\.html$/i.test(n)) { fs.copyFileSync(path.join(rdir, n), path.join(ROOT, n)); log(`안내 문서를 갱신했어요: ${n}`); }
      }
    } catch (e) { log(`안내 문서를 갱신하지 못했어요: ${e.message}`); }
    setLast(version, true);
    log(`업데이트 완료! 버전 ${version}`);
  } finally {
    unlock();
  }
}

process.on('exit', () => { if (locked) { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch {} } });
process.on('uncaughtException', (e) => { log(`예상하지 못한 오류가 있었어요. 지금 버전으로 켤게요. (${e && e.message})`); process.exit(0); });
process.on('unhandledRejection', (e) => { log(`예상하지 못한 오류가 있었어요. 지금 버전으로 켤게요. (${e && e.message})`); process.exit(0); });
try { process.chdir(ROOT); } catch {} // 실행 중인 폴더가 app 안이면 윈도우에서 app 이름을 못 바꾼다
try { await update(); } catch (e) { log(`업데이트 중 오류가 있었어요. 지금 버전으로 켤게요. (${e && e.message})`); }
process.exit(0);
