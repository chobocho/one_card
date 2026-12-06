@echo off
rem build.bat : TypeScript 컴파일 후 모든 리소스(JS 번들 + 그림 + 소리)를
rem 인라인한 단일 release\index.html 을 생성합니다. (build.sh 와 같은 결과물)
rem 이 파일은 CP949(한글 Windows 기본 코드 페이지)로 저장되어 있습니다.
setlocal

set "SCRIPT_DIR=%~dp0"
set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
set "RELEASE_DIR=%SCRIPT_DIR%\release"

cd /d "%SCRIPT_DIR%"
if exist "%SCRIPT_DIR%\node_modules" goto compile
echo === 0/4  의존성 설치 (npm install) ===
call npm install
if errorlevel 1 ( echo [오류] npm install 실패 & exit /b 1 )
echo.

:compile
echo === 1/4  TypeScript 컴파일 ===
call npx tsc -p tsconfig.json
if errorlevel 1 ( echo [오류] TypeScript 컴파일 실패 & exit /b 1 )
echo       완료: app/ (ES 모듈)

echo.
echo === 2/4  esbuild 번들링 ===
call npx esbuild app/main.js --bundle --outfile=dist/game.js --platform=browser --format=iife --target=es2017
if errorlevel 1 ( echo [오류] esbuild 번들링 실패 & exit /b 1 )
echo       완료: dist/game.js

echo.
echo === 3/4  release 폴더 정리 ===
if exist "%RELEASE_DIR%" rmdir /s /q "%RELEASE_DIR%"
mkdir "%RELEASE_DIR%"
if errorlevel 1 ( echo [오류] release 폴더 생성 실패 & exit /b 1 )
echo       완료: %RELEASE_DIR%

echo.
echo === 4/4  단일 파일 패키징 (JS + 그림 + 소리 인라인) ===
node "%SCRIPT_DIR%\tools\pack-release.cjs" "%SCRIPT_DIR%" "%RELEASE_DIR%\index.html" --ascii
if errorlevel 1 ( echo [오류] 단일 파일 패키징 실패 & exit /b 1 )

echo.
echo === 빌드 완료 ===
echo       출력 위치: %RELEASE_DIR%\index.html
echo       이 파일 하나만 배포하면 됩니다 (오프라인 동작).

endlocal
