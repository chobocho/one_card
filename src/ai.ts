// ── AI players ──────────────────────────────────────────────────────────────
// Three characters share one evaluator and differ in how they weigh things.
//   철수  공격적: 공격 카드를 아끼지 않고, 원카드를 자주 까먹는다
//   영희  신중함: 공격 카드와 조커를 방어용으로 쥐고 있다가 결정적일 때 쓴다
//   동수  엉뚱함: 반쯤은 기분대로 낸다
//
// 난이도 (GameOptions.level) changes how well all three play, on top of their character:
//   초급  실수를 한다: 가끔 아무 카드나 내고, 낼 수 있는데 뽑고, 공격을 못 막고, 끝내려는 사람을 내버려 둔다
//   중급  성격대로 둔다 (기준)
//   고급  실수가 없고, 나온 카드를 세어 무늬를 고르며, 누가 끝내려 하면 자리와 상관없이 막는다
// The numbers in LEVELS were tuned by simulation (tests/game.test.ts, "난이도").
import type { Action, AiId, Card, GameState, Level, Suit } from './types';
import { SUITS, attackLevel, isJoker } from './cards';
import { levelOf, nextAlive, playable, random } from './game';

interface Persona {
  aggression: number;   // bonus for attacking right away
  hoard: number;        // reluctance to spend attack cards / jokers while nobody is close to winning
  noise: number;        // random jitter added to every score
}

const PERSONA: Record<AiId, Persona> = {
  cheolsu: { aggression: 5, hoard: 0.5, noise: 1.5 },
  younghee: { aggression: 1, hoard: 4, noise: 0.5 },
  dongsu: { aggression: 2.5, hoard: 1.5, noise: 6 },
};

/** The stand-in for the human seat in simulations and tests: a steady, middling player. */
const STANDIN: Persona = { aggression: 2.5, hoard: 2, noise: 1 };

/**
 * 고급 pulls every character three quarters of the way towards this style, so 철수
 * stops throwing attack cards away and 동수 stops guessing, while each keeps a trace
 * of their manner. The style itself came out of a grid search over aggression and
 * hoard (0, 2, 5, 9 each; 3000 rounds per cell against the stand-in): holding the
 * attack cards and jokers back for defence, and for the moment someone is about to
 * go out, won clearly more often than spending them early.
 */
const HARD_STYLE: Persona = { aggression: 0, hoard: 6, noise: 0.3 };
const HARD_PULL = 0.75;

interface LevelTuning {
  noiseMul: number;     // multiplies the persona's jitter
  noiseAdd: number;     // extra jitter for everyone
  blunder: number;      // chance to play a random legal card instead of the best one
  lazyDraw: number;     // chance to draw although a card could be played (never under attack)
  missDefence: number;  // chance to take the attack although it could be passed on
  stopNext: number;     // weight of "the next player is about to go out" (1 = 중급)
  stopAny: number;      // bonus for attacking when anyone at all is about to go out
  count: boolean;       // count the cards already played when choosing a suit
  flex: number;         // weight of keeping follow-up cards in hand
}

export const LEVELS: Record<Level, LevelTuning> = {
  0: { noiseMul: 1.5, noiseAdd: 5, blunder: 0.22, lazyDraw: 0.10, missDefence: 0.25, stopNext: 0, stopAny: 0, count: false, flex: 0.5 },
  1: { noiseMul: 1, noiseAdd: 0, blunder: 0, lazyDraw: 0, missDefence: 0, stopNext: 1, stopAny: 0, count: false, flex: 1.2 },
  2: { noiseMul: 0.3, noiseAdd: 0, blunder: 0, lazyDraw: 0, missDefence: 0, stopNext: 1.4, stopAny: 5, count: true, flex: 1.6 },
};

/** The suit this hand holds most of (ties: first in ♠♥◆♣ order). */
export function bestSuit(hand: Card[], fallback: Suit): Suit {
  let best: Suit = fallback, bestN = -1;
  for (const s of SUITS) {
    const n = hand.filter(c => c.suit === s).length;
    if (n > bestN || (n === bestN && s === fallback)) { best = s; bestN = n; }
  }
  return bestN <= 0 ? fallback : best;
}

/**
 * 고급: the suit to name with a 7. Mostly the suit held most, but among near-equal
 * suits the one the others are least likely to hold. A suit's 13 cards are either
 * in my hand, on the discard pile, or unseen (deck and other hands); the fewer
 * unseen, the harder it is for the next players to follow. O(hand + discard).
 */
function countedSuit(s: GameState, hand: Card[], fallback: Suit): Suit {
  const mine: Record<Suit, number> = { s: 0, h: 0, d: 0, c: 0 };
  const seen: Record<Suit, number> = { s: 0, h: 0, d: 0, c: 0 };
  for (const c of hand) if (!isJoker(c)) { mine[c.suit as Suit]++; seen[c.suit as Suit]++; }
  for (const c of s.discard) if (!isJoker(c)) seen[c.suit as Suit]++;
  let best: Suit = fallback, bestV = -Infinity;
  for (const k of SUITS) {
    if (mine[k] === 0 && hand.some(c => !isJoker(c))) continue;          // never name a suit I cannot follow myself
    const v = mine[k] * 3 - (13 - seen[k]) * 0.35 + (k === fallback ? 0.1 : 0);
    if (v > bestV) { bestV = v; best = k; }
  }
  return best;
}

function suitFor(s: GameState, level: Level, rest: Card[], fallback: Suit): Suit {
  if (level === 0 && random() < 0.5) return SUITS[Math.floor(random() * 4)];   // 초급: half the time any suit at all
  return LEVELS[level].count ? countedSuit(s, rest, fallback) : bestSuit(rest, fallback);
}

/** What player `pi` does now. `level` overrides the game's 난이도 (the simulations use it for the stand-in human). */
export function chooseAction(s: GameState, pi: number, level: Level = levelOf(s)): Action {
  const me = s.players[pi];
  const tune = LEVELS[level];
  let persona = PERSONA[me.id as AiId] || STANDIN;
  if (level === 2 && me.id !== 'me') {
    const k = HARD_PULL, mix = (a: number, b: number): number => a + (b - a) * k;
    persona = { aggression: mix(persona.aggression, HARD_STYLE.aggression), hoard: mix(persona.hoard, HARD_STYLE.hoard),
                noise: mix(persona.noise, HARD_STYLE.noise) };
  }
  const options = playable(s, pi);
  if (options.length === 0) return { t: 'draw' };

  const underAttack = s.attack > 0;
  // 초급 mistakes. Going out is never thrown away: a last card that fits is always played.
  if (me.hand.length > 1) {
    if (underAttack ? random() < tune.missDefence : random() < tune.lazyDraw) return { t: 'draw' };
  }

  const nextHand = s.players[nextAlive(s, pi, 1)].hand.length;
  const danger = Math.min(...s.players.filter((p, i) => i !== pi && !p.out).map(p => p.hand.length));

  let best: Card = options[0], bestScore = -Infinity;
  if (me.hand.length > 1 && random() < tune.blunder) {
    best = options[Math.floor(random() * options.length)];
  } else {
    for (const c of options) {
      const rest = me.hand.filter(h => h.id !== c.id);
      let score = 10;

      // Keep the hand flexible: prefer a play that leaves follow-ups of the same suit or rank.
      const suitAfter: Suit | null = isJoker(c) ? null : (c.rank === 7 ? bestSuit(rest, c.suit as Suit) : (c.suit as Suit));
      const follow = rest.filter(h => isJoker(h) || suitAfter === null || h.suit === suitAfter || h.rank === c.rank).length;
      score += follow * tune.flex;

      if (rest.length === 0) score += 1000;                       // going out wins the round

      const lv = attackLevel(c);
      if (lv > 0) {
        if (underAttack) {
          score += 30 - lv * 2;                                   // always defend, with the weakest card that works
        } else {
          score += persona.aggression;
          score -= persona.hoard * (isJoker(c) ? 2.2 : 1) * (danger > 3 ? 1 : 0);
          if (nextHand <= 2) score += 12 * tune.stopNext;         // stop the player who is about to go out
          else if (danger <= 2) score += tune.stopAny;            // 고급: the cards pile up towards them anyway
          if (rest.length <= 2) score += 4;
        }
      }
      if (c.rank === 13) {                                        // K needs a second card to be worth it
        const hasFollow = rest.some(h => isJoker(h) || h.suit === c.suit || h.rank === 13);
        score += hasFollow ? 6 : -8;
      }
      if (c.rank === 11) score += nextHand <= 2 ? 8 * tune.stopNext : 1.5;   // J past a player who is nearly out
      if (c.rank === 12) score += nextHand <= 2 ? 6 * tune.stopNext : 1;
      if (c.rank === 7) {
        // A 7 is the way out when stuck; do not waste it while other cards fit.
        score += options.length <= 2 ? 4 : -3;
      }
      score += random() * (persona.noise * tune.noiseMul + tune.noiseAdd);
      if (score > bestScore) { bestScore = score; best = c; }
    }
  }

  if (best.rank === 7) {
    const rest = me.hand.filter(h => h.id !== best.id);
    return { t: 'play', cardId: best.id, suit: suitFor(s, level, rest, best.suit as Suit) };
  }
  return { t: 'play', cardId: best.id };
}
