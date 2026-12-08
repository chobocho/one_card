// ── Picture help ────────────────────────────────────────────────────────────
// The help is data: a list of pages, each a title and a few blocks (a paragraph,
// a row of pictures, or a picture with text beside it). render.ts lays the
// blocks out and draws them; nothing here touches the DOM, so the tests can
// check every "can / cannot play" example against the real rules (game.canPlay).
//
// Written for someone who has never played: one idea per page, short sentences,
// and a picture for every rule. Cards are named by id ('h5' = ♥5, 'jb' / 'jc'
// = the black-and-white / colour joker).
import type { CellKey } from './assets';

/** One picture in a row. */
export type Fig =
  | { k: 'card'; id: string; label?: string; mark?: 'ok' | 'no' }   // a card face; mark = ○ / ✕ drawn under it
  | { k: 'back'; label?: string }                                    // a face-down card (the deck)
  | { k: 'cell'; cell: CellKey; tint?: string; label?: string; size?: number }   // a sign from the tile sheet; size = width in card widths
  | { k: 'text'; text: string; color?: string };                     // a big symbol between pictures ('>', '…')

export type Block =
  | { k: 'p'; text: string; note?: boolean }                         // paragraph; note = a tip, drawn with a star
  // `on` names the card on the table for the tests: every marked card in the row must agree with canPlay.
  | { k: 'row'; figs: Fig[]; scale?: number; on?: { top: string; attack?: boolean } }
  | { k: 'side'; figs: Fig[]; title: string; text: string };         // pictures on the left, a heading and text on the right

export interface HelpPage { title: string; blocks: Block[]; }

// Small builders keep the pages below readable.
const card = (id: string, label?: string, mark?: 'ok' | 'no'): Fig => ({ k: 'card', id, label, mark });
const sign = (cell: CellKey, label?: string, size?: number, tint?: string): Fig => ({ k: 'cell', cell, label, size, tint });
const big = (text: string, color?: string): Fig => ({ k: 'text', text, color });
const ARROW = sign('guide_arrow');
const GT = big('>');                 // "is higher than"

/** The help pages. `bankrupt` is the hand size that knocks a player out in the current game. */
export function helpPages(bankrupt: number): HelpPage[] {
  return [
    { title: '이기는 법', blocks: [
      { k: 'p', text: '손에 든 카드를 가장 먼저 다 내는 사람이 이깁니다.' },
      { k: 'row', figs: [card('h5'), card('s9'), card('d12'), ARROW, sign('crown', '다 내면 승리!', 0.9)] },
      { k: 'p', text: '차례가 오면 카드를 한 장 냅니다. 한 사람씩 돌아가며 합니다.' },
      { k: 'p', text: '내 차례가 되면 낼 수 있는 카드가 위로 올라오고 노란 테두리가 깜빡입니다. 그 카드를 누르면 나갑니다.' },
    ] },

    { title: '카드 읽는 법', blocks: [
      { k: 'p', text: '카드에는 무늬(그림)가 네 가지 있습니다.' },
      { k: 'row', figs: [sign('suit_spade', '스페이드', 0.8), sign('suit_heart', '하트', 0.8),
                         sign('suit_diamond', '다이아', 0.8), sign('suit_club', '클로버', 0.8)] },
      { k: 'p', text: '숫자는 2부터 10까지 있고, 글자 카드가 네 가지 더 있습니다.' },
      { k: 'row', figs: [card('s1', 'A (에이)'), card('h11', 'J (제이)'), card('d12', 'Q (큐)'), card('c13', 'K (케이)')] },
      { k: 'p', text: '여기에 조커 두 장을 더해 모두 54장으로 합니다.' },
    ] },

    { title: '카드 내는 법', blocks: [
      { k: 'p', text: '바닥에 놓인 카드와 무늬가 같거나, 숫자가 같으면 낼 수 있습니다.' },
      { k: 'row', on: { top: 'h5' }, figs: [
        card('h5', '바닥 카드'), ARROW,
        card('h9', '무늬가\n같아요', 'ok'), card('s5', '숫자가\n같아요', 'ok'), card('c8', '둘 다\n달라요', 'no')] },
      { k: 'p', text: '바닥이 하트 5라면, 하트는 아무 숫자나 낼 수 있고 5는 아무 무늬나 낼 수 있습니다.' },
      { k: 'p', text: '한 번에 한 장만 냅니다.' },
    ] },

    { title: '낼 카드가 없을 때', blocks: [
      { k: 'p', text: '낼 카드가 없으면 가운데 뒤집힌 카드 더미(덱)를 눌러 한 장 가져옵니다.' },
      { k: 'row', figs: [{ k: 'back', label: '카드 더미' }, sign('guide_tap', '누르기', 0.7), ARROW, card('c4', '한 장 받음')] },
      { k: 'p', text: '카드를 가져오면 차례가 다음 사람에게 넘어갑니다.' },
      { k: 'p', text: '설정에서 "카드 자동 뽑기"를 켜면 낼 카드가 없을 때 알아서 가져옵니다.', note: true },
    ] },

    { title: '누가 먼저 할까 (패 순서)', blocks: [
      { k: 'p', text: '첫 판은 모두 한 장씩 뽑아, 가장 높은 카드를 뽑은 사람이 먼저 합니다.' },
      { k: 'row', scale: 0.8, figs: [card('jc'), GT, card('jb'), GT, card('h1'), GT, card('h13'), GT, card('h12')] },
      { k: 'row', scale: 0.8, figs: [GT, card('h11'), GT, card('h10'), GT, card('h9'), big('…'), card('h2', '가장 낮음')] },
      { k: 'p', text: '숫자가 같으면 무늬로 정합니다. 왼쪽이 높습니다.' },
      { k: 'row', figs: [sign('suit_spade', undefined, 0.6), GT, sign('suit_diamond', undefined, 0.6), GT,
                         sign('suit_heart', undefined, 0.6), GT, sign('suit_club', undefined, 0.6)] },
      { k: 'p', text: '다음 판부터는 앞 판에서 이긴 사람이 먼저 합니다.' },
    ] },

    { title: '공격 카드', blocks: [
      { k: 'p', text: '공격 카드를 내면 다음 사람이 카드를 여러 장 받아야 합니다.' },
      { k: 'row', figs: [card('h2', '2\n2장'), card('h1', 'A\n3장'), card('s1', '♠ A\n5장'),
                         card('jb', '흑백\n5장'), card('jc', '컬러\n7장')] },
      { k: 'p', text: 'A 가운데 스페이드 A만 5장입니다. 조커는 흑백이 5장, 컬러가 7장입니다.' },
      { k: 'p', text: '오른쪽으로 갈수록 센 카드입니다. 공격이 걸리면 화면에 "공격 +몇 장"이 뜹니다.' },
      { k: 'row', figs: [sign('burst', '공격 표시', 0.9)] },
    ] },

    { title: '공격 막는 법', blocks: [
      { k: 'p', text: '공격을 받으면, 같거나 더 센 공격 카드를 내서 다음 사람에게 넘길 수 있습니다.' },
      { k: 'row', on: { top: 'h2', attack: true }, figs: [
        card('h2', '공격!\n2장'), ARROW,
        card('s2', '다른 2', 'ok'), card('h1', '같은 무늬\nA', 'ok'), card('jb', '조커', 'ok'), card('h9', '공격 카드\n아님', 'no')] },
      { k: 'p', text: '막으면 장수가 합쳐집니다. 2(2장)를 2(2장)로 막으면 다음 사람은 4장을 받습니다.' },
      { k: 'p', text: '막을 때도 무늬나 숫자가 맞아야 합니다. 조커만은 언제나 됩니다.' },
      { k: 'p', text: '못 막으면 카드 더미를 눌러 쌓인 만큼 받고 차례를 넘깁니다.' },
    ] },

    { title: '센 공격은 이렇게 막아요', blocks: [
      { k: 'side', figs: [card('h1'), ARROW, card('d1', undefined, 'ok'), card('s1', undefined, 'ok')],
        title: 'A 는', text: '다른 A 나 조커로 막습니다. 2로는 못 막습니다.' },
      { k: 'side', figs: [card('s1'), ARROW, card('jb', undefined, 'ok'), card('jc', undefined, 'ok')],
        title: '스페이드 A 는', text: '조커로만 막습니다.' },
      { k: 'side', figs: [card('jb'), ARROW, card('jc', undefined, 'ok')],
        title: '흑백 조커는', text: '컬러 조커로만 막습니다.' },
      { k: 'side', figs: [card('jc'), ARROW, sign('guide_no', undefined, 0.8)],
        title: '컬러 조커는', text: '아무도 못 막습니다. 7장을 받아야 합니다.' },
    ] },

    { title: '특별한 카드', blocks: [
      { k: 'side', figs: [card('s11'), sign('guide_skip', undefined, 0.8)],
        title: 'J : 건너뛰기', text: '다음 사람은 쉬고, 그 다음 사람 차례가 됩니다. 둘이서 할 때는 내가 한 번 더 냅니다.' },
      { k: 'side', figs: [card('h12'), sign('arrow', undefined, 0.8, '#ffd84a')],
        title: 'Q : 방향 바꾸기', text: '도는 방향이 반대로 바뀝니다. 판 왼쪽의 화살표가 지금 도는 방향입니다(초록 ↑ 시계, 빨강 ↓ 반시계). 둘이서 할 때는 내가 한 번 더 냅니다.' },
      { k: 'side', figs: [card('d13'), sign('guide_again', undefined, 0.8)],
        title: 'K : 한 번 더', text: '내가 카드를 한 장 더 냅니다.' },
      { k: 'side', figs: [card('c7'), sign('suit_heart', undefined, 0.8)],
        title: '7 : 무늬 바꾸기', text: '원하는 무늬를 고릅니다. 다음 사람은 그 무늬를 내야 합니다.' },
    ] },

    { title: '조커', blocks: [
      { k: 'row', figs: [card('jb', '흑백 조커'), card('jc', '컬러 조커')] },
      { k: 'p', text: '조커는 바닥 카드가 무엇이든 낼 수 있는 가장 센 카드입니다.' },
      { k: 'p', text: '조커 공격이 끝난 뒤에는 다음 사람이 아무 카드나 낼 수 있습니다.' },
      { k: 'p', text: '판을 시작할 때 처음 놓여 있는 카드는 효과가 없습니다. 2나 A가 놓여 있어도 공격이 아닙니다.', note: true },
    ] },

    { title: '원카드!', blocks: [
      { k: 'p', text: '카드가 한 장만 남으면 "원카드!" 단추가 나옵니다. 시간 안에 얼른 누르세요.' },
      { k: 'row', figs: [card('s9', '한 장 남음'), ARROW, sign('guide_tap', '"원카드!" 누르기', 0.9)] },
      { k: 'p', text: '늦으면 벌로 카드 한 장을 받습니다.' },
      { k: 'p', text: '친구가 깜빡하면 "잡았다!" 단추가 나옵니다. 누르면 그 친구가 한 장을 받습니다.' },
      { k: 'p', text: '누르기 바쁘면 설정에서 "원카드 외치기"를 "자동"으로 바꾸세요. 알아서 외쳐 줍니다.', note: true },
    ] },

    { title: '파산', blocks: [
      { k: 'p', text: `손에 든 카드가 ${bankrupt}장이 되면 파산입니다. 그 판에서 빠집니다.` },
      { k: 'row', figs: [{ k: 'back' }, { k: 'back' }, { k: 'back' }, big('…'), ARROW, sign('skull', '파산', 0.9)] },
      { k: 'p', text: '내가 파산하면 그 판은 끝나고, 카드가 가장 적은 사람이 이깁니다.' },
      { k: 'p', text: '친구가 파산하면 남은 사람끼리 계속합니다.' },
      { k: 'p', text: '파산 기준은 게임을 시작할 때 15장, 20장, 25장 중에서 고릅니다.', note: true },
    ] },

    { title: '함께하는 친구들', blocks: [
      { k: 'side', figs: [sign('face_cheolsu_happy', undefined, 1)],
        title: '철수', text: '공격 카드를 아끼지 않습니다. 덤벙대서 원카드를 자주 깜빡합니다.' },
      { k: 'side', figs: [sign('face_younghee_happy', undefined, 1)],
        title: '영희', text: '공격 카드와 조커를 쥐고 있다가 꼭 필요할 때 씁니다.' },
      { k: 'side', figs: [sign('face_dongsu_happy', undefined, 1)],
        title: '동수', text: '무엇을 낼지 아무도 모릅니다. 본인도 모릅니다.' },
      { k: 'p', text: '친구들이 너무 잘하면 난이도를 "초급"으로 바꾸세요. 시작 화면이나 설정(오른쪽 위 톱니바퀴)에서 바꿉니다.', note: true },
    ] },
  ];
}
