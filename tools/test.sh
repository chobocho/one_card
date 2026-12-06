#!/usr/bin/env bash
# 규칙 테스트: tests/*.test.ts 를 esbuild 로 묶어 Node 로 돌린다.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ -d node_modules ] || npm install
mkdir -p .test-out
for t in tests/*.test.ts; do
  out=".test-out/$(basename "${t%.ts}").cjs"
  npx esbuild "$t" --bundle --platform=node --format=cjs --outfile="$out" --log-level=warning
  node "$out"
done
