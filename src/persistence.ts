// ── Persistence ─────────────────────────────────────────────────────────────
// Everything lives in IndexedDB (database "onecard", store "kv"):
//   game      the game in progress, saved after every action so it can be resumed at any point
//   settings  chosen opponents, rules and sound switches
//   stats     lifetime record
// Values are read once at start-up into memory; writes go out in the background.
// If IndexedDB is unavailable (private mode, old WebView) localStorage is used instead.
import type { AiId, GameState, Level } from './types';
import { isValidState } from './game';

const DB_NAME = 'onecard';
const DB_VERSION = 1;
const STORE = 'kv';
const LS_PREFIX = 'onecard_';

export interface Settings {
  ais: Record<AiId, boolean>;
  handSize: number;        // 5 or 7
  bankrupt: number;        // 15, 20 or 25
  autoShout: boolean;
  autoDraw: boolean;       // draw by itself when no card in hand can be played
  level: Level;            // 난이도: 0 초급, 1 중급, 2 고급
  fast: boolean;           // quicker AI turns and animations
  sfx: boolean;
  music: boolean;
  haptics: boolean;
}

export interface Stats { rounds: number; wins: number; }

export const settings: Settings = {
  ais: { cheolsu: true, younghee: true, dongsu: true },
  handSize: 7, bankrupt: 20, autoShout: false, autoDraw: false, fast: false, level: 1,
  sfx: true, music: true, haptics: true,
};
export const stats: Stats = { rounds: 0, wins: 0 };

let db: IDBDatabase | null = null;
let savedGame: GameState | null = null;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    let done = false;
    const finish = (v: IDBDatabase | null): void => { if (!done) { done = true; resolve(v); } };
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) { finish(null); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const d = req.result;
        d.onversionchange = () => { try { d.close(); } catch (_) { /* ignore */ } db = null; };
        finish(d);
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
      setTimeout(() => finish(null), 3000);     // never hang the start-up on a stuck open()
    } catch (_) { finish(null); }
  });
}

function idbGet(d: IDBDatabase, key: string): Promise<unknown> {
  return new Promise(resolve => {
    try {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch (_) { resolve(undefined); }
  });
}

function lsGet(key: string): unknown {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    return raw ? JSON.parse(raw) : undefined;
  } catch (_) { return undefined; }
}

function lsSet(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) localStorage.removeItem(LS_PREFIX + key);
    else localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
  } catch (_) { /* storage unavailable */ }
}

/** Writes one key. The value is cloned synchronously, so later mutation of the object is safe. */
function put(key: string, value: unknown): void {
  if (db) {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      if (value === null || value === undefined) tx.objectStore(STORE).delete(key);
      else tx.objectStore(STORE).put(JSON.parse(JSON.stringify(value)), key);
      tx.onerror = () => lsSet(key, value);
      tx.onabort = () => lsSet(key, value);
      return;
    } catch (_) { /* fall through to localStorage */ }
  }
  lsSet(key, value);
}

function applySettings(v: unknown): void {
  const o = v as Partial<Settings> | undefined;
  if (!o || typeof o !== 'object') return;
  if (o.ais && typeof o.ais === 'object') {
    for (const id of ['cheolsu', 'younghee', 'dongsu'] as AiId[]) {
      if (typeof o.ais[id] === 'boolean') settings.ais[id] = o.ais[id];
    }
    if (!settings.ais.cheolsu && !settings.ais.younghee && !settings.ais.dongsu) settings.ais.cheolsu = true;
  }
  if (o.handSize === 5 || o.handSize === 7) settings.handSize = o.handSize;
  if (o.bankrupt === 15 || o.bankrupt === 20 || o.bankrupt === 25) settings.bankrupt = o.bankrupt;
  if (o.level === 0 || o.level === 1 || o.level === 2) settings.level = o.level;
  for (const k of ['autoShout', 'autoDraw', 'fast', 'sfx', 'music', 'haptics'] as const) {
    if (typeof o[k] === 'boolean') settings[k] = o[k] as boolean;
  }
}

function applyStats(v: unknown): void {
  const o = v as Partial<Stats> | undefined;
  if (!o || typeof o !== 'object') return;
  if (typeof o.rounds === 'number' && o.rounds >= 0) stats.rounds = Math.floor(o.rounds);
  if (typeof o.wins === 'number' && o.wins >= 0) stats.wins = Math.floor(o.wins);
}

/** Opens the database and reads everything. Never rejects. */
export async function initStorage(): Promise<void> {
  db = await openDb();
  const read = async (key: string): Promise<unknown> => {
    const v = db ? await idbGet(db, key) : undefined;
    return v === undefined ? lsGet(key) : v;
  };
  applySettings(await read('settings'));
  applyStats(await read('stats'));
  const g = await read('game');
  if (isValidState(g)) savedGame = g;
  else if (g !== undefined && g !== null) put('game', null);      // a broken save must not come back every time
}

/** The game that was in progress when the page was last open, if any. */
export function loadGame(): GameState | null { return savedGame; }

export function saveGame(s: GameState | null): void {
  savedGame = null;
  put('game', s);
}

export function saveSettings(): void { put('settings', settings); }
export function saveStats(): void { put('stats', stats); }

/** 'indexedDB' or 'localStorage': shown in the settings dialog. */
export function storageKind(): string { return db ? 'IndexedDB' : 'localStorage'; }
