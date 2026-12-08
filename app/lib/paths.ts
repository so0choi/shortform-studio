// 폴더 위치와 공용 타입
import path from 'path';
import fs from 'fs/promises';
import { HOME, IS_WIN, mediaHome } from './platform';

export { HOME };

// 사용자의 기존 작업 폴더 (소재를 읽는 곳)
export const WORK_PATH = `${HOME}/Desktop/달려라홍반장`;

// 앱이 직접 쓰는 폴더. 데스크탑은 iCloud 가 파일을 비워 버려서(읽는 순간 멈춤)
// 새로 만드는 파일은 iCloud 가 건드리지 않는 ~/Movies 아래에 둔다.
export const STUDIO_PATH = mediaHome();
export const UPLOAD_DIR = path.join(STUDIO_PATH, '받은파일');
export const OUT_DIR = path.join(STUDIO_PATH, '완성본');
export const TMP_DIR = path.join(STUDIO_PATH, '작업');
export const THUMB_DIR = path.join(TMP_DIR, 'thumbs');
export const META_DIR = path.join(TMP_DIR, 'meta');
export const PLAN_DIR = path.join(STUDIO_PATH, '기획');

// 자막 글꼴은 iCloud 밖에 둔다 (데스크탑의 글꼴은 iCloud 가 비우면 렌더가 멈춘다)
export const FONTS_DIR = path.join(STUDIO_PATH, '글꼴');
// 글꼴을 가져오는 곳: 프로그램 폴더에 같이 온 글꼴 → 이 컴퓨터에 설치된 글꼴
const FONT_SOURCES = [
  path.join(process.cwd(), 'fonts'),
  ...(IS_WIN ? [path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'Microsoft', 'Windows', 'Fonts'), path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts')] : [path.join(HOME, 'Library/Fonts'), '/Library/Fonts']),
];
// 자막에 고를 수 있는 글꼴. name 은 글꼴 파일 안에 적힌 이름(자막 파일이 이 이름으로 글꼴을 찾는다)
export const SUB_FONTS = [
  { key: 'gothic', label: '고딕체', name: 'Pretendard ExtraBold', file: 'Pretendard-ExtraBold.otf', hint: '깔끔한 기본 글꼴', words: /고딕|기본\s*(글꼴|폰트|체)|프리텐다드|pretendard/i },
  { key: 'round', label: '둥근 제목체', name: 'Gmarket Sans Bold', file: 'GmarketSansBold.otf', hint: '또렷하고 힘 있는 제목 느낌', words: /둥근|제목체|지마켓|g마켓|gmarket/i },
  { key: 'point', label: '굵은 포인트체', name: 'Jalnan', file: 'Jalnan.ttf', hint: '예능 자막처럼 통통하고 굵게', words: /포인트체|잘난체|예능|통통/i },
  { key: 'myungjo', label: '명조체', name: 'NanumMyeongjoOTF ExtraBold', file: 'NanumMyeongjoExtraBold.otf', hint: '차분하고 감성적인 느낌', words: /명조|바탕체|감성체/i },
  { key: 'hand', label: '손글씨체', name: 'NanumBarunpenOTF Bold', file: 'NanumBarunpenB.otf', hint: '펜으로 쓴 듯 편안하게', words: /손글씨|바른펜|펜글씨|필기체/i },
  { key: 'cute', label: '귀여운 손글씨체', name: 'MemomentKkukkukk', file: 'MemomentKkukkukk.ttf', hint: '꾹꾹 눌러 쓴 귀여운 글씨', words: /꾹꾹|귀여운\s*(글씨|글꼴|폰트|체|손글씨)/i },
] as const;
export type SubFont = (typeof SUB_FONTS)[number];

// 자막 디자인. 색은 ASS 형식(&HAABBGGRR). box=true 면 글자 뒤에 색 상자, false 면 글자 테두리
export const SUB_DESIGNS = [
  // ── 사용자가 보낸 참고 영상(드라마 광고·골프 인플루언서·AI 정보 영상)의 자막을 본뜬 것: 상자 없이 흰 글씨 + 얇은 검정 테두리, 한 줄에 짧게, 화면 가운데 조금 아래 ──
  { key: 'clean', label: '드라마 자막', hint: '흰 글씨 + 검정 테두리, 굵은 고딕으로 또렷하게 화면 가운데 아래 (기본)', text: '&H00FFFFFF', edge: '&H00000000', box: false, outline: 6, shadow: 1, size: 100, y: 1070, max: 10, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /드라마\s*자막|담백|얇은\s*테두리|레퍼런스|참고\s*영상/ },
  { key: 'bold', label: '인플루언서 자막', hint: '아주 굵은 흰 글씨 + 두꺼운 테두리, 크게 화면 한가운데', text: '&H00FFFFFF', edge: '&H00000000', box: false, outline: 8, shadow: 3, size: 104, y: 965, max: 9, font: 'Pretendard Black', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /인플루언서\s*자막|굵은\s*흰|룩북/ },
  { key: 'info', label: '정보 영상 자막', hint: '굵은 흰 글씨 + 테두리, 캐릭터 아래쪽에 짧게', text: '&H00FFFFFF', edge: '&H00000000', box: false, outline: 5, shadow: 3, size: 94, y: 1275, max: 10, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /정보\s*영상\s*자막|캐릭터\s*자막/ },
  // ── 사용자가 보낸 릴스 4개에서 본뜬 것: 글꼴부터 다르게 ──
  { key: 'chunky', label: '통통한 릴스 자막', hint: '둥글고 굵은 제목체 + 검정 테두리, 화면 가운데 아래. 강조는 형광 초록', text: '&H00FFFFFF', edge: '&H00000000', box: false, outline: 6, shadow: 2, size: 96, y: 1160, max: 9, font: 'Gmarket Sans Bold', accent: '&H0014FF39', strongFont: 'Gmarket Sans Bold', strongText: '', strongEdge: '', strongScale: 1.3, words: /통통|릴스\s*자막|형광/ },
  { key: 'tall', label: '길쭉한 포인트 자막', hint: '길쭉하고 묵직한 글꼴, 테두리 없이 그림자만. 강조 낱말은 노랑', text: '&H00FFFFFF', edge: '&H00101010', box: false, outline: 2, shadow: 5, size: 122, y: 1310, max: 11, font: 'Black Han Sans', accent: '&H0000E5FF', strongFont: 'Black Han Sans', strongText: '', strongEdge: '', strongScale: 1.22, words: /길쭉|포인트\s*자막|묵직/ },
  { key: 'mix', label: '손글씨 섞인 자막', hint: '보통 줄은 굵은 고딕, 강조 줄은 붓글씨 빨강으로 감정을 실어', text: '&H00FFFFFF', edge: '&H00000000', box: false, outline: 7, shadow: 2, size: 98, y: 1240, max: 10, font: 'Pretendard Black', accent: '&H0000E5FF', strongFont: 'Nanum Brush Script', strongText: '&H002D2DFF', strongEdge: '&H00FFFFFF', strongScale: 1.75, words: /손글씨\s*섞|붓글씨|감정/ },
  { key: 'serif', label: '감성 명조 자막', hint: '가는 명조 흰 글씨 + 부드러운 그림자, 차분한 느낌. 강조는 주황', text: '&H00FFFFFF', edge: '&H00202020', box: false, outline: 2, shadow: 4, size: 92, y: 1060, max: 11, font: 'NanumMyeongjoOTF ExtraBold', accent: '&H0030A8FF', strongFont: 'NanumMyeongjoOTF ExtraBold', strongText: '&H0000E5FF', strongEdge: '&H00101010', strongScale: 1.35, words: /명조\s*자막|감성\s*자막|차분/ },
  { key: 'mint', label: '민트 박스', hint: '검정 글씨 + 민트 상자 (기본)', text: '&H00000000', edge: '&H00E4FF00', box: true, outline: 5, shadow: 0, size: 87, y: 1432, max: 14, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /민트/ },
  { key: 'white', label: '흰 글씨 테두리', hint: '흰 글씨 + 검정 테두리, 어디에나 무난', text: '&H00FFFFFF', edge: '&H00000000', box: false, outline: 7, shadow: 2, size: 87, y: 1432, max: 14, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /흰\s*글씨|하얀\s*글씨|테두리|기본\s*자막|깔끔/ },
  { key: 'yellow', label: '노란 예능 자막', hint: '노란 글씨 + 검정 테두리, 눈에 확 띔', text: '&H0000E5FF', edge: '&H00000000', box: false, outline: 7, shadow: 2, size: 87, y: 1432, max: 14, font: '', accent: '&H00E4FF00', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /노란\s*글씨|노랑\s*글씨|예능/ },
  { key: 'black', label: '검정 박스', hint: '흰 글씨 + 검정 상자, 또렷하고 차분', text: '&H00FFFFFF', edge: '&H00000000', box: true, outline: 5, shadow: 0, size: 87, y: 1432, max: 14, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /검정\s*(박스|상자)|검은\s*(박스|상자)|블랙/ },
  { key: 'paper', label: '흰 박스', hint: '검정 글씨 + 흰 상자, 카드 뉴스 느낌', text: '&H00000000', edge: '&H00FFFFFF', box: true, outline: 5, shadow: 0, size: 87, y: 1432, max: 14, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /흰\s*(박스|상자)|하얀\s*(박스|상자)|화이트/ },
  { key: 'sun', label: '노란 박스', hint: '검정 글씨 + 노란 상자, 밝고 경쾌', text: '&H00000000', edge: '&H0000E5FF', box: true, outline: 5, shadow: 0, size: 87, y: 1432, max: 14, font: '', accent: '&H00E4FF00', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /노란\s*(박스|상자)|노랑\s*(박스|상자)|카카오/ },
  { key: 'pink', label: '핑크 박스', hint: '흰 글씨 + 핑크 상자, 뷰티·일상 느낌', text: '&H00FFFFFF', edge: '&H008A4DFF', box: true, outline: 5, shadow: 0, size: 87, y: 1432, max: 14, font: '', accent: '&H0000E5FF', strongFont: 'Pretendard Black', strongText: '', strongEdge: '', strongScale: 1.28, words: /핑크|분홍/ },
] as const;
export type SubDesign = (typeof SUB_DESIGNS)[number];
const FONT_FILES = [...SUB_FONTS.map((f) => f.file as string), 'Pretendard-Bold.otf', 'Pretendard-Black.otf', 'BlackHanSans-Regular.ttf', 'NanumBrushScript-Regular.ttf'];
const FONT_DOWNLOADS: Record<string, string> = {
  'BlackHanSans-Regular.ttf': 'https://github.com/google/fonts/raw/main/ofl/blackhansans/BlackHanSans-Regular.ttf',
  'NanumBrushScript-Regular.ttf': 'https://github.com/google/fonts/raw/main/ofl/nanumbrushscript/NanumBrushScript-Regular.ttf',
};
export const SETTINGS_PATH = path.join(STUDIO_PATH, '설정.json');
// 지침 문서: 프로젝트 폴더(데스크탑, iCloud)의 원본을 iCloud 밖으로 복사해 두고 그 사본을 읽는다
export const GUIDE_SOURCE = path.join(process.cwd(), 'guides');
export const GUIDE_DIR = path.join(STUDIO_PATH, '지침');
// 캡컷이 자기 자료를 두는 폴더 (설정 파일과 기본 프로젝트 폴더가 이 안에 있다).
// 프로젝트 폴더는 캡컷 설정에서 다른 곳으로 옮길 수 있어서, 쓸 때마다 engine.ts 의 capcutDrafts() 로 찾는다.
// (SHORTS_CAPCUT_DIR 은 자동 시험용: 캡컷이 없는 컴퓨터에서 가짜 폴더로 내보내기를 시험한다. scripts/capcut-e2e.mjs)
export const CAPCUT_DATA = process.env.SHORTS_CAPCUT_DIR
  ? process.env.SHORTS_CAPCUT_DIR
  : IS_WIN
  ? path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'CapCut', 'User Data')
  : path.join(HOME, 'Movies', 'CapCut', 'User Data');

// 채팅으로 내려받게 허용하는 폴더
export const SERVE_ROOTS = [STUDIO_PATH, WORK_PATH];

export const VIDEO_EXT = ['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi'];
export const AUDIO_EXT = ['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg'];
export const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic'];

export type FileKind = 'video' | 'audio' | 'image' | 'file';

// 채팅 말풍선에 붙는 파일
export interface Attachment {
  name: string;
  path: string;
  kind: FileKind;
  size: number;
  duration?: number;
  width?: number;
  height?: number;
}

export interface Reply {
  content: string;
  chips?: string[];
  files?: Attachment[];
}

export function kindOf(name: string): FileKind {
  const ext = path.extname(name).toLowerCase();
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (AUDIO_EXT.includes(ext)) return 'audio';
  if (IMAGE_EXT.includes(ext)) return 'image';
  return 'file';
}

export const nfc = (s: string) => s.normalize('NFC');
export const short = (p: string) => p.replace(HOME, '~');
// 채팅에 보여 주는 스튜디오 폴더 이름 (맥: ~/Movies/숏폼스튜디오, 윈도우: 동영상\\숏폼스튜디오)
export const STUDIO_LABEL = IS_WIN ? '동영상(Videos) > 숏폼스튜디오' : '~/Movies/숏폼스튜디오';
export const exists = (p: string) => fs.access(p).then(() => true, () => false);

export function fmtSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)}GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export async function ensureStudio(): Promise<void> {
  for (const dir of [UPLOAD_DIR, OUT_DIR, TMP_DIR, THUMB_DIR, META_DIR, PLAN_DIR]) {
    await fs.mkdir(dir, { recursive: true });
  }
  // 글꼴이 아직 없으면 이 Mac 에 설치된 것을 복사해 온다
  await fs.mkdir(FONTS_DIR, { recursive: true });
  for (const name of FONT_FILES) {
    const target = path.join(FONTS_DIR, name);
    if (await exists(target)) continue;
    for (const dir of FONT_SOURCES) {
      const source = path.join(dir, name);
      if (await exists(source)) {
        await fs.copyFile(source, target).catch(() => {});
        break;
      }
    }
    // 이 Mac 에 없는 무료 글꼴(구글 폰트, OFL)은 받아 온다 — 다른 컴퓨터에서 처음 켰을 때도 디자인이 그대로 나오게
    const url = FONT_DOWNLOADS[name];
    if (url && !(await exists(target))) {
      const response = await fetch(url).catch(() => null);
      if (response?.ok) await fs.writeFile(target, Buffer.from(await response.arrayBuffer())).catch(() => {});
    }
  }
}

// 같은 이름이 있으면 _2, _3 … 을 붙인다
export async function uniquePath(dir: string, stem: string, ext: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  let candidate = path.join(dir, `${stem}${ext}`);
  for (let i = 2; await exists(candidate); i++) candidate = path.join(dir, `${stem}_${i}${ext}`);
  return candidate;
}

// 파일명에 쓸 수 없는 글자 정리
export function safeName(name: string): string {
  return nfc(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').trim() || 'file';
}

// 허용된 폴더 안의 실제 경로인지 확인하고 돌려준다 (아니면 null)
export async function resolveServable(p: string): Promise<string | null> {
  try {
    const real = await fs.realpath(p);
    for (const root of SERVE_ROOTS) {
      const realRoot = await fs.realpath(root).catch(() => root);
      if (real === realRoot || real.startsWith(realRoot + path.sep)) return real;
    }
  } catch {
    // 없는 파일
  }
  return null;
}
