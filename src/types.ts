// ── Types ───────────────────────────────────────────────────────────────────
export type Suit = 's' | 'h' | 'd' | 'c';
/** 'x' marks a joker (rank 14 = black-and-white, 15 = colour). */
export type CardSuit = Suit | 'x';

export interface Card {
  id: string;        // 's1' … 'c13', 'jb', 'jc'
  suit: CardSuit;
  rank: number;      // 1 (A) … 13 (K), 14 / 15 jokers
}

export type PlayerId = 'me' | 'cheolsu' | 'younghee' | 'dongsu';
export type AiId = Exclude<PlayerId, 'me'>;

export interface PlayerState {
  id: PlayerId;
  hand: Card[];
  out: boolean;        // bankrupt this round
  shouted: boolean;    // called "원카드" for the single card in hand
}

export type Phase =
  | 'lead'        // everyone draws one card to decide who goes first; waiting for the human pick
  | 'leadDone'    // picks revealed, waiting to deal
  | 'turn'        // players[turn] must play or draw
  | 'chooseSuit'  // the human played a 7 and picks the suit
  | 'shout'       // the human is down to one card and must call "원카드"
  | 'catch'       // an AI forgot to call; the human may catch it
  | 'over';       // round finished

export interface LeadState {
  cards: Card[];       // face-down spread
  picks: number[];     // per player: index into cards, -1 = not yet
  winner: number;      // player index, -1 until everyone picked
}

export interface GameOptions {
  handSize: number;    // cards dealt to each player
  bankrupt: number;    // hand size that knocks a player out; 0 = off
  autoShout: boolean;  // call "원카드" automatically (and AIs never forget)
  level?: Level;       // how well the AIs play; missing in saves from before 난이도 existed = 1 (중급)
}

/** AI strength: 0 초급, 1 중급, 2 고급. */
export type Level = 0 | 1 | 2;

export type OverReason = 'empty' | 'lastStanding' | 'meBankrupt' | 'stalemate';

export interface GameState {
  v: 1;
  phase: Phase;
  players: PlayerState[];   // index 0 is the human
  deck: Card[];             // top = last element
  discard: Card[];          // top = last element
  suit: Suit | null;        // suit to follow; null = anything goes (joker on top)
  turn: number;
  dir: 1 | -1;              // 1 = clockwise (me → left → top → right)
  attack: number;           // cards the next player must take unless they defend
  stall: number;            // turns in a row that ended with nothing played and nothing left to draw
  after: number;            // whose turn comes once the sub-phase (suit / shout / catch) is settled
  needSuit: boolean;
  needShout: boolean;
  shoutFor: number;         // player the shout / catch phase is about
  lead: LeadState | null;
  leader: number;           // who started this round
  winner: number;           // -1 while playing
  reason: OverReason | null;
  round: number;
  wins: number[];           // per player, this session
  penalty: number[];        // per player: cards left in hand when a round ended, summed
  options: GameOptions;
}

export type GameEvent =
  | { t: 'leadPick'; player: number; index: number }
  | { t: 'leadWinner'; player: number }
  | { t: 'deal'; leader: number }
  | { t: 'play'; player: number; card: Card }
  | { t: 'attack'; player: number; total: number; added: number }
  | { t: 'skip'; player: number; skipped: number }
  | { t: 'reverse'; player: number }
  | { t: 'again'; player: number }
  | { t: 'suit'; player: number; suit: Suit }
  | { t: 'draw'; player: number; cards: Card[]; why: 'pass' | 'attack' | 'missed' | 'caught' }
  | { t: 'reshuffle' }
  | { t: 'onecard'; player: number }
  | { t: 'forgot'; player: number }
  | { t: 'bankrupt'; player: number }
  | { t: 'over'; winner: number; reason: OverReason };

export type Action =
  | { t: 'leadPick'; index: number }
  | { t: 'deal' }
  | { t: 'play'; cardId: string; suit?: Suit }
  | { t: 'draw' }
  | { t: 'chooseSuit'; suit: Suit }
  | { t: 'shout' }
  | { t: 'shoutTimeout' }
  | { t: 'catch' }
  | { t: 'catchTimeout' }
  | { t: 'nextRound' };
