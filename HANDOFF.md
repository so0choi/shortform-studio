# 작업 인계 — 맥 데스크톱 앱 + 앱 자동 업데이트 (2026-12-10)

## 이어받는 법

```bash
git fetch origin
git switch feat/desktop-app
```

그리고 Claude 에게: **"HANDOFF.md 읽고 이어서 하자"**

## 🆕 2026-12-10 오후에 정한 것 (회사 PC 세션) — 먼저 읽기

### A. 강사님께 낼 개선 제안서

- Claude Docs 문서 **"숏폼 스튜디오 개선 제안"**: https://claude.ai/artifact/1Kiz8h9p4SV2v2W63TFaig (나만 볼 수 있음, 아직 공유 안 함)
- 강사님이 개발자가 아니라서 쉬운 말로 쓰고, 문체는 '-다/-음' 체로 했다. 문의 건수나 출처 같은 분석 배경은 넣지 않는다.
- 개선안 5가지: ① **맥·윈도우 앱** ② [문제 확인] 버튼 ③ 크레딧 미리 보기 ④ 과제 모드 ⑤ 휴대폰으로 이어 하기
  - 진행 순서: 1단계 ①② → 2단계 ③④(과제 내용을 받은 뒤) → 3단계 ⑤(외부 접속을 막는 방법을 정한 뒤)
  - ①은 처음에 '바탕화면 아이콘(실행 파일 바로가기)'이었다. 이 브랜치에 맥 앱이 있어서 **맥·윈도우 앱**으로 바꿨다.
- 근거로 쓴 수강생 문의 분석은 이 PC 에만 있다: `docs/수강생-문의-분석-2026-12.md`. 개인정보가 있어서 `.gitignore` 로 git 에서 뺐고, 공개 저장소이므로 올리지 않는다.

### B. 윈도우 앱도 만든다 (①의 나머지)

맥 앱(`desktop/`)과 같은 Electron 으로 만든다. 코드를 읽어 보니 맥 전용인 곳은 아래와 같다.

- `main.js` 의 `node` 바로가기가 `#!/bin/sh` 스크립트다. 윈도우는 `node.cmd` 로 바꾼다.
- `main.js` 의 Claude Code 자동 설치는 `darwin` 에서만 돈다. 윈도우는 `실행하기 (윈도우).bat` 이 하던 설치(Git 포함)를 옮겨 온다.
- `prepare-app.mjs` · `release.mjs` · `make-dmg.mjs` 가 `ditto` / `hdiutil` 을 쓴다. 윈도우는 NSIS 설치 파일과 zip 으로 만든다.
- ffmpeg · ffprobe · Next 부품은 운영체제마다 달라서 **윈도우에서 따로 조립**해야 한다. GitHub Actions 윈도우 러너에서 만드는 방안을 검토한다.
- `updater.js:88` 의 예시 자료 symlink 는 윈도우에서 권한 때문에 실패할 수 있다. junction 을 쓰거나 복사한다.
- `latest.json` 에 `desktop["win32-x64"]` 항목을 추가한다. `pickUpdate` 는 이미 `platform-arch` 로 고른다.
- 서명이 없으면 SmartScreen 경고가 뜬다([추가 정보] → [실행]). 인증서 비용을 쓸지는 강사님께 확인받을 항목에 넣었다.

### C. 캡컷 연동 오해와 해결 방향 — **3번으로 결정(사용자)**

- **오해:** 강사님은 수강생이 **프로그램 없이 클로드 코드에 직접 시켜서** 캡컷 편집까지 하는 것을 강의 목표로 한다. v6 의 '캡컷으로 보내기'(Node, `app/lib/capcutDraft.ts`)는 프로그램 안에서만 돈다. 그래서 프로그램 밖의 클로드 코드에는 캡컷 도구가 없다.
- **강사님 지침(4회차 숏폼편집 통합지침, 강사님 자료라 저장소에 넣지 않음)의 요점**
  - 클로드 코드가 지침을 읽고 직접 설치한다: brew/winget, 파이썬 3.10 이상, ffmpeg, 받아쓰기(맥 whisper-cli, 윈도우 faster-whisper)와 medium 모델, Pretendard, pycapcut.
  - 영상을 만들 때 파이썬 코드는 클로드가 매번 새로 쓴다.
  - pycapcut 은 **고정 경로의 가상환경**에 설치한다. 맥은 `~/숏폼편집도구/.venv`, 윈도우는 `%USERPROFILE%\숏폼편집도구\.venv`. 지침에 "이미 있으면 그걸 쓴다"고 되어 있다.
  - 패키지(최신, 버전 고정 안 함): `pycapcut`, `opencv-python-headless`, `pillow`, `fonttools`. 파이썬이 너무 최신이면 3.11·3.12 로 만든다.
  - Pretendard 글꼴 위치: 맥 `~/Library/Fonts`, 윈도우 `%LOCALAPPDATA%\Microsoft\Windows\Fonts`
- **결정: 3번.** 강사님이 pycapcut 에 익숙하고, 지침 전체가 pycapcut 을 전제로 쓰여 있어서 바꾸자고 하기 어렵다. 그래서 숏폼 스튜디오가 지침과 똑같은 환경을 미리 만들어 둔다.
  - 프로그램이 켜질 때, 위 고정 경로에 **uv 로 받은 파이썬 3.12** 가상환경을 만들고 패키지 4개를 최신으로 설치한다. 시스템 파이썬은 설치하지 않으므로 PATH 문제나 관리자 승인이 없다. 그러면 지침의 "설치해줘"가 이 환경을 "이미 있음"으로 보고 건너뛴다.
  - Pretendard 를 사용자 글꼴 폴더에 넣는 것도 검토한다(관리자 권한 불필요).
  - 설치는 뒤에서 하고, 실패해도 프로그램은 정상으로 켜야 한다. 설정 화면에 "캡컷 직접 연동 준비" 한 줄만 보인다.
  - 프로그램의 [캡컷으로 보내기](Node)는 그대로 둔다.
  - ffmpeg · 받아쓰기 모델(1.5GB) · Homebrew 는 건드리지 않는다. 지침이 직접 깐다.
  - 위험 1: 윈도우 한글 경로(`숏폼편집도구`). 실제 윈도우에서 반드시 시험한다.
  - 위험 2: 지침 점검의 `python3 --version` 은 개발자 도구가 없는 맥에서 설치 창을 띄운다. 프로그램으로는 막을 수 없으니 수강생 안내에 한 줄 넣는다.
- **다음:** 여러 부분이 걸린 작업이라 Ouroboros 로 요구사항을 정리하고 시작한다. 이 결정은 아직 강사님과 이야기하지 않았다.

dmg 를 다시 만들려면 (Apple 실리콘 맥에서):

```bash
cd desktop && npm install && npm run dist:mac
```

단, 예시 자료 `app/demo/{drama,review,ad}` 는 git 에 없다(아래 "이 PC에만 남는 것"). 없으면 ⚡ 빠른 시연이 빈 dmg 가 만들어진다(빌드할 때 안내가 나옴).

## 배경 (왜 이걸 했나)

40~60대 수강생이 "압축 풀기 → 실행 파일 → 까만 창 → 브라우저 localhost:3000" 방식을 자주 헷갈려서, 더블클릭으로 켜지는 **맥 앱**으로 바꾸는 중이다.
사용자와 정한 것:
- Electron 으로 `app/`(Next.js) 을 감싼다. 웹 서비스(호스팅)는 하지 않는다 — Claude 구독 로그인·캡컷 폴더·ffmpeg 가 학생 PC 에 있어야 해서.
- 앱스토어에 올리지 않는다. dmg 를 드라이브로 직접 나눠 준다.
- 지금은 무료 임시 서명(ad-hoc)이다. 받은 사람은 처음 한 번 **시스템 설정 → 개인정보 보호 및 보안 → [그래도 열기]** 가 필요하다. Apple 개발자 계정(연 $99)이 생기면 서명·공증을 붙이기로 했다(아직 안 함).
- 자동 업데이트는 **방법 B**: Electron 껍데기는 그대로, 안쪽 프로그램만 미리 조립한 zip 으로 받아 바꾼다(서명 없이 됨). electron-updater(방법 A)는 Apple 서명이 있어야 해서 나중에.
- 업데이트 규칙은 **B 안(사용자 결정)**: 켜 둔 동안 미리 받아 두고 **다음에 켤 때 자동으로 바꾼 뒤 "✅ 새 버전(vN)으로 바뀌었어요! 업데이트 버튼을 누르지 않아도 돼요" 를 한 번 띄운다.** 실행 파일(.command/.bat)로 켜는 사람도 같은 안내가 뜬다. 예전에 "업데이트하면 버튼이 뜬다"고 공지했는데 실행 파일은 켤 때 이미 업데이트돼서 버튼이 안 떠 난리가 났던 일 때문.

## 이번 세션에 한 일 (브랜치 `feat/desktop-app`, 커밋 3개)

1. **힉스필드 연결 버튼 버그** (`app/lib/connect.ts`, 새 `app/lib/taskSpawn.ts`, `app/tests/taskSpawn.test.mjs`)
   맥에서 `claude mcp login higgsfield` 를 `/usr/bin/script` 가짜 터미널로 띄우는데, Node 기본 입력(pipe=소켓) 때문에 `tcgetattr/ioctl: Operation not supported on socket` 으로 바로 끝나 로그인 창이 안 떴다. 패키징 문제가 아니라 **기존 실행 파일 방식에서도 같은 버그**다(이 맥에서 재현). 입력을 `ignore`(/dev/null) 로 고침. 로그인 주소가 OSC 8 링크로 감싸져 두 개 붙어 나오던 것도 고침.
2. **"바뀌었어요" 안내** (`app/components/UpdateBanner.tsx`, 새 `app/lib/updateNotice.ts`, `app/lib/selfUpdate.ts`, `CLAUDE.md`)
   업데이터가 `.update-state.json` 의 `last` 에 남긴 성공 기록(24시간 이내, 버전 = 지금 버전)을 보고 한 번만 띄운다(localStorage 로 본 버전 기억). `selfUpdate` 가 `desktop` 표시를 내 줘서 맥 앱에서는 "까만 창" 문구 대신 앱 문구를 쓴다. 학생용 `CLAUDE.md` 에 "버튼이 안 뜨면 이미 바뀐 것" 을 적었다.
3. **맥 앱 `desktop/`**
   - `main.js`: 빈 포트로 `next start` 를 Electron 의 node(ELECTRON_RUN_AS_NODE)로 띄우고 창에 보여 줌. 바깥 링크는 기본 브라우저로. Claude Code 없으면 뒤에서 설치. 로그 `~/Library/Logs/숏폼 스튜디오/server.log`.
   - **안쪽 이름은 영어여야 함**: 실행 파일·Helper·`CFBundleName` 이 한글이면 Electron 이 켜지자마자 SIGTRAP. 그래서 `productName=ShortformStudio`, 보이는 이름(`CFBundleDisplayName`, .app 폴더명, dmg 제목)만 한글. .app 폴더명은 `scripts/make-dmg.mjs` 가 바꾼다.
   - `scripts/prepare-app.mjs`: `app/` 을 `desktop/build/app` 으로 복사 → npm ci → build → prune. ffprobe-static 은 이 칩 것만 남김(350MB 절약). `--out --version --no-demo --zip` 으로 업데이트 zip 도 만든다.
   - `updater.js`: 앱 안 프로그램은 읽기 전용이라 처음 켤 때 `userData/program/<버전>/app` 으로 복사(예시 자료는 심볼릭 링크). 업데이트는 `latest.json` 의 `desktop["darwin-arm64"] = {file,size,sha256,minShell}` zip 을 받아 sha256 확인 → ditto 로 풀기 → 확인 → 전환. 실패하면 지금 버전 그대로, 영구 실패는 `failed` 에 기록. 바로 전 버전 하나 남김. 프로그램이 보는 latest.json 은 앱이 로컬 프록시(`SHORTS_UPDATE_URL`)로 걸러서 줌. `shellVersion`(package.json) 보다 `minShell` 이 크면 "새 설치 파일로 다시 설치" 안내만.
   - `scripts/release.mjs`: Apple 실리콘 맥에서 돌리면 `desktop-vN-darwin-arm64.zip`(~154MB)을 만들어 latest.json 에 적고 같이 올림(`--no-desktop` 으로 건너뜀, `desktop/` 없으면 자동으로 건너뜀). `RELEASING.md`, `.claude/skills/release/SKILL.md` 에 반영.

### 시험 (모두 통과 확인함)
- `cd app && npm test` → 53개 (새: taskSpawn 6, updateNotice 4)
- `node --test scripts/update.integration.test.mjs` → 18개
- `cd desktop && npm test` → 16개 (업데이트 로직, 가짜 서버)
- `cd desktop && npm run e2e` → 29개. 만든 앱을 실제로 켜서 1)켜기 2)ffmpeg 3)빠른 시연 4)힉스필드 버튼(가짜 open) 5)[지금 업데이트]로 v7 6)미리 받기 → 껐다 켜면(인터넷 없이) v8 로 자동 전환. 모든 폴더를 임시로 바꿔서 실제 자료 안 건드림. 먼저 `npm run dist:mac` 필요.
- 화면 확인: 내장 브라우저로 "✅ 새 버전(v6)으로 바뀌었어요…" 카드가 뜨고, 새로고침하면 다시 안 뜨는 것까지 봄.
- **안 돌린 것**: `scripts/launcher-e2e.mjs`(실행 파일 전체 설치·업데이트 시험, 오래 걸림). 이 브랜치를 main 에 합쳐 push 하면 윈도우 검사(GitHub Actions)가 윈도우에서 돌린다. 맥에서는 `node scripts/launcher-e2e.mjs --port 3100`.
- 다른 맥에서 인터넷으로 받은 dmg 로 처음 여는 것(서명 경고 → [그래도 열기])은 아직 사람이 직접 해 보지 않았다.

## 다음 할 일 (사용자와 정할 것)

1. **이 브랜치를 main 에 합칠지** — 합치고 push 하면 윈도우 검사가 돈다. 그다음 `/release` 로 새 버전을 내면 힉스필드 수정과 "바뀌었어요" 안내가 기존 실행 파일 수강생에게도 간다. 맥 앱용 zip 도 같이 올라간다(맥 앱은 아직 아무에게도 안 나눠 줬으면 `--no-desktop` 도 가능).
2. **dmg 를 다른 맥에서 시험**: 드라이브에 올려 받아서 → 응용 프로그램으로 끌기 → 처음 열 때 서명 경고 넘기기 → 힉스필드 연결 → 빠른 시연.
3. 남은 한계(사용자에게 이미 알림): Apple 실리콘 전용(인텔 맥 안 됨), 앱 아이콘은 기본 Electron 아이콘, 윈도우 앱은 아직 없음, Apple 서명·공증 없음.
4. 수강생 공지 문구: "버튼이 뜨면 누르고, 안 뜨면 이미 새 버전으로 바뀐 것" (RELEASING.md 에 적어 둠).

## 이 PC에만 남는 것

- `app/demo/` (예시 자료 192MB, git 에 넣으면 안 됨 — 실제 상품 자료). 다른 PC 에서는 드라이브의 전체 배포판 zip 안 `app/demo`(옛 판은 `app/시연자료`)를 `app/demo` 로 복사해 넣는다. 이번엔 `~/Downloads/숏폼스튜디오_수정.zip` 의 `숏폼스튜디오_배포판/app/시연자료` 에서 가져왔다.
- `desktop/node_modules`, `desktop/build`, `desktop/dist`(만든 dmg 541MB) — 다시 만들면 된다(`npm install && npm run dist:mac`).
- 이 맥의 앱 자료 `~/Library/Application Support/숏폼 스튜디오/`, 로그 `~/Library/Logs/숏폼 스튜디오/` — 시험하며 생긴 것, 지워도 된다.
- Claude 메모리(`~/.claude/projects/...`)는 이 PC 에만 있다. 이 문서에 필요한 내용은 다 적었다.
