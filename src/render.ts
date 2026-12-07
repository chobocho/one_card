// ── Renderer ────────────────────────────────────────────────────────────────
// Everything is drawn on one canvas. Each frame rebuilds the list of hit areas,
// so input always matches what is on screen.
import type { AiId, Card, GameState, PlayerId, Suit } from './types';
import { PLAYER_NAME, SUITS, SUIT_NAME, SUIT_SYMBOL, cardFromId, cardLabel, handOrder, isJoker } from './cards';
import { helpPages } from './help';
import type { Fig, HelpPage } from './help';
import { canPlay, playable, topCard } from './game';
import { APP_VERSION } from './version';
import { settings, stats, storageKind } from './persistence';
import { SUIT_CELL, cardBack, cardFace, cellPattern, drawCell, faceCell } from './assets';
import type { CellKey, Mood } from './assets';
import { easeInOut, easeOut, flights, floats, hiddenIds, inbound, particles } from './anim';
import { handlers, view } from './view';
import type { Rect } from './view';

export const canvas = document.getElementById('c') as HTMLCanvasElement;
export const ctx = canvas.getContext('2d')!;
let DPR = 1;
// W/H: usable (safe-area) size in CSS pixels. All layout and drawing happens in
// this coordinate space; the canvas itself covers the full viewport and the
// context is translated by the safe-area inset (notch / home indicator).
export let W = 0, H = 0;
let fullW = 0, fullH = 0;
export const safe = { l: 0, t: 0, r: 0, b: 0 };

const FONT = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif';
function font(px: number, bold = true): string { return `${bold ? 'bold ' : ''}${Math.round(px)}px ${FONT}`; }

function readSafeArea(): void {
  let cs: CSSStyleDeclaration | null = null;
  try { cs = getComputedStyle(document.documentElement); } catch (_) { /* ignore */ }
  const px = (name: string): number => {
    const v = cs ? parseFloat(cs.getPropertyValue(name)) : 0;
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  safe.t = px('--sat'); safe.r = px('--sar'); safe.b = px('--sab'); safe.l = px('--sal');
}

/** Logical pixels are enlarged by this factor on big screens, so the table never looks tiny. */
export let UI = 1;

export function resizeCanvas(): void {
  readSafeArea();
  const vw = window.innerWidth, vh = window.innerHeight;
  UI = Math.max(1, Math.min(1.8, Math.min(vw / 400, vh / 640)));
  const pl = safe.l, pt = safe.t;
  safe.l /= UI; safe.r /= UI; safe.t /= UI; safe.b /= UI;
  fullW = vw / UI;
  fullH = vh / UI;
  W = Math.max(1, fullW - safe.l - safe.r);
  H = Math.max(1, fullH - safe.t - safe.b);
  DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.round(vw * DPR);
  canvas.height = Math.round(vh * DPR);
  canvas.style.width = vw + 'px';
  canvas.style.height = vh + 'px';
  ctx.setTransform(DPR * UI, 0, 0, DPR * UI, pl * DPR, pt * DPR);
}

export function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : (v > hi ? hi : v); }

// ── Hit areas ─────────────────────────────────────────────────────────────────
interface Hit { x: number; y: number; w: number; h: number; fn: () => void; tag: string | null; }
let hits: Hit[] = [];

function addHit(x: number, y: number, w: number, h: number, fn: () => void, tag: string | null = null): void {
  hits.push({ x, y, w, h, fn, tag });
}
/** Everything added before this call stops receiving input (a modal is on top). */
function blockHitsBelow(): void { hits = []; }

function findHit(px: number, py: number): Hit | null {
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i];
    if (px >= h.x && px <= h.x + h.w && py >= h.y && py <= h.y + h.h) return h;
  }
  return null;
}
export function peekHit(px: number, py: number): string | null {
  const h = findHit(px, py);
  return h ? h.tag : null;
}
export function fireHit(px: number, py: number, tag: string | null): boolean {
  const h = findHit(px, py);
  if (!h || h.tag !== tag) return false;
  h.fn();
  return true;
}

// ── Drawing helpers ───────────────────────────────────────────────────────────
function rrect(x: number, y: number, w: number, h: number, r: number): void {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
function fillRR(x: number, y: number, w: number, h: number, r: number, color: string | CanvasGradient | CanvasPattern): void {
  rrect(x, y, w, h, r); ctx.fillStyle = color; ctx.fill();
}
function strokeRR(x: number, y: number, w: number, h: number, r: number, color: string, lw = 1.5): void {
  rrect(x, y, w, h, r); ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.stroke();
}
function txt(s: string, x: number, y: number, f: string, color: string, align: CanvasTextAlign = 'left',
             base: CanvasTextBaseline = 'middle', maxWidth?: number): void {
  ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = base;
  if (maxWidth !== undefined) ctx.fillText(s, x, y, maxWidth); else ctx.fillText(s, x, y);
}
/** Text with a dark outline, readable on any background. */
function txtOut(s: string, x: number, y: number, f: string, color: string, align: CanvasTextAlign = 'center', lw = 4): void {
  ctx.font = f; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = lw; ctx.strokeStyle = 'rgba(8,16,32,0.85)';
  ctx.strokeText(s, x, y);
  ctx.fillStyle = color; ctx.fillText(s, x, y);
}
function fillScreen(style: string | CanvasPattern | CanvasGradient): void {
  ctx.fillStyle = style;
  ctx.fillRect(-safe.l, -safe.t, fullW, fullH);
}
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number): number => Math.round(clamp(k >= 0 ? v + (255 - v) * k : v * (1 + k), 0, 255));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

const MIN_TOUCH = 44;

function button(x: number, y: number, w: number, h: number, label: string, color: string, tag: string, fn: () => void,
                opts: { enabled?: boolean; fontPx?: number; pulse?: number } = {}): void {
  const enabled = opts.enabled !== false;
  const pressed = enabled && view.pressedTag === tag;
  const hover = enabled && view.hoverTag === tag;
  const dy = pressed ? 2 : 0;
  const base = enabled ? color : '#5a6470';
  ctx.save();
  if (opts.pulse) {
    ctx.shadowColor = 'rgba(255,220,90,0.9)';
    ctx.shadowBlur = 8 + 10 * opts.pulse;
  }
  fillRR(x, y + 3, w, h, h * 0.28, shade(base, -0.45));
  ctx.restore();
  const g = ctx.createLinearGradient(0, y + dy, 0, y + dy + h);
  g.addColorStop(0, shade(base, hover ? 0.34 : 0.22));
  g.addColorStop(1, shade(base, pressed ? -0.18 : -0.08));
  fillRR(x, y + dy, w, h, h * 0.28, g);
  strokeRR(x + 0.5, y + dy + 0.5, w - 1, h - 1, h * 0.28, 'rgba(255,255,255,0.35)', 1);
  txt(label, x + w / 2, y + dy + h / 2 + 1, font(opts.fontPx || Math.min(17, h * 0.42)), enabled ? '#fff' : 'rgba(255,255,255,0.55)',
      'center', 'middle', w - 12);
  if (enabled) {
    // Extend small buttons to a comfortable touch target.
    const ex = Math.max(0, (MIN_TOUCH - w) / 2), ey = Math.max(0, (MIN_TOUCH - h) / 2);
    addHit(x - ex, y - ey, w + ex * 2, h + ey * 2, fn, tag);
  }
}

function panel(x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
  fillRR(x, y, w, h, 16, '#123a5c');
  ctx.restore();
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, '#1d5786'); g.addColorStop(1, '#10324f');
  fillRR(x, y, w, h, 16, g);
  strokeRR(x + 1, y + 1, w - 2, h - 2, 15, 'rgba(255,220,150,0.65)', 2);
}

function dimScreen(alpha = 0.6): void {
  fillScreen(`rgba(4,10,24,${alpha})`);
}

function drawCardImg(img: HTMLCanvasElement, x: number, y: number, w: number, h: number,
                     opts: { rot?: number; sx?: number; alpha?: number; shadow?: boolean } = {}): void {
  const rot = opts.rot || 0, sx = opts.sx ?? 1;
  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha *= opts.alpha;
  ctx.translate(x + w / 2, y + h / 2);
  if (rot) ctx.rotate(rot);
  if (sx !== 1) ctx.scale(sx, 1);
  if (opts.shadow !== false) {
    fillRR(-w / 2 + 1, -h / 2 + 2.5, w, h, w * 0.07, 'rgba(0,0,0,0.28)');
  }
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

// ── Layout ────────────────────────────────────────────────────────────────────
export interface HandGeom { cw: number; ch: number; rows: number; per: number; step: number; rowStep: number; top: number; }

/** How far a playable card rises out of the hand on the human's turn, as a fraction of the card height. */
const HAND_LIFT = 0.18;

export function handGeom(n: number): HandGeom {
  const pad = 8, availW = W - pad * 2;
  let cw = clamp(W / 5.2, 54, 96);
  cw = Math.min(cw, (H * 0.2) / 1.5);
  const ch = cw * 1.5;
  const minStep = Math.max(24, cw * 0.34);
  const perMax = Math.max(1, Math.floor((availW - cw) / minStep) + 1);
  const rows = Math.max(1, Math.ceil(n / perMax));
  const per = Math.max(1, Math.ceil(n / rows));
  const step = per > 1 ? Math.min(cw * 0.74, (availW - cw) / (per - 1)) : 0;
  const rowStep = ch * 0.54;
  return { cw, ch, rows, per, step, rowStep, top: H - pad - (ch + (rows - 1) * rowStep) };
}

export interface Layout {
  pad: number; headerH: number;
  seatY: number; seatH: number; seatW: number; seatX0: number; av: number; mw: number;
  tableTop: number; tableBottom: number; cx: number; cy: number;
  pw: number; ph: number; deck: Rect; pile: Rect;
  meY: number; meH: number; hand: HandGeom;
}

export function lay(s: GameState): Layout {
  const pad = 8, headerH = 40;
  const nOpp = s.players.length - 1;
  const seatW = Math.min((W - pad * 2) / nOpp, 210);
  const av = clamp(Math.min(seatW * 0.5, H * 0.085), 40, 66);
  const mw = clamp(av * 0.36, 14, 22);
  const seatH = av + mw * 1.5 + 34;
  const hand = handGeom(s.players[0].hand.length);
  const meH = 46;
  const meY = hand.top - hand.ch * HAND_LIFT - 6 - meH;
  const tableTop = headerH + seatH + 4, tableBottom = meY - 4;
  const regionH = Math.max(60, tableBottom - tableTop);
  const ph = Math.min(regionH * 0.6, 180, W * 0.27 * 1.5);
  const pw = ph / 1.5;
  const cx = W / 2, cy = tableTop + regionH * 0.52;
  const gap = pw * 0.34;
  return {
    pad, headerH, seatY: headerH, seatH, seatW, seatX0: (W - seatW * nOpp) / 2, av, mw,
    tableTop, tableBottom, cx, cy, pw, ph,
    deck: { x: cx - gap / 2 - pw, y: cy - ph / 2, w: pw, h: ph },
    pile: { x: cx + gap / 2, y: cy - ph / 2, w: pw, h: ph },
    meY, meH, hand,
  };
}

export function seatRect(l: Layout, i: number): Rect {
  return { x: l.seatX0 + (i - 1) * l.seatW, y: l.seatY, w: l.seatW, h: l.seatH };
}

/** Where a card leaves from / arrives at for player i (a small card under the avatar; for the human, the hand tray). */
export function seatCardRect(l: Layout, i: number): Rect {
  if (i === 0) {
    const w = l.hand.cw, h = l.hand.ch;
    return { x: W / 2 - w / 2, y: H - 8 - h, w, h };
  }
  const r = seatRect(l, i);
  const w = l.pw * 0.55, h = w * 1.5;
  return { x: r.x + r.w / 2 - w / 2, y: r.y + 4 + l.av * 0.5 - h / 2, w, h };
}

export function avatarCenter(l: Layout, i: number): { x: number; y: number; size: number } {
  if (i === 0) return { x: l.pad + l.meH / 2, y: l.meY + l.meH / 2, size: l.meH - 2 };
  const r = seatRect(l, i);
  return { x: r.x + r.w / 2, y: r.y + 4 + l.av / 2, size: l.av };
}

export function sortedHand(s: GameState): Card[] {
  return s.players[0].hand.slice().sort(handOrder);
}

function myTurn(s: GameState): boolean { return s.phase === 'turn' && s.turn === 0; }

/** Screen rectangles of the human's hand, by card id. */
export function handRects(s: GameState, l: Layout = lay(s)): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const cards = sortedHand(s);
  const g = l.hand;
  const mine = myTurn(s);
  for (let r = 0; r < g.rows; r++) {
    const row = cards.slice(r * g.per, (r + 1) * g.per);
    const rowW = g.cw + (row.length - 1) * g.step;
    const x0 = (W - rowW) / 2;
    const y = g.top + r * g.rowStep;
    row.forEach((c, k) => {
      const lift = mine && canPlay(s, c) ? g.ch * HAND_LIFT : 0;
      out.set(c.id, { x: x0 + k * g.step, y: y - lift, w: g.cw, h: g.ch });
    });
  }
  return out;
}

// ── Table ─────────────────────────────────────────────────────────────────────
function drawFelt(): void {
  const pat = cellPattern(ctx, 'felt', 0.5);
  fillScreen(pat || '#1d5f8f');
  const vg = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.2, W / 2, H * 0.45, Math.max(W, H) * 0.75);
  vg.addColorStop(0, 'rgba(255,255,255,0.06)');
  vg.addColorStop(1, 'rgba(0,8,24,0.5)');
  fillScreen(vg);
}

function drawHeader(l: Layout, s: GameState): void {
  const wood = cellPattern(ctx, 'wood', 0.5);
  ctx.fillStyle = wood || '#4a2c16';
  ctx.fillRect(-safe.l, -safe.t, fullW, l.headerH + safe.t);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(-safe.l, -safe.t, fullW, l.headerH + safe.t);
  ctx.fillStyle = 'rgba(255,220,150,0.5)';
  ctx.fillRect(-safe.l, l.headerH - 1.5, fullW, 1.5);
  const mid = l.headerH / 2;
  txt('원카드', l.pad + 4, mid, font(18), '#ffe9a8');
  const lead = s.phase === 'lead' || s.phase === 'leadDone' ? '선 뽑기' : `선 ${PLAYER_NAME[s.players[s.leader].id]}`;
  txt(`${s.round}판 · ${lead}`, l.pad + 70, mid + 1, font(13, false), 'rgba(255,255,255,0.85)');
  const gs = 34, gx = W - l.pad - gs, gy = mid - gs / 2;
  const pressed = view.pressedTag === 'gear';
  if (!drawCell(ctx, 'btn_gear', gx + gs / 2, gy + gs / 2 + (pressed ? 1 : 0), gs + 4)) {
    fillRR(gx, gy, gs, gs, 8, '#1f7a5a'); txt('⚙', gx + gs / 2, gy + gs / 2, font(18), '#fff', 'center');
  }
  addHit(gx - 6, 0, gs + 12 + l.pad, l.headerH + 4, handlers.onOpenSettings, 'gear');
}

function moodOf(s: GameState, i: number, now: number): Mood {
  const m = view.moods[i];
  if (m && now < m.until) return m.mood;
  if (s.phase === 'over') return i === s.winner ? 'happy' : 'sad';
  if (s.players[i].out) return 'sad';
  return 'normal';
}

function drawAvatar(s: GameState, i: number, cx: number, cy: number, size: number, now: number): void {
  const p = s.players[i];
  const active = (s.phase === 'turn' || s.phase === 'chooseSuit') && s.turn === i;
  if (active) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 180);
    drawCell(ctx, 'glow', cx, cy, size * (1.75 + 0.12 * pulse), { tint: '#ffd84a', alpha: 0.75 + 0.25 * pulse });
  }
  const bob = active ? Math.sin(now / 240) * 1.5 : 0;
  if (!drawCell(ctx, faceCell(p.id, moodOf(s, i, now)), cx, cy + bob, size, { alpha: p.out ? 0.45 : 1 })) {
    ctx.beginPath(); ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2); ctx.fillStyle = '#ffe0c0'; ctx.fill();
  }
  if (active) {
    ctx.beginPath(); ctx.arc(cx, cy + bob, size * 0.46, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffd84a'; ctx.lineWidth = 2.5; ctx.stroke();
  }
  if (p.out) drawCell(ctx, 'skull', cx, cy, size * 0.72);
  if (s.phase === 'over' && s.winner === i) drawCell(ctx, 'crown', cx, cy - size * 0.52, size * 0.6);
}

function drawBubble(i: number, x: number, y: number, now: number, below: boolean): void {
  const b = view.bubbles[i];
  if (!b || now < b.start || now >= b.until) return;
  const t = (now - b.start) / 180, out = (b.until - now) / 200;
  const k = Math.min(1, t) * Math.min(1, out);
  const f = font(b.big ? 17 : 13);
  ctx.font = f;
  const tw = ctx.measureText(b.text).width;
  const w = tw + 20, h = b.big ? 32 : 26;
  const bx = clamp(x - w / 2, 4, W - w - 4), by = below ? y + 6 : y - h - 6;
  ctx.save();
  ctx.globalAlpha = k;
  const sc = 0.7 + 0.3 * easeOut(Math.min(1, t));
  ctx.translate(bx + w / 2, by + h / 2); ctx.scale(sc, sc); ctx.translate(-(bx + w / 2), -(by + h / 2));
  fillRR(bx, by, w, h, h / 2, b.big ? '#ff4a5e' : '#fffdf2');
  strokeRR(bx, by, w, h, h / 2, b.big ? '#fff' : '#22344a', 2);
  txt(b.text, bx + w / 2, by + h / 2 + 1, f, b.big ? '#fff' : '#22344a', 'center');
  ctx.restore();
}

function tag(text: string, cx: number, cy: number, bg: string, fg = '#fff', px = 11): void {
  ctx.font = font(px);
  const w = ctx.measureText(text).width + 12, h = px + 7;
  fillRR(cx - w / 2, cy - h / 2, w, h, h / 2, bg);
  txt(text, cx, cy + 0.5, font(px), fg, 'center');
}

function drawSeat(l: Layout, s: GameState, i: number, now: number): void {
  const r = seatRect(l, i), p = s.players[i];
  const a = avatarCenter(l, i);
  drawAvatar(s, i, a.x, a.y, a.size, now);
  const shown = Math.max(0, p.hand.length - inbound(i, now));
  // Card count badge
  const bx = a.x + a.size * 0.42, by = a.y + a.size * 0.32, br = Math.max(11, a.size * 0.2);
  ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
  ctx.fillStyle = shown === 1 ? '#e8262e' : '#12306e'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
  txt(String(shown), bx, by + 0.5, font(br * 1.05), '#fff', 'center');
  // Name (+ 선 mark)
  const ny = a.y + a.size / 2 + 11;
  txtOut(PLAYER_NAME[p.id], a.x, ny, font(13), '#fff', 'center', 3);
  if (s.leader === i && s.phase !== 'lead' && s.phase !== 'leadDone') tag('선', a.x - a.size * 0.5, a.y - a.size * 0.36, '#f2c14e', '#3a2200');
  // Mini hand
  const mw = l.mw, mh = mw * 1.5, my = ny + 11;
  const c = Math.min(shown, 14);
  if (c > 0) {
    const step = c > 1 ? Math.min(mw * 0.62, (r.w - 14 - mw) / (c - 1)) : 0;
    const x0 = a.x - (mw + (c - 1) * step) / 2;
    const back = cardBack();
    for (let k = 0; k < c; k++) drawCardImg(back, x0 + k * step, my, mw, mh, { shadow: k === 0 });
  }
  if (p.hand.length === 1 && p.shouted && !p.out) tag('원카드', a.x, my + mh / 2, '#e8262e', '#fff', 12);
  if (p.out) tag('파산', a.x, my + mh / 2, '#22202a', '#fff', 12);
  drawBubble(i, a.x, a.y + a.size / 2, now, true);
}

function drawMeRow(l: Layout, s: GameState, now: number): void {
  const p = s.players[0];
  fillRR(l.pad - 2, l.meY - 2, W - l.pad * 2 + 4, l.meH + 4, 12, 'rgba(6,20,40,0.42)');
  const a = avatarCenter(l, 0);
  drawAvatar(s, 0, a.x, a.y, a.size, now);
  const tx = a.x + a.size / 2 + 8;
  txt('나', tx, l.meY + 15, font(14), '#fff');
  const shown = Math.max(0, p.hand.length - inbound(0, now));
  txt(`${shown}장`, tx, l.meY + 33, font(12, false), 'rgba(255,255,255,0.8)');
  let lx = tx + 34;
  if (s.leader === 0 && s.phase !== 'lead' && s.phase !== 'leadDone') { tag('선', lx + 8, l.meY + 15, '#f2c14e', '#3a2200'); lx += 26; }
  if (p.hand.length === 1 && p.shouted) tag('원카드', lx + 22, l.meY + 15, '#e8262e', '#fff', 12);
  if (p.out) tag('파산', lx + 16, l.meY + 15, '#22202a', '#fff', 12);

  // Status line in the middle of the row
  const bw = Math.min(124, W * 0.34), bh = 38, bxx = W - l.pad - bw - 4, byy = l.meY + (l.meH - bh) / 2;
  const mid = (tx + 60 + bxx) / 2;
  const status = statusText(s);
  if (status) txt(status, mid, l.meY + l.meH / 2 + 1, font(13), '#ffe9a8', 'center', 'middle', Math.max(40, bxx - tx - 70));

  // Draw button
  const mine = myTurn(s);
  if (s.phase === 'turn' || s.phase === 'chooseSuit' || s.phase === 'shout' || s.phase === 'catch') {
    const noPlay = mine && playable(s, 0).length === 0;
    const label = s.attack > 0 && mine ? `${s.attack}장 받기` : '카드 뽑기';
    button(bxx, byy, bw, bh, label, s.attack > 0 && mine ? '#c8323c' : '#2f7fd0', 'draw', handlers.onDraw,
           { enabled: mine, pulse: noPlay ? 0.5 + 0.5 * Math.sin(now / 200) : 0 });
  }
  drawBubble(0, a.x + 30, l.meY, now, false);
}

function statusText(s: GameState): string {
  if (s.phase === 'turn') {
    if (s.turn !== 0) return `${PLAYER_NAME[s.players[s.turn].id]} 차례`;
    if (s.attack > 0) return playable(s, 0).length ? '막거나 받으세요' : '막을 카드가 없어요';
    return playable(s, 0).length ? '내 차례' : '낼 카드가 없어요';
  }
  if (s.phase === 'chooseSuit') return '무늬를 고르세요';
  if (s.phase === 'shout') return '원카드를 외치세요!';
  if (s.phase === 'catch') return '';
  return '';
}

function drawHand(l: Layout, s: GameState, now: number, hidden: Set<string>): void {
  const rects = handRects(s, l);
  const mine = myTurn(s);
  const busy = now < view.busyUntil;
  // Draw order = stacking order. The hand is sorted by suit and fanned left to right,
  // so a playable card can sit under an unplayable one to its right.
  //  - Roomy hand (cards at least 60% apart, about seven cards on a phone): within each
  //    row the unplayable cards go down first and the playable ones on top. The covered
  //    neighbour still shows a strip of its face on the right.
  //  - Crowded hand: putting a playable card on top would hide its right neighbour
  //    completely, so the order stays left to right; the playable cards stand out by
  //    being raised (HAND_LIFT) and they win the press where cards overlap (see below).
  // Positions never change, so the hand does not shuffle about when the turn changes.
  const sorted = sortedHand(s);
  const roomy = l.hand.step >= l.hand.cw * 0.6;
  const order: Card[] = [];       // stacking order on screen
  const hitOrder: Card[] = [];    // press order: the last area added wins where cards overlap
  for (let i = 0; i < sorted.length; i += l.hand.per) {
    const row = sorted.slice(i, i + l.hand.per);
    const split = mine ? [...row.filter(c => !canPlay(s, c)), ...row.filter(c => canPlay(s, c))] : row;
    order.push(...(roomy ? split : row));
    hitOrder.push(...split);      // a playable card always wins the press over an unplayable one in its row
  }
  for (const c of order) {
    const r = rects.get(c.id)!;
    if (hidden.has(c.id)) continue;
    const ok = mine && canPlay(s, c);
    let dx = 0;
    if (view.badCard && view.badCard.id === c.id) {
      const t = (now - view.badCard.at) / 320;
      if (t < 1) dx = Math.sin(t * Math.PI * 5) * 5 * (1 - t); else view.badCard = null;
    }
    const pressed = view.pressedTag === 'card:' + c.id && ok;
    drawCardImg(cardFace(c), r.x + dx, r.y - (pressed ? 6 : 0), r.w, r.h);
    // In a fanned hand the next card covers the suit mark in the corner, so repeat it under the number.
    if (!isJoker(c)) drawCell(ctx, SUIT_CELL[c.suit as Suit], r.x + dx + r.w * 0.17, r.y - (pressed ? 6 : 0) + r.h * 0.43, r.w * 0.25);
    if (mine && !ok) fillRR(r.x + dx, r.y, r.w, r.h, r.w * 0.07, 'rgba(8,16,36,0.42)');
    if (ok && !busy) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 260);
      strokeRR(r.x + 1, r.y + 1 - (pressed ? 6 : 0), r.w - 2, r.h - 2, r.w * 0.07, `rgba(255,216,74,${0.65 + 0.35 * pulse})`, 2.5);
    }
  }
  for (const c of hitOrder) {
    const r = rects.get(c.id)!;
    if (hidden.has(c.id)) continue;
    addHit(r.x, r.y, r.w, r.h + (r.y + r.h > H - 12 ? 12 : 0), () => handlers.onCard(c.id), 'card:' + c.id);
  }
}

function suitBadge(s: GameState, x: number, y: number, r: number, now: number): void {
  const top = topCard(s);
  const changed = !!top && s.suit !== null && !isJoker(top) && top.suit !== s.suit;
  const t = (now - view.suitPopAt) / 420;
  const pop = t >= 0 && t < 1 ? 1 + 0.5 * Math.sin(t * Math.PI) : 1;
  const rr = r * pop;
  ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2);
  ctx.fillStyle = '#fffdf2'; ctx.fill();
  ctx.lineWidth = changed ? 3.5 : 2; ctx.strokeStyle = changed ? '#ffc21e' : '#22344a'; ctx.stroke();
  if (s.suit) {
    if (!drawCell(ctx, SUIT_CELL[s.suit], x, y, rr * 1.5)) {
      txt(SUIT_SYMBOL[s.suit], x, y + 1, font(rr * 1.2), s.suit === 'h' || s.suit === 'd' ? '#e8262e' : '#111', 'center');
    }
  } else {
    txt('전부', x, y + 1, font(rr * 0.62), '#22344a', 'center');
  }
  txtOut(s.suit ? '무늬' : '아무거나', x, y - rr - 9, font(11), changed ? '#ffd84a' : 'rgba(255,255,255,0.9)', 'center', 3);
}

// Direction of play, drawn on the felt behind everything else on the table: three
// translucent arrows running round an ellipse that fills the table area, flowing
// slowly the way the turn passes. Seats are laid out me (bottom) → left → … → right
// along the top, so dir = 1 is clockwise on screen. The two directions also differ
// in colour (gold clockwise, pale blue anticlockwise) so a glance is enough, and a
// small label names the direction for players who do not read the arrowheads.
// Drawn with paths rather than the sheet's arrow cell: at this size (hundreds of
// pixels) a 128px cell would be a blur. Cost per frame: three arcs and three triangles.
const DIR_COLOR: Record<string, string> = { '1': '255,216,74', '-1': '178,236,255' };

function drawDirection(l: Layout, s: GameState, now: number): void {
  const dir = s.dir;
  const tableH = l.tableBottom - l.tableTop;
  // Leave room at the sides for the arrowheads, which reach about two line widths past the ellipse.
  const rx = Math.min(W * 0.5 - 30, 330), ry = Math.max(30, tableH * 0.46);
  const cx = l.cx, cy = l.tableTop + tableH / 2;
  // After a Q the ring whips round in the new direction and flashes brighter for a moment.
  const spinT = (now - view.spinStart) / 700;
  const flip = spinT >= 0 && spinT < 1 ? 1 - easeOut(spinT) : 0;
  const phase = (now / 5200 + flip * 2.2) * dir;                 // radians along the ellipse
  const rgb = DIR_COLOR[String(dir)];
  const alpha = 0.3 + 0.35 * flip;
  const lw = clamp(Math.min(rx, ry) * 0.11, 7, 13);
  const N = 3, span = (Math.PI * 2 / N) * 0.74;                  // three arrows with gaps between them
  // A point on the ellipse; angles grow clockwise on screen because y grows downwards.
  const pt = (t: number): [number, number] => [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  ctx.save();
  ctx.strokeStyle = `rgba(${rgb},${alpha})`;
  ctx.fillStyle = `rgba(${rgb},${alpha})`;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  for (let i = 0; i < N; i++) {
    const t0 = phase + (Math.PI * 2 / N) * i, t1 = t0 + span * dir;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, t0, t1, dir < 0);
    ctx.stroke();
    // Arrowhead at the leading end, pointing along the tangent (derivative of the ellipse, times dir).
    const [hx, hy] = pt(t1);
    let tx = -rx * Math.sin(t1) * dir, ty = ry * Math.cos(t1) * dir;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const hl = lw * 2.6, hw = lw * 1.9;                          // head length and half-width
    ctx.beginPath();
    ctx.moveTo(hx + tx * hl, hy + ty * hl);
    ctx.lineTo(hx - ty * hw, hy + tx * hw);
    ctx.lineTo(hx + ty * hw, hy - tx * hw);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // The label sits at the top of the table area, clear of the piles in the middle.
  const label = dir === 1 ? '↻ 시계 방향' : '↺ 반시계 방향';
  const f = font(13);
  ctx.font = f;
  const tw = ctx.measureText(label).width + 18, th = 22, ly = l.tableTop + 4;
  fillRR(cx - tw / 2, ly, tw, th, th / 2, `rgba(6,20,44,${0.5 + 0.3 * flip})`);
  txt(label, cx, ly + th / 2 + 1, f, `rgba(${rgb},${0.95})`, 'center');
}

function drawCentre(l: Layout, s: GameState, now: number, hidden: Set<string>): void {
  drawDirection(l, s, now);

  // Deck
  const d = l.deck, back = cardBack();
  const mine = myTurn(s);
  if (s.deck.length > 0) {
    const layers = Math.min(3, Math.ceil(s.deck.length / 8));
    for (let k = layers - 1; k >= 0; k--) drawCardImg(back, d.x - k * 1.5, d.y - k * 2, d.w, d.h, { shadow: k === layers - 1 });
    if (mine && now >= view.busyUntil) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 260);
      strokeRR(d.x - 1, d.y - 1, d.w + 2, d.h + 2, d.w * 0.08, `rgba(255,255,255,${0.25 + 0.35 * pulse})`, 2);
    }
  } else {
    strokeRR(d.x, d.y, d.w, d.h, d.w * 0.07, 'rgba(255,255,255,0.35)', 2);
    txt('섞는 중', d.x + d.w / 2, d.y + d.h / 2, font(12, false), 'rgba(255,255,255,0.6)', 'center');
  }
  txtOut(`덱 ${s.deck.length}`, d.x + d.w / 2, d.y + d.h + 12, font(12), 'rgba(255,255,255,0.9)', 'center', 3);
  addHit(d.x - 4, d.y - 4, d.w + 8, d.h + 8, handlers.onDraw, 'deck');

  // Discard pile: the last few cards, slightly askew
  const p = l.pile;
  fillRR(p.x - 5, p.y - 5, p.w + 10, p.h + 10, p.w * 0.1, 'rgba(6,20,44,0.35)');
  let shown = s.discard.slice(-4);
  while (shown.length && hidden.has(shown[shown.length - 1].id)) shown = shown.slice(0, -1);
  shown.forEach((c, k) => {
    const last = k === shown.length - 1;
    const rot = last ? (hash(c.id) - 0.5) * 0.08 : (hash(c.id) - 0.5) * 0.5;
    drawCardImg(cardFace(c), p.x, p.y, p.w, p.h, { rot, shadow: last });
  });

  // Suit to follow
  const br = clamp(l.pw * 0.26, 16, 26);
  const roomRight = W - (p.x + p.w) - 8;
  if (roomRight >= br * 2 + 6) suitBadge(s, p.x + p.w + 8 + br, l.cy + 4, br, now);
  else suitBadge(s, p.x + p.w - br * 0.4, p.y - br - 2, br, now);

  // Pending attack
  if (s.attack > 0) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 150);
    const size = clamp(l.pw * 0.95, 56, 96) * (1 + 0.08 * pulse);
    const roomLeft = d.x - 8;
    const ax = roomLeft >= size * 0.8 ? d.x - 6 - size * 0.42 : d.x + d.w * 0.2;
    const ay = roomLeft >= size * 0.8 ? l.cy : d.y - size * 0.2;
    drawCell(ctx, 'burst', ax, ay, size);
    txtOut(`+${s.attack}`, ax, ay + 1, font(size * 0.34), '#fff', 'center', 5);
    txtOut('공격', ax, ay + size * 0.5 + 6, font(12), '#ffd84a', 'center', 3);
  }
}

// ── Who goes first ────────────────────────────────────────────────────────────
export function leadRects(l: Layout, n: number): Rect[] {
  const cols = W >= H ? n : (W >= 520 ? Math.ceil(n / 2) : Math.ceil(n / 3));
  const rows = Math.ceil(n / cols);
  const top = l.tableTop + 34, bottom = H - 86;
  const gap = 8;
  let cw = Math.min((W - 24 - gap * (cols - 1)) / cols, 92);
  cw = Math.min(cw, ((bottom - top - gap * (rows - 1)) / rows) / 1.5);
  const ch = cw * 1.5;
  const totalW = cols * cw + (cols - 1) * gap, totalH = rows * ch + (rows - 1) * gap;
  const x0 = (W - totalW) / 2, y0 = top + Math.max(0, (bottom - top - totalH) / 2);
  const out: Rect[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: x0 + (i % cols) * (cw + gap), y: y0 + Math.floor(i / cols) * (ch + gap), w: cw, h: ch });
  }
  return out;
}

export const LEAD_REVEAL_GAP = 420;   // ms between two cards turning over

function drawLead(l: Layout, s: GameState, now: number): void {
  const lead = s.lead!;
  const rects = leadRects(l, lead.cards.length);
  const done = s.phase === 'leadDone';
  const n = s.players.length;
  const revealEnd = view.leadRevealAt + n * LEAD_REVEAL_GAP;
  const allShown = done && (view.leadRevealAt === 0 || now >= revealEnd);
  const title = !done ? '선 뽑기: 카드를 한 장 고르세요'
    : allShown ? `${PLAYER_NAME[s.players[lead.winner].id]}${lead.winner === 0 ? '부터' : '부터'} 시작! (${cardLabel(lead.cards[lead.picks[lead.winner]])})`
      : '누가 가장 높을까?';
  txtOut(title, W / 2, l.tableTop + 14, font(16), '#ffe9a8', 'center', 4);
  const back = cardBack();
  rects.forEach((r, i) => {
    const picker = lead.picks.indexOf(i);
    let shownFace = false, flip = 1, lift = 0;
    if (picker >= 0) {
      lift = 8;
      if (done) {
        const t = view.leadRevealAt === 0 ? 1 : (now - (view.leadRevealAt + picker * LEAD_REVEAL_GAP)) / 260;
        if (t >= 1) shownFace = true;
        else if (t > 0) { flip = Math.abs(Math.cos(t * Math.PI)); shownFace = t > 0.5; }
      }
    }
    const win = allShown && picker === lead.winner;
    if (win) drawCell(ctx, 'glow', r.x + r.w / 2, r.y + r.h / 2 - lift, r.h * 1.7, { tint: '#ffd84a', alpha: 0.7 + 0.3 * Math.sin(now / 200) });
    const dim = allShown && !win ? 0.55 : 1;
    const pressed = view.pressedTag === 'lead:' + i ? 4 : 0;
    drawCardImg(shownFace ? cardFace(lead.cards[i]) : back, r.x, r.y - lift - pressed, r.w, r.h, { sx: Math.max(0.04, flip), alpha: picker < 0 && done ? 0.5 : dim });
    if (picker >= 0) {
      const sz = Math.min(r.w * 0.62, 44);
      drawCell(ctx, faceCell(s.players[picker].id, win ? 'happy' : 'normal'), r.x + r.w / 2, r.y + r.h - lift - sz * 0.1, sz);
      if (win) drawCell(ctx, 'crown', r.x + r.w / 2, r.y - lift - 2, sz * 0.8);
    }
    if (!done) addHit(r.x, r.y, r.w, r.h, () => handlers.onLeadPick(i), 'lead:' + i);
  });
  const by = H - 70;
  if (allShown) {
    button(W / 2 - 90, by, 180, 46, '게임 시작', '#2fa45a', 'leadStart', handlers.onLeadStart, { fontPx: 18 });
  } else if (!done) {
    txtOut('가장 높은 카드를 뽑은 사람이 선입니다', W / 2, by + 10, font(13, false), 'rgba(255,255,255,0.92)', 'center', 3);
    txtOut('조커 > A > K > Q > J > 10 … 2  ·  ♠ > ◆ > ♥ > ♣', W / 2, by + 30, font(12, false), 'rgba(255,255,255,0.8)', 'center', 3);
  }
}

// ── Effects ───────────────────────────────────────────────────────────────────
function drawFlights(now: number): void {
  const back = cardBack();
  for (const f of flights) {
    if (now < f.t0) continue;
    const t = clamp((now - f.t0) / f.dur, 0, 1), e = easeInOut(t);
    const x = f.from.x + (f.to.x - f.from.x) * e, w = f.from.w + (f.to.w - f.from.w) * e;
    const h = f.from.h + (f.to.h - f.from.h) * e;
    const y = f.from.y + (f.to.y - f.from.y) * e - Math.sin(t * Math.PI) * f.lift;
    let img = f.card ? cardFace(f.card) : back, sx = 1;
    if (f.card && f.backFirst) {
      sx = Math.max(0.04, Math.abs(Math.cos(t * Math.PI)));
      if (t < 0.5) img = back;
    }
    drawCardImg(img, x, y, w, h, { rot: f.rot0 + (f.rot1 - f.rot0) * e, sx });
  }
}

function drawParticles(now: number): void {
  for (const p of particles) {
    if (now < p.t0) continue;
    const t = (now - p.t0) / 1000, k = (now - p.t0) / p.life;
    const x = p.x + p.vx * t, y = p.y + p.vy * t + 0.5 * p.g * t * t;
    if (p.kind === 'glow') {
      drawCell(ctx, 'glow', x, y, p.size * (0.6 + k), { tint: p.color, alpha: (1 - k) * 0.9 });
    } else if (p.kind === 'spark') {
      drawCell(ctx, 'p_spark', x, y, p.size * (1 - k * 0.5), { tint: p.color, alpha: 1 - k, rot: p.rot + p.vr * t });
    } else {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - k) * 3);
      ctx.translate(x + Math.sin(t * 4 + p.rot) * 12, y);
      ctx.rotate(p.rot + p.vr * t);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
  }
}

function drawFloats(now: number): void {
  for (const f of floats) {
    if (now < f.t0) continue;
    const t = (now - f.t0) / f.dur;
    const sc = t < 0.15 ? 0.6 + 0.4 * easeOut(t / 0.15) * 1.15 : 1;
    ctx.save();
    ctx.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
    txtOut(f.text, clamp(f.x, 60, W - 60), f.y - 34 * easeOut(t), font(f.size * sc), f.color, 'center', 5);
    ctx.restore();
  }
}

function drawToast(l: Layout, now: number): void {
  const t = view.toast;
  if (!t || now >= t.until || now < t.start) return;
  const k = Math.min(1, (now - t.start) / 160) * Math.min(1, (t.until - now) / 240);
  ctx.save();
  ctx.globalAlpha = k;
  ctx.font = font(13);
  const w = Math.min(W - 16, ctx.measureText(t.text).width + 28), h = 28;
  const x = (W - w) / 2, y = l.tableTop + 2;
  fillRR(x, y, w, h, 14, 'rgba(6,16,36,0.82)');
  strokeRR(x, y, w, h, 14, 'rgba(255,220,150,0.6)', 1);
  txt(t.text, W / 2, y + h / 2 + 1, font(13), '#fff', 'center', 'middle', w - 16);
  ctx.restore();
}

// ── Prompts on top of the table ───────────────────────────────────────────────
export const SHOUT_MS = 3200;
export const CATCH_MS = 2400;

function timerBar(x: number, y: number, w: number, left: number): void {
  fillRR(x, y, w, 6, 3, 'rgba(0,0,0,0.45)');
  fillRR(x, y, Math.max(6, w * clamp(left, 0, 1)), 6, 3, left < 0.35 ? '#ff5a4a' : '#ffd84a');
}

function drawShoutPrompt(l: Layout, s: GameState, now: number): void {
  const isCatch = s.phase === 'catch';
  const total = isCatch ? CATCH_MS : SHOUT_MS;
  const left = 1 - view.stepTimer / total;
  const pulse = 0.5 + 0.5 * Math.sin(now / 110);
  const w = Math.min(W - 40, 250), h = 64;
  const x = (W - w) / 2, y = l.tableBottom - h - 14;
  if (isCatch) {
    const who = PLAYER_NAME[s.players[s.shoutFor].id];
    txtOut(`${who}가 원카드를 안 외쳤어요!`, W / 2, y - 16, font(14), '#fff', 'center', 4);
    button(x, y, w, h, '잡았다!', '#e07a1e', 'catch', handlers.onCatch, { fontPx: 26, pulse });
  } else {
    button(x, y, w, h, '원카드!', '#e8262e', 'shout', handlers.onShout, { fontPx: 28, pulse });
  }
  timerBar(x + 8, y + h + 8, w - 16, left);
}

function drawSuitChooser(now: number): void {
  dimScreen(0.5);
  blockHitsBelow();
  const w = Math.min(W - 24, 340), h = 190;
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  txt('바꿀 무늬를 고르세요', W / 2, y + 30, font(17), '#ffe9a8', 'center');
  const bs = Math.min(68, (w - 24 - 3 * 10) / 4), gap = 10;
  const x0 = (W - (bs * 4 + gap * 3)) / 2, by = y + 62;
  SUITS.forEach((su: Suit, i) => {
    const bx = x0 + i * (bs + gap), tagId = 'suit:' + su;
    const pressed = view.pressedTag === tagId;
    fillRR(bx, by + (pressed ? 2 : 0), bs, bs, 12, view.hoverTag === tagId ? '#ffffff' : '#fffdf2');
    strokeRR(bx, by + (pressed ? 2 : 0), bs, bs, 12, '#ffc21e', 2.5);
    const bob = Math.sin(now / 300 + i) * 1.5;
    if (!drawCell(ctx, SUIT_CELL[su], bx + bs / 2, by + bs / 2 + bob + (pressed ? 2 : 0), bs * 0.78)) {
      txt(SUIT_SYMBOL[su], bx + bs / 2, by + bs / 2, font(bs * 0.6), su === 'h' || su === 'd' ? '#e8262e' : '#111', 'center');
    }
    txt(SUIT_NAME[su], bx + bs / 2, by + bs + 16, font(12), '#fff', 'center');
    addHit(bx, by, bs, bs + 26, () => handlers.onSuit(su), tagId);
  });
}

// ── Result panel ──────────────────────────────────────────────────────────────
function drawOver(s: GameState, now: number): void {
  if (now < view.overAt) return;
  const k = clamp((now - view.overAt) / 260, 0, 1);
  dimScreen(0.55 * k);
  blockHitsBelow();
  const n = s.players.length;
  const rowH = 46, w = Math.min(W - 20, 400), h = 96 + n * rowH + 70;
  const x = (W - w) / 2, y = Math.max(8, (H - h) / 2) + (1 - easeOut(k)) * 30;
  ctx.save();
  ctx.globalAlpha = k;
  panel(x, y, w, h);
  const won = s.winner === 0;
  txt(won ? '승리!' : '패배…', W / 2, y + 34, font(28), won ? '#ffd84a' : '#cfd8e6', 'center');
  const wn = s.winner >= 0 ? PLAYER_NAME[s.players[s.winner].id] : '';
  const why = s.reason === 'empty' ? (won ? '손패를 가장 먼저 털었습니다' : `${wn}가 손패를 먼저 털었습니다`)
    : s.reason === 'meBankrupt' ? `파산! 손패가 ${s.options.bankrupt}장을 넘었습니다`
      : s.reason === 'lastStanding' ? '모두 파산해 혼자 남았습니다'
        : '더 낼 카드가 없어 손패가 가장 적은 사람이 이겼습니다';
  txt(why, W / 2, y + 62, font(13, false), 'rgba(255,255,255,0.9)', 'center', 'middle', w - 24);
  const col = [x + 16, x + w * 0.52, x + w * 0.72, x + w - 22];
  txt('남은 카드', col[1], y + 86, font(11, false), 'rgba(255,255,255,0.65)', 'center');
  txt('승', col[2], y + 86, font(11, false), 'rgba(255,255,255,0.65)', 'center');
  txt('벌점', col[3], y + 86, font(11, false), 'rgba(255,255,255,0.65)', 'right');
  s.players.forEach((p, i) => {
    const ry = y + 96 + i * rowH;
    if (i === s.winner) fillRR(x + 8, ry + 2, w - 16, rowH - 4, 10, 'rgba(255,216,74,0.18)');
    drawCell(ctx, faceCell(p.id, i === s.winner ? 'happy' : 'sad'), col[0] + 18, ry + rowH / 2, 38);
    if (i === s.winner) drawCell(ctx, 'crown', col[0] + 18, ry + 4, 22);
    txt(PLAYER_NAME[p.id], col[0] + 44, ry + rowH / 2 + 1, font(15), '#fff');
    const left = p.out ? '파산' : (i === s.winner && s.reason === 'empty' ? '0장' : `${p.hand.length}장`);
    txt(left, col[1], ry + rowH / 2 + 1, font(14, false), p.out ? '#ff9a8a' : '#fff', 'center');
    txt(String(s.wins[i]), col[2], ry + rowH / 2 + 1, font(15), '#ffd84a', 'center');
    txt(String(s.penalty[i]), col[3], ry + rowH / 2 + 1, font(14, false), '#fff', 'right');
  });
  const by = y + h - 58, bw = (w - 16 * 2 - 10) / 2;
  ctx.restore();
  if (k >= 1) {
    button(x + 16, by, bw, 44, '새 게임', '#5a6b82', 'overNew', handlers.onNewGame);
    button(x + 16 + bw + 10, by, bw, 44, '다음 판', '#2fa45a', 'overNext', handlers.onNextRound, { fontPx: 18 });
  }
}

// ── Settings, help, confirm ───────────────────────────────────────────────────
// 난이도 names and button colours (초급 green, 중급 blue, 고급 red), indexed by Level.
const LEVEL_NAME = ['초급', '중급', '고급'];
const LEVEL_COLOR = ['#2fa45a', '#2f7fd0', '#c8323c'];

/** One settings line: label on the left, on/off button on the right. `rowH` is the line height (smaller on short screens). */
function toggleRow(x: number, y: number, w: number, label: string, on: boolean, tagId: string, fn: () => void,
                   onText = '켬', offText = '끔', rowH = 42): void {
  txt(label, x, y + rowH / 2 - 1, font(15, false), '#fff');
  const bw = 78, bh = Math.min(32, rowH - 6);
  button(x + w - bw, y + (rowH - bh) / 2 - 1, bw, bh, on ? onText : offText, on ? '#2fa45a' : '#5a6b82', tagId, fn, { fontPx: 14 });
}

function drawSettings(): void {
  dimScreen();
  blockHitsBelow();
  const s = view.state;
  const w = Math.min(W - 20, 360);
  // Fixed parts: title 54, gap 6, two button rows (bh + 10 gap + bh), footer line 30.
  // On a short screen (a folded phone's cover display) the toggle lines shrink first,
  // then the buttons, so the footer text always has its own line under "닫기".
  const rows = 7, avail = H - 12;
  const need = (rh: number, b: number): number => 54 + rows * rh + 6 + b * 2 + 10 + 30;
  let rowH = 42, bh = 42;
  if (need(rowH, bh) > avail) rowH = clamp(Math.floor((avail - need(0, bh)) / rows), 30, 42);
  if (need(rowH, bh) > avail) bh = clamp(Math.floor((avail - need(rowH, 0)) / 2), 32, 42);
  const h = need(rowH, bh);
  const x = (W - w) / 2, y = Math.max(6, (H - h) / 2);
  panel(x, y, w, h);
  txt('설정', W / 2, y + 30, font(20), '#ffe9a8', 'center');
  const ix = x + 20, iw = w - 40;
  let ry = y + 54;
  const row = (label: string, on: boolean, key: 'sfx' | 'music' | 'haptics' | 'fast' | 'autoShout' | 'autoDraw',
               onText?: string, offText?: string): void => {
    toggleRow(ix, ry, iw, label, on, 'set:' + key, () => handlers.onToggle(key), onText, offText, rowH);
    ry += rowH;
  };
  row('효과음', settings.sfx, 'sfx');
  row('음악', settings.music, 'music');
  row('진동', settings.haptics, 'haptics');
  row('빠른 진행', settings.fast, 'fast');
  row('원카드 외치기', !settings.autoShout, 'autoShout', '직접', '자동');
  row('카드 자동 뽑기', settings.autoDraw, 'autoDraw');
  // 난이도: one button that steps 초급 → 중급 → 고급 (three buttons would not fit beside the label on a narrow panel).
  {
    const bw = 78, tbh = Math.min(32, rowH - 6);
    txt('난이도 (친구들 실력)', ix, ry + rowH / 2 - 1, font(15, false), '#fff');
    button(ix + iw - bw, ry + (rowH - tbh) / 2 - 1, bw, tbh, LEVEL_NAME[settings.level], LEVEL_COLOR[settings.level], 'set:level',
           () => handlers.onLevel(-1), { fontPx: 14 });
    ry += rowH;
  }
  const bw = (iw - 10) / 2;
  ry += 6;
  if (s) {
    button(ix, ry, bw, bh, '도움말', '#2f7fd0', 'set:help', handlers.onOpenHelp);
    button(ix + bw + 10, ry, bw, bh, '새 게임', '#c8323c', 'set:new', handlers.onNewGame);
  } else {
    button(ix, ry, iw, bh, '도움말', '#2f7fd0', 'set:help', handlers.onOpenHelp);
  }
  ry += bh + 10;
  button(ix, ry, iw, bh, '닫기', '#5a6b82', 'set:close', handlers.onCloseModal);
  // The footer sits on its own line below the button (the button's shadow reaches 3px under it).
  txt(`전적 ${stats.rounds}판 ${stats.wins}승  ·  저장 ${storageKind()}  ·  버전 ${APP_VERSION}`, W / 2, ry + bh + 17,
      font(11, false), 'rgba(255,255,255,0.7)', 'center', 'middle', w - 20);
}

function drawConfirm(): void {
  dimScreen();
  blockHitsBelow();
  const w = Math.min(W - 32, 320), h = 170;
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  txt('새 게임을 시작할까요?', W / 2, y + 40, font(18), '#ffe9a8', 'center');
  txt('지금 하던 판과 승수는 지워집니다', W / 2, y + 70, font(13, false), 'rgba(255,255,255,0.85)', 'center');
  const bw = (w - 40 - 10) / 2;
  button(x + 20, y + h - 62, bw, 44, '계속하기', '#5a6b82', 'cf:no', () => handlers.onConfirmNew(false));
  button(x + 20 + bw + 10, y + h - 62, bw, 44, '새 게임', '#c8323c', 'cf:yes', () => handlers.onConfirmNew(true));
}

// ── Picture help ──────────────────────────────────────────────────────────────
// The pages are data (src/help.ts). Here each page is laid out once into a list
// of draw operations and cached; the per-frame cost is just replaying that list.
// A page that does not fit the panel is laid out again at a smaller scale, so the
// text is as large as the screen allows (the reader may be far-sighted).

function wrap(text: string, maxW: number, f: string): string[] {
  ctx.font = f;
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const probe = line ? line + ' ' + word : word;
    if (ctx.measureText(probe).width <= maxW || !line) line = probe;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out;
}

type HelpOp = (ox: number, oy: number) => void;
interface HelpLayout { ops: HelpOp[]; height: number; }

// Tried from the largest down: a short page is enlarged to fill the panel, a long one shrinks until it fits.
const HELP_SCALES = [1.4, 1.3, 1.2, 1.1, 1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52];
const HELP_BODY = '#ffffff', HELP_NOTE = '#ffe9a8', HELP_LABEL = '#d7e6f5';

/** Draws one picture with its top-left corner at (x, y); `cw` is the card width of the row. */
function helpFig(f: Fig, x: number, y: number, w: number, cw: number): void {
  const ch = cw * 1.5;
  if (f.k === 'card') {
    const c = cardFromId(f.id);
    if (!c) return;
    drawCardImg(cardFace(c), x, y, cw, ch);
    // A card that cannot be played is darkened the same way as in the hand.
    if (f.mark === 'no') fillRR(x, y, cw, ch, cw * 0.07, 'rgba(8,16,36,0.5)');
  } else if (f.k === 'back') {
    drawCardImg(cardBack(), x, y, cw, ch);
  } else if (f.k === 'cell') {
    drawCell(ctx, f.cell, x + w / 2, y + ch / 2, w, f.tint ? { tint: f.tint } : undefined);
  } else {
    txt(f.text, x + w / 2, y + ch / 2, font(cw * 0.5), f.color || '#ffd84a', 'center');
  }
}

function helpFigWidth(f: Fig, cw: number): number {
  if (f.k === 'card' || f.k === 'back') return cw;
  if (f.k === 'cell') return cw * (f.size ?? 0.55);
  return cw * 0.34;
}

/**
 * Lays a row of pictures out inside `availW`, centred (or left-aligned when `left`).
 * Returns the height used. Marks (○ / ✕) and labels go under the pictures.
 */
function helpRow(figs: Fig[], availW: number, cwWanted: number, k: number, left: boolean, ops: HelpOp[], y0: number, x0: number): { w: number; h: number } {
  const unit = figs.reduce((a, f) => a + helpFigWidth(f, 1), 0) + 0.1 * (figs.length - 1);   // width in card widths, gaps included
  const cw = Math.min(cwWanted, availW / unit);
  const ch = cw * 1.5, gap = cw * 0.1;
  const total = unit * cw;
  const hasMark = figs.some(f => f.k === 'card' && f.mark);
  const markS = cw * 0.46;
  const labelPx = Math.max(11, Math.min(14 * k, cw * 0.27));
  const labelLH = labelPx * 1.25;
  const lines = figs.reduce((a, f) => Math.max(a, 'label' in f && f.label ? f.label.split('\n').length : 0), 0);
  let x = x0 + (left ? 0 : (availW - total) / 2);
  for (const f of figs) {
    const w = helpFigWidth(f, cw), fx = x;
    ops.push((ox, oy) => {
      helpFig(f, ox + fx, oy + y0, w, cw);
      let ly = oy + y0 + ch + 3;
      if (f.k === 'card' && f.mark) drawCell(ctx, f.mark === 'ok' ? 'guide_ok' : 'guide_no', ox + fx + w / 2, ly + markS / 2, markS);
      if (hasMark) ly += markS + 1;
      if ('label' in f && f.label) {
        f.label.split('\n').forEach((t, i) => {
          txt(t, ox + fx + w / 2, ly + labelLH * (i + 0.5), font(labelPx), HELP_LABEL, 'center', 'middle', Math.max(w, cw) + gap);
        });
      }
    });
    x += w + gap;
  }
  return { w: total, h: ch + 3 + (hasMark ? markS + 1 : 0) + lines * labelLH + (lines ? 2 : 0) };
}

function layoutHelpPage(page: HelpPage, w: number, k: number): HelpLayout {
  const ops: HelpOp[] = [];
  const bodyPx = 17 * k, bodyLH = bodyPx * 1.42, gapY = 11 * k;
  const bodyF = font(bodyPx, false);
  let y = 0;
  for (const b of page.blocks) {
    if (b.k === 'p') {
      // A tip: a star in front, warm colour.
      const indent = b.note ? bodyPx * 1.35 : 0;
      const lines = wrap(b.text, w - indent, bodyF);
      const y0 = y;
      ops.push((ox, oy) => {
        if (b.note) drawCell(ctx, 'guide_star', ox + bodyPx * 0.55, oy + y0 + bodyLH / 2, bodyPx * 1.15);
        lines.forEach((t, i) => txt(t, ox + indent, oy + y0 + bodyLH * (i + 0.5), bodyF, b.note ? HELP_NOTE : HELP_BODY));
      });
      y += lines.length * bodyLH + gapY;
    } else if (b.k === 'row') {
      // Pictures sit on a darker strip so the white cards stand out from the panel.
      const pad = 8 * k, y0 = y;
      const mark = ops.length;
      const r = helpRow(b.figs, w - pad * 2, 66 * k * (b.scale || 1), k, false, ops, y0 + pad, pad);
      const h = r.h + pad * 2;
      ops.splice(mark, 0, (ox, oy) => fillRR(ox, oy + y0, w, h, 12, 'rgba(6,20,40,0.42)'));
      y += h + gapY;
    } else {
      // Pictures on the left (at most 56% of the width), heading and text on the right.
      const pad = 7 * k, y0 = y;
      const mark = ops.length;
      const r = helpRow(b.figs, w * 0.56 - pad, 50 * k, k, true, ops, y0 + pad, pad);
      const tx = pad + Math.max(r.w, 50 * k * 1.9) + 10 * k;
      const headPx = 17 * k, textPx = 15.5 * k, textLH = textPx * 1.36;
      const lines = wrap(b.text, w - tx - pad, font(textPx, false));
      const textH = headPx * 1.4 + lines.length * textLH;
      const h = Math.max(r.h, textH) + pad * 2;
      const ty = y0 + (h - textH) / 2;
      ops.splice(mark, 0, (ox, oy) => fillRR(ox, oy + y0, w, h, 12, 'rgba(6,20,40,0.42)'));
      ops.push((ox, oy) => {
        txt(b.title, ox + tx, oy + ty + headPx * 0.7, font(headPx), '#ffd84a');
        lines.forEach((t, i) => txt(t, ox + tx, oy + ty + headPx * 1.4 + textLH * (i + 0.5), font(textPx, false), HELP_BODY));
      });
      y += h + gapY;
    }
  }
  return { ops, height: y - gapY };
}

const helpCache = new Map<string, HelpLayout>();

/** The largest layout of the page that fits `maxH` (cached per page and panel size). */
function fitHelpPage(page: HelpPage, index: number, w: number, maxH: number, bankrupt: number): HelpLayout {
  const key = `${index}|${Math.round(w)}|${Math.round(maxH)}|${bankrupt}`;
  let hit = helpCache.get(key);
  if (hit) return hit;
  if (helpCache.size > 64) helpCache.clear();          // the window was resized many times
  for (const k of HELP_SCALES) {
    hit = layoutHelpPage(page, w, k);
    if (hit.height <= maxH) break;
  }
  helpCache.set(key, hit!);
  return hit!;
}

function drawHelp(): void {
  dimScreen(0.72);
  blockHitsBelow();
  // The help takes nearly the whole screen: room for big pictures and big text.
  const w = Math.min(W - 10, 520), h = H - 10;
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  const bankrupt = view.state ? view.state.options.bankrupt : settings.bankrupt;
  const pages = helpPages(bankrupt);
  const page = clamp(view.helpPage, 0, pages.length - 1);
  view.helpPage = page;
  const headH = 50, footH = 68, padX = 14;
  txt(pages[page].title, x + padX + 2, y + headH / 2 + 3, font(21), '#ffe9a8', 'left', 'middle', w - padX * 2 - 64);
  txt(`${page + 1} / ${pages.length}`, x + w - padX - 2, y + headH / 2 + 4, font(15), 'rgba(255,255,255,0.85)', 'right');
  ctx.fillStyle = 'rgba(255,220,150,0.35)';
  ctx.fillRect(x + padX, y + headH, w - padX * 2, 1.5);

  const bodyW = w - padX * 2, bodyH = h - headH - footH - 14;
  const l = fitHelpPage(pages[page], page, bodyW, bodyH, bankrupt);
  // Short pages sit a little below the heading rather than glued to it or floating mid-panel.
  const oy = y + headH + 10 + Math.min(18, Math.max(0, (bodyH - l.height) / 2));
  for (const op of l.ops) op(x + padX, oy);

  const bw = (w - 28 - 20) / 3, bh = 50, by = y + h - footH + 6;
  button(x + 14, by, bw, bh, '◀ 이전', '#2f7fd0', 'help:prev', () => handlers.onHelpPage(-1), { enabled: page > 0, fontPx: 18 });
  button(x + 14 + bw + 10, by, bw, bh, '닫기', '#5a6b82', 'help:close', handlers.onCloseModal, { fontPx: 18 });
  button(x + 14 + (bw + 10) * 2, by, bw, bh, '다음 ▶', '#2fa45a', 'help:next', () => handlers.onHelpPage(1),
         { enabled: page < pages.length - 1, fontPx: 18, pulse: page === 0 ? 0.6 : undefined });
}

// ── Setup screen ──────────────────────────────────────────────────────────────
const AI_BLURB: Record<AiId, string> = { cheolsu: '공격적', younghee: '신중함', dongsu: '엉뚱함' };

function segmented(x: number, y: number, w: number, label: string, values: number[], cur: number, unit: string,
                   tagBase: string, fn: (v: number) => void): void {
  txt(label, x, y + 19, font(15, false), '#fff');
  const bw = 54, gap = 6;
  let bx = x + w - (bw * values.length + gap * (values.length - 1));
  for (const v of values) {
    button(bx, y + 3, bw, 32, `${v}${unit}`, v === cur ? '#2fa45a' : '#5a6b82', `${tagBase}:${v}`, () => fn(v), { fontPx: 14 });
    bx += bw + gap;
  }
}

function drawSetup(now: number): void {
  drawFelt();
  const w = Math.min(W - 20, 420);
  const x = (W - w) / 2;
  const k = clamp(H / 640, 0.78, 1.25);
  const contentH = (78 + 150 + 44 * 4 + 76 + 56) * k + 20;
  let y = Math.max(6, (H - contentH) / 2);

  // Title
  const ts = 54 * k;
  drawCell(ctx, 'emblem', W / 2 - 78 * k, y + ts / 2 + 4, ts, { rot: Math.sin(now / 900) * 0.08 });
  txtOut('원카드', W / 2 + 22 * k, y + ts / 2 + 6, font(38 * k), '#ffe9a8', 'center', 6);
  y += 78 * k;

  // Friends
  txtOut('함께할 친구를 고르세요 (1~3명)', W / 2, y, font(14), '#fff', 'center', 3);
  y += 14;
  const ids: AiId[] = ['cheolsu', 'younghee', 'dongsu'];
  const gap = 8, cardW = (w - gap * 2) / 3, cardH = 124 * k;
  ids.forEach((id, i) => {
    const cx0 = x + i * (cardW + gap), on = settings.ais[id], tagId = 'ai:' + id;
    const pressed = view.pressedTag === tagId ? 2 : 0;
    fillRR(cx0, y + pressed, cardW, cardH, 14, on ? 'rgba(255,253,242,0.96)' : 'rgba(10,30,56,0.55)');
    strokeRR(cx0, y + pressed, cardW, cardH, 14, on ? '#ffc21e' : 'rgba(255,255,255,0.3)', on ? 3 : 1.5);
    const fs = Math.min(cardW * 0.62, cardH * 0.56);
    drawCell(ctx, faceCell(id as PlayerId, on ? 'happy' : 'normal'), cx0 + cardW / 2,
             y + pressed + 8 + fs / 2 + (on ? Math.sin(now / 300 + i * 2) * 1.5 : 0), fs, { alpha: on ? 1 : 0.5 });
    txt(PLAYER_NAME[id], cx0 + cardW / 2, y + pressed + cardH - 34 * k, font(16), on ? '#22344a' : 'rgba(255,255,255,0.7)', 'center');
    txt(AI_BLURB[id], cx0 + cardW / 2, y + pressed + cardH - 15 * k, font(12, false), on ? '#5a6b82' : 'rgba(255,255,255,0.5)', 'center');
    if (on) {
      ctx.beginPath(); ctx.arc(cx0 + cardW - 16, y + pressed + 16, 10, 0, Math.PI * 2); ctx.fillStyle = '#2fa45a'; ctx.fill();
      txt('✓', cx0 + cardW - 16, y + pressed + 17, font(13), '#fff', 'center');
    }
    addHit(cx0, y, cardW, cardH, () => handlers.onSetupAi(id), tagId);
  });
  y += cardH + 12 * k;

  // Rules
  fillRR(x, y, w, 44 * 4 * k + 4, 14, 'rgba(6,20,40,0.5)');
  const ix = x + 14, iw = w - 28, rh = 44 * k;
  segmented(ix, y + 2 + (rh - 38) / 2, iw, '처음 손패', [5, 7], settings.handSize, '장', 'hand', handlers.onSetupHand);
  segmented(ix, y + 2 + rh + (rh - 38) / 2, iw, '파산 기준', [15, 20, 25], settings.bankrupt, '장', 'bank', handlers.onSetupBankrupt);
  toggleRow(ix, y + 2 + rh * 2 + (rh - 40) / 2, iw, '원카드 외치기', !settings.autoShout, 'setup:shout', () => handlers.onToggle('autoShout'), '직접', '자동');
  // 난이도: three buttons, the chosen one in its level colour.
  {
    const ry = y + 2 + rh * 3 + (rh - 38) / 2, bw = 54, gap = 6;
    txt('난이도', ix, ry + 19, font(15, false), '#fff');
    let bx = ix + iw - (bw * 3 + gap * 2);
    for (let lv = 0; lv < 3; lv++) {
      button(bx, ry + 3, bw, 32, LEVEL_NAME[lv], lv === settings.level ? LEVEL_COLOR[lv] : '#5a6b82', `level:${lv}`,
             () => handlers.onLevel(lv), { fontPx: 14 });
      bx += bw + gap;
    }
  }
  y += 44 * 4 * k + 16 * k;

  const n = ids.filter(id => settings.ais[id]).length;
  button(x + w * 0.14, y, w * 0.72, 52 * k, `게임 시작 (${n + 1}명)`, '#2fa45a', 'setup:start', handlers.onSetupStart,
         { fontPx: 20 * k, pulse: 0.5 + 0.5 * Math.sin(now / 320) });
  y += 52 * k + 12 * k;
  // The picture help is one press away for a first-time player (it is also in the settings).
  button(x + w * 0.14, y, w * 0.72, 44 * k, '게임 방법 보기 (그림 설명)', '#2f7fd0', 'setup:help', handlers.onOpenHelp, { fontPx: 16 * k });

  // Corner buttons: help and sound settings
  const gs = 36;
  if (!drawCell(ctx, 'btn_gear', W - 10 - gs / 2, 10 + gs / 2 + (view.pressedTag === 'gear' ? 1 : 0), gs + 4)) {
    fillRR(W - 10 - gs, 10, gs, gs, 8, '#1f7a5a');
  }
  addHit(W - 16 - gs, 4, gs + 12, gs + 12, handlers.onOpenSettings, 'gear');
  // On a short screen the buttons reach the bottom edge; the version is in the settings panel anyway.
  if (y + 44 * k + 6 < H - 20) txt(`버전 ${APP_VERSION}`, W / 2, H - 12, font(11, false), 'rgba(255,255,255,0.6)', 'center');
}

// ── Frame ─────────────────────────────────────────────────────────────────────
export function drawLoading(): void {
  hits = [];
  fillScreen('#143f66');
  txt('원카드', W / 2, H / 2 - 10, font(30), '#ffe9a8', 'center');
  txt('불러오는 중…', W / 2, H / 2 + 26, font(14, false), 'rgba(255,255,255,0.8)', 'center');
}

export function draw(now: number): void {
  hits = [];
  if (view.screen === 'loading') { drawLoading(); return; }
  if (view.screen === 'setup' || !view.state) {
    drawSetup(now);
  } else {
    const s = view.state;
    const l = lay(s);
    ctx.save();
    if (now < view.shakeUntil) {
      const k = (view.shakeUntil - now) / (view.shakeUntil - view.shakeStart);
      ctx.translate((Math.random() - 0.5) * view.shakeAmp * k, (Math.random() - 0.5) * view.shakeAmp * k);
    }
    drawFelt();
    drawHeader(l, s);
    const hidden = hiddenIds(now);
    for (let i = 1; i < s.players.length; i++) drawSeat(l, s, i, now);
    if (s.phase === 'lead' || s.phase === 'leadDone') {
      drawLead(l, s, now);
    } else {
      drawCentre(l, s, now, hidden);
      drawMeRow(l, s, now);
      drawHand(l, s, now, hidden);
    }
    drawFlights(now);
    drawParticles(now);
    drawFloats(now);
    drawToast(l, now);
    ctx.restore();
    if ((s.phase === 'shout' || s.phase === 'catch') && now >= view.busyUntil) drawShoutPrompt(l, s, now);
    if (s.phase === 'chooseSuit' && now >= view.busyUntil) drawSuitChooser(now);
    if (s.phase === 'over') {
      drawOver(s, now);
      // The result panel blocks the table, but the settings stay reachable.
      addHit(W - l.pad - 46, 0, 46 + l.pad, l.headerH + 4, handlers.onOpenSettings, 'gear');
    }
  }
  if (view.modal === 'settings') drawSettings();
  else if (view.modal === 'help') drawHelp();
  else if (view.modal === 'confirmNew') drawConfirm();
}

export type { CellKey };
