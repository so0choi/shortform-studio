// electron-builder 가 만든 ShortformStudio.app 을 "숏폼 스튜디오.app" 이름으로 담은 설치용 .dmg 를 만든다.
// 앱 안쪽 이름(실행 파일·도우미)은 영어여야 한다 — 한글이면 Electron 이 켜지자마자 멈춘다(SIGTRAP).
// 바깥 폴더 이름은 한글이어도 괜찮아서, 수강생 눈에 보이는 이름만 여기서 한글로 바꾼다.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const arch = process.arch;
const SRC = path.join(ROOT, 'dist', `mac-${arch}`, 'ShortformStudio.app');
const NAME = '숏폼 스튜디오';
const STAGE = path.join(ROOT, 'dist', 'dmg-stage');
const OUT = path.join(ROOT, 'dist', `ShortformStudio-${pkg.version}-mac-${arch}.dmg`);

if (!fs.existsSync(SRC)) {
  console.error(`[오류] ${SRC} 가 없어요. 먼저 electron-builder --mac dir 을 돌려 주세요.`);
  process.exit(1);
}
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });
execFileSync('ditto', [SRC, path.join(STAGE, `${NAME}.app`)], { stdio: 'inherit' });
fs.symlinkSync('/Applications', path.join(STAGE, 'Applications'));
fs.rmSync(OUT, { force: true });
execFileSync('hdiutil', ['create', '-volname', NAME, '-srcfolder', STAGE, '-format', 'ULFO', '-fs', 'APFS', '-ov', OUT], { stdio: 'inherit' });
fs.rmSync(STAGE, { recursive: true, force: true });
console.log(`\n만들었어요: ${OUT}`);
