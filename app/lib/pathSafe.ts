// 채팅 답에서 파일 경로를 안전하게 읽는 작은 도구들.
// 다른 파일을 불러오지 않는 순수 함수라서 단위 시험(tests/)에서 그대로 시험한다.
import path from 'path';

type PathModule = typeof path.posix;

// 사용자 폴더 "안쪽"의 파일인지 본다. 글자 비교(startsWith)가 아니라 path.relative 로 비교한다.
// 윈도우에서는 에이전트에게 슬래시 경로(C:/...)를 주기 때문에 답으로도 슬래시가 돌아오는데,
// STUDIO_PATH 는 C:\... 라 글자 비교가 늘 실패했다. relative 는 두 모양을 같게 본다(드라이브 글자 대소문자도).
export function insideStudio(real: string, studio: string, pm: PathModule = path): boolean {
  const rel = pm.relative(studio, real);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + pm.sep) && !pm.isAbsolute(rel);
}

// "~/..." 를 홈 폴더로 풀고, 절대 경로로 정리한다 (.. 도 여기서 접힌다)
export function resolveAttachPath(p: string, home: string, pm: PathModule = path): string {
  return pm.resolve(p.startsWith('~') ? pm.join(home, p.slice(1)) : p);
}

// 에이전트 답 끝의 JSON 블록 읽기. 앞의 두 후보가 모두 실패했을 때만 세 번째로,
// 혼자 있는 역슬래시(윈도우 경로 C:\Users\...)를 두 겹으로 바꿔 다시 읽는다.
export function parseAgentJson(raw: string): Record<string, unknown> {
  const trimmed = raw.replace(/,\s*([}\]])/g, '$1');
  for (const candidate of [raw, trimmed, trimmed.replace(/\\(?!["\\/u])/g, '\\\\')]) {
    try {
      const v = JSON.parse(candidate);
      if (v && typeof v === 'object') return v as Record<string, unknown>;
    } catch {}
  }
  return {};
}
