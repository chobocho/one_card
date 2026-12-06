// ── AI players ──────────────────────────────────────────────────────────────
// Three characters share one evaluator and differ in how they weigh things.
//   철수  공격적: 공격 카드를 아끼지 않고, 원카드를 자주 까먹는다
//   영희  신중함: 공격 카드와 조커를 방어용으로 쥐고 있다가 결정적일 때 쓴다
//   동수  엉뚱함: 반쯤은 기분대로 낸다
import type { Action, AiId, Card, GameState, Suit } from './types';
import { SUITS, attackLevel, isJoker } from './cards';
import { nextAlive, playable, random } from './game';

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

/** The suit this hand holds most of (ties: first in ♠♥◆♣ order). */
export function bestSuit(hand: Card[], fallback: Suit): Suit {
  let best: Suit = fallback, bestN = -1;
  for (const s of SUITS) {
    const n = hand.filter(c => c.suit === s).length;
    if (n > bestN || (n === bestN && s === fallback)) { best = s; bestN = n; }
  }
  return bestN <= 0 ? fallback : best;
}

export function chooseAction(s: GameState, pi: number): Action {
  const me = s.players[pi];
  const persona = PERSONA[me.id as AiId] || PERSONA.dongsu;
  const options = playable(s, pi);
  if (options.length === 0) return { t: 'draw' };

  const nextHand = s.players[nextAlive(s, pi, 1)].hand.length;
  const danger = Math.min(...s.players.filter((p, i) => i !== pi && !p.out).map(p => p.hand.length));
  const underAttack = s.attack > 0;

  let best: Card = options[0], bestScore = -Infinity;
  for (const c of options) {
    const rest = me.hand.filter(h => h.id !== c.id);
    let score = 10;

    // Keep the hand flexible: prefer a play that leaves follow-ups of the same suit or rank.
    const suitAfter: Suit | null = isJoker(c) ? null : (c.rank === 7 ? bestSuit(rest, c.suit as Suit) : (c.suit as Suit));
    const follow = rest.filter(h => isJoker(h) || suitAfter === null || h.suit === suitAfter || h.rank === c.rank).length;
    score += follow * 1.2;

    if (rest.length === 0) score += 1000;                       // going out wins the round

    const lv = attackLevel(c);
    if (lv > 0) {
      if (underAttack) {
        score += 30 - lv * 2;                                   // always defend, with the weakest card that works
      } else {
        score += persona.aggression;
        score -= persona.hoard * (isJoker(c) ? 2.2 : 1) * (danger > 3 ? 1 : 0);
        if (nextHand <= 2) score += 12;                         // stop the player who is about to go out
        if (rest.length <= 2) score += 4;
      }
    }
    if (c.rank === 13) {                                        // K needs a second card to be worth it
      const hasFollow = rest.some(h => isJoker(h) || h.suit === c.suit || h.rank === 13);
      score += hasFollow ? 6 : -8;
    }
    if (c.rank === 11) score += nextHand <= 2 ? 8 : 1.5;        // J past a player who is nearly out
    if (c.rank === 12) score += nextHand <= 2 ? 6 : 1;
    if (c.rank === 7) {
      // A 7 is the way out when stuck; do not waste it while other cards fit.
      score += options.length <= 2 ? 4 : -3;
    }
    score += random() * persona.noise;
    if (score > bestScore) { bestScore = score; best = c; }
  }

  if (best.rank === 7) {
    const rest = me.hand.filter(h => h.id !== best.id);
    return { t: 'play', cardId: best.id, suit: bestSuit(rest, best.suit as Suit) };
  }
  return { t: 'play', cardId: best.id };
}
