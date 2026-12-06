#!/usr/bin/env node
// pack-release.cjs — index.html + dist/game.js + asset/(img|snd)/* + icon/* 를
// 리소스가 모두 인라인된 단일 release/index.html 로 패키징합니다.
//
// 사용법: node tools/pack-release.cjs [프로젝트루트] [출력파일] [--ascii]
//   --ascii : 결과 한 줄을 영문으로 찍는다(build.bat 용. CP949 콘솔에서 node 의 UTF-8 한글이 깨지지 않게).
'use strict';

const fs = require('fs');
const path = require('path');

const ASCII = process.argv.includes('--ascii');
const posArgs = process.argv.slice(2).filter(a => a !== '--ascii');
const ROOT = path.resolve(posArgs[0] || path.join(__dirname, '..'));
const OUT = path.resolve(posArgs[1] || path.join(ROOT, 'release', 'index.html'));

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.wav': 'audio/wav' };

function fail(msg) {
  console.error(`pack-release: ${msg}`);
  process.exit(1);
}

// ── 입력 읽기 ────────────────────────────────────────────────────────────────
const htmlPath = path.join(ROOT, 'index.html');
const jsPath = path.join(ROOT, 'dist', 'game.js');
if (!fs.existsSync(htmlPath)) fail(`index.html 이 없습니다: ${htmlPath}`);
if (!fs.existsSync(jsPath)) fail(`dist/game.js 가 없습니다 (esbuild 번들 먼저 실행): ${jsPath}`);

const html = fs.readFileSync(htmlPath, 'utf8');
const gameJs = fs.readFileSync(jsPath, 'utf8');

// ── 그림과 소리 → data URI 맵 ────────────────────────────────────────────────
// 모두 gamemaker 의 "원카드판"·"트럼프 카드" 묶음에서 가져온 것이다.
const REQUIRED = ['asset/img/onecard_tiles.png', 'asset/img/cards.png', 'asset/snd/onecard_play_1.wav', 'asset/snd/onecard_music_table.wav'];
const assets = {};
let imageCount = 0;
let soundCount = 0;
for (const sub of ['asset/img', 'asset/snd']) {
  const dir = path.join(ROOT, sub);
  if (!fs.existsSync(dir)) fail(`${sub} 폴더가 없습니다: ${dir}`);
  for (const f of fs.readdirSync(dir).filter(n => MIME[path.extname(n).toLowerCase()]).sort()) {
    const mime = MIME[path.extname(f).toLowerCase()];
    assets[`${sub}/${f}`] = `data:${mime};base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}`;
    if (mime.startsWith('image/')) imageCount++; else soundCount++;
  }
}
for (const need of REQUIRED) if (!assets[need]) fail(`필요한 에셋이 없습니다: ${need}`);

// ── 스크립트 인라인 ──────────────────────────────────────────────────────────
// 인라인 <script> 안에서 조기 종료를 막기 위해 </script 시퀀스를 이스케이프.
const escapeInline = (s) => s.replace(/<\/script/gi, '<\\/script');

const assetsJs = `window.ONECARD_ASSETS = ${JSON.stringify(assets)};`;
const scriptTag = /<script\s+src=["']dist\/game\.js["']\s*><\/script>/;
if (!scriptTag.test(html)) fail('index.html 에서 <script src="dist/game.js"> 태그를 찾지 못했습니다');

const packed = html.replace(
  scriptTag,
  () => `<script>\n${escapeInline(assetsJs)}\n${escapeInline(gameJs)}\n</script>`
);

// ── 아이콘(<link href="icon/...">) → data URI 인라인 ─────────────────────────
let iconCount = 0;
const packedWithIcons = packed.replace(
  /(<link\s[^>]*href=["'])(icon\/[^"']+)(["'])/g,
  (_m, pre, rel, post) => {
    const file = path.join(ROOT, rel);
    const mime = MIME[path.extname(file).toLowerCase()];
    if (!mime || !fs.existsSync(file)) fail(`아이콘 파일을 찾을 수 없습니다: ${rel}`);
    iconCount++;
    return `${pre}data:${mime};base64,${fs.readFileSync(file).toString('base64')}${post}`;
  }
);

// ── 출력 ─────────────────────────────────────────────────────────────────────
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, packedWithIcons);

// ── 자체 검증 ────────────────────────────────────────────────────────────────
const out = fs.readFileSync(OUT, 'utf8');
if (/<script\s+src=/.test(out)) fail('검증 실패: 외부 스크립트 참조가 남아 있습니다');
if (/<link\s(?![^>]*href=["']data:)[^>]*>/.test(out)) fail('검증 실패: 외부 링크 참조가 남아 있습니다');
const dataUriCount = (out.match(/data:image\//g) || []).length;
if (dataUriCount < imageCount + iconCount) fail(`검증 실패: 인라인된 이미지가 부족합니다 (${dataUriCount}/${imageCount + iconCount})`);
const wavCount = (out.match(/data:audio\/wav/g) || []).length;
if (wavCount < soundCount) fail(`검증 실패: 인라인된 소리가 부족합니다 (${wavCount}/${soundCount})`);

const mb = (fs.statSync(OUT).size / 1024 / 1024).toFixed(2);
if (ASCII) {
  console.log(`      ${path.relative(ROOT, OUT)} (single file, ${mb} MB, images ${imageCount} + icons ${iconCount} + sounds ${soundCount} inlined)`);
} else {
  console.log(`      ${path.relative(ROOT, OUT)} (단일 파일, ${mb} MB, 그림 ${imageCount}장 + 아이콘 ${iconCount}개 + 소리 ${soundCount}개 인라인)`);
}
