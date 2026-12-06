// ── Animations ──────────────────────────────────────────────────────────────
// Presentation only: flying cards, floating texts and particles. The game state
// has already changed when these run; a card in flight is hidden at its
// destination until it lands.
import type { Card } from './types';
import type { Rect } from './view';

export interface Flight {
  card: Card | null;        // face shown (null = back only)
  backFirst: boolean;       // starts face-down and turns over half-way
  from: Rect; to: Rect;
  t0: number; dur: number;
  rot0: number; rot1: number;
  lift: number;             // arc height in px
  hideId: string | null;    // card id hidden at its destination until landing
  seat: number;             // seat whose shown card count waits for this flight (-1 = none)
  onLand?: () => void;
  landed: boolean;
}

export interface FloatText { text: string; x: number; y: number; t0: number; dur: number; color: string; size: number; }

export interface Particle {
  kind: 'spark' | 'confetti' | 'glow';
  x: number; y: number; vx: number; vy: number;
  t0: number; life: number; size: number; color: string; rot: number; vr: number; g: number;
}

export const flights: Flight[] = [];
export const floats: FloatText[] = [];
export const particles: Particle[] = [];

export function addFlight(f: Omit<Flight, 'landed'>): void { flights.push({ ...f, landed: false }); }

export function addFloat(text: string, x: number, y: number, t0: number, color = '#fff', size = 22, dur = 1100): void {
  floats.push({ text, x, y, t0, dur, color, size });
}

export function burst(x: number, y: number, t0: number, color: string, n = 14, speed = 240): void {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.4 + Math.random() * 0.8);
    particles.push({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t0, life: 450 + Math.random() * 350,
                     size: 10 + Math.random() * 16, color, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 8, g: 200 });
  }
  particles.push({ kind: 'glow', x, y, vx: 0, vy: 0, t0, life: 380, size: 150, color, rot: 0, vr: 0, g: 0 });
}

const CONFETTI = ['#ff5a6e', '#ffd23e', '#4fc3f7', '#7fd66a', '#c58cff', '#ffffff'];

export function confetti(w: number, h: number, t0: number, n = 90): void {
  for (let i = 0; i < n; i++) {
    particles.push({ kind: 'confetti', x: Math.random() * w, y: -20 - Math.random() * h * 0.3,
                     vx: (Math.random() - 0.5) * 120, vy: 140 + Math.random() * 220, t0: t0 + Math.random() * 600,
                     life: 2600 + Math.random() * 1200, size: 6 + Math.random() * 6, color: CONFETTI[i % CONFETTI.length],
                     rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10, g: 60 });
  }
}

/** Card ids that must not be drawn at their resting place yet. */
export function hiddenIds(now: number): Set<string> {
  const out = new Set<string>();
  for (const f of flights) if (f.hideId && now < f.t0 + f.dur) out.add(f.hideId);
  return out;
}

/** How many cards are still on their way to this seat. */
export function inbound(seat: number, now: number): number {
  let n = 0;
  for (const f of flights) if (f.seat === seat && now < f.t0 + f.dur) n++;
  return n;
}

/** Runs landing callbacks and drops finished animations. */
export function stepAnims(now: number): void {
  for (const f of flights) {
    if (!f.landed && now >= f.t0 + f.dur) { f.landed = true; if (f.onLand) f.onLand(); }
  }
  for (let i = flights.length - 1; i >= 0; i--) if (flights[i].landed) flights.splice(i, 1);
  for (let i = floats.length - 1; i >= 0; i--) if (now >= floats[i].t0 + floats[i].dur) floats.splice(i, 1);
  for (let i = particles.length - 1; i >= 0; i--) if (now >= particles[i].t0 + particles[i].life) particles.splice(i, 1);
}

export function clearAnims(): void {
  flights.length = 0; floats.length = 0; particles.length = 0;
}

export function easeOut(t: number): number { return 1 - Math.pow(1 - t, 3); }
export function easeInOut(t: number): number { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
