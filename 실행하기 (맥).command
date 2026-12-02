#!/bin/bash
# 숏폼 스튜디오 실행기 (맥) — 더블클릭하면 필요한 것을 준비하고 브라우저로 엽니다.
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT" || { echo "폴더를 찾지 못했어요. 압축을 푼 폴더 그대로 두고 실행해 주세요."; read -n 1; exit 1; }
[ -d "$ROOT/app" ] || [ -d "$ROOT/app.prev" ] || { echo "app 폴더를 찾지 못했어요. 압축을 푼 폴더 그대로 두고 실행해 주세요."; read -n 1; exit 1; }
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
export PORT=${SHORTS_PORT:-3000}
# 이 실행기가 띄운 프로그램이라는 표시. 프로그램 화면의 [업데이트] 버튼은 이 표시가 있을 때만 "꺼졌다가 새 버전으로 다시 켜기"를 한다.
export SHORTS_LAUNCHER=2
FLAG="$ROOT/.update-requested"   # [업데이트] 버튼을 누르면 프로그램이 이 파일을 만들고 스스로 꺼진다
rm -f "$FLAG"
line() { echo "──────────────────────────────────────────────"; }
stop() { echo; echo "이 창을 닫으려면 아무 키나 누르세요."; read -n 1; exit 1; }

line; echo " 숏폼 스튜디오를 준비하고 있어요"; line

# 이미 켜져 있으면 브라우저만 연다
if curl -s -o /dev/null -m 2 "http://localhost:$PORT/"; then
  echo " 이미 켜져 있어요. 브라우저로 엽니다."
  open "http://localhost:$PORT"
  exit 0
fi

# 1) Node.js — 없거나 옛 버전이면 이 폴더 안(.runtime/node)에 따로 받아 쓴다 (설치 창 없음)
[ -x "$ROOT/.runtime/node/bin/node" ] && export PATH="$ROOT/.runtime/node/bin:$PATH"
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  echo " 프로그램에 필요한 부품(Node.js)을 받고 있어요. 1~2분 걸려요..."
  ARCH=$(uname -m); [ "$ARCH" = "arm64" ] || ARCH=x64
  BASE=https://nodejs.org/dist/latest-v24.x
  LINE=$(curl -fsSL "$BASE/SHASUMS256.txt" | grep -E "node-v[0-9.]+-darwin-$ARCH\.tar\.gz$" | head -1)
  SUM=${LINE%% *}; FILE=${LINE##* }
  TMP=$(mktemp -d)
  if [ -n "$FILE" ] && curl -fsSL "$BASE/$FILE" -o "$TMP/node.tgz" && [ "$(shasum -a 256 "$TMP/node.tgz" | cut -d' ' -f1)" = "$SUM" ]; then
    rm -rf "$ROOT/.runtime/node" && mkdir -p "$ROOT/.runtime/node" && tar -xzf "$TMP/node.tgz" -C "$ROOT/.runtime/node" --strip-components 1
  fi
  rm -rf "$TMP"
  [ -x "$ROOT/.runtime/node/bin/node" ] || { echo " [오류] 부품(Node.js)을 받지 못했어요. 인터넷 연결을 확인하고 이 파일을 다시 더블클릭해 주세요."; stop; }
  export PATH="$ROOT/.runtime/node/bin:$PATH"
fi
echo " [확인] Node.js $(node -v)"

# 2) Claude Code — 없으면 자동으로 설치한다 (로그인은 프로그램 화면의 버튼으로 한다)
has_claude() { command -v claude >/dev/null 2>&1 || [ -d "$HOME/Library/Application Support/Claude/claude-code" ]; }
if ! has_claude; then
  echo " Claude Code 를 설치하고 있어요. 2~5분 걸려요. 창을 닫지 말고 기다려 주세요..."
  curl -fsSL https://claude.ai/install.sh | bash
fi
if has_claude; then
  echo " [확인] Claude Code"
else
  echo " [안내] Claude Code 를 설치하지 못했어요. 프로그램이 열리면 설정 화면의 [Claude 설치하기] 버튼을 눌러 주세요."
fi

prepare() {
# 3) 새 버전이 있으면 받아서 바꿔 놓는다 (인터넷이 없거나 실패해도 지금 버전으로 그냥 켠다. 기록: 업데이트기록.txt)
#    app 폴더가 통째로 바뀌므로 그동안은 ROOT 에 있는다.
cd "$ROOT" || stop
UPDATER="$ROOT/app/scripts/update.mjs"
[ -f "$UPDATER" ] || UPDATER="$ROOT/app.prev/scripts/update.mjs"   # 지난 업데이트가 맞바꾸다 멈췄다면 이전 폴더의 업데이터가 되돌려 준다
node "$UPDATER" || true

# 4) 처음 한 번(또는 새 버전을 받았을 때): 필요한 부품을 받고 프로그램을 조립한다
cd "$ROOT/app" || { echo "app 폴더를 찾지 못했어요."; stop; }
WANT=$(cat VERSION 2>/dev/null || echo 0)
HAVE=$(cat .installed 2>/dev/null || echo none)
if [ "$WANT" != "$HAVE" ] || [ ! -d node_modules ] || [ ! -d .next.nosync ]; then
  echo
  echo " 프로그램을 준비하는 중이에요 (처음 설치할 때와 새 버전을 받은 뒤에 한 번씩 해요). 인터넷으로 부품을 받느라 3~10분 걸려요. 창을 닫지 말고 기다려 주세요."
  line
  npm ci --no-audit --no-fund || { echo; echo " [오류] 부품을 받지 못했어요. 인터넷 연결을 확인하고 다시 실행해 주세요."; stop; }
  # 편집 도구(ffmpeg)를 받는 단계가 건너뛰어졌으면 직접 받는다
  [ -f node_modules/ffmpeg-static/ffmpeg ] || node node_modules/ffmpeg-static/install.js || echo " [안내] 편집 도구를 받지 못했어요. 다시 실행하면 한 번 더 시도해요."
  npm run build || { echo; echo " [오류] 프로그램을 조립하지 못했어요. 이 창의 글자를 캡처해서 문의해 주세요."; stop; }
  echo "$WANT" > .installed
fi
}
prepare

line
echo " 숏폼 스튜디오를 켭니다"
echo "  · 주소: http://localhost:$PORT"
echo "  · 이 창은 프로그램이 돌아가는 창이에요. 닫으면 프로그램도 꺼져요."
echo "  · 끄고 싶을 때 이 창을 닫으세요."
line
[ -n "$SHORTS_NO_BROWSER" ] || ( for i in $(seq 1 90); do curl -s -o /dev/null -m 2 "http://localhost:$PORT/" && { open "http://localhost:$PORT"; break; }; sleep 1; done ) &
while true; do
  npx next start -p $PORT
  if [ -f "$FLAG" ]; then
    rm -f "$FLAG"
    echo; line; echo " [업데이트] 버튼을 눌러서 새 버전으로 바꾸고 있어요. 몇 분 걸려요. 창을 닫지 마세요..."; line
    prepare
    echo " 새 버전으로 다시 켭니다. 브라우저 화면은 저절로 새로고침돼요."
  else
    echo; echo " 프로그램이 잠깐 멈춰서 다시 켭니다... (3초 뒤)"; sleep 3
  fi
done
