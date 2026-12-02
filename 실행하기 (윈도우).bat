@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title 숏폼 스튜디오
cd /d "%~dp0" || (
  echo 폴더를 찾지 못했어요. 압축을 푼 폴더 그대로 두고 실행해 주세요.
  pause
  exit /b 1
)
set "ROOT=%CD%"
if not exist "%ROOT%\app\package.json" if not exist "%ROOT%\app.prev\package.json" (
  echo app 폴더를 찾지 못했어요. 압축을 푼 폴더 그대로 두고 실행해 주세요.
  pause
  exit /b 1
)
set PORT=3000
REM 이 실행기가 띄운 프로그램이라는 표시. 화면의 [업데이트] 버튼은 이 표시가 있을 때만 "꺼졌다가 새 버전으로 다시 켜기"를 한다.
set SHORTS_LAUNCHER=2
REM [업데이트] 버튼을 누르면 프로그램이 이 파일을 만들고 스스로 꺼진다
set "FLAG=%ROOT%\.update-requested"
if exist "%FLAG%" del /q "%FLAG%" >nul 2>&1
set "PATH=%USERPROFILE%\.local\bin;%APPDATA%\npm;%PATH%"
REM PowerShell 7 에서 이 파일을 띄우면 그 설정(PSModulePath)이 넘어와서, 아래에서 부르는 Windows PowerShell 이
REM 기본 명령(Get-FileHash 등)을 못 찾는다. Windows PowerShell 기본값으로 되돌린다.
set "PSModulePath=%USERPROFILE%\Documents\WindowsPowerShell\Modules;%ProgramFiles%\WindowsPowerShell\Modules;%SystemRoot%\system32\WindowsPowerShell\v1.0\Modules"

echo ──────────────────────────────────────────────
echo  숏폼 스튜디오를 준비하고 있어요
echo ──────────────────────────────────────────────

REM 이미 켜져 있으면 브라우저만 연다
curl -s -o nul -m 2 http://localhost:%PORT%/ >nul 2>&1
if not errorlevel 1 (
  echo  이미 켜져 있어요. 브라우저로 엽니다.
  start "" http://localhost:%PORT%
  exit /b 0
)

REM 1) Node.js : 컴퓨터에 없거나 옛 버전이면 이 폴더 안(.runtime\node)에 따로 받아 쓴다 (설치 창도, 재부팅도 없음)
if exist "%ROOT%\.runtime\node\node.exe" set "PATH=%ROOT%\.runtime\node;%PATH%"
set NODEMAJOR=0
where node >nul 2>&1
if not errorlevel 1 for /f "delims=" %%m in ('node -p "process.versions.node.split('.')[0]"') do set NODEMAJOR=%%m
if !NODEMAJOR! LSS 20 (
  echo  프로그램에 필요한 부품[Node.js]을 받고 있어요. 1~2분 걸려요...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\app\scripts\setup-node.ps1" -Target "%ROOT%\.runtime\node"
  if not exist "%ROOT%\.runtime\node\node.exe" (
    echo.
    echo  [오류] 부품[Node.js]을 받지 못했어요. 인터넷 연결을 확인하고 이 파일을 다시 더블클릭해 주세요.
    pause
    exit /b 1
  )
  set "PATH=%ROOT%\.runtime\node;!PATH!"
)
for /f "delims=" %%v in ('node -v 2^>nul') do set NODEVER=%%v
echo  [확인] Node.js !NODEVER!

REM 2) Claude Code : 없으면 자동으로 설치한다 (로그인은 프로그램 화면의 버튼으로 한다)
where claude >nul 2>&1
if errorlevel 1 (
  echo  Claude Code 를 설치하고 있어요. 2~5분 걸려요. 창을 닫지 말고 기다려 주세요...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
)
where claude >nul 2>&1
if errorlevel 1 (
  echo  [안내] Claude Code 를 설치하지 못했어요. 프로그램이 열리면 설정 화면의 [Claude 설치하기] 버튼을 눌러 주세요.
) else (
  echo  [확인] Claude Code
)

REM 2-1) Git : 윈도우의 Claude Code 가 명령을 실행할 때 쓴다. 없으면 winget 으로 조용히 설치해 본다.
REM    winget 은 상황에 따라 Program Files 또는 사용자 폴더(AppData\Local\Programs\Git)에 설치하므로 둘 다 본다.
set HASGIT=0
where git >nul 2>&1 && set HASGIT=1
if exist "%ProgramFiles%\Git\bin\bash.exe" set HASGIT=1
if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" set HASGIT=1
if "!HASGIT!"=="0" (
  where winget >nul 2>&1
  if not errorlevel 1 (
    echo  Claude 가 쓰는 도구[Git]를 설치하고 있어요. "변경을 허용할까요?"가 뜨면 [예]를 눌러 주세요...
    winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements >nul
  )
  if exist "%ProgramFiles%\Git\bin\bash.exe" set HASGIT=1
  if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" set HASGIT=1
  if "!HASGIT!"=="1" (
    echo  [확인] Git
  ) else (
    echo  [안내] Git 을 설치하지 못했어요. 영상이 잘 안 만들어지면 https://git-scm.com/downloads/win 에서 받아 설치해 주세요.
  )
)
REM 방금 설치한 Git 은 이 창의 PATH 에 아직 없다. 프로그램이 부르는 Claude Code 가 찾을 수 있게 직접 넣어 준다.
if exist "%LOCALAPPDATA%\Programs\Git\cmd\git.exe" set "PATH=%LOCALAPPDATA%\Programs\Git\cmd;!PATH!"
if exist "%ProgramFiles%\Git\cmd\git.exe" set "PATH=%ProgramFiles%\Git\cmd;!PATH!"

call :prepare
if errorlevel 1 (
  pause
  exit /b 1
)

echo ──────────────────────────────────────────────
echo  숏폼 스튜디오를 켭니다
echo   · 주소: http://localhost:%PORT%
echo   · 이 창은 프로그램이 돌아가는 창이에요. 닫으면 프로그램도 꺼져요.
echo ──────────────────────────────────────────────
start "" /b /d "%ROOT%" cmd /c "for /l %%i in (1,1,90) do (curl -s -o nul -m 2 http://localhost:%PORT%/ >nul 2>&1 && (start "" http://localhost:%PORT% & exit) || timeout /t 1 /nobreak >nul)"

:loop
call npx next start -p %PORT%
if exist "%FLAG%" (
  del /q "%FLAG%" >nul 2>&1
  echo.
  echo ──────────────────────────────────────────────
  echo  [업데이트] 버튼을 눌러서 새 버전으로 바꾸고 있어요. 몇 분 걸려요. 창을 닫지 마세요...
  echo ──────────────────────────────────────────────
  call :prepare
  if errorlevel 1 (
    pause
    exit /b 1
  )
  echo  새 버전으로 다시 켭니다. 브라우저 화면은 저절로 새로고침돼요.
  goto loop
)
echo.
echo  프로그램이 잠깐 멈춰서 다시 켭니다... ^(3초 뒤^)
timeout /t 3 /nobreak >nul
goto loop

REM ── 새 버전 확인(3)과 부품 받기·조립(4). 처음 켤 때와 [업데이트] 버튼을 눌렀을 때 부른다. 실패하면 1 을 돌려준다.
:prepare
REM 3) 새 버전이 있으면 받아서 바꿔 놓는다 (인터넷이 없거나 실패해도 지금 버전으로 그냥 켠다. 기록: 업데이트기록.txt)
REM    작업 폴더를 ROOT 로 옮긴다. app 안에 있으면 윈도우가 app 이름을 바꾸지 못한다.
cd /d "%ROOT%"
set "UPDATER=%ROOT%\app\scripts\update.mjs"
REM 지난 업데이트가 맞바꾸다 멈췄다면 이전 폴더의 업데이터가 되돌려 준다
if not exist "!UPDATER!" set "UPDATER=%ROOT%\app.prev\scripts\update.mjs"
node "!UPDATER!"

REM 4) 처음 한 번(또는 새 버전을 받았을 때): 필요한 부품을 받고 프로그램을 조립한다
cd /d "%ROOT%\app" || (
  echo app 폴더를 찾지 못했어요.
  exit /b 1
)
set WANT=0
if exist VERSION set /p WANT=<VERSION
set HAVE=none
if exist .installed set /p HAVE=<.installed
set NEED=0
if not "!WANT!"=="!HAVE!" set NEED=1
if not exist node_modules set NEED=1
if not exist .next.nosync set NEED=1
if "!NEED!"=="1" (
  echo.
  echo  프로그램을 준비하는 중이에요 [처음 설치할 때와 새 버전을 받은 뒤에 한 번씩 해요]. 인터넷으로 부품을 받느라 3~10분 걸려요. 창을 닫지 말고 기다려 주세요.
  echo ──────────────────────────────────────────────
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo  [오류] 부품을 받지 못했어요. 인터넷 연결을 확인하고 다시 실행해 주세요.
    exit /b 1
  )
  if not exist node_modules\ffmpeg-static\ffmpeg.exe call node node_modules\ffmpeg-static\install.js
  call npm run build
  if errorlevel 1 (
    echo.
    echo  [오류] 프로그램을 조립하지 못했어요. 이 창의 글자를 캡처해서 문의해 주세요.
    exit /b 1
  )
  >.installed echo !WANT!
)
exit /b 0
