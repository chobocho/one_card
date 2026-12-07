// ── Shared UI state ─────────────────────────────────────────────────────────
// Imported by render.ts and ui.ts so neither has to import the other.
import type { GameState, Suit } from './types';
import type { Mood } from './assets';

export interface Rect { x: number; y: number; w: number; h: number; }

export interface Bubble { text: string; start: number; until: number; big: boolean; }

export const view = {
  screen: 'loading' as 'loading' | 'setup' | 'game',
  state: null as GameState | null,
  modal: null as null | 'settings' | 'help' | 'confirmNew',
  helpPage: 0,
  helpBack: null as null | 'settings',   // where closing the help returns to (it opens from the settings or the setup screen)
  busyUntil: 0,            // animations of the last action run until then; AI and timers wait
  stepTimer: 0,            // ms spent (not busy, no modal) since the last action
  thinkFor: 700,           // how long the AI "thinks" before this move
  leadRevealAt: 0,         // when the picked lead cards start turning over (0 = show them revealed)
  overAt: 0,               // when the result panel may appear
  toast: null as null | { text: string; start: number; until: number },
  moods: [] as { mood: Mood; until: number }[],
  bubbles: [] as (Bubble | null)[],
  shakeStart: 0, shakeUntil: 0, shakeAmp: 0,
  spinStart: 0,            // direction arrow: extra spin after a Q
  suitPopAt: 0,            // suit badge pop after a 7
  badCard: null as null | { id: string; at: number },   // hand card that was refused (wiggles)
  pressedTag: null as string | null,
  hoverTag: null as string | null,
};

export const handlers = {
  onCard: (_id: string) => {},
  onDraw: () => {},
  onShout: () => {},
  onCatch: () => {},
  onSuit: (_s: Suit) => {},
  onLeadPick: (_i: number) => {},
  onLeadStart: () => {},
  onNextRound: () => {},
  onNewGame: () => {},           // result panel / settings → back to the setup screen (after confirm)
  onConfirmNew: (_yes: boolean) => {},
  onOpenSettings: () => {},
  onCloseModal: () => {},
  onOpenHelp: () => {},
  onHelpPage: (_d: number) => {},
  onToggle: (_key: 'sfx' | 'music' | 'haptics' | 'fast' | 'autoShout' | 'autoDraw') => {},
  onSetupAi: (_id: 'cheolsu' | 'younghee' | 'dongsu') => {},
  onSetupHand: (_n: number) => {},
  onSetupBankrupt: (_n: number) => {},
  onLevel: (_n: number) => {},      // 난이도: set to this level (setup screen) or, with -1, step to the next one (settings)
  onSetupStart: () => {},
};
