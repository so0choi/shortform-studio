---
name: release
description: 숏폼 스튜디오 새 버전을 수강생에게 배포한다 — 시험·빌드 확인, 바뀐 점 정리, 번호 버전(v3, v4 …) 결정, push, GitHub 릴리스 올리기, app/VERSION 커밋, 올라간 것 확인, 구글 드라이브 전체 배포판 안내까지. "업데이트 배포해줘", "새 버전 올려줘", "릴리스 해줘", "수강생들한테 업데이트 보내줘", /release 요청에 사용한다.
---

# 숏폼 스튜디오 릴리스 (강사용)

수강생 PC 는 실행 파일을 켤 때 GitHub Releases 의 `latest.json` 을 보고 새 버전을 받아 간다. 켜 둔 동안에는 프로그램 화면에 **[지금 업데이트]** 버튼이 뜨고(15~30분 안에 알아챔), 누르면 실행기가 업데이트해서 다시 켠다.
**`git push` 만으로는 수강생에게 가지 않는다.** 릴리스를 올려야 간다. 자세한 원리는 `RELEASING.md`.

이 폴더 맨 위의 `CLAUDE.md` 는 **수강생용**이다(배포판에 들어간다). 강사용 내용은 거기에 쓰지 않는다.
대상 저장소는 `app/release.json` 의 `repo` 다.

## 1. 준비 상태 확인 (읽기만)

```bash
git status --short; git branch --show-current; cat app/VERSION; gh auth status 2>&1 | head -3
gh release list --repo "$(node -p "require('./app/release.json').repo")" --limit 3
```

- 브랜치가 `main` 이 아니면 멈추고 사용자에게 묻는다.
- 커밋 안 된 변경이 있으면 무엇인지 보여 주고, 이번 릴리스에 넣을지 물은 뒤 넣는다면 논리 단위로 커밋한다.
- `gh` 로그인이 안 돼 있으면 사용자에게 `gh auth login` 을 직접 하라고 안내하고 멈춘다.

## 2. 이번에 바뀐 것 정리

지난 릴리스 태그부터 지금까지를 본다. 태그는 `v<app/VERSION>` (예전 날짜 버전이면 `v20261202`).

```bash
LAST="v$(cat app/VERSION)"; git log --oneline "$LAST"..HEAD; git diff --stat "$LAST"..HEAD
```

여기서 다음을 판단해 사용자에게 보고한다.

| 바뀐 곳 | 의미 |
|---|---|
| `app/` 의 코드·지침·글꼴 | 자동 업데이트로 전달됨 (보통의 경우) |
| `app/package-lock.json` | 수강생 PC 가 부품을 새로 받음 → 업데이트가 몇 분 더 걸림. 노트에 "처음 켤 때 조금 오래 걸려요" |
| `CLAUDE.md`, `시작하기_먼저_읽어_주세요.html` | 자동 업데이트로 전달됨 (프로그램 zip 의 `root/` 로 들어감) |
| `실행하기 (맥).command`, `실행하기 (윈도우).bat` | **자동 업데이트로 안 감.** 새 전체 배포판(드라이브)으로만 전달됨 → "큰 변경" 검토. [업데이트] 버튼은 실행기가 `.update-requested` 를 보고 업데이터를 다시 부르는 데 기대므로, 이 약속(파일 이름, `SHORTS_LAUNCHER=2`)은 바꾸지 않는다 |
| `app/scripts/update.mjs` 의 동작이 바뀌어서 옛 업데이터로는 적용할 수 없는 경우 | **큰 변경.** `UPDATER_VERSION` 을 올리고 `--min-updater` 사용 (`RELEASING.md` 의 "큰 변경") |
| `app/demo` (예시 자료) | git·GitHub 에 없음. 드라이브 전체 배포판으로만 전달됨 |
| `scripts/`, `docs/`, `RELEASING.md`, `.claude/` | 강사용. 수강생에게 안 감 → 이것만 바뀌었으면 릴리스할 필요 없다고 알린다 |

릴리스 노트(`--notes`)는 수강생이 업데이트 기록에서 보는 한 줄이다. 개발 용어 없이 쉬운 한국어로 초안을 쓴다. 예: `윈도우에서 만든 파일이 채팅에 바로 보이도록 고쳤어요`

## 3. 시험과 빌드

```bash
(cd app && npm test) && node --test scripts/update.integration.test.mjs
```

그다음 `app/` 에서 `npm run build` 를 돌린다(수강생 PC 에서 빌드가 실패하면 그 버전을 건너뛰므로 꼭 확인한다).
- 이 폴더에서 서버가 켜져 있으면(`lsof -iTCP:3000 -sTCP:LISTEN`) 빌드가 켜져 있는 프로그램의 조립 결과를 덮어쓴다. 빌드 전에 사용자에게 알리고, 끝난 뒤 프로그램을 다시 켜야 한다고 말한다.
- 하나라도 실패하면 멈추고 원인을 보고한다. 릴리스하지 않는다.

## 4. 버전 정하고 드라이 런

- `app/VERSION` 이 번호(예 `3`)면 다음 번호는 자동(+1). 예전 날짜 버전(`20261202`)이면 `--version 3` 을 준다.

```bash
node scripts/release.mjs [--version N] --notes "<노트>"
```

`dist/` 에 `program-vN.zip`, `latest.json`, `숏폼스튜디오_vN.zip` 이 생기고 검증까지 통과해야 한다.
Apple 실리콘 맥에서 돌리면 **맥 앱(desktop/) 자동 업데이트용** `desktop-vN-darwin-arm64.zip`(약 150MB, 미리 조립한 프로그램)도 만들고 `latest.json` 의 `desktop` 에 적는다. 조립에 2~4분 걸린다. 맥 앱을 나눠 주지 않았으면 `--no-desktop` 으로 건너뛸 수 있다(그러면 맥 앱 수강생은 이 버전을 받지 못한다).

## 5. 사용자 확인 (반드시)

push 와 GitHub 공개는 되돌리기 어려운 바깥 작업이다. 아래를 한 번에 보여 주고 **명확한 승인을 받은 뒤** 6번을 한다. 사용자가 이번 요청에서 이미 "올려줘"라고 했어도 버전·노트·큰 변경 여부는 보여 준다.

- 버전 `vN`, 노트 문구, 포함되는 커밋 목록
- 큰 변경 여부와 드라이브 전체 배포판을 새로 올려야 하는지
- 할 일: ① `git push` ② GitHub 에 `vN` 릴리스 공개 ③ `app/VERSION` 커밋·push

## 6. 올리기

순서를 지킨다. 릴리스 태그는 GitHub 에 있는 main 의 최신 커밋에 붙으므로 **push 를 먼저** 한다.

```bash
git push origin main
# (실행 파일·app 을 바꿨다면) 윈도우 검사가 끝날 때까지 기다린다 — 아래 설명
node scripts/release.mjs [--version N] --publish --notes "<노트>"
git add app/VERSION && git commit -m "release: vN" && git push origin main
```

push 하면 GitHub Actions 의 **윈도우 검사**(`.github/workflows/windows.yml`)가 실제 윈도우에서 실행 파일로 설치 → [업데이트] 버튼까지 돌려 본다(15~30분). `실행하기 (윈도우).bat`, `app/` 의 코드·스크립트, `scripts/` 가 바뀐 push 에서만 돈다.
- `gh run list --repo <repo> --workflow windows.yml --limit 1` 로 이번 커밋의 검사를 찾고, `gh run watch <id> --repo <repo> --exit-status` 를 백그라운드로 돌려 끝나기를 기다린다.
- 실패하면 **올리지 않는다.** `gh run view <id> --repo <repo> --log-failed` 로 원인을 보고 사용자에게 알린다.
- 이번 변경이 검사 대상이 아니라 검사가 돌지 않았으면 그대로 올린다.

`--publish` 가 실패하면 3번째 줄은 하지 않는다(`app/VERSION` 이 안 바뀐다). 원인을 보고한다.

## 7. 올라간 것 확인

```bash
REPO="$(node -p "require('./app/release.json').repo")"
curl -sL -m 30 "https://github.com/$REPO/releases/latest/download/latest.json"
curl -sIL -m 30 "https://github.com/$REPO/releases/latest/download/program-vN.zip" | grep -iE '^HTTP|content-length' | tail -2
```

`version` 이 `N`, zip 크기가 `latest.json` 의 `size` 와 같아야 한다.

## 8. 구글 드라이브 전체 배포판

신규 수강생은 강사가 나눠 준 **구글 드라이브 링크**(사용자에게 받은 것. 공개 저장소에 적지 않는다 — 예시 자료가 들어 있다)로 받는다.

- 반드시 **GitHub 릴리스를 올린 뒤에** 드라이브를 바꾼다. 업데이터는 "다른 버전"이면 받아 가므로, 드라이브가 GitHub 보다 새 버전이면 설치 직후 옛 버전으로 되돌아간다.
- 큰 변경이거나 예시 자료·실행 파일이 바뀌었으면 드라이브도 새로 올려야 한다. 그 밖에는 선택이다(옛 배포판으로 설치해도 처음 켤 때 최신으로 업데이트된다).
- Claude 가 올리지 않는다. 사용자에게 안내한다: 드라이브에서 기존 파일 오른쪽 클릭 → **파일 정보 → 버전 관리 → 새 버전 업로드** → `dist/숏폼스튜디오_vN.zip`. 이렇게 해야 링크가 그대로다(지우고 새로 올리면 링크가 바뀐다).

## 9. 보고

- 올린 버전·노트, 확인 결과
- 수강생 쪽: 켜 둔 프로그램에는 [지금 업데이트] 버튼이 뜨고, 꺼 둔 경우는 다음에 켤 때 자동으로 받는다는 것. 부품이 바뀌었으면 몇 분 더 걸린다는 것
- 드라이브를 새로 올려야 하는지
