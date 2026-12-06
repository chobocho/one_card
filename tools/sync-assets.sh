#!/usr/bin/env bash
# gamemaker 저장소의 에셋 묶음에서 그림과 소리를 다시 가져온다.
#   bash tools/sync-assets.sh [gamemaker 저장소 경로]   (기본: ../gamemaker)
# 가져오는 것: "원카드판" 묶음의 시트(128픽셀)와 소리 25종, "트럼프 카드" 묶음의 카드 시트(128픽셀).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
GM="${1:-../gamemaker}"
PACKS="$GM/gamemaker/core/packs"
[ -d "$PACKS/onecard_assets" ] || { echo "원카드판 묶음을 찾지 못했습니다: $PACKS/onecard_assets" >&2; exit 1; }
mkdir -p asset/img asset/snd
cp "$PACKS/onecard_assets/onecard_tiles_128.png" asset/img/onecard_tiles.png
cp "$PACKS/cards/cards_128.png" asset/img/cards.png
rm -f asset/snd/onecard_*.wav
cp "$PACKS/onecard_assets/sounds/"onecard_*.wav asset/snd/
echo "가져옴: 그림 2장, 소리 $(ls asset/snd/*.wav | wc -l)개"
