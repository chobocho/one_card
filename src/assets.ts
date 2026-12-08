// ── Assets ──────────────────────────────────────────────────────────────────
// Two sheets, both from the gamemaker asset packs:
//   asset/img/onecard_tiles.png  "원카드판" pack: 8 columns × 5 rows of 128px cells
//   asset/img/cards.png          "트럼프 카드" pack: 13 columns × 5 rows of 128×192 cards
// Cell layout mirrors gamemaker/core/packs/onecard.py (CELL_KEYS).
import type { Card, PlayerId, Suit } from './types';
import { JOKER_COLOR, SUITS, isJoker } from './cards';

export const SHEET_PATH = 'asset/img/onecard_tiles.png';
export const CARDS_PATH = 'asset/img/cards.png';
const CELL = 128;
const COLS = 8;
export const CARD_W = 128, CARD_H = 192;

const CELL_KEYS = [
  'felt', 'felt_deep', 'wood', 'back', 'emblem', 'glow', 'shadow', 'sheen',
  'suit_spade', 'suit_heart', 'suit_diamond', 'suit_club', 'joker_black', 'joker_color', 'arrow', 'burst',
  'face_cheolsu_normal', 'face_cheolsu_happy', 'face_cheolsu_sad',
  'face_younghee_normal', 'face_younghee_happy', 'face_younghee_sad',
  'face_dongsu_normal', 'face_dongsu_happy', 'face_dongsu_sad',
  'face_me_normal', 'face_me_happy', 'face_me_sad',
  'crown', 'skull', 'btn_gear', 'p_spark',
  // Guide signs for the picture help (placed between cards to show a rule)
  'guide_arrow', 'guide_plus', 'guide_ok', 'guide_no', 'guide_tap', 'guide_star', 'guide_skip', 'guide_again',
  // Direction of play, laid translucent on the table: up (green) = clockwise, down (red) = anticlockwise
  'dir_up', 'dir_down',
] as const;
export type CellKey = typeof CELL_KEYS[number];
export type Mood = 'normal' | 'happy' | 'sad';

const CELL_INDEX = new Map<string, number>(CELL_KEYS.map((k, i) => [k, i]));

export const SUIT_CELL: Record<Suit, CellKey> = { s: 'suit_spade', h: 'suit_heart', d: 'suit_diamond', c: 'suit_club' };
export function faceCell(id: PlayerId, mood: Mood): CellKey { return `face_${id}_${mood}` as CellKey; }

/** Data-URI map injected by the single-file release build (tools/pack-release.cjs). */
export function embeddedAssets(): Record<string, string> | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { ONECARD_ASSETS?: Record<string, string> }).ONECARD_ASSETS || null;
}

let sheet: HTMLImageElement | null = null;
let cards: HTMLImageElement | null = null;

function loadImage(path: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);       // the game still runs with plain-colour fallbacks
    const emb = embeddedAssets();
    img.src = (emb && emb[path]) || path;
  });
}

export async function loadImages(): Promise<void> {
  const [a, b] = await Promise.all([loadImage(SHEET_PATH), loadImage(CARDS_PATH)]);
  sheet = a; cards = b;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

const cellCache = new Map<string, HTMLCanvasElement>();

/** One cell as its own canvas; with `tint` the (white) picture is recoloured. */
export function cellCanvas(key: CellKey, tint?: string): HTMLCanvasElement | null {
  if (!sheet) return null;
  const id = tint ? `${key}|${tint}` : key;
  let c = cellCache.get(id);
  if (c) return c;
  c = makeCanvas(CELL, CELL);
  const g = c.getContext('2d')!;
  const i = CELL_INDEX.get(key) || 0;
  const sx = (i % COLS) * CELL, sy = Math.floor(i / COLS) * CELL;
  g.drawImage(sheet, sx, sy, CELL, CELL, 0, 0, CELL, CELL);
  if (tint) {
    // Multiply keeps the shading of the grey picture; destination-in restores its alpha.
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = tint;
    g.fillRect(0, 0, CELL, CELL);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(sheet, sx, sy, CELL, CELL, 0, 0, CELL, CELL);
  }
  cellCache.set(id, c);
  return c;
}

export interface CellOpts { tint?: string; alpha?: number; rot?: number; sx?: number; sy?: number; }

/** Draws a cell centred on (cx, cy). Returns false when the sheet is missing. */
export function drawCell(g: CanvasRenderingContext2D, key: CellKey, cx: number, cy: number, size: number, opts?: CellOpts): boolean {
  const c = cellCanvas(key, opts?.tint);
  if (!c) return false;
  const a = opts?.alpha ?? 1;
  if (a <= 0) return true;
  const rot = opts?.rot || 0;
  const kx = opts?.sx ?? 1, ky = opts?.sy ?? 1;
  const prev = g.globalAlpha;
  g.globalAlpha = prev * a;
  if (rot !== 0 || kx !== 1 || ky !== 1) {
    g.save();
    g.translate(cx, cy);
    if (rot) g.rotate(rot);
    g.scale(kx, ky);
    g.drawImage(c, -size / 2, -size / 2, size, size);
    g.restore();
  } else {
    g.drawImage(c, cx - size / 2, cy - size / 2, size, size);
  }
  g.globalAlpha = prev;
  return true;
}

const patternCache = new Map<string, CanvasPattern>();

/** A repeating fill made from a seamless cell; `scale` is CSS px per source px. */
export function cellPattern(g: CanvasRenderingContext2D, key: CellKey, scale = 0.5): CanvasPattern | null {
  const id = `${key}|${scale}`;
  const hit = patternCache.get(id);
  if (hit) return hit;
  const c = cellCanvas(key);
  if (!c) return null;
  const p = g.createPattern(c, 'repeat');
  if (!p) return null;
  try { p.setTransform(new DOMMatrix().scale(scale)); } catch (_) { /* older browsers: unscaled */ }
  patternCache.set(id, p);
  return p;
}

// ── Card faces ────────────────────────────────────────────────────────────────
// Each face is cut out once into its own canvas with rounded corners. The 52
// cards come from the card sheet; the two jokers are composed in the same plain
// style (white card, double frame) around the joker emblem of the tile sheet.
const faceCache = new Map<string, HTMLCanvasElement>();
const RADIUS = 9;

function roundClip(g: CanvasRenderingContext2D, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(r, 0); g.lineTo(w - r, 0); g.arcTo(w, 0, w, r, r);
  g.lineTo(w, h - r); g.arcTo(w, h, w - r, h, r);
  g.lineTo(r, h); g.arcTo(0, h, 0, h - r, r);
  g.lineTo(0, r); g.arcTo(0, 0, r, 0, r);
  g.closePath();
}

function plainCard(g: CanvasRenderingContext2D, ink: string): void {
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, CARD_W, CARD_H);
  g.strokeStyle = ink;
  g.lineWidth = 2;
  g.strokeRect(1, 1, CARD_W - 2, CARD_H - 2);
  g.lineWidth = 1.5;
  g.strokeRect(6, 6, CARD_W - 12, CARD_H - 12);
}

function jokerFace(card: Card): HTMLCanvasElement {
  const colour = card.rank === JOKER_COLOR;
  const c = makeCanvas(CARD_W, CARD_H);
  const g = c.getContext('2d')!;
  roundClip(g, CARD_W, CARD_H, RADIUS);
  g.clip();
  plainCard(g, '#111111');
  const em = cellCanvas(colour ? 'joker_color' : 'joker_black');
  if (em) g.drawImage(em, (CARD_W - 104) / 2, 66, 104, 104);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 21px Arial, "Helvetica Neue", sans-serif';
  if (colour) {
    const grad = g.createLinearGradient(16, 0, CARD_W - 16, 0);
    grad.addColorStop(0, '#e8262e'); grad.addColorStop(0.5, '#2f6fd8'); grad.addColorStop(1, '#2fa45a');
    g.fillStyle = grad;
  } else {
    g.fillStyle = '#111111';
  }
  g.fillText('JOKER', CARD_W / 2, 30);
  g.font = 'bold 15px sans-serif';
  g.fillStyle = colour ? '#e8262e' : '#333333';
  g.fillText(colour ? '+7' : '+5', CARD_W / 2, 54);
  return c;
}

/** Fallback when the card sheet failed to load: a plain drawn card. */
function drawnFace(card: Card): HTMLCanvasElement {
  const c = makeCanvas(CARD_W, CARD_H);
  const g = c.getContext('2d')!;
  roundClip(g, CARD_W, CARD_H, RADIUS);
  g.clip();
  const red = card.suit === 'h' || card.suit === 'd';
  plainCard(g, '#111111');
  g.fillStyle = red ? '#e8262e' : '#111111';
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.font = 'bold 34px Arial, sans-serif';
  const label = card.rank === 1 ? 'A' : card.rank === 11 ? 'J' : card.rank === 12 ? 'Q' : card.rank === 13 ? 'K' : String(card.rank);
  g.fillText(label, 12, 34);
  const sym = { s: '♠', h: '♥', d: '◆', c: '♣' }[card.suit as Suit];
  g.textAlign = 'center';
  g.font = '40px sans-serif';
  g.fillText(sym, CARD_W - 34, 34);
  g.font = '84px sans-serif';
  g.fillText(sym, CARD_W / 2, 122);
  return c;
}

export function cardFace(card: Card): HTMLCanvasElement {
  let c = faceCache.get(card.id);
  if (c) return c;
  if (isJoker(card)) {
    c = jokerFace(card);
  } else if (cards) {
    c = makeCanvas(CARD_W, CARD_H);
    const g = c.getContext('2d')!;
    roundClip(g, CARD_W, CARD_H, RADIUS);
    g.clip();
    const col = card.rank - 1, row = SUITS.indexOf(card.suit as Suit);
    // The sheet has a thin gap line around each card; trim one pixel so it does not show.
    g.drawImage(cards, col * CARD_W + 1, row * CARD_H + 1, CARD_W - 2, CARD_H - 2, 0, 0, CARD_W, CARD_H);
  } else {
    c = drawnFace(card);
  }
  faceCache.set(card.id, c);
  return c;
}

let backCanvas: HTMLCanvasElement | null = null;

/** The card back: lattice pattern, cream frame and the star emblem. */
export function cardBack(): HTMLCanvasElement {
  if (backCanvas) return backCanvas;
  const c = makeCanvas(CARD_W, CARD_H);
  const g = c.getContext('2d')!;
  roundClip(g, CARD_W, CARD_H, RADIUS);
  g.clip();
  g.fillStyle = '#1f4fa8';
  g.fillRect(0, 0, CARD_W, CARD_H);
  const tile = cellCanvas('back');
  const pat = tile ? g.createPattern(tile, 'repeat') : null;
  if (pat) {
    try { pat.setTransform(new DOMMatrix().translate(0, 0).scale(0.5)); } catch (_) { /* unscaled */ }
    g.fillStyle = pat;
    g.fillRect(0, 0, CARD_W, CARD_H);
  }
  const vg = g.createRadialGradient(CARD_W / 2, CARD_H / 2, CARD_W * 0.3, CARD_W / 2, CARD_H / 2, CARD_H * 0.62);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(4,10,40,0.42)');
  g.fillStyle = vg;
  g.fillRect(0, 0, CARD_W, CARD_H);
  g.strokeStyle = '#f4f0e0';
  g.lineWidth = 8;
  g.strokeRect(0, 0, CARD_W, CARD_H);
  g.strokeStyle = 'rgba(255,220,150,0.8)';
  g.lineWidth = 1.5;
  g.strokeRect(9, 9, CARD_W - 18, CARD_H - 18);
  const emblem = cellCanvas('emblem');
  if (emblem) {
    const s = CARD_W * 0.6;
    g.drawImage(emblem, (CARD_W - s) / 2, (CARD_H - s) / 2, s, s);
  }
  backCanvas = c;
  return c;
}
