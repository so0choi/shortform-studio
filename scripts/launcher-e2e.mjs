#!/usr/bin/env node
// 실행 파일 끝-끝 시험 (강사용, 배포판에는 안 들어감). 실제 실행 파일(.bat / .command)로
//   ① 처음 설치하고 켜기 → ② 새 버전이 나온 것처럼 만들기 → ③ 프로그램 화면의 [업데이트] 버튼과 같은 요청 보내기
//   → ④ 실행 파일이 새 버전으로 바꿔 다시 켜는지 확인한다.
// ① 뒤에는 캡컷 내보내기도 시험한다 (가짜 캡컷 폴더로. 자세한 것은 capcut-e2e.mjs).
// GitHub Actions 의 윈도우 컴퓨터에서 돌리려고 만들었다(.github/workflows/windows.yml). 맥에서도 돈다.
//
//   node scripts/launcher-e2e.mjs [--work <임시폴더>] [--port 3000] [--hide-node]
//     --hide-node  컴퓨터에 깔린 Node 를 PATH 에서 숨겨, 실행 파일이 전용 Node(.runtime/node)를 받는지도 본다
//     --port       맥에서만 바꿀 수 있다(윈도우 실행 파일은 3000 고정)
// 실제 GitHub 에는 아무것도 올리지 않는다. 새 버전은 이 스크립트가 띄운 작은 서버로 내준다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractZip } from '../app/scripts/ziplib.mjs';
import { prepareCapcut, checkCapcut } from './capcut-e2e.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(`--${n}`);
const PORT = IS_WIN ? 3000 : Number(opt('port', '3000'));
const WORK = path.resolve(opt('work', fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-e2e-'))));
const INSTALL_TIMEOUT = 30 * 60 * 1000;
const UPDATE_TIMEOUT = 20 * 60 * 1000;

const t0 = Date.now();
const say = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const check = (ok, what) => { say(`${ok ? '통과' : '실패'}: ${what}`); if (!ok) problems.push(what); return ok; };

// ── 1. 릴리스 만들기 (OLD 전체 배포판 = 설치본, NEW 프로그램 zip = 업데이트) ──
// release.mjs 는 app/VERSION 과 같은 번호를 거부하므로, 시험 번호는 지금 버전 다음 번호로 정한다.
// (예전에 v3·v4 로 박아 두었더니 v3 을 실제로 올린 뒤부터 이 시험이 시작하자마자 실패했다.)
// 지금 버전이 예전 날짜 버전(20261202)이면 번호가 아니므로 3 → 4 로 시험한다.
const CURRENT = fs.readFileSync(path.join(REPO, 'app', 'VERSION'), 'utf8').trim();
const OLD = /^[1-9]\d{0,3}$/.test(CURRENT) ? String(Number(CURRENT) + 1) : '3';
const NEW = String(Number(OLD) + 1);
function release(version) {
  const r = spawnSync(process.execPath, ['scripts/release.mjs', '--version', String(version), '--notes', `시험용 v${version}`, '--no-desktop'], { cwd: REPO, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`release v${version} 실패\n${r.stdout}\n${r.stderr}`);
}
const serveOld = path.join(WORK, `serve${OLD}`);
const serveNew = path.join(WORK, `serve${NEW}`);
const served = path.join(WORK, 'serve');
for (const d of [serveOld, serveNew, served]) fs.mkdirSync(d, { recursive: true });
const dist = path.join(REPO, 'dist');
say(`지금 버전 ${CURRENT} → 시험은 v${OLD} 설치본에서 v${NEW} 로 업데이트`);
say(`릴리스 v${NEW} 를 만들어요 (업데이트용)`);
release(NEW);
for (const f of [`program-v${NEW}.zip`, 'latest.json']) fs.copyFileSync(path.join(dist, f), path.join(serveNew, f));
say(`릴리스 v${OLD} 를 만들어요 (설치본)`);
release(OLD);
for (const f of [`program-v${OLD}.zip`, 'latest.json']) fs.copyFileSync(path.join(dist, f), path.join(serveOld, f));
for (const f of fs.readdirSync(serveOld)) fs.copyFileSync(path.join(serveOld, f), path.join(served, f));

// 수강생처럼: 한글·빈칸이 든 폴더에 전체 배포판을 푼다
const installParent = path.join(WORK, '홍아린 AI 시험 폴더');
extractZip(path.join(dist, `숏폼스튜디오_v${OLD}.zip`), installParent);
const ROOT = path.join(installParent, '숏폼스튜디오');
check(fs.readFileSync(path.join(ROOT, 'app', 'VERSION'), 'utf8').trim() === OLD, `설치본 버전이 ${OLD}`);
say(`설치 폴더: ${ROOT}`);

// ── 2. 업데이트 서버 ──
const server = http.createServer((q, s) => {
  const f = path.join(served, path.basename(decodeURIComponent(q.url.split('?')[0])));
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200); s.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const UPDATE_URL = `http://127.0.0.1:${server.address().port}/latest.json`;

// ── 3. 실행 파일로 켜기 ──
const STUDIO = path.join(WORK, 'studio');
const CAPCUT = path.join(WORK, '가짜 캡컷', 'User Data');
prepareCapcut(CAPCUT); // 프로그램이 켜지기 전에 폴더가 있어야 한다
const env = { ...process.env, SHORTS_UPDATE_URL: UPDATE_URL, SHORTS_STUDIO_DIR: STUDIO, SHORTS_CAPCUT_DIR: CAPCUT, SHORTS_NO_BROWSER: '1', SHORTS_PORT: String(PORT) };
// Claude Code 설치는 시험하지 않는다(외부 설치 스크립트). 가짜 claude 를 PATH 앞에 둔다.
const fakeBin = path.join(WORK, 'fakebin');
fs.mkdirSync(fakeBin, { recursive: true });
if (IS_WIN) fs.writeFileSync(path.join(fakeBin, 'claude.cmd'), '@echo 2.0.0 (fake)\r\n');
else { fs.writeFileSync(path.join(fakeBin, 'claude'), '#!/bin/sh\necho "2.0.0 (fake)"\n'); fs.chmodSync(path.join(fakeBin, 'claude'), 0o755); }
const pathKey = Object.keys(env).find((k) => /^path$/i.test(k)) || 'PATH';
let parts = String(env[pathKey] || '').split(path.delimiter).filter(Boolean);
if (flag('hide-node')) {
  const before = parts.length;
  parts = parts.filter((d) => !fs.existsSync(path.join(d, IS_WIN ? 'node.exe' : 'node')));
  say(`컴퓨터의 Node 를 PATH 에서 숨겼어요 (${before - parts.length}곳)`);
}
for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
env[pathKey] = [fakeBin, ...parts].join(path.delimiter);

const LOG = path.join(WORK, 'launcher.log');
const out = fs.openSync(LOG, 'w');
let launcher;
if (IS_WIN) {
  const bat = path.join(ROOT, '실행하기 (윈도우).bat');
  // 안내 문서(CLAUDE.md 1-W)와 같은 따옴표 두 겹: 파일 이름의 괄호 때문에 필요하다
  launcher = spawn('cmd.exe', ['/d', '/c', `""${bat}""`], { cwd: ROOT, env, stdio: ['ignore', out, out], windowsVerbatimArguments: true, windowsHide: true });
} else {
  launcher = spawn('bash', [path.join(ROOT, '실행하기 (맥).command')], { cwd: ROOT, env, stdio: ['ignore', out, out], detached: true });
}
let launcherExit = null;
launcher.on('exit', (code) => { launcherExit = code; });
say(`실행 파일을 켰어요 (pid ${launcher.pid})`);

function stopAll() {
  try { server.close(); } catch {}
  if (launcherExit !== null) return;
  if (IS_WIN) spawnSync('taskkill', ['/T', '/F', '/PID', String(launcher.pid)], { stdio: 'ignore' });
  else { try { process.kill(-launcher.pid, 'SIGTERM'); } catch {} }
  // 실행 파일이 띄운 서버가 남았으면 이 포트만 끈다
  if (!IS_WIN) {
    const r = spawnSync('lsof', ['-tiTCP:' + PORT, '-sTCP:LISTEN'], { encoding: 'utf8' });
    for (const pid of r.stdout.split('\n').filter(Boolean)) { try { process.kill(Number(pid), 'SIGTERM'); } catch {} }
  }
}

async function api(method = 'GET', query = '') {
  try {
    const res = await fetch(`http://localhost:${PORT}/api/update${query}`, {
      method, cache: 'no-store', signal: AbortSignal.timeout(15000),
      headers: method === 'POST' ? { Origin: `http://localhost:${PORT}` } : {},
    });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
async function waitFor(what, timeout, test) {
  const start = Date.now();
  let last = 0;
  while (Date.now() - start < timeout) {
    const v = await test();
    if (v) return v;
    if (launcherExit !== null) { say(`실행 파일이 끝나 버렸어요 (exit ${launcherExit})`); return null; }
    if (Date.now() - last > 60000) { last = Date.now(); say(`기다리는 중: ${what} — ${tailLog(1)}`); }
    await sleep(3000);
  }
  say(`시간 초과: ${what}`);
  return null;
}
function tailLog(n) {
  try { return fs.readFileSync(LOG, 'utf8').trim().split(/\r?\n/).slice(-n).join(' / '); } catch { return ''; }
}

let exitCode = 1;
try {
  // ① 처음 설치하고 켜지는지
  const first = await waitFor('처음 설치하고 켜지기', INSTALL_TIMEOUT, () => api());
  if (!check(Boolean(first), '처음 설치 후 프로그램이 켜짐')) throw new Error('stop');
  check(first.current === `v${OLD}`, `켜진 버전이 v${OLD} (지금: ${first.current})`);
  check(first.canRestart === true, '실행 파일이 [업데이트] 버튼을 지원한다고 알림 (SHORTS_LAUNCHER=2)');
  if (flag('hide-node')) check(fs.existsSync(path.join(ROOT, '.runtime', 'node', IS_WIN ? 'node.exe' : 'bin/node')), '전용 Node(.runtime/node)를 받아서 씀');
  check(fs.existsSync(path.join(ROOT, 'app', '.installed')), '설치 완료 표시(app/.installed)');

  // ①-2 캡컷으로 보내기 (설치본에 든 ffmpeg 로 시험 영상을 만든다)
  await checkCapcut({ port: PORT, studio: STUDIO, capcutDir: CAPCUT, ffmpeg: path.join(ROOT, 'app', 'node_modules', 'ffmpeg-static', IS_WIN ? 'ffmpeg.exe' : 'ffmpeg'), check, say });

  // ② 새 버전이 나온 것처럼
  for (const f of fs.readdirSync(serveNew)) fs.copyFileSync(path.join(serveNew, f), path.join(served, f));
  const seen = await api('GET', '?fresh=1');
  check(seen?.available === true && seen?.latest === `v${NEW}`, `화면이 새 버전 v${NEW} 를 알아챔 (${JSON.stringify(seen)})`);

  // ③ [업데이트] 버튼
  const pressed = await api('POST');
  if (!check(pressed?.ok === true, `[업데이트] 요청이 받아들여짐 (${JSON.stringify(pressed)})`)) throw new Error('stop');

  // ④ 새 버전으로 다시 켜지는지
  await sleep(3000);
  const after = await waitFor('새 버전으로 다시 켜지기', UPDATE_TIMEOUT, async () => { const v = await api(); return v && v.current === `v${NEW}` ? v : null; });
  check(Boolean(after), `업데이트 후 v${NEW} 로 다시 켜짐`);
  if (after) {
    check(after.lastResult?.ok === true, '업데이트 결과 기록이 성공');
    check(after.available === false, '더 받을 새 버전 없음');
  }
  check(fs.readFileSync(path.join(ROOT, 'app', 'VERSION'), 'utf8').trim() === NEW, `app/VERSION 이 ${NEW}`);
  for (const n of ['app.new', 'app.prev', '.update.lock', '.update-requested']) check(!fs.existsSync(path.join(ROOT, n)), `남은 임시 파일 없음: ${n}`);
  const updLog = fs.existsSync(path.join(ROOT, '업데이트기록.txt')) ? fs.readFileSync(path.join(ROOT, '업데이트기록.txt'), 'utf8') : '';
  check(updLog.includes(`업데이트 완료! 버전 ${NEW}`), '업데이트기록.txt 에 완료 기록');
  exitCode = problems.length ? 1 : 0;
} catch (e) {
  if (e.message !== 'stop') { console.error(e); problems.push(e.message); }
} finally {
  stopAll();
  console.log('\n──────── 실행 창 기록 (마지막 80줄) ────────');
  console.log(tailLog(80).split(' / ').join('\n'));
  const upd = path.join(ROOT, '업데이트기록.txt');
  if (fs.existsSync(upd)) { console.log('\n──────── 업데이트기록.txt ────────'); console.log(fs.readFileSync(upd, 'utf8')); }
  // 이 시험이 만든 릴리스 파일은 지운다 (dist 의 다른 파일은 그대로)
  for (const v of [3, 4]) for (const f of [`program-v${v}.zip`, `숏폼스튜디오_v${v}.zip`]) { try { fs.rmSync(path.join(dist, f)); } catch {} }
  try { fs.rmSync(path.join(dist, 'latest.json')); } catch {}
  console.log(problems.length ? `\n실패 ${problems.length}개:\n - ${problems.join('\n - ')}` : '\n모두 통과했어요.');
  console.log(`작업 폴더: ${WORK}`);
  process.exit(exitCode);
}
