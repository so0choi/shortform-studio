// 숏폼 스튜디오 데스크톱 앱 (Electron)
// app/ 의 Next.js 프로그램을 앱 안에 넣어 두고, 앱이 켜질 때 보이지 않게 서버를 띄운 뒤 그 화면을 창에 보여 준다.
// 수강생은 까만 창·브라우저·주소(localhost)를 볼 일이 없다.
//
// 업데이트(updater.js): 앱 안의 프로그램은 읽기 전용이라, 처음 켤 때 한 번 userData/program/<버전>/app 으로 복사해서 거기서 켠다.
// 새 버전은 GitHub 의 latest.json → desktop["darwin-arm64"] zip 을 받아 풀고 바꾼다. 프로그램 화면의 [지금 업데이트] 버튼을 그대로 쓴다.
const { app, BrowserWindow, shell, dialog } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const http = require('http');
const updater = require('./updater');

const HOME = os.homedir();
// 자동 시험(scripts/app-e2e.mjs)용: 실제 앱 자료와 섞이지 않게 폴더를 바꾼다
if (process.env.SHORTS_DESKTOP_USER_DATA) app.setPath('userData', process.env.SHORTS_DESKTOP_USER_DATA);
const SHELL_VERSION = Number(require('./package.json').shellVersion || 1);
const BUNDLED_APP = app.isPackaged ? path.join(process.resourcesPath, 'app') : path.join(__dirname, 'build', 'app');
const LOG_DIR = process.env.SHORTS_DESKTOP_LOG_DIR || app.getPath('logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');
// 미리 받기 간격 (자동 시험은 SHORTS_DESKTOP_PREFETCH_MS 로 줄인다)
const PREFETCH_EVERY_MS = Number(process.env.SHORTS_DESKTOP_PREFETCH_MS) || 30 * 60 * 1000;
const PREFETCH_FIRST_MS = Math.min(20000, PREFETCH_EVERY_MS);

let win = null;
let server = null;
let port = 0;
let proxyPort = 0;
let appDir = BUNDLED_APP;
let quitting = false;
let restarts = 0;
let store = null;

process.on('uncaughtException', (e) => log(`uncaught: ${e && e.stack ? e.stack : e}`));
process.on('unhandledRejection', (e) => log(`unhandled: ${e && e.stack ? e.stack : e}`));
log(`app launch ${app.getVersion()} shell=${SHELL_VERSION} packaged=${app.isPackaged} exec=${process.execPath}`);

if (!app.requestSingleInstanceLock()) {
  log('another copy is already running; quitting');
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(start);
}

function log(line) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`);
  } catch {}
}

function status(text) {
  if (win && !win.isDestroyed()) win.loadFile(path.join(__dirname, 'loading.html'), { hash: encodeURIComponent(text) }).catch(() => {});
}

// 비어 있는 포트 번호 하나 (3000번을 다른 프로그램이 쓰고 있어도 상관없게)
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

// 새 버전 안내 주소 (시험할 때는 SHORTS_DESKTOP_UPDATE_URL 로 바꾼다)
function latestUrl() {
  if (process.env.SHORTS_DESKTOP_UPDATE_URL) return process.env.SHORTS_DESKTOP_UPDATE_URL;
  try {
    const repo = JSON.parse(fs.readFileSync(path.join(BUNDLED_APP, 'release.json'), 'utf8')).repo;
    return repo ? `https://github.com/${repo}/releases/latest/download/latest.json` : '';
  } catch {
    return '';
  }
}

const currentVersion = () => (store && store.current()) || store?.bundledVersion() || '';

// 프로그램(selfUpdate.ts)이 보는 latest.json 을 대신 내 준다: 이 앱이 받을 수 있는 것만 "새 버전"으로 알려 준다.
function startProxy() {
  return new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => {
      let body = { version: currentVersion() };
      const url = latestUrl();
      if (url && req.url && req.url.startsWith('/latest.json')) {
        try {
          const latest = await updater.fetchJson(url);
          body = updater.programLatest(latest, updater.pickUpdate(latest, { current: currentVersion(), shellVersion: SHELL_VERSION }), currentVersion());
        } catch (e) {
          res.writeHead(502).end();
          return;
        }
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
  });
}

// 프로그램이 다른 도구를 부를 때 쓸 'node' 명령. 이 앱 안의 Electron 을 node 로 돌린다.
function nodeShimDir() {
  const dir = path.join(app.getPath('userData'), 'bin');
  const file = path.join(dir, 'node');
  const body = `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "$@"\n`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== body) fs.writeFileSync(file, body, { mode: 0o755 });
  } catch (e) {
    log(`node shim: ${e.message}`);
  }
  return dir;
}

function serverEnv() {
  const env = { ...process.env };
  const extra = [nodeShimDir(), path.join(HOME, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  env.PATH = [...extra, env.PATH || ''].filter(Boolean).join(path.delimiter);
  env.ELECTRON_RUN_AS_NODE = '1';
  env.NODE_ENV = 'production';
  env.NEXT_TELEMETRY_DISABLED = '1';
  env.PORT = String(port);
  env.SHORTS_DESKTOP = '1';
  delete env.SHORTS_NO_UPDATE;
  if (appDir !== BUNDLED_APP && proxyPort) {
    // [지금 업데이트] 버튼을 쓸 수 있게: 버튼을 누르면 서버가 표시 파일을 남기고 꺼진다 → 아래 onServerExit 가 받는다
    env.SHORTS_LAUNCHER = '2';
    env.SHORTS_UPDATE_URL = `http://127.0.0.1:${proxyPort}/latest.json`;
  } else {
    // 읽기 전용(앱 안)에서 켠 경우는 업데이트를 하지 않는다
    env.SHORTS_NO_UPDATE = '1';
  }
  return env;
}

const updateFlag = () => path.join(path.dirname(appDir), '.update-requested');

function startServer() {
  const next = path.join(appDir, 'node_modules', 'next', 'dist', 'bin', 'next');
  if (!fs.existsSync(next)) {
    status('!프로그램 파일이 빠져 있어요. 앱을 다시 설치해 주세요.');
    log(`missing ${next}`);
    return;
  }
  try { fs.rmSync(updateFlag(), { force: true }); } catch {}
  log(`start server on ${port} (${appDir})`);
  server = spawn(process.execPath, [next, 'start', '-p', String(port)], { cwd: appDir, env: serverEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (d) => log(String(d).trimEnd());
  server.stdout.on('data', out);
  server.stderr.on('data', out);
  server.on('exit', (code, signal) => onServerExit(code, signal));
}

async function onServerExit(code, signal) {
  log(`server exit code=${code} signal=${signal}`);
  server = null;
  if (quitting) return;
  if (fs.existsSync(updateFlag())) {
    // [지금 업데이트] 버튼: 화면은 프로그램의 "새 버전으로 바꾸고 있어요" 그대로 두고(다시 켜지면 저절로 새로고침), 뒤에서 바꾼다
    try { fs.rmSync(updateFlag(), { force: true }); } catch {}
    log('update requested');
    const result = await updater.applyUpdate({ store, latestUrl: latestUrl(), shellVersion: SHELL_VERSION, log });
    log(`update result ${JSON.stringify(result)}`);
    if (result.ok) appDir = store.appDir(result.version);
    startServer();
    waitAndShow({ reload: false });
    return;
  }
  if (restarts++ < 3) {
    status('프로그램이 잠깐 멈춰서 다시 켜고 있어요...');
    setTimeout(() => { startServer(); waitAndShow(); }, 1500);
  } else {
    status('!프로그램을 켜지 못했어요. 앱을 껐다가 다시 켜 주세요.\n계속 안 되면 강사에게 문의해 주세요.');
  }
}

function ping() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 3000 }, (res) => {
      res.resume();
      resolve(res.statusCode && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// 서버가 응답하면 창에 띄운다. reload=false 면 이미 떠 있는 프로그램 화면이 스스로 새로고침하게 둔다.
async function waitAndShow({ reload = true } = {}) {
  const started = Date.now();
  while (Date.now() - started < 120000) {
    if (quitting || !server) return;
    if (await ping()) {
      restarts = 0;
      const onLoading = win && !win.isDestroyed() && win.webContents.getURL().startsWith('file:');
      if (win && !win.isDestroyed() && (reload || onLoading)) win.loadURL(`http://localhost:${port}/`);
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  status('!프로그램이 너무 오래 걸려요. 앱을 껐다가 다시 켜 주세요.');
}

// Claude Code 가 없으면 뒤에서 조용히 설치해 둔다 (로그인은 프로그램 화면의 버튼으로 한다)
function hasClaude() {
  return [path.join(HOME, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', path.join(HOME, 'Library/Application Support/Claude/claude-code')].some((p) => fs.existsSync(p));
}
function ensureClaude() {
  if (process.platform !== 'darwin' || hasClaude() || process.env.SHORTS_SKIP_CLAUDE_INSTALL === '1') return;
  log('installing Claude Code');
  const child = spawn('/bin/bash', ['-c', 'curl -fsSL https://claude.ai/install.sh | bash'], { env: { ...process.env, PATH: `${path.join(HOME, '.local/bin')}:/usr/bin:/bin:/usr/sbin:/sbin` }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => log(`[claude-install] ${String(d).trimEnd()}`));
  child.stderr.on('data', (d) => log(`[claude-install] ${String(d).trimEnd()}`));
  child.on('exit', (c) => log(`Claude Code install exit ${c}`));
}

function isLocal(url) {
  try {
    const u = new URL(url);
    return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && Number(u.port) === port;
  } catch {
    return false;
  }
}

// 프로그램 안의 새 창(편집 화면·파일 보기)은 앱 창으로, 바깥 사이트(로그인 등)는 평소 쓰는 브라우저로 연다
function openHandler({ url }) {
  if (isLocal(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1300, height: 860, backgroundColor: '#fafafa' } };
  if (/^https?:/i.test(url)) shell.openExternal(url);
  return { action: 'deny' };
}

app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(openHandler);
  contents.on('will-navigate', (event, url) => {
    if (url.startsWith('file:') || isLocal(url)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
});

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: '숏폼 스튜디오',
    backgroundColor: '#fafafa',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.on('closed', () => { win = null; });
  status('프로그램을 켜고 있어요. 잠시만 기다려 주세요.');
}

// 켤 프로그램 폴더 정하기: 받아 둔 새 버전 → 없으면 앱 안의 것을 복사해서
async function prepareProgram() {
  store = new updater.ProgramStore({ dir: path.join(app.getPath('userData'), 'program'), bundledApp: BUNDLED_APP, log });
  try {
    const pick = store.choose();
    if (pick.needsCopy) {
      status('처음 한 번 프로그램을 준비하고 있어요. 1분쯤 걸려요.');
      await store.installBundled();
    } else {
      store.setCurrent(pick.version);
    }
    appDir = store.appDir(pick.version);
    // 켜 둔 동안 미리 받아 둔 새 버전이 있으면 서버를 켜기 전에 바꾼다 (실행 파일과 같은 규칙: 켤 때 자동 업데이트).
    // 바꾸면 프로그램 화면이 "새 버전으로 바뀌었어요" 를 띄운다.
    if (updater.pendingDownload(store)) {
      status('새 버전으로 바꾸고 있어요. 잠시만 기다려 주세요.');
      const r = await updater.applyDownloaded({ store, log });
      if (r && r.ok) appDir = store.appDir(r.version);
    }
    store.prune(store.current() || pick.version).catch(() => {});
  } catch (e) {
    log(`prepare program failed, using bundled: ${e.stack || e}`);
    appDir = BUNDLED_APP;
  }
}

async function start() {
  createWindow();
  ensureClaude();
  try {
    port = await freePort();
    proxyPort = await startProxy();
  } catch (e) {
    dialog.showErrorBox('숏폼 스튜디오', `프로그램을 켜지 못했어요.\n${e.message}`);
    app.quit();
    return;
  }
  await prepareProgram();
  startServer();
  await waitAndShow();
  // 새 버전이 있으면 미리 받아 둔다 (버튼을 누르면 바로 바뀌게)
  const pre = () => { if (appDir !== BUNDLED_APP && latestUrl()) updater.prefetch({ store, latestUrl: latestUrl(), shellVersion: SHELL_VERSION, log }); };
  setTimeout(pre, PREFETCH_FIRST_MS);
  setInterval(pre, PREFETCH_EVERY_MS).unref();
}

function stopServer() {
  quitting = true;
  if (server) {
    try { server.kill('SIGTERM'); } catch {}
  }
}

// 창을 닫으면 프로그램도 끈다 (맥에서도 Dock 에 남겨 두지 않는다 — 헷갈리지 않게)
app.on('window-all-closed', () => app.quit());
app.on('before-quit', stopServer);
process.on('exit', stopServer);
