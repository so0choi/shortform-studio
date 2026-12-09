// app/ 을 desktop/build/app 으로 복사해서 부품 설치 → 빌드 → 개발용 부품 정리까지 한다.
// 이렇게 만든 폴더가 그대로 앱 안(Contents/Resources/app)에 들어간다. app/ 원본은 건드리지 않는다.
//
//   node scripts/prepare-app.mjs                         → build/app (dmg 용, 예시 자료 포함)
//   node scripts/prepare-app.mjs --out <폴더> --version 8 --no-demo --zip <파일>
//        → <폴더>/app 에 조립하고 VERSION 을 8 로 적은 뒤, 자동 업데이트가 받는 zip(맨 위 폴더 app/)을 만든다 (scripts/release.mjs 가 부른다)
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', '..', 'app');
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const OUT = opt('out') ? path.resolve(opt('out'), 'app') : path.resolve(HERE, '..', 'build', 'app');
const VERSION = opt('version');
const NO_DEMO = argv.includes('--no-demo');
const ZIP = opt('zip') && path.resolve(opt('zip'));
const SKIP = new Set(['node_modules', '.next', '.next.nosync', '.installed', 'tests', '.git', '.DS_Store']);
const TOP_SKIP = new Set(NO_DEMO ? ['demo'] : []);

const run = (cmd, args) => {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: OUT, stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
};

console.log(`복사: ${SRC} → ${OUT}`);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.cpSync(SRC, OUT, {
  recursive: true,
  filter: (src) => !SKIP.has(path.basename(src)) && !(path.dirname(src) === SRC && TOP_SKIP.has(path.basename(src))),
});
if (VERSION) fs.writeFileSync(path.join(OUT, 'VERSION'), `${VERSION}\n`);

run('npm', ['ci', '--no-audit', '--no-fund']);
if (!fs.existsSync(path.join(OUT, 'node_modules', 'ffmpeg-static', 'ffmpeg'))) run('node', ['node_modules/ffmpeg-static/install.js']);
run('npm', ['run', 'build']);
run('npm', ['prune', '--omit=dev', '--no-audit', '--no-fund']);
fs.rmSync(path.join(OUT, '.next.nosync', 'cache'), { recursive: true, force: true });
// ffprobe-static 은 모든 운영체제용 파일(약 350MB)을 다 담고 있다. 이 앱이 돌 운영체제·칩 것만 남긴다.
const probeBin = path.join(OUT, 'node_modules', 'ffprobe-static', 'bin');
for (const osName of fs.readdirSync(probeBin)) {
  const osDir = path.join(probeBin, osName);
  if (!fs.statSync(osDir).isDirectory()) continue;
  if (osName !== process.platform) { fs.rmSync(osDir, { recursive: true, force: true }); continue; }
  for (const arch of fs.readdirSync(osDir)) if (arch !== process.arch) fs.rmSync(path.join(osDir, arch), { recursive: true, force: true });
}

for (const need of ['node_modules/next/dist/bin/next', 'node_modules/ffmpeg-static/ffmpeg', '.next.nosync/BUILD_ID', 'VERSION']) {
  if (!fs.existsSync(path.join(OUT, need))) {
    console.error(`[오류] ${need} 가 없어요`);
    process.exit(1);
  }
}
// 예시 자료(⚡ 빠른 시연)는 공개 저장소에 없어서 app/demo 에 따로 넣어 둬야 앱에 들어간다
const kinds = ['drama', 'review', 'ad'].filter((k) => fs.existsSync(path.join(OUT, 'demo', k, 'pack.json')));
if (NO_DEMO) console.log('\n예시 자료: 넣지 않음 (--no-demo)');
else if (kinds.length) console.log(`\n예시 자료: ${kinds.join(', ')}`);
else console.warn('\n[안내] app/demo 에 예시 자료가 없어요. 이대로 만들면 ⚡ 빠른 시연이 비어 있어요.');
if (ZIP) {
  fs.rmSync(ZIP, { force: true });
  execFileSync('ditto', ['-c', '-k', '--keepParent', OUT, ZIP], { stdio: 'inherit' });
  console.log(`\n업데이트용 zip: ${ZIP} (${(fs.statSync(ZIP).size / 1024 / 1024).toFixed(1)}MB)`);
}
console.log('\n준비 끝:', OUT);
