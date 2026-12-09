# 숏폼 스튜디오 데스크톱 앱 (시험판)

`app/` 의 프로그램을 Electron 으로 감싼 맥 앱입니다. 앱을 켜면 보이지 않게 서버를 띄우고 그 화면을 창에 보여 줍니다.
`app/` 원본은 건드리지 않고, 복사본을 `build/app` 에서 조립해 앱 안(`Contents/Resources/app`)에 넣습니다.

## 만들기 (맥, Apple 실리콘)

```bash
cd desktop
npm install
npm run dist:mac
```

결과: `dist/ShortformStudio-<버전>-mac-arm64.dmg`

- 예시 자료(⚡ 빠른 시연)는 공개 저장소에 없습니다. 만들기 전에 `app/demo/{drama,review,ad}` 에 넣어 두세요(전체 배포판 zip 의 `app/demo`, 예전 판은 `app/시연자료`). 없으면 빌드할 때 안내가 나옵니다.
- 시험: `npm test` (업데이트 로직, 가짜 서버) · `npm run e2e` (만든 앱을 켜서 첫 화면·편집 도구·빠른 시연·힉스필드 버튼·자동 업데이트까지. 모든 폴더를 임시로 바꿔서 실제 자료는 건드리지 않음)
- `npm start` — 조립해 둔 `build/app` 으로 앱을 바로 켜 봅니다(개발용). 먼저 `npm run prepare-app` 을 한 번 돌려야 합니다.
- 서버 기록: `~/Library/Logs/숏폼 스튜디오/server.log`

## 알아 둘 것

- **앱 안쪽 이름은 영어여야 합니다.** 실행 파일·도우미 앱·`CFBundleName` 이 한글이면 Electron 이 켜지자마자 멈춥니다(SIGTRAP).
  그래서 `build.productName` 은 `ShortformStudio`이고, 보이는 이름(`CFBundleDisplayName`, .app 폴더 이름, dmg 제목)만 한글입니다.
  .app 폴더 이름은 `scripts/make-dmg.mjs` 가 바꿉니다.
- 서명: 지금은 무료 임시 서명(ad-hoc)만 합니다. 인터넷으로 받은 사람은 처음 한 번 **시스템 설정 → 개인정보 보호 및 보안 → [그래도 열기]** 를 눌러야 합니다.
  Apple 개발자 계정이 생기면 `mac.identity` 와 공증(notarize) 설정을 넣습니다.
- **자동 업데이트** (`updater.js`): 앱 안의 프로그램은 읽기 전용이라 처음 켤 때 한 번 `~/Library/Application Support/숏폼 스튜디오/program/<버전>/app` 으로 복사해서 거기서 켭니다(예시 자료는 복사하지 않고 연결). 새 버전은 GitHub 릴리스의 `latest.json` → `desktop["darwin-arm64"]` zip(`scripts/release.mjs` 가 만듦)을 받아 sha256 을 확인하고 풀어서 바꿉니다. 켜 둔 동안 30분마다 확인해 미리 받아 두고(`.downloads/<버전>-<sha>.zip` + `.json`), **다음에 켤 때 서버를 켜기 전에 자동으로 바꿉니다**(인터넷 없어도 됨). 그러면 화면에 "새 버전으로 바뀌었어요"가 한 번 뜹니다. 켜 둔 채로 바로 바꾸려면 프로그램 화면의 [지금 업데이트] 버튼을 그대로 씁니다(`SHORTS_LAUNCHER=2`, 프로그램이 보는 `latest.json` 은 앱이 걸러서 내 줌). 실패하면 지금 버전 그대로 켜지고, 바로 전 버전 하나는 남겨 둡니다. 서명이 없어도 됩니다(앱이 직접 받은 파일에는 '인터넷에서 받음' 표시가 붙지 않음).
- Electron 껍데기를 바꾸는 큰 변경은 `package.json` 의 `shellVersion` 을 올립니다. 옛 앱은 '새 설치 파일로 다시 설치' 안내만 보여 줍니다.
- 포트는 켤 때마다 비어 있는 번호를 고릅니다(3000번 충돌 없음).
- Claude Code 가 없으면 앱이 뒤에서 설치합니다. 로그인과 힉스필드 연결은 프로그램의 설정 화면에서 합니다.
- 지금은 Apple 실리콘(M1 이후)용만 만듭니다. 인텔 맥용은 ffmpeg·ffprobe 를 x64 것으로 받아 따로 만들어야 합니다.
