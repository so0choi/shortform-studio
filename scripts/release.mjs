#!/usr/bin/env node
// 강사용 릴리스 스크립트 (프로그램 zip 에는 들어가지 않는다). Node 내장 모듈만 쓴다.
//
//   node scripts/release.mjs                     → 만들기만(드라이 런). dist/ 에 세 가지가 생긴다
//   node scripts/release.mjs --version 3         → 버전 번호를 직접 지정 (v3 라고 써도 됨. 기본: 지금 번호 + 1)
//   node scripts/release.mjs --notes "바뀐 점"    → latest.json 에 적을 설명
//   node scripts/release.mjs --min-updater 2 --message "새 압축 파일을 다시 받아 주세요"
//   node scripts/release.mjs --publish           → 만든 뒤 GitHub Releases 에 올린다 (gh 필요)
//   node scripts/release.mjs --no-desktop        → 맥 앱(데스크톱)용 업데이트 zip 을 만들지 않는다
//
// 만들어지는 것 (ROOT/dist/):
//   program-v<번호>.zip     자동 업데이트가 받는 프로그램 (app/ 내용 + root/ 아래 안내 문서)
//   latest.json             "최신 버전은 이것" 안내 파일
//   숏폼스튜디오_v<번호>.zip  수강생에게 직접 나눠 주는 전체 배포판 (실행기 + 안내 + app + 예시 자료 demo)
//   desktop-v<번호>-darwin-arm64.zip  맥 앱(desktop/)이 자동 업데이트로 받는 미리 조립한 프로그램 (Apple 실리콘 맥에서 만들 때만)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeZip, verifyZip } from '../app/scripts/ziplib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const DIST = path.join(ROOT, 'dist');
const LAUNCHERS = ['실행하기 (맥).command', '실행하기 (윈도우).bat'];
const ROOT_DOCS = ['CLAUDE.md', '시작하기_먼저_읽어_주세요.html'];

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const die = (m) => { console.error(`\n[오류] ${m}`); process.exit(1); };

// ── 버전 ──
const versionFile = path.join(APP, 'VERSION');
const current = fs.existsSync(versionFile) ? fs.readFileSync(versionFile, 'utf8').trim() : '';
// 버전은 1, 2, 3 … 같은 번호다. 파일·태그 이름에는 앞에 v 를 붙인다 (program-v3.zip, 숏폼스튜디오_v3.zip, 태그 v3).
// app/VERSION 에는 번호만 적는다 (예: 3). 업데이터는 "같은지"만 비교하므로 예전 날짜 버전(20261202)에서 번호로 바뀌어도 업데이트된다.
const isNumber = (v) => /^[1-9]\d{0,3}$/.test(v); // 1 ~ 9999
const label = (v) => (isNumber(v) ? `v${v}` : v);
function nextVersion() {
  if (isNumber(current)) return String(Number(current) + 1);
  die(`지금 버전(${current || '없음'})이 번호가 아니라서 다음 번호를 정할 수 없어요. --version 3 처럼 직접 정해 주세요.`);
}
const asked = opt('version');
const version = asked !== undefined ? String(asked).replace(/^v/i, '') : nextVersion();
if (!isNumber(version)) die(`버전은 3 이나 v3 처럼 번호로 적어 주세요: ${asked}`);
if (version === current) die(`${label(version)} 은 지금 버전과 같아요. 더 큰 번호를 주세요.`);
const tag = `v${version}`;
// app/VERSION 파일은 --publish 로 실제로 올린 뒤에만 바꾼다. 만들기만 할 때(드라이 런)는 zip 안의 VERSION 만 새 버전으로 넣는다.
const versionData = Buffer.from(`${version}\n`);
console.log(`버전: ${tag} (이전 ${current ? label(current) : '없음'})`);

let repo = '';
try { repo = JSON.parse(fs.readFileSync(path.join(APP, 'release.json'), 'utf8')).repo; } catch {}

// ── 모을 파일 ──
const EXCLUDE_TOP = (n) => n === 'node_modules' || n.startsWith('.next') || n === '.node' || n === '.node-tmp' || n === '.installed' || n.startsWith('.env') || n.startsWith('.stuck') || n.startsWith('.chat_') || n.includes('.old-icloud');
const EXCLUDE_ANY = (n) => n === '.DS_Store' || n.endsWith('.tsbuildinfo') || n === 'node_modules';

function collect(dir, prefix, { withDemo }) {
  const out = [];
  const walk = (d, rel) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const name = ent.name;
      if (EXCLUDE_ANY(name)) continue;
      if (rel === '' && EXCLUDE_TOP(name)) continue;
      if (rel === '' && name === 'demo' && !withDemo) continue;
      const full = path.join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      if (ent.isDirectory()) walk(full, r);
      else if (ent.isFile()) out.push({ name: `${prefix}${r}`, file: full, mode: fs.statSync(full).mode & 0o777, ...(r === 'VERSION' ? { data: versionData } : {}) });
    }
  };
  walk(dir, '');
  return out;
}
const docEntry = (prefix, n) => ({ name: `${prefix}${n}`, file: path.join(ROOT, n), mode: n.endsWith('.command') ? 0o755 : 0o644 });
for (const n of [...LAUNCHERS, ...ROOT_DOCS]) if (!fs.existsSync(path.join(ROOT, n))) die(`${n} 이(가) 없어요`);

fs.mkdirSync(DIST, { recursive: true });
const programName = `program-${tag}.zip`;
const fullName = `숏폼스튜디오_${tag}.zip`;
const programZip = path.join(DIST, programName);
const fullZip = path.join(DIST, fullName);
const latestJson = path.join(DIST, 'latest.json');

// 1) 프로그램 zip
const programEntries = [...collect(APP, '', { withDemo: false }), ...ROOT_DOCS.map((n) => docEntry('root/', n))];
writeZip(programZip, programEntries);
// 2) latest.json
const buf = fs.readFileSync(programZip);
const latest = {
  version,
  file: programName,
  size: buf.length,
  sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  notes: opt('notes') || tag,
};
// 2-1) 맥 앱용 미리 조립한 프로그램 (desktop/scripts/prepare-app.mjs). 수강생 맥에서는 받아서 풀기만 한다.
const DESKTOP_KEY = `${process.platform}-${process.arch}`;
let desktopZip = '';
if (flag('no-desktop')) console.log('맥 앱용 업데이트 zip: 만들지 않음 (--no-desktop)');
else if (!fs.existsSync(path.join(ROOT, 'desktop', 'scripts', 'prepare-app.mjs'))) console.log('맥 앱용 업데이트 zip: desktop/ 폴더가 없어서 건너뛰어요');
else if (DESKTOP_KEY !== 'darwin-arm64') console.log(`맥 앱용 업데이트 zip: 이 컴퓨터(${DESKTOP_KEY})에서는 만들 수 없어요 — Apple 실리콘 맥에서 만들어 주세요`);
else {
  desktopZip = path.join(DIST, `desktop-${tag}-${DESKTOP_KEY}.zip`);
  const work = path.join(DIST, '.desktop-build');
  console.log('\n맥 앱용 프로그램을 조립하고 있어요 (2~4분)...');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'desktop', 'scripts', 'prepare-app.mjs'), '--out', work, '--version', version, '--no-demo', '--zip', desktopZip], { stdio: 'inherit' });
  fs.rmSync(work, { recursive: true, force: true });
  if (r.status !== 0 || !fs.existsSync(desktopZip)) die('맥 앱용 프로그램을 조립하지 못했어요. --no-desktop 으로 건너뛸 수 있어요');
  const dbuf = fs.readFileSync(desktopZip);
  const shellVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop', 'package.json'), 'utf8')).shellVersion || 1;
  latest.desktop = { [DESKTOP_KEY]: { file: path.basename(desktopZip), size: dbuf.length, sha256: crypto.createHash('sha256').update(dbuf).digest('hex'), minShell: Number(opt('min-shell') || shellVersion) } };
}
if (opt('min-updater')) { latest.minUpdater = Number(opt('min-updater')); latest.message = opt('message') || '이번 업데이트는 자동으로 받을 수 없어요. 새 압축 파일을 다시 받아 설치해 주세요.'; }
fs.writeFileSync(latestJson, JSON.stringify(latest, null, 2) + '\n');
// 3) 전체 배포판
const top = '숏폼스튜디오/';
writeZip(fullZip, [
  ...LAUNCHERS.map((n) => docEntry(top, n)),
  ...ROOT_DOCS.map((n) => docEntry(top, n)),
  ...collect(APP, `${top}app/`, { withDemo: true }),
]);

// ── 검증 ──
const problems = [];
for (const z of [programZip, fullZip]) {
  const entries = verifyZip(z); // 모든 CRC·크기
  for (const e of entries) {
    if (e.name !== e.name.normalize('NFC')) problems.push(`${path.basename(z)}: 이름이 NFC 가 아니에요 ${e.name}`);
    if (!e.utf8Flag) problems.push(`${path.basename(z)}: UTF-8 표시가 없어요 ${e.name}`);
  }
  console.log(`확인: ${path.basename(z)} — 파일 ${entries.length}개, 이름·CRC 이상 없음`);
  if (z === programZip) {
    for (const e of entries) if (/^(demo|node_modules|\.next)/.test(e.name) || /(^|\/)node_modules\//.test(e.name)) problems.push(`program zip 에 들어가면 안 되는 것: ${e.name}`);
  } else {
    for (const l of LAUNCHERS) {
      const e = entries.find((x) => x.name === top + l);
      if (!e) problems.push(`전체 배포판에 ${l} 이 없어요`);
      else if (l.endsWith('.command') && !(e.unixMode & 0o100)) problems.push('.command 실행 권한이 빠졌어요');
    }
  }
}
if (process.platform === 'darwin') {
  for (const z of [programZip, fullZip]) {
    const tmp = fs.mkdtempSync(path.join(DIST, '.verify-'));
    const r = spawnSync('ditto', ['-x', '-k', z, tmp], { encoding: 'utf8' });
    const count = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? count(path.join(d, e.name)) : 1), 0);
    if (r.status !== 0) problems.push(`ditto 로 풀기 실패: ${path.basename(z)} ${r.stderr}`);
    else console.log(`확인: ${path.basename(z)} — ditto 로 풀어 보니 파일 ${count(tmp)}개`);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
if (problems.length) die(`검증에서 문제가 나왔어요:\n - ${problems.join('\n - ')}`);

const mb = (p) => (fs.statSync(p).size / 1024 / 1024).toFixed(1);
console.log(`\n만들었어요 (dist/):\n  ${programName} (${mb(programZip)}MB)\n  latest.json\n  ${fullName} (${mb(fullZip)}MB)${desktopZip ? `\n  ${path.basename(desktopZip)} (${mb(desktopZip)}MB)` : ''}`);

// ── 올리기 ──
if (!flag('publish')) {
  console.log('\n드라이 런이에요 — 아무것도 올리지 않았어요. 올리려면 --publish 를 붙여 다시 실행하세요.');
  process.exit(0);
}
if (!repo) die('app/release.json 에 repo 가 없어요');
console.log(`\nGitHub(${repo})에 ${tag} 릴리스를 올립니다...`);
const r = spawnSync('gh', ['release', 'create', tag, programZip, latestJson, ...(desktopZip ? [desktopZip] : []), '--repo', repo, '--title', tag, '--notes', latest.notes], { stdio: 'inherit' });
if (r.status !== 0) die('gh release create 가 실패했어요');
fs.writeFileSync(versionFile, `${version}\n`);
console.log(`app/VERSION 을 ${version} (${tag}) 으로 바꿨어요. 이 변경을 커밋해 두세요.`);
console.log('올렸어요. 전체 배포판(숏폼스튜디오_*.zip)은 구글 드라이브로 직접 나눠 주세요.');
