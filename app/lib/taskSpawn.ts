// 설정 창의 버튼이 띄우는 명령(설치·로그인·힉스필드 연결)을 "어떻게" 띄울지 정한다.
// 다른 파일을 불러오지 않아서 시험(tests/taskSpawn.test.mjs)에서 바로 불러 쓸 수 있다.
import type { SpawnOptions } from 'child_process';

export interface SpawnPlan {
  file: string;
  args: string[];
  options: SpawnOptions;
}

// tty: 터미널(대화형 창)에서만 도는 명령. `claude mcp login` 은 출력을 파이프로 받으면
// "this isn't an interactive terminal" 로 바로 끝나 버려서, 진짜 터미널을 붙여 준다.
//  · 윈도우: `start /wait` 로 새 콘솔 창에서 띄우고 끝날 때까지 기다린다. 출력은 못 읽는다.
//  · 맥: /usr/bin/script 로 가짜 터미널(pty)을 붙인다. 출력도 그대로 읽힌다.
//    입력은 꼭 /dev/null(ignore)로 준다. Node 의 기본 입력(pipe)은 맥에서 소켓이라 script 가
//    "tcgetattr/ioctl: Operation not supported on socket" 로 바로 끝나 버린다 (힉스필드 로그인 창이 안 뜨던 원인).
export function taskSpawn(cmd: string, args: string[], tty: boolean, isWin: boolean, comSpec = process.env.ComSpec || 'cmd.exe'): SpawnPlan {
  if (tty && isWin) {
    const line = `/d /s /c "start "Shorts Studio" /wait "${cmd}" ${args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ')}"`;
    return { file: comSpec, args: [line], options: { windowsHide: true, windowsVerbatimArguments: true } };
  }
  if (tty) return { file: '/usr/bin/script', args: ['-q', '/dev/null', cmd, ...args], options: { stdio: ['ignore', 'pipe', 'pipe'] } };
  return { file: cmd, args, options: { windowsHide: true } };
}

// 명령이 찍은 글에서 "브라우저가 안 열리면 여기로" 주소를 꺼낸다.
// claude 는 주소를 터미널 링크(OSC 8: ESC]8;;주소 ESC\ 글자 ESC]8;; ESC\)로 감싸 찍어서, 그대로 찾으면 주소 두 개가 붙어 나온다.
export function findLoginUrl(out: string): string | undefined {
  const plain = out
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, ' ') // OSC (링크 등)
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ' ') // 색·커서
    .replace(/[\x00-\x1f]/g, ' ');
  return plain.match(/https:\/\/[^\s"'<>]+/g)?.find((u) => /oauth|authorize|login|auth/i.test(u));
}
