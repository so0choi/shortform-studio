# 자동 업데이트 + 수정 3건 — 구현 명세

대상: 이 폴더(ROOT). 수강생(비개발자, 윈도우·맥)이 내려받아 로컬에서 실행하는 Next.js 16 앱 "숏폼 스튜디오".
ROOT 구성: `실행하기 (맥).command`(bash), `실행하기 (윈도우).bat`(cmd, UTF-8 + CRLF, chcp 65001), `CLAUDE.md`(수강생 PC의 Claude용 안내), `시작하기_먼저_읽어_주세요.html`(사람용 안내), `app/`(Next.js, distDir `.next.nosync`, `app/VERSION`=20261129).
사용자 데이터는 프로그램 폴더 밖에 있다: `~/Movies/숏폼스튜디오` / `%USERPROFILE%\Videos\숏폼스튜디오`. 시험할 때 절대 건드리지 않는다.
화면·로그에 나오는 문구는 모두 한국어, 비개발자가 이해할 수 있게 쉽게.

## R1. 채팅 첨부(말풍선 미리보기) 수정 — `app/lib/agentBrain.ts` (~484-511줄)
- (a) JSON 블록 읽기: 기존 두 후보가 모두 실패했을 때만 세 번째 후보로 혼자 있는 역슬래시를 두 겹으로 바꿔 다시 읽는다: `trimmed.replace(/\\(?!["\\/u])/g, '\\\\')` (`trimmed` = 끝 쉼표 제거본).
- (b) `if (!real.startsWith(STUDIO_PATH)) continue;` 를 바꾼다:
  `const real = path.resolve(p.startsWith('~') ? path.join(HOME, p.slice(1)) : p)` 후
  `insideStudio(real)`: `rel = path.relative(STUDIO_PATH, p)`; `rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)`.
- 이유: 윈도우에서 에이전트에게는 슬래시 경로(`lib/platform.ts` slashPaths)를 주므로 답으로 `C:/...` 가 돌아오는데, `STUDIO_PATH` 는 `C:\...` 라 글자 비교가 늘 실패해 파일이 조용히 버려졌다.

## R2. 프로그램 폴더 이름을 영어로
- `app/글꼴` → `app/fonts`, `app/지침모음집` → `app/guides`, `app/시연자료` → `app/demo`.
- git 이 추적하는 것은 `git mv`. `app/시연자료` 는 gitignore 대상이므로 디스크에서 옮긴다.
- 모든 참조 수정: `lib/paths.ts` FONT_SOURCES·GUIDE_SOURCE, `lib/demo.ts` BUNDLED, 그 밖의 코드·주석·문서·실행기·.gitignore.
- 사용자 데이터 폴더(STUDIO_PATH 아래) 이름은 바꾸지 않는다.
- 이유: 압축 해제 도구가 폴더 이름을 NFD 로 저장하면 Turbopack 이 `글꼴/...` 를 못 찾아 빌드가 실패했다.

## R3. 지침 동기화를 해시 방식으로 — `app/lib/engine.ts` syncGuides (~2355줄)
- GUIDE_DIR 에 기록 파일(예: `.sync.json`: 파일명 → 마지막으로 복사한 원본 내용의 sha256)을 둔다.
- 규칙:
  - 대상 없음 → 복사하고 기록.
  - 원본 해시 = 기록 → 아무것도 안 함.
  - 원본이 바뀜: 대상 해시 = 기록(수강생이 안 고침) → 덮어쓰고 기록 / 아니면(수강생이 고침) → 수강생 파일 유지.
  - 기록이 아직 없음(기존 설치) → 원본으로 덮어쓰고 기록. (앱 안에서 지침을 고칠 방법이 없고, 에이전트는 Edit/Write 금지 — agentBrain.ts:401)
- iCloud 로 비워진 원본(cloudOnly) 건너뛰기는 유지.

## R4. 업데이터 `app/scripts/update.mjs`
Node ESM, npm 의존성 0개, 맥·윈도우 공통. 실행기가 서버를 켜기 **전에** 부른다. **항상 exit 0** (켜기를 절대 막지 않는다). ROOT = `app/` 을 담은 폴더.

0. 건너뛰기: `ROOT/.git` 또는 `ROOT/app/.git` 또는 `ROOT/.no-update` 가 있거나, 환경변수 `SHORTS_NO_UPDATE=1`.
1. 잠금: `mkdir ROOT/.update.lock` (30분 지나면 오래된 잠금으로 보고 지움). 잠겨 있으면 건너뜀.
2. 중단 복구:
   - `app` 없고 `app.prev` 있음 → 이름을 되돌림.
   - `app.new` 있음 → 그 안으로 옮겨 둔 node_modules/demo 를 `app` 으로 되돌리고 `app.new` 삭제.
   - `app` 과 `app.prev` 둘 다 있음 → `app.prev` 삭제.
3. `latest.json` 가져오기: `app/release.json` = `{ "repo": "so0choi/shortform-studio" }` → `https://github.com/<repo>/releases/latest/download/latest.json`. 시험용으로 `SHORTS_UPDATE_URL` 이 기본 주소를 덮어쓴다. 8초 제한, 리다이렉트 따라감. 실패하면 기록만 남기고 건너뜀.
4. `latest.json` = `{ version, file, size, sha256, notes, message?, minUpdater? }`.
   - version === `app/VERSION` → 건너뜀.
   - `ROOT/.update-state.json` 에 실패로 기록된 version → 건너뜀.
   - `minUpdater` > 이 업데이터의 `UPDATER_VERSION` 상수 → `message`(직접 다시 받아 달라는 안내)를 보여 주고 건너뜀.
5. 디스크 여유 확인(약 2GB, 가능하면 `fs.statfs`).
6. `ROOT/.update.lock/` 안으로 내려받고 size + sha256 확인.
7. 내장 zip 리더로 `ROOT/app.new` 에 푼다 — `app/scripts/ziplib.mjs`: 중앙 디렉터리 파싱, zlib inflateRaw, CRC32 표 직접 구현, UTF-8 이름, 이름 NFC 정규화, 절대경로·`..` 거부.
8. 보존:
   - `app/demo` 가 있으면 `app.new/demo` 로 이름 바꿔 옮김.
   - `app/package-lock.json` 의 sha256 이 `app.new` 것과 같으면 `app/node_modules` → `app.new/node_modules` 로 옮김. 다르면 `app.new` 에서 `npm ci --no-audit --no-fund`.
   - `app/.env*.local` 이 있으면 함께 옮김.
   - 그 밖의 옛 `app/` 내용은 옮기지 않는다. 옮긴 경로는 한 줄씩 로그에 남긴다.
9. `app.new` 에서 `npm run build` (시험용으로 `SHORTS_UPDATE_BUILD_CMD` 가 빌드 명령을 덮어씀). 출력은 그대로 흘려 보여 준다.
10. 성공:
    - `app` → `app.prev`, `app.new` → `app` (백신·OneDrive 잠금 대비 500ms 간격 최대 10번 재시도. 두 번째 이름 바꾸기가 실패하면 `app.prev` 를 되돌림).
    - `app/.installed` = 새 version. `app.prev` 삭제.
    - zip 의 `root/` 아래 루트 파일(CLAUDE.md, 안내 html 만)을 ROOT 로 복사. 실행 중인 `.command`/`.bat` 은 **절대** 바꾸지 않는다.
11. 7단계 이후 실패: node_modules/demo 를 `app` 으로 되돌리고 `app.new` 삭제 → 그 version 을 `.update-state.json` 에 실패로 기록 → "업데이트에 실패해서 지금 버전으로 켤게요" 출력 후 계속.
12. 모든 단계를 시각과 함께 `ROOT/업데이트기록.txt` 에 덧붙여 기록(크기 상한). 수강생 PC의 Claude 가 이 파일을 읽고 원인을 알 수 있게.

윈도우 주의: 업데이터의 작업 폴더(cwd)와 전용 Node 실행 파일은 `app/` 안에 있으면 안 된다. 실행 중인 exe 나 cwd 가 안에 있으면 윈도우에서 `app` 이름을 바꿀 수 없다.

## R5. 전용 Node 위치 이동
- `app/.node` → `ROOT/.runtime/node` (맥: `.runtime/node/bin/node`, 윈도우: `.runtime\node\node.exe`).
- `app/scripts/setup-node.ps1` 은 대상 폴더를 매개변수로 받게 바꾼다. **ASCII 만** 쓴다(PS 5.1 은 BOM 없는 UTF-8 을 잘못 읽음).
- 컴퓨터에 Node 20 이상이 이미 있으면 그것을 쓰는 동작은 유지.

## R6. 실행기 두 개
- ROOT 로 cd (app 이 아니라).
- 기존 "이미 켜져 있으면 브라우저만 열기" 유지 → Node 확보 → Claude Code 없으면 설치(기존 명령 유지) → `node app/scripts/update.mjs` (종료 코드 무시) → app 으로 cd 후 기존 설치·빌드·시작 로직과 재시작 반복 유지(VERSION vs .installed 등).
- 빌드 안내 문구 "처음 한 번만 하는 준비예요" → 새 버전에도 맞는 문구로.
- .bat 은 UTF-8 + CRLF 와 따옴표 규칙 유지. osascript 금지. 맥에서 python3·git 호출 금지.

## R7. 릴리스 스크립트 `ROOT/scripts/release.mjs` (Node, 의존성 0, 프로그램 zip 에는 안 들어감)
- `app/VERSION` 을 읽는다. 버전은 번호(1, 2, 3 …). `--version 3`/`v3` 으로 지정하거나 자동(지금 번호 + 1; 지금이 날짜 버전이면 지정 필수). 파일·태그 이름은 `v<번호>`. `--publish` 성공 뒤에만 VERSION 에 기록.
- `ROOT/dist/` 에 만든다:
  - `program-v<번호>.zip`: `app/` 에서 node_modules, .next*, .node, demo, .installed, .env*, *.tsbuildinfo, .DS_Store 제외 + `root/` 아래에 CLAUDE.md 와 안내 html.
  - `latest.json`.
  - 수강생 전체 배포판 `숏폼스튜디오_v<번호>.zip`: 실행기 + CLAUDE.md + 안내 html + app(app/demo 포함, 빌드 결과물 제외). 구글 드라이브로 직접 나눠 주는 용도.
- zip 규칙: UTF-8 플래그, 모든 이름 NFC, 실행기 실행 권한 유지(external attrs 의 unix mode).
- 검증: 만든 zip 을 ziplib 로 다시 읽어 이름·CRC 확인. 맥에서는 `ditto -x -k` 로 임시 폴더에 풀어 보기.
- `--publish`: `gh release create v<번호> dist/program-v<번호>.zip dist/latest.json --repo <repo> --title ... --notes ...`. 없으면 만들기만(dry run). **이 작업 중에는 절대 --publish 를 실행하지 않는다.**

## R8. 문서
- `ROOT/CLAUDE.md`(수강생 Claude 안내) 추가: 자동 업데이트 동작, 기록 파일 `업데이트기록.txt`, `.no-update`, 새 폴더 이름과 `.runtime` 위치, 문제 해결 표(업데이트 실패 → 기록 파일 읽기 / "새 버전이 있어요, 다시 받아 주세요" 안내).
- 안내 html 은 가볍게만 손본다.
- 강사용 `ROOT/RELEASING.md`: 릴리스 만드는 법, 드라이브 전체 배포판, 시연자료는 절대 git 에 넣지 않기.

## 전제(작업 중 기록된 가정)
- 한 수강생이 자기 컴퓨터에서 혼자 쓰고, 프로그램 폴더에 쓰는 것은 그 수강생뿐이다.
- 옛 `app/` 에서 새 `app/` 으로 옮길 것은 node_modules, demo, `.env*.local` 뿐이고 나머지는 지워도 된다.

## 합격 기준 (이 맥에서 실제로 실행해서 확인)
- **A1.** R1~R3 후 `app/` 에서 `npm run build` 성공. 기존 node_modules 를 다시 쓸 수 있으면 다시 쓴다(사용자 node_modules 를 쓸데없이 지우지 않음).
- **A2.** 단위 시험(node:test, 명령 하나로 실행):
  - ziplib 왕복(한글·NFD 이름 → NFC), 경로 탈출 거부.
  - insideStudio + JSON 대비책: path.win32·path.posix 로 `C:/...`, `C:\\...`, 역슬래시 한 겹 JSON, 소문자 `c:/`, 옆 폴더 `숏폼스튜디오2`, `..`, 바깥 경로.
  - 지침 동기화 규칙: 없음, 안 바뀜, 강사가 바꿈+수강생 안 고침 → 덮어씀, 수강생이 고침 → 유지, 기록 없음 → 덮어씀.
- **A3.** update.mjs 통합 시험: ROOT 의 임시 복사본(실제 폴더 **아님**. 작은 가짜 앱 또는 `SHORTS_UPDATE_BUILD_CMD` 로 빌드를 대신한 실제 앱) + release.mjs 가 만든 릴리스를 내주는 로컬 HTTP 서버.
  - 성공 교체(VERSION/.installed 갱신, demo 보존, lockfile 같으면 node_modules 재사용)
  - 빌드 실패 → 되돌림(옛 app 그대로, 실패 version 기록, 다음 실행에서 재시도 안 함)
  - 오프라인/404 → 빨리 건너뜀
  - 같은 version → 건너뜀
  - .git/.no-update → 건너뜀
  - 남은 app.new/app.prev → 복구
  - 동시 실행 잠금 → 두 번째는 건너뜀
  - minUpdater → 안내를 보여 주고 건너뜀
  - 모두 통과해야 한다.
- **A4.** 맥 임시 복사본에서 실제 종단 시험: 업데이터 경로로 진짜 `npm run build` 성공, `next start` 가 남는 포트(3000 아님 — 이 폴더의 서버가 3000에서 돌고 있으니 끄지 않는다)에서 HTTP 200.
- **A5.** 정적 점검: .bat 이 여전히 CRLF + UTF-8(LF 만 있는 줄 없음), setup-node.ps1 은 ASCII 만, 실행기가 `app/.node` 나 한글 폴더 이름을 참조하지 않음, `.command` 에 `bash -n` 통과.
- **A6.** release.mjs dry run 이 세 산출물을 만들고, zip 검증(NFC, UTF-8 플래그, CRC, ditto 풀기) 통과. program zip 에 demo/ 와 node_modules 없음.
- **A7.** git push, gh release, 네트워크 공개, 사용자 데이터 폴더 변경 없음.
