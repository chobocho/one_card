#!/usr/bin/env bash
# build.sh — TypeScript 컴파일 후 모든 리소스(JS 번들 + 그림 + 소리)를
# 인라인한 단일 release/index.html 을 생성합니다.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RELEASE_DIR="$SCRIPT_DIR/release"

cd "$SCRIPT_DIR"
if [ ! -d node_modules ]; then
  echo "=== 0/4  의존성 설치 (npm install) ==="
  npm install
  echo ""
fi

echo "=== 1/4  TypeScript 컴파일 ==="
npx tsc -p tsconfig.json
echo "      완료: app/ (ES 모듈)"

echo ""
echo "=== 2/4  esbuild 번들링 ==="
npx esbuild app/main.js --bundle --outfile=dist/game.js --platform=browser --format=iife --target=es2017
echo "      완료: dist/game.js"

echo ""
echo "=== 3/4  release 폴더 정리 ==="
rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR"
echo "      완료: $RELEASE_DIR"

echo ""
echo "=== 4/4  단일 파일 패키징 (JS + 그림 + 소리 인라인) ==="
node "$SCRIPT_DIR/tools/pack-release.cjs" "$SCRIPT_DIR" "$RELEASE_DIR/index.html"

echo ""
echo "=== 빌드 완료 ==="
echo "      출력 위치: $RELEASE_DIR/index.html"
echo "      이 파일 하나만 배포하면 됩니다 (오프라인 동작)."
