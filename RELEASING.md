# 릴리스 만드는 법 (강사용)

수강생 PC 는 실행 파일을 켤 때마다 GitHub Releases 의 `latest.json` 을 보고 새 버전을 받아 갑니다.
켜 둔 프로그램은 15~30분 안에 화면 오른쪽 아래에 **[지금 업데이트]** 버튼을 띄웁니다. 누르면 서버가 `ROOT/.update-requested` 를 만들고 스스로 꺼지고, 실행기(`.command`/`.bat`)가 그 파일을 보고 업데이터를 돌린 뒤 다시 켭니다(`app/lib/selfUpdate.ts`, `app/components/UpdateBanner.tsx`).
이 문서는 새 버전을 올리는 순서입니다. 수강생에게 나눠 주는 폴더에는 들어가지 않습니다(`scripts/`, `dist/` 도 마찬가지).

## 수강생 화면에 보이는 것

- 켜 둔 동안 새 버전이 나오면 **🎁 [지금 업데이트]** 버튼이 뜬다.
- 켤 때 자동으로 새 버전이 되면(실행 파일·맥 앱 모두) 버튼 대신 **"✅ 새 버전(vN)으로 바뀌었어요! 업데이트 버튼을 누르지 않아도 돼요"** 가 한 번 뜬다(`app/lib/updateNotice.ts`, 업데이터가 남긴 `.update-state.json` 의 성공 기록을 읽음).
- 공지할 때는 "버튼이 뜨면 누르고, 안 뜨면 이미 새 버전으로 바뀐 것"이라고 쓴다.

## 한눈에

Claude Code 에서 **"업데이트 배포해줘"** (또는 `/release`) 라고 하면 아래 순서를 전부 대신 합니다(`.claude/skills/release/SKILL.md`). push·공개 전에는 꼭 확인을 받습니다.

```bash
node scripts/release.mjs                 # 1) 만들기만 (드라이 런) — dist/ 에 세 가지가 생김
node scripts/release.mjs --publish       # 2) 만들고 GitHub 에 올리기 (gh 필요)
```

## 순서

1. **코드를 다 고치고** `app/` 에서 `npm run build` 와 `npm test` 가 통과하는지 확인합니다. `node --test scripts/update.integration.test.mjs` 도 돌려 보세요(업데이터 시험, 약 10초).
2. 드라이 런: `node scripts/release.mjs [--version 4] [--notes "바뀐 점 한 줄"]`
   - 버전은 `v3`, `v4` … 같은 **번호**입니다. 안 주면 `app/VERSION` 의 번호 + 1 이고, `--version 4` 나 `--version v4` 로 직접 정할 수도 있습니다. `app/VERSION` 에는 번호만(`4`) 적히고, `--publish` 로 올린 뒤에만 바뀝니다(커밋하세요).
   - 첫 v3 처럼 지금 `app/VERSION` 이 예전 날짜(`20261202`)면 자동으로 정할 수 없으니 `--version 3` 을 꼭 줍니다. 업데이터는 "같은지"만 비교하므로 날짜 → 번호로 바뀌어도 수강생 PC 는 정상으로 업데이트됩니다.
   - 만들어지는 것 (`dist/`):
     - `program-v<번호>.zip` — 자동 업데이트가 받는 프로그램. `node_modules`·`.next*`·`demo`·`.env*` 는 빠집니다.
     - `latest.json` — `{ version, file, size, sha256, notes, minUpdater? , message? }`
     - `숏폼스튜디오_v<번호>.zip` — **전체 배포판**. 실행기 + 안내 + `app`(예시 자료 `app/demo` 포함).
     - `desktop-v<번호>-darwin-arm64.zip` — **맥 앱(`desktop/`) 자동 업데이트용**. 미리 조립(부품 설치·빌드)까지 끝낸 프로그램이라 수강생 맥에서는 받아서 풀기만 한다. Apple 실리콘 맥에서 돌릴 때만 만들어지고(2~4분), `latest.json` 의 `desktop["darwin-arm64"] = { file, size, sha256, minShell }` 에 적힌다. 예시 자료는 넣지 않는다. 건너뛰려면 `--no-desktop`.
   - 스크립트가 만든 zip 을 다시 읽어 이름(NFC)·UTF-8 표시·CRC 를 확인하고, 맥에서는 `ditto -x -k` 로 풀어 봅니다. 문제가 있으면 멈춥니다.
3. 변경을 커밋하고 push 합니다(`app/VERSION` 포함). **예시 자료(`app/demo`)는 절대 git 에 넣지 않습니다** — `.gitignore` 로 막혀 있으니 풀지 마세요. 예시 자료는 전체 배포판(드라이브)에만 들어갑니다.
4. 올리기: `node scripts/release.mjs --publish` (= `gh release create v<번호> dist/program-v<번호>.zip dist/latest.json --repo so0choi/shortform-studio`). 대상 저장소는 `app/release.json` 의 `repo` 입니다.
   - 올리고 나면 수강생이 다음에 실행 파일을 켤 때 자동으로 받아 갑니다.
5. 전체 배포판 `숏폼스튜디오_v<번호>.zip` 은 **구글 드라이브로 직접** 나눠 줍니다(신규 수강생·자동 업데이트를 못 받는 사람용).

## 맥 앱 (desktop/)

- 앱은 `cd desktop && npm run dist:mac` 으로 만든 dmg 를 드라이브로 나눠 준다. 만드는 법·구조는 `desktop/README.md`.
- 자동 업데이트(실행 파일과 같은 규칙): 켜 둔 동안 위 `desktop-…zip` 을 미리 받아 두고, **다음에 켤 때 자동으로** 새 버전으로 바꾼다(인터넷이 없어도 됨). 켜 둔 채로 바로 바꾸고 싶으면 같은 **[지금 업데이트]** 버튼을 누른다(1~2분).
- Electron 껍데기 자체를 바꿔야 하는 큰 변경이면 `desktop/package.json` 의 `shellVersion` 을 올려 새 dmg 를 만들고, 릴리스는 그대로 올린다. 옛 앱은 `minShell` 을 보고 "새 설치 파일로 다시 설치해 주세요" 만 보여 준다(`--min-shell N` 으로 직접 정할 수도 있다).
- 시험: `cd desktop && npm test`(업데이트 로직) · `npm run e2e`(만든 앱을 실제로 켜서 시연·힉스필드 버튼·업데이트까지).

## 윈도우 자동 검사

`main` 에 push 하면 GitHub Actions 의 **윈도우 검사**(`.github/workflows/windows.yml`)가 실제 윈도우 컴퓨터에서 돈다. 실행 파일·`app/`·`scripts/` 가 바뀐 경우에만 돌고, 저장소의 Actions 탭에서 **[Run workflow]** 로 직접 돌릴 수도 있다.
- 단위 시험과 업데이터 시험을 윈도우에서 돌린다.
- `scripts/launcher-e2e.mjs` 를 돌린다. 한글·빈칸 폴더에 v3 전체 배포판을 풀고, 컴퓨터의 Node 는 숨긴 채 `실행하기 (윈도우).bat` 로 설치·실행한다. 그다음 [업데이트] 요청을 보내 v4 로 바뀌어 다시 켜지는지 본다. Claude Code 설치는 가짜로 대신한다.
- 맥에서도 돌릴 수 있다: `node scripts/launcher-e2e.mjs --port 3100` (실행하기 (맥).command 로 같은 순서를 확인).
- 이 검사는 `dist/` 에 시험용 v3·v4 를 만들었다가 지운다.

## 큰 변경 (자동 업데이트로는 못 받는 경우)

업데이터 자체나 실행기(`.command`/`.bat`)가 바뀌는 릴리스는 자동으로 바꿔 줄 수 없습니다(실행 중인 파일은 덮어쓰지 않습니다). 이때는:

```bash
node scripts/release.mjs --min-updater 2 --message "새 버전이 나왔어요. 새 압축 파일을 다시 받아 설치해 주세요."
```

그리고 `app/scripts/update.mjs` 의 `UPDATER_VERSION` 을 2 로 올린 새 전체 배포판을 드라이브로 나눠 줍니다. 옛 업데이터는 안내 문구만 보여 주고 건너뜁니다.

## 잘 안 됐을 때

- 수강생 PC 에서 업데이트가 실패하면 그 폴더의 `업데이트기록.txt` 에 원인이 남습니다. 실패한 버전은 그 PC 에서 다시 시도하지 않으니, 고친 새 버전(새 번호)을 올려야 합니다.
- 잘못 올린 릴리스는 GitHub 에서 `latest` 를 가리키는 릴리스를 바로 이전 것으로 되돌리거나(편집 → Set as latest) 삭제하면 됩니다. 이미 받아 간 PC 는 그 버전이 계속 남습니다.
- 개발용 폴더(`.git` 이 있는 폴더)에서는 업데이터가 아무것도 하지 않습니다. 시험할 때는 `SHORTS_UPDATE_URL`(주소 덮어쓰기)과 `SHORTS_UPDATE_BUILD_CMD`(빌드 명령 덮어쓰기)를 씁니다.
