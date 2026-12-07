// ── Game rules ──────────────────────────────────────────────────────────────
// The whole game is a state machine: apply(state, action) mutates the state and
// returns the events that happened, which the UI turns into animation and sound.
// Nothing here touches the DOM or timers, so a saved state can be resumed at any
// point and the rules can be tested under Node.
import type { Action, AiId, Card, GameEvent, GameOptions, GameState, Level, PlayerId, Suit } from './types';
import { attackDraw, attackLevel, fullDeck, isJoker, leadValue, shuffle } from './cards';

let rng: () => number = Math.random;
/** Tests swap in a seeded generator. */
export function setRng(fn: () => number): void { rng = fn; }
export function random(): number { return rng(); }

export const DEFAULT_OPTIONS: GameOptions = { handSize: 7, bankrupt: 20, autoShout: false, level: 1 };
export const LEAD_SPREAD = 12;   // face-down cards laid out for the "who goes first" draw

/** How often each AI forgets to call "원카드". */
export const FORGET_CHANCE: Record<AiId, number> = { cheolsu: 0.3, younghee: 0.06, dongsu: 0.18 };
/** 난이도 scales the forgetting: beginners forget more often, experts hardly ever. */
export const FORGET_SCALE: Record<Level, number> = { 0: 1.7, 1: 1, 2: 0.3 };

/** The AI level of a game (saves from before 난이도 existed have none: 중급). */
export function levelOf(s: GameState): Level {
  const v = s.options.level;
  return v === 0 || v === 2 ? v : 1;
}

export function newGame(ais: AiId[], options: GameOptions): GameState {
  const ids: PlayerId[] = ['me', ...ais];
  const s: GameState = {
    v: 1,
    phase: 'lead',
    players: ids.map(id => ({ id, hand: [], out: false, shouted: false })),
    deck: [], discard: [], suit: null,
    turn: 0, dir: 1, attack: 0, stall: 0,
    after: 0, needSuit: false, needShout: false, shoutFor: -1,
    lead: null, leader: 0, winner: -1, reason: null,
    round: 1,
    wins: ids.map(() => 0), penalty: ids.map(() => 0),
    options: { ...options },
  };
  startLead(s);
  return s;
}

function startLead(s: GameState): void {
  const cards = shuffle(fullDeck(), rng).slice(0, LEAD_SPREAD);
  s.phase = 'lead';
  s.lead = { cards, picks: s.players.map(() => -1), winner: -1 };
}

// ── Queries ───────────────────────────────────────────────────────────────────
export function topCard(s: GameState): Card | null {
  return s.discard.length ? s.discard[s.discard.length - 1] : null;
}

export function aliveCount(s: GameState): number {
  return s.players.filter(p => !p.out).length;
}

/** The next player still in the round, `steps` seats along the current direction. */
export function nextAlive(s: GameState, from: number, steps = 1, dir: 1 | -1 = s.dir): number {
  const n = s.players.length;
  let i = from;
  for (let k = 0; k < steps; k++) {
    for (let guard = 0; guard < n; guard++) {
      i = (i + dir + n) % n;
      if (!s.players[i].out) break;
    }
  }
  return i;
}

export function canPlay(s: GameState, card: Card): boolean {
  const top = topCard(s);
  if (!top) return true;
  if (s.attack > 0) {
    // Under attack only an attack card of the same level or higher defends,
    // and it still has to match (same rank, same suit, or a joker).
    const lv = attackLevel(card);
    if (lv === 0 || lv < attackLevel(top)) return false;
    if (isJoker(card)) return true;
    if (isJoker(top)) return false;
    return card.rank === top.rank || card.suit === s.suit;
  }
  if (isJoker(card)) return true;
  if (s.suit === null) return true;
  return card.suit === s.suit || card.rank === top.rank;
}

export function playable(s: GameState, player: number): Card[] {
  return s.players[player].hand.filter(c => canPlay(s, c));
}

// ── Actions ───────────────────────────────────────────────────────────────────
export function apply(s: GameState, a: Action): GameEvent[] {
  const ev: GameEvent[] = [];
  switch (a.t) {
    case 'leadPick': leadPick(s, a.index, ev); break;
    case 'deal': if (s.phase === 'leadDone') deal(s, s.lead ? s.lead.winner : 0, ev); break;
    case 'play': if (s.phase === 'turn') play(s, a.cardId, a.suit, ev); break;
    case 'draw': if (s.phase === 'turn') drawTurn(s, ev); break;
    case 'chooseSuit':
      if (s.phase === 'chooseSuit') {
        s.suit = a.suit; s.needSuit = false;
        ev.push({ t: 'suit', player: s.turn, suit: a.suit });
        settle(s, ev);
      }
      break;
    case 'shout':
      if (s.phase === 'shout') {
        s.players[s.shoutFor].shouted = true; s.needShout = false;
        ev.push({ t: 'onecard', player: s.shoutFor });
        settle(s, ev);
      }
      break;
    case 'shoutTimeout':
    case 'catch':
      if ((a.t === 'shoutTimeout' && s.phase === 'shout') || (a.t === 'catch' && s.phase === 'catch')) {
        const p = s.shoutFor;
        s.needShout = false;
        const cards = takeCards(s, 1, ev);
        s.players[p].hand.push(...cards);
        ev.push({ t: 'draw', player: p, cards, why: a.t === 'catch' ? 'caught' : 'missed' });
        settle(s, ev);
      }
      break;
    case 'catchTimeout':
      if (s.phase === 'catch') { s.needShout = false; settle(s, ev); }
      break;
    case 'nextRound':
      if (s.phase === 'over') {
        s.round++;
        deal(s, s.winner >= 0 ? s.winner : 0, ev);
      }
      break;
  }
  return ev;
}

function leadPick(s: GameState, index: number, ev: GameEvent[]): void {
  const lead = s.lead;
  if (s.phase !== 'lead' || !lead) return;
  if (index < 0 || index >= lead.cards.length) return;
  lead.picks[0] = index;
  ev.push({ t: 'leadPick', player: 0, index });
  const free = lead.cards.map((_c, i) => i).filter(i => i !== index);
  shuffle(free, rng);
  for (let p = 1; p < s.players.length; p++) {
    lead.picks[p] = free[p - 1];
    ev.push({ t: 'leadPick', player: p, index: free[p - 1] });
  }
  let best = 0;
  for (let p = 1; p < s.players.length; p++) {
    if (leadValue(lead.cards[lead.picks[p]]) > leadValue(lead.cards[lead.picks[best]])) best = p;
  }
  lead.winner = best;
  s.phase = 'leadDone';
  ev.push({ t: 'leadWinner', player: best });
}

function deal(s: GameState, leader: number, ev: GameEvent[]): void {
  const deck = shuffle(fullDeck(), rng);
  for (const p of s.players) { p.hand = []; p.out = false; p.shouted = false; }
  for (let k = 0; k < s.options.handSize; k++) {
    for (const p of s.players) p.hand.push(deck.pop()!);
  }
  // The opening card must not be a joker; its own effect (attack, J, Q, K, 7) does not apply.
  let open = deck.pop()!;
  while (isJoker(open)) {
    deck.splice(Math.floor(rng() * (deck.length - 1)), 0, open);
    open = deck.pop()!;
  }
  s.deck = deck;
  s.discard = [open];
  s.suit = open.suit as Suit;
  s.turn = leader; s.leader = leader; s.dir = 1; s.attack = 0; s.stall = 0;
  s.after = leader; s.needSuit = false; s.needShout = false; s.shoutFor = -1;
  s.lead = null; s.winner = -1; s.reason = null;
  s.phase = 'turn';
  ev.push({ t: 'deal', leader });
}

/** Takes up to n cards off the deck, turning the discard pile over when it runs out. */
function takeCards(s: GameState, n: number, ev: GameEvent[]): Card[] {
  const out: Card[] = [];
  for (let i = 0; i < n; i++) {
    if (s.deck.length === 0) {
      if (s.discard.length <= 1) break;          // every card is in someone's hand
      const top = s.discard.pop()!;
      s.deck = shuffle(s.discard, rng);
      s.discard = [top];
      ev.push({ t: 'reshuffle' });
    }
    out.push(s.deck.pop()!);
  }
  return out;
}

function play(s: GameState, cardId: string, suit: Suit | undefined, ev: GameEvent[]): void {
  const pi = s.turn;
  const p = s.players[pi];
  const idx = p.hand.findIndex(c => c.id === cardId);
  if (idx < 0) return;
  const card = p.hand[idx];
  if (!canPlay(s, card)) return;

  p.hand.splice(idx, 1);
  s.discard.push(card);
  s.suit = isJoker(card) ? null : (card.suit as Suit);
  s.stall = 0;
  ev.push({ t: 'play', player: pi, card });

  const add = attackDraw(card);
  if (add > 0) {
    s.attack += add;
    ev.push({ t: 'attack', player: pi, total: s.attack, added: add });
  }

  if (p.hand.length === 0) { finish(s, pi, 'empty', ev); return; }

  // Where the turn goes next.
  let next: number;
  if (card.rank === 11) {                       // J: skip the next player
    next = nextAlive(s, pi, 2);
    ev.push({ t: 'skip', player: pi, skipped: nextAlive(s, pi, 1) });
  } else if (card.rank === 12) {                // Q: turn the direction around
    s.dir = s.dir === 1 ? -1 : 1;
    next = aliveCount(s) <= 2 ? pi : nextAlive(s, pi, 1);
    ev.push({ t: 'reverse', player: pi });
  } else if (card.rank === 13) {                // K: one more turn
    next = pi;
    ev.push({ t: 'again', player: pi });
  } else {
    next = nextAlive(s, pi, 1);
  }
  s.after = next;

  if (card.rank === 7) {                        // 7: name the suit
    if (pi === 0 && suit === undefined) {
      s.needSuit = true;
    } else {
      s.suit = suit || (card.suit as Suit);
      ev.push({ t: 'suit', player: pi, suit: s.suit });
    }
  }

  if (p.hand.length === 1) {
    p.shouted = false;
    if (s.options.autoShout) {
      p.shouted = true;
      ev.push({ t: 'onecard', player: pi });
    } else if (pi === 0) {
      s.needShout = true; s.shoutFor = 0;
    } else if (rng() < FORGET_CHANCE[p.id as AiId] * FORGET_SCALE[levelOf(s)]) {
      s.needShout = true; s.shoutFor = pi;
      ev.push({ t: 'forgot', player: pi });
    } else {
      p.shouted = true;
      ev.push({ t: 'onecard', player: pi });
    }
  }
  settle(s, ev);
}

/** Moves on to the next sub-phase, or to the next player's turn when nothing is pending. */
function settle(s: GameState, _ev: GameEvent[]): void {
  if (s.phase === 'over') return;
  if (s.needSuit) { s.phase = 'chooseSuit'; return; }
  if (s.needShout) { s.phase = s.shoutFor === 0 ? 'shout' : 'catch'; return; }
  s.shoutFor = -1;
  s.turn = s.after;
  s.phase = 'turn';
}

function drawTurn(s: GameState, ev: GameEvent[]): void {
  const pi = s.turn;
  const p = s.players[pi];
  const attacked = s.attack > 0;
  const cards = takeCards(s, attacked ? s.attack : 1, ev);
  s.attack = 0;
  p.hand.push(...cards);
  p.shouted = false;
  ev.push({ t: 'draw', player: pi, cards, why: attacked ? 'attack' : 'pass' });

  const limit = s.options.bankrupt;
  if (limit > 0 && p.hand.length >= limit) {
    p.out = true;
    ev.push({ t: 'bankrupt', player: pi });
    if (pi === 0) {
      // The human is out: the round ends here, and whoever holds the fewest cards takes it.
      finish(s, fewestCards(s), 'meBankrupt', ev);
      return;
    }
    // The bankrupt hand goes back under the deck.
    s.deck = shuffle(p.hand.splice(0), rng).concat(s.deck);
    if (aliveCount(s) === 1) {
      finish(s, s.players.findIndex(q => !q.out), 'lastStanding', ev);
      return;
    }
  }
  // Nothing to play and nothing left to draw, all the way round the table: nobody can move any more.
  s.stall = cards.length === 0 ? s.stall + 1 : 0;
  if (s.stall >= aliveCount(s)) { finish(s, fewestCards(s), 'stalemate', ev); return; }
  s.after = nextAlive(s, pi, 1);
  settle(s, ev);
}

/** The player still in the round with the fewest cards (ties: the earlier seat). */
function fewestCards(s: GameState): number {
  let best = -1;
  s.players.forEach((q, i) => {
    if (q.out) return;
    if (best < 0 || q.hand.length < s.players[best].hand.length) best = i;
  });
  return best;
}

function finish(s: GameState, winner: number, reason: GameState['reason'], ev: GameEvent[]): void {
  s.phase = 'over';
  s.winner = winner;
  s.reason = reason;
  s.attack = 0;
  s.needSuit = false; s.needShout = false; s.shoutFor = -1;
  if (winner >= 0) s.wins[winner]++;
  s.players.forEach((p, i) => {
    if (i === winner) return;
    s.penalty[i] += p.out ? Math.max(s.options.bankrupt, p.hand.length) : p.hand.length;
  });
  ev.push({ t: 'over', winner, reason: reason! });
}

// ── Save validation ───────────────────────────────────────────────────────────
/** True when a loaded object is a consistent game (every card exactly once, sane indices). */
export function isValidState(x: unknown): x is GameState {
  const s = x as GameState;
  if (!s || typeof s !== 'object' || s.v !== 1) return false;
  if (!Array.isArray(s.players) || s.players.length < 2 || s.players.length > 4) return false;
  if (!Array.isArray(s.deck) || !Array.isArray(s.discard)) return false;
  const phases = ['lead', 'leadDone', 'turn', 'chooseSuit', 'shout', 'catch', 'over'];
  if (phases.indexOf(s.phase) < 0) return false;
  const n = s.players.length;
  const idxOk = (v: unknown, lo = 0): boolean => typeof v === 'number' && Number.isInteger(v) && v >= lo && v < n;
  if (!idxOk(s.turn) || !idxOk(s.after) || !idxOk(s.leader) || !idxOk(s.winner, -1) || !idxOk(s.shoutFor, -1)) return false;
  if (s.dir !== 1 && s.dir !== -1) return false;
  if (typeof s.attack !== 'number' || s.attack < 0 || typeof s.round !== 'number') return false;
  if (typeof s.stall !== 'number') return false;
  if (!Array.isArray(s.wins) || s.wins.length !== n || !Array.isArray(s.penalty) || s.penalty.length !== n) return false;
  if (!s.options || typeof s.options.handSize !== 'number' || typeof s.options.bankrupt !== 'number') return false;
  if (s.options.level !== undefined && [0, 1, 2].indexOf(s.options.level) < 0) return false;
  if (s.suit !== null && ['s', 'h', 'd', 'c'].indexOf(s.suit) < 0) return false;
  const ids = ['me', 'cheolsu', 'younghee', 'dongsu'];
  const seenP = new Set<string>();
  for (const p of s.players) {
    if (!p || ids.indexOf(p.id) < 0 || seenP.has(p.id) || !Array.isArray(p.hand)) return false;
    seenP.add(p.id);
  }
  if (s.players[0].id !== 'me') return false;
  const known = new Map(fullDeck().map(c => [c.id, c] as [string, Card]));
  const cardOk = (c: Card): boolean => {
    const k = c && known.get(c.id);
    return !!k && k.suit === c.suit && k.rank === c.rank;
  };
  if (s.phase === 'lead' || s.phase === 'leadDone') {
    const l = s.lead;
    if (!l || !Array.isArray(l.cards) || !Array.isArray(l.picks) || l.picks.length !== n) return false;
    if (!l.cards.every(cardOk) || new Set(l.cards.map(c => c.id)).size !== l.cards.length) return false;
    if (s.phase === 'leadDone') {
      if (!idxOk(l.winner)) return false;
      if (!l.picks.every(i => Number.isInteger(i) && i >= 0 && i < l.cards.length)) return false;
    }
    return true;
  }
  // In play every one of the 54 cards is in exactly one place.
  const all: Card[] = [...s.deck, ...s.discard];
  for (const p of s.players) all.push(...p.hand);
  if (all.length !== known.size || !all.every(cardOk)) return false;
  if (new Set(all.map(c => c.id)).size !== known.size) return false;
  if (s.discard.length === 0) return false;
  if (s.phase !== 'over' && s.players[s.turn].out) return false;
  if ((s.phase === 'shout' || s.phase === 'catch') && s.shoutFor < 0) return false;
  return true;
}
