// Rule tests and whole-game simulations. Run with: bash tools/test.sh
import type { Action, AiId, Card, GameState, Level, Suit } from '../src/types';
import { attackDraw, attackLevel, cardFromId, fullDeck, handOrder, leadValue } from '../src/cards';
import { DEFAULT_OPTIONS, apply, canPlay, isValidState, newGame, nextAlive, playable, setRng, levelOf } from '../src/game';
import { bestSuit, chooseAction } from '../src/ai';
import { helpPages } from '../src/help';

let passed = 0, failed = 0;
function ok(cond: boolean, msg: string): void {
  if (cond) passed++; else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
function eq<T>(a: T, b: T, msg: string): void {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function section(name: string, fn: () => void): void { console.log(`▶ ${name}`); fn(); }

function seeded(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}
const C = (id: string): Card => cardFromId(id)!;

/** A hand-built position: hands by id, the rest of the pack goes to the deck. */
function position(hands: string[][], top: string, opts: Partial<GameState> = {}): GameState {
  const ais: AiId[] = (['cheolsu', 'younghee', 'dongsu'] as AiId[]).slice(0, hands.length - 1);
  const s = newGame(ais, { ...DEFAULT_OPTIONS });
  const used = new Set<string>([top, ...hands.flat()]);
  s.players.forEach((p, i) => { p.hand = hands[i].map(C); });
  s.discard = [C(top)];
  s.deck = fullDeck().filter(c => !used.has(c.id));
  s.suit = C(top).suit === 'x' ? null : (C(top).suit as Suit);
  s.phase = 'turn'; s.lead = null; s.turn = 0;
  Object.assign(s, opts);
  return s;
}

section('카드', () => {
  eq(fullDeck().length, 54, '54장');
  eq(new Set(fullDeck().map(c => c.id)).size, 54, '겹치는 id 없음');
  eq([C('s2'), C('h1'), C('s1'), C('jb'), C('jc'), C('h5')].map(attackLevel), [1, 2, 3, 4, 5, 0], '공격 서열');
  eq([C('s2'), C('h1'), C('s1'), C('jb'), C('jc'), C('h5')].map(attackDraw), [2, 3, 5, 5, 7, 0], '공격 장수');
  ok(leadValue(C('jc')) > leadValue(C('jb')) && leadValue(C('jb')) > leadValue(C('s1')), '선 뽑기: 조커가 가장 높다');
  ok(leadValue(C('c1')) > leadValue(C('s13')) && leadValue(C('s13')) > leadValue(C('s12')), '선 뽑기: A > K > Q');
  ok(leadValue(C('s9')) > leadValue(C('d9')) && leadValue(C('d9')) > leadValue(C('h9')) && leadValue(C('h9')) > leadValue(C('c9')),
     '선 뽑기: 같은 숫자면 ♠ > ◆ > ♥ > ♣');
  ok(leadValue(C('c3')) > leadValue(C('s2')), '선 뽑기: 숫자가 먼저');
  eq([C('jb'), C('c3'), C('s9'), C('s2'), C('h1')].sort(handOrder).map(c => c.id), ['s2', 's9', 'h1', 'c3', 'jb'], '손패 정렬');
  eq(cardFromId('z9'), null, '없는 카드 id');
});

section('낼 수 있는 카드', () => {
  const s = position([['h5', 's9', 'd5', 'c3', 'jb'], ['h2', 'h3']], 'h9');
  eq(playable(s, 0).map(c => c.id), ['h5', 's9', 'jb'], '같은 무늬·같은 숫자·조커');
  s.suit = 'c';
  eq(playable(s, 0).map(c => c.id), ['s9', 'c3', 'jb'], '7로 바뀐 무늬를 따른다');
  const j = position([['h5', 'c3'], ['h2', 'h3']], 'jb');
  eq(playable(j, 0).length, 2, '공격이 끝난 조커 위에는 아무 카드나');
});

section('공격과 방어', () => {
  const s = position([['h5', 's2', 'h1', 'd1', 'jb', 'h3'], ['c5', 'c6']], 'h2', { attack: 2 });
  eq(playable(s, 0).map(c => c.id), ['s2', 'h1', 'jb'], '2 공격: 다른 2, 같은 무늬 A, 조커로 방어');
  const a = position([['s2', 'h2', 'd1', 's1', 'jb'], ['c5', 'c6']], 'h1', { attack: 3 });
  eq(playable(a, 0).map(c => c.id), ['d1', 's1', 'jb'], 'A 공격: 2로는 못 막는다');
  const sa = position([['h1', 'd1', 's2', 'jb', 'jc'], ['c5', 'c6']], 's1', { attack: 5 });
  eq(playable(sa, 0).map(c => c.id), ['jb', 'jc'], '♠A 공격: 조커만');
  const jb = position([['h1', 's1', 'jc'], ['c5', 'c6']], 'jb', { attack: 5 });
  eq(playable(jb, 0).map(c => c.id), ['jc'], '흑백 조커 공격: 컬러 조커만');
  const jc = position([['h1', 's1', 'jb'], ['c5', 'c6']], 'jc', { attack: 7 });
  eq(playable(jc, 0).length, 0, '컬러 조커는 못 막는다');

  // 공격이 쌓이고, 못 막으면 한꺼번에 받는다.
  const g = position([['s2', 'h9'], ['d2', 'c6', 'c7'], ['h5', 'c9', 'c8']], 'h2', { attack: 2 });
  apply(g, { t: 'play', cardId: 's2' });
  eq(g.attack, 4, '2 + 2');
  eq(g.phase, 'shout', '한 장 남아 외칠 차례');
  apply(g, { t: 'shout' });
  eq(g.turn, 1, '다음 사람');
  apply(g, { t: 'play', cardId: 'd2' });
  eq(g.attack, 6, '2 + 2 + 2');
  eq(g.turn, 2, '세 번째 사람');
  eq(playable(g, 2).length, 0, '막을 카드 없음');
  const ev = apply(g, { t: 'draw' });
  eq(g.players[2].hand.length, 9, '6장 받음');
  eq(g.attack, 0, '공격 끝');
  eq(g.turn, 0, '받으면 차례가 넘어간다');
  ok(ev.some(e => e.t === 'draw' && e.why === 'attack' && e.cards.length === 6), 'draw 이벤트');
  ok(canPlay(g, C('h9')) === false && canPlay(g, C('d9')) === true, '공격이 끝나면 맨 위 카드(◆2)에 맞춘다');
});

section('J, Q, K, 7', () => {
  const j = position([['h11', 'c3', 'c4'], ['c5', 'c6'], ['d5', 'd6'], ['s5', 's6']], 'h9');
  apply(j, { t: 'play', cardId: 'h11' });
  eq(j.turn, 2, 'J: 한 명 건너뜀');
  const q = position([['h12', 'c3', 'c4'], ['c5', 'c6'], ['d5', 'd6'], ['s5', 's6']], 'h9');
  apply(q, { t: 'play', cardId: 'h12' });
  eq([q.dir, q.turn], [-1, 3], 'Q: 방향이 바뀐다');
  const q2 = position([['h12', 'c3', 'c4'], ['c5', 'c6']], 'h9');
  apply(q2, { t: 'play', cardId: 'h12' });
  eq(q2.turn, 0, 'Q: 둘이면 한 번 더');
  const j2 = position([['h11', 'c3', 'c4'], ['c5', 'c6']], 'h9');
  apply(j2, { t: 'play', cardId: 'h11' });
  eq(j2.turn, 0, 'J: 둘이면 한 번 더');
  const k = position([['h13', 'c3', 'c4'], ['c5', 'c6'], ['d5', 'd6']], 'h9');
  apply(k, { t: 'play', cardId: 'h13' });
  eq(k.turn, 0, 'K: 한 번 더');
  const k1 = position([['h13', 'c3', 'c4'], ['c5', 'c6'], ['d5', 'd6']], 'h2', { attack: 2 });
  eq(canPlay(k1, C('h13')), false, '공격받는 중에는 K 를 못 낸다');

  const s7 = position([['h7', 'c3', 'c4'], ['c5', 'c6']], 'h9');
  apply(s7, { t: 'play', cardId: 'h7' });
  eq(s7.phase, 'chooseSuit', '7: 무늬 고르기');
  eq(s7.turn, 0, '고를 때까지 내 차례');
  apply(s7, { t: 'chooseSuit', suit: 'c' });
  eq([s7.suit, s7.phase, s7.turn], ['c', 'turn', 1], '고른 무늬로 바뀌고 차례가 넘어간다');
  const a7 = position([['c3', 'c4', 'c9'], ['h7', 'd5', 'd6']], 'h9', { turn: 1 });
  apply(a7, { t: 'play', cardId: 'h7', suit: 'd' });
  eq([a7.suit, a7.turn], ['d', 0], 'AI 는 낼 때 무늬를 정한다');
  // 7 로 한 장이 되면 무늬를 고른 다음 외친다.
  const b7 = position([['h7', 'c3'], ['c5', 'c6']], 'h9');
  apply(b7, { t: 'play', cardId: 'h7' });
  eq(b7.phase, 'chooseSuit', '먼저 무늬');
  apply(b7, { t: 'chooseSuit', suit: 's' });
  eq(b7.phase, 'shout', '그다음 원카드');
});

section('원카드 외치기', () => {
  const s = position([['h5', 'c3'], ['c5', 'c6', 'c7']], 'h9');
  apply(s, { t: 'play', cardId: 'h5' });
  eq(s.phase, 'shout', '한 장 남으면 외칠 차례');
  const ev = apply(s, { t: 'shoutTimeout' });
  eq(s.players[0].hand.length, 2, '못 외치면 한 장 받는다');
  ok(ev.some(e => e.t === 'draw' && e.why === 'missed'), 'missed 이벤트');
  eq([s.phase, s.turn], ['turn', 1], '차례는 넘어간다');

  const auto = position([['h5', 'c3'], ['c5', 'c6', 'c7']], 'h9');
  auto.options.autoShout = true;
  apply(auto, { t: 'play', cardId: 'h5' });
  eq([auto.phase, auto.players[0].shouted], ['turn', true], '자동 외치기');

  // AI 가 까먹으면 잡을 수 있다.
  setRng(() => 0);                       // 0 < 까먹을 확률 → 반드시 까먹는다
  const f = position([['c3', 'c4', 'c9'], ['h5', 'd6']], 'h9', { turn: 1 });
  apply(f, { t: 'play', cardId: 'h5' });
  eq([f.phase, f.shoutFor], ['catch', 1], '까먹음');
  apply(f, { t: 'catch' });
  eq(f.players[1].hand.length, 2, '잡히면 한 장 받는다');
  eq([f.phase, f.turn], ['turn', 0], '내 차례');
  const f2 = position([['c3', 'c4', 'c9'], ['h5', 'd6']], 'h9', { turn: 1 });
  apply(f2, { t: 'play', cardId: 'h5' });
  apply(f2, { t: 'catchTimeout' });
  eq([f2.players[1].hand.length, f2.phase, f2.turn], [1, 'turn', 0], '못 잡으면 그대로');
  setRng(() => 0.999);
  const f3 = position([['c3', 'c4', 'c9'], ['h5', 'd6']], 'h9', { turn: 1 });
  const ev3 = apply(f3, { t: 'play', cardId: 'h5' });
  ok(ev3.some(e => e.t === 'onecard' && e.player === 1) && f3.phase === 'turn', 'AI 가 외침');
});

section('판이 끝남', () => {
  const s = position([['h5'], ['c5', 'c6', 'c7'], ['d5']], 'h9');
  const ev = apply(s, { t: 'play', cardId: 'h5' });
  eq([s.phase, s.winner, s.reason], ['over', 0, 'empty'], '손패를 털면 승리');
  eq([s.wins, s.penalty], [[1, 0, 0], [0, 3, 1]], '승수와 벌점');
  ok(ev.some(e => e.t === 'over'), 'over 이벤트');
  apply(s, { t: 'nextRound' });
  eq([s.phase, s.round, s.turn, s.leader], ['turn', 2, 0, 0], '다음 판은 이긴 사람이 선');
  eq(s.players.map(p => p.hand.length), [7, 7, 7], '다시 돌림');
  ok(isValidState(s), '새 판의 상태가 온전하다');

  // 마지막 카드가 공격 카드여도 이긴다.
  const w = position([['h2'], ['c5', 'c6']], 'h9');
  apply(w, { t: 'play', cardId: 'h2' });
  eq([w.phase, w.attack], ['over', 0], '공격 카드로 끝내기');
});

section('파산', () => {
  const hand = fullDeck().filter(c => c.suit === 'c' || (c.suit === 'd' && c.rank <= 5)).map(c => c.id);   // 18장
  const s = position([['h5', 'h6', 'h8'], hand, ['s5', 's6', 's8']], 'h1', { attack: 3, turn: 1 });
  eq(playable(s, 1).map(c => c.id), ['d1', 'c1'], '방어할 수는 있다');
  const ev = apply(s, { t: 'draw' });
  ok(ev.some(e => e.t === 'bankrupt' && e.player === 1), '20장을 넘겨 파산');
  eq([s.players[1].out, s.players[1].hand.length], [true, 0], '손패는 덱으로 돌아간다');
  eq([s.phase, s.turn], ['turn', 2], '남은 사람끼리 계속');
  eq(nextAlive(s, 2, 1), 0, '파산한 사람은 건너뛴다');
  ok(isValidState(s), '상태가 온전하다');

  const two = position([['h5', 'h6', 'h8'], hand], 'h1', { attack: 3, turn: 1 });
  apply(two, { t: 'draw' });
  eq([two.phase, two.winner, two.reason], ['over', 0, 'lastStanding'], '혼자 남으면 승리');

  const me = position([hand, ['h5', 'h6', 'h8'], ['s5', 's6']], 'h1', { attack: 3, turn: 0 });
  apply(me, { t: 'draw' });
  eq([me.phase, me.winner, me.reason], ['over', 2, 'meBankrupt'], '내가 파산하면 판이 끝나고 손패가 가장 적은 사람이 이긴다');
  eq(me.penalty[0], 21, '벌점은 손패 장수');

  const off = position([hand, ['h5', 'h6', 'h8']], 'h1', { attack: 3, turn: 0 });
  off.options.bankrupt = 0;
  apply(off, { t: 'draw' });
  eq([off.phase, off.players[0].hand.length], ['turn', 21], '파산 끄기');
});

section('덱이 떨어지면 버린 카드를 섞어 쓴다', () => {
  const s = position([['h5', 'c3', 'c4'], ['c5', 'c6', 'c7']], 'h9');
  s.discard = [...s.deck.splice(0), ...s.discard];
  eq(s.deck.length, 0, '덱이 빔');
  const top = s.discard[s.discard.length - 1].id;
  const ev = apply(s, { t: 'draw' });
  ok(ev.some(e => e.t === 'reshuffle'), 'reshuffle 이벤트');
  eq([s.discard.length, s.discard[0].id], [1, top], '맨 위 카드만 남는다');
  eq(s.players[0].hand.length, 4, '한 장 뽑음');
  ok(isValidState(s), '상태가 온전하다');
  // 모든 카드가 손에 있으면 뽑을 것이 없다.
  const e = position([['h5', 'c3'], ['c5', 'c6']], 'h9');
  e.options.bankrupt = 0;
  e.players[1].hand.push(...e.deck.splice(0));
  apply(e, { t: 'draw' });
  eq([e.players[0].hand.length, e.turn], [2, 1], '뽑을 카드가 없으면 차례만 넘어간다');
  eq(e.phase, 'turn', '한 명이 넘겼다고 끝나지는 않는다');
  e.players[1].hand = e.players[1].hand.filter(c => c.suit !== 'h' && c.rank !== 9 && c.suit !== 'x');
  e.deck = [];
  e.discard = [...fullDeck().filter(c => !e.players.some(p => p.hand.some(h => h.id === c.id)) && c.id !== 'h9'), C('h9')];
  e.discard.splice(0, e.discard.length - 1);                       // 맨 위 한 장만 남긴 판(검증용 상태는 아니다)
  apply(e, { t: 'draw' });
  eq([e.phase, e.reason, e.winner], ['over', 'stalemate', 0], '모두가 못 내고 못 뽑으면 손패가 적은 사람이 이긴다');
});

section('선 뽑기', () => {
  setRng(seeded(7));
  const s = newGame(['cheolsu', 'younghee', 'dongsu'], { ...DEFAULT_OPTIONS });
  eq([s.phase, s.lead!.cards.length], ['lead', 12], '12장을 펼친다');
  ok(isValidState(s), 'lead 상태가 온전하다');
  apply(s, { t: 'play', cardId: 's1' });
  eq(s.phase, 'lead', '뽑기 전에는 다른 행동이 안 먹힌다');
  const ev = apply(s, { t: 'leadPick', index: 3 });
  eq(s.phase, 'leadDone', '모두 뽑음');
  eq(new Set(s.lead!.picks).size, 4, '서로 다른 카드');
  eq(s.lead!.picks[0], 3, '내가 고른 카드');
  const vals = s.lead!.picks.map(i => leadValue(s.lead!.cards[i]));
  eq(s.lead!.winner, vals.indexOf(Math.max(...vals)), '가장 높은 카드가 선');
  ok(ev.filter(e => e.t === 'leadPick').length === 4 && ev.some(e => e.t === 'leadWinner'), '이벤트');
  ok(isValidState(s), 'leadDone 상태가 온전하다');
  const winner = s.lead!.winner;
  apply(s, { t: 'deal' });
  eq([s.phase, s.turn, s.leader], ['turn', winner, winner], '선부터 시작');
  eq(s.players.map(p => p.hand.length), [7, 7, 7, 7], '7장씩');
  eq(s.deck.length, 54 - 28 - 1, '덱');
  ok(s.discard[0].suit !== 'x', '첫 카드는 조커가 아니다');
  ok(isValidState(s), '상태가 온전하다');
});

section('저장 검증', () => {
  setRng(seeded(11));
  const s = newGame(['cheolsu'], { ...DEFAULT_OPTIONS });
  apply(s, { t: 'leadPick', index: 0 });
  apply(s, { t: 'deal' });
  const copy = JSON.parse(JSON.stringify(s)) as GameState;
  ok(isValidState(copy), 'JSON 왕복');
  const dup = JSON.parse(JSON.stringify(s)) as GameState;
  dup.players[0].hand[0] = dup.players[1].hand[0];
  ok(!isValidState(dup), '겹친 카드는 거절');
  const miss = JSON.parse(JSON.stringify(s)) as GameState;
  miss.deck.pop();
  ok(!isValidState(miss), '빠진 카드는 거절');
  const bad = JSON.parse(JSON.stringify(s)) as GameState;
  bad.turn = 5;
  ok(!isValidState(bad), '없는 차례는 거절');
  ok(!isValidState(null) && !isValidState({}) && !isValidState('x'), '엉뚱한 값은 거절');
});

section('AI', () => {
  setRng(seeded(3));
  eq(bestSuit([C('h5'), C('c3'), C('c4'), C('jb')], 'h'), 'c', '가장 많은 무늬');
  eq(bestSuit([C('jb')], 'd'), 'd', '무늬가 없으면 원래 무늬');
  const d = position([['c3'], ['d5', 'd6']], 'h9', { turn: 1 });
  eq(chooseAction(d, 1), { t: 'draw' }, '낼 카드가 없으면 뽑는다');
  const w = position([['c3', 'c4'], ['h5']], 'h9', { turn: 1 });
  eq(chooseAction(w, 1), { t: 'play', cardId: 'h5' }, '낼 수 있으면 낸다');
  const def = position([['c3', 'c4'], ['s2', 'jc', 'd9']], 'h2', { turn: 1, attack: 2 });
  eq(chooseAction(def, 1), { t: 'play', cardId: 's2' }, '약한 카드로 방어한다');
  const sev = position([['c3', 'c4'], ['h7', 'd9', 'd3']], 'h9', { turn: 1 });
  eq(chooseAction(sev, 1), { t: 'play', cardId: 'h7', suit: 'd' }, '7 은 가장 많은 무늬로');
  // 다음 사람이 한 장이면 공격 카드를 쓴다(신중한 영희도).
  const stop = position([['c3'], ['h5', 'h1', 'd9', 'd3']], 'h9', { turn: 1 });
  stop.players[1].id = 'younghee';
  eq(chooseAction(stop, 1), { t: 'play', cardId: 'h1' }, '끝내려는 사람을 막는다');
});

section('끝까지 돌려 보기(2000판)', () => {
  let turns = 0, bankrupts = 0, reshuffles = 0, forgot = 0;
  const wins = [0, 0, 0, 0];
  const reasons: Record<string, number> = {};
  for (let g = 0; g < 2000; g++) {
    const r = seeded(1000 + g);
    setRng(r);
    const nAi = 1 + (g % 3);
    const s = newGame((['cheolsu', 'younghee', 'dongsu'] as AiId[]).slice(0, nAi),
                      // 파산 기준은 게임에서 고를 수 있는 세 값만 쓴다. 파산을 끈 판(0)은 화면에서 고를 수 없고, 공격 카드가 돌며
                      // 끝나지 않는 일이 있어(README) 2만 수 안에 끝난다는 보장이 없다.
                      { handSize: g % 2 ? 5 : 7, bankrupt: [20, 15, 25][g % 3], autoShout: g % 5 === 0, level: (g % 3) as Level });
    apply(s, { t: 'leadPick', index: Math.floor(r() * 12) });
    apply(s, { t: 'deal' });
    let steps = 0, okState = true;
    for (let round = 0; round < 2 && okState; round++) {
      while (s.phase !== 'over') {
        let a: Action;
        if (s.phase === 'turn') {
          a = chooseAction(s, s.turn);            // 사람 자리도 AI 가 둔다
          if (s.turn === 0 && a.t === 'play' && a.suit && r() < 0.5) a = { t: 'play', cardId: a.cardId };
        } else if (s.phase === 'chooseSuit') a = { t: 'chooseSuit', suit: (['s', 'h', 'd', 'c'] as Suit[])[Math.floor(r() * 4)] };
        else if (s.phase === 'shout') a = r() < 0.7 ? { t: 'shout' } : { t: 'shoutTimeout' };
        else a = r() < 0.5 ? { t: 'catch' } : { t: 'catchTimeout' };
        const before = JSON.stringify(s);
        const ev = apply(s, a);
        for (const e of ev) {
          if (e.t === 'bankrupt') bankrupts++;
          if (e.t === 'reshuffle') reshuffles++;
          if (e.t === 'forgot') forgot++;
        }
        if (JSON.stringify(s) === before || !isValidState(s) || ++steps > 20000) { okState = false; break; }
      }
      if (!okState) break;
      reasons[s.reason!] = (reasons[s.reason!] || 0) + 1;
      wins[s.winner]++;
      turns += steps;
      if (round === 0) apply(s, { t: 'nextRound' });
    }
    if (!okState) { ok(false, `판 ${g}: 상태가 깨지거나 멈춤 (phase ${s.phase})`); break; }
  }
  ok(true, '2000판 완주');
  console.log(`   평균 ${(turns / 4000).toFixed(0)}수, 승 ${wins.join('/')}, 끝난 이유 ${JSON.stringify(reasons)}, 파산 ${bankrupts}, 다시 섞기 ${reshuffles}, 까먹음 ${forgot}`);
  ok((reasons.empty || 0) > 3000, '대부분 손패를 털어 끝난다');
});

section('난이도', () => {
  // 사람 자리는 늘 같은 대역(중급)이 두고 상대의 난이도만 바꿔, 사람이 이기는 비율이 초급 > 중급 > 고급 인지 본다.
  const rate = (level: Level, ais: AiId[], games: number): number => {
    setRng(seeded(7));
    let wins = 0;
    for (let g = 0; g < games; g++) {
      const s = newGame(ais, { ...DEFAULT_OPTIONS, level });
      apply(s, { t: 'leadPick', index: 0 });
      apply(s, { t: 'deal' });
      let steps = 0;
      while (s.phase !== 'over' && steps++ < 20000) {
        if (s.phase === 'turn') apply(s, s.turn === 0 ? chooseAction(s, 0, 1) : chooseAction(s, s.turn));
        else if (s.phase === 'chooseSuit') apply(s, { t: 'chooseSuit', suit: 'h' });
        else if (s.phase === 'shout') apply(s, { t: 'shout' });
        else apply(s, { t: 'catch' });
      }
      if (!isValidState(s) || s.phase !== 'over') ok(false, `난이도 ${level}: 판이 끝나지 않거나 상태가 깨짐`);
      if (s.winner === 0) wins++;
    }
    return wins / games;
  };
  for (const ais of [['cheolsu'], ['cheolsu', 'younghee', 'dongsu']] as AiId[][]) {
    const [easy, mid, hard] = ([0, 1, 2] as Level[]).map(l => rate(l, ais, 1500));
    console.log(`   ${ais.length + 1}인 판에서 사람이 이기는 비율: 초급 ${(easy * 100).toFixed(0)}%, 중급 ${(mid * 100).toFixed(0)}%, 고급 ${(hard * 100).toFixed(0)}%`);
    ok(easy > mid + 0.08, `${ais.length + 1}인: 초급이 중급보다 뚜렷이 쉽다 (${easy} vs ${mid})`);
    ok(mid > hard + 0.03, `${ais.length + 1}인: 고급이 중급보다 어렵다 (${mid} vs ${hard})`);
  }
  // 난이도가 없는 예전 저장은 중급으로 읽고, 범위를 벗어난 값은 깨진 저장으로 본다.
  setRng(seeded(3));
  const old = position([['c3'], ['c4']], 'h5');
  delete old.options.level;
  ok(isValidState(old) && levelOf(old) === 1, '예전 저장은 중급');
  const bad = position([['c3'], ['c4']], 'h5');
  (bad.options as { level: number }).level = 5;
  ok(!isValidState(bad), '범위를 벗어난 난이도');
  // 초급이라도 마지막 한 장이 맞으면 반드시 낸다(이길 수 있는 판을 실수로 버리지 않는다).
  const last = position([['c3'], ['h9']], 'h5', { turn: 1 });
  last.options.level = 0;
  let always = true;
  for (let i = 0; i < 300; i++) if (chooseAction(last, 1).t !== 'play') always = false;
  ok(always, '초급도 마지막 카드는 낸다');
});

section('도움말의 그림 예시는 실제 규칙과 같다', () => {
  // Every row that names the table card (`on`) is replayed against canPlay: a card
  // marked ○ must be playable there and a card marked ✕ must not.
  let rows = 0, marks = 0;
  const pages = helpPages(20);
  for (const page of pages) {
    for (const b of page.blocks) {
      const figs = b.k === 'p' ? [] : b.figs;
      for (const f of figs) if (f.k === 'card') ok(cardFromId(f.id) !== null, `${page.title}: 없는 카드 ${f.id}`);
      if (b.k !== 'row' || !b.on) continue;
      rows++;
      const top = C(b.on.top);
      const s = position([['c3'], ['c4']], b.on.top, { attack: b.on.attack ? attackDraw(top) : 0 });
      for (const f of b.figs) {
        if (f.k !== 'card' || !f.mark) continue;
        marks++;
        eq(canPlay(s, C(f.id)), f.mark === 'ok', `${page.title}: ${b.on.top} 위에 ${f.id}`);
      }
    }
  }
  ok(rows >= 2 && marks >= 7, `검사한 예시 ${rows}줄 ${marks}장`);
  // "센 공격은 이렇게 막아요" 쪽의 그림: 왼쪽 카드의 공격을 오른쪽 ○ 카드가 막는다.
  const strong = pages.find(p => p.title === '센 공격은 이렇게 막아요')!;
  for (const b of strong.blocks) {
    if (b.k !== 'side' || b.figs[0].k !== 'card') continue;
    const topId = b.figs[0].id;
    const s = position([['c3'], ['c4']], topId, { attack: attackDraw(C(topId)) });
    for (const f of b.figs.slice(1)) if (f.k === 'card' && f.mark) eq(canPlay(s, C(f.id)), f.mark === 'ok', `${topId} 를 ${f.id} 로 막기`);
  }
  // 글로만 적은 규칙도 확인한다.
  const a = position([['c3'], ['c4']], 'h1', { attack: 3 });
  eq(canPlay(a, C('h2')), false, 'A 는 2 로 못 막는다');
  const jc = position([['c3'], ['c4']], 'jc', { attack: 7, suit: null });
  eq(playable(jc, 0).length + fullDeck().filter(c => c.id !== 'jc' && canPlay(jc, c)).length, 0, '컬러 조커는 아무도 못 막는다');
  const jb = position([['c3'], ['c4']], 'jb', { attack: 5, suit: null });
  eq(fullDeck().filter(c => c.id !== 'jb' && canPlay(jb, c)).map(c => c.id), ['jc'], '흑백 조커는 컬러 조커로만');
  const sa = position([['c3'], ['c4']], 's1', { attack: 5 });
  eq(fullDeck().filter(c => c.id !== 's1' && canPlay(sa, c)).map(c => c.id), ['jb', 'jc'], '♠A 는 조커로만');
  const free = position([['c3'], ['c4']], 'jb', { attack: 0, suit: null });
  eq(fullDeck().filter(c => c.id !== 'jb' && canPlay(free, c)).length, 53, '조커 공격이 끝나면 아무 카드나');
  ok(leadValue(C('jc')) > leadValue(C('jb')) && leadValue(C('jb')) > leadValue(C('h1')) && leadValue(C('h1')) > leadValue(C('h13'))
     && leadValue(C('h3')) > leadValue(C('h2')), '패 순서: 컬러 조커 > 흑백 조커 > A > K … > 2');
  ok(leadValue(C('s5')) > leadValue(C('d5')) && leadValue(C('d5')) > leadValue(C('h5')) && leadValue(C('h5')) > leadValue(C('c5')),
     '무늬 순서: ♠ > ◆ > ♥ > ♣');
});

console.log(`\nTests: ${passed + failed}  Passed: ${passed}  Failed: ${failed}`);
if (failed > 0) process.exit(1);
