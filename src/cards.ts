// ── Cards ───────────────────────────────────────────────────────────────────
import type { Card, CardSuit, PlayerId, Suit } from './types';

export const SUITS: Suit[] = ['s', 'h', 'd', 'c'];
export const SUIT_NAME: Record<Suit, string> = { s: '스페이드', h: '하트', d: '다이아', c: '클로버' };
export const SUIT_SYMBOL: Record<Suit, string> = { s: '♠', h: '♥', d: '◆', c: '♣' };
export const PLAYER_NAME: Record<PlayerId, string> = { me: '나', cheolsu: '철수', younghee: '영희', dongsu: '동수' };

export const JOKER_BLACK = 14;
export const JOKER_COLOR = 15;

export function isJoker(c: Card): boolean { return c.suit === 'x'; }

export function rankLabel(rank: number): string {
  if (rank === 1) return 'A';
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  if (rank >= JOKER_BLACK) return 'JOKER';
  return String(rank);
}

export function cardLabel(c: Card): string {
  if (c.rank === JOKER_COLOR) return '컬러 조커';
  if (c.rank === JOKER_BLACK) return '흑백 조커';
  return SUIT_SYMBOL[c.suit as Suit] + rankLabel(c.rank);
}

export function makeCard(suit: CardSuit, rank: number): Card {
  const id = suit === 'x' ? (rank === JOKER_COLOR ? 'jc' : 'jb') : `${suit}${rank}`;
  return { id, suit, rank };
}

/** 52 cards and the two jokers, in a fixed order. */
export function fullDeck(): Card[] {
  const out: Card[] = [];
  for (const s of SUITS) for (let r = 1; r <= 13; r++) out.push(makeCard(s, r));
  out.push(makeCard('x', JOKER_BLACK), makeCard('x', JOKER_COLOR));
  return out;
}

export function cardFromId(id: string): Card | null {
  if (id === 'jb') return makeCard('x', JOKER_BLACK);
  if (id === 'jc') return makeCard('x', JOKER_COLOR);
  const m = /^([shdc])(\d{1,2})$/.exec(id);
  if (!m) return null;
  const rank = Number(m[2]);
  if (rank < 1 || rank > 13) return null;
  return makeCard(m[1] as Suit, rank);
}

export function shuffle<T>(a: T[], rng: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// ── Attack cards ──────────────────────────────────────────────────────────────
// Levels order the attack cards: a defence must be the same level or higher.
//   2 (+2)  <  A (+3)  <  ♠A (+5)  <  흑백 조커 (+5)  <  컬러 조커 (+7)
export function attackLevel(c: Card): number {
  if (c.rank === JOKER_COLOR) return 5;
  if (c.rank === JOKER_BLACK) return 4;
  if (c.rank === 1) return c.suit === 's' ? 3 : 2;
  if (c.rank === 2) return 1;
  return 0;
}

export function attackDraw(c: Card): number {
  return [0, 2, 3, 5, 5, 7][attackLevel(c)];
}

// ── Deciding who goes first ───────────────────────────────────────────────────
// Everyone draws one card; the highest goes first.
// 컬러 조커 > 흑백 조커 > A > K > Q > J > 10 … 2, ties broken by suit ♠ > ◆ > ♥ > ♣.
const SUIT_ORDER: Record<CardSuit, number> = { x: 4, s: 3, d: 2, h: 1, c: 0 };

export function leadValue(c: Card): number {
  const r = c.rank >= JOKER_BLACK ? c.rank + 10 : (c.rank === 1 ? 14 : c.rank);
  return r * 10 + SUIT_ORDER[c.suit];
}

/** Sort order for the hand on screen: by suit, then rank; jokers last. */
export function handOrder(a: Card, b: Card): number {
  const sa = a.suit === 'x' ? 9 : SUITS.indexOf(a.suit), sb = b.suit === 'x' ? 9 : SUITS.indexOf(b.suit);
  return sa !== sb ? sa - sb : a.rank - b.rank;
}
