// ── Controller ──────────────────────────────────────────────────────────────
// Turns input into game actions, game events into animation and sound, and
// drives the AI players and the timed prompts. The game state is saved to
// IndexedDB after every action, so closing the page at any moment loses nothing.
import type { Action, AiId, GameEvent, GameState, Level, Suit } from './types';
import { PLAYER_NAME, SUIT_NAME, SUIT_SYMBOL, cardLabel } from './cards';
import { DEFAULT_OPTIONS, apply, canPlay, newGame, playable, topCard, levelOf } from './game';
import { chooseAction } from './ai';
import { initStorage, loadGame, saveGame, saveSettings, saveStats, settings, stats } from './persistence';
import { loadImages } from './assets';
import type { Mood } from './assets';
import { applyVolumes, buzz, loadSounds, sfx, unlockAudio } from './audio';
import type { SampleName } from './audio';
import { addFlight, addFloat, burst, clearAnims, confetti, stepAnims } from './anim';
import {
  CATCH_MS, H, LEAD_REVEAL_GAP, SHOUT_MS, UI, W, avatarCenter, canvas, draw, drawLoading, fireHit, handRects, lay, peekHit,
  resizeCanvas, safe, seatCardRect,
} from './render';
import type { Layout } from './render';
import { handlers, view } from './view';
import type { Rect } from './view';

const AUTO_DRAW_MS = 750;       // with 카드 자동 뽑기 on: the pause before drawing when nothing can be played
const LEAD_AUTO_MS = 3200;      // the game starts by itself this long after the lead cards are shown

function speed(): number { return settings.fast ? 0.55 : 1; }

// ── Timeline: things that happen at a given time of the current animation ─────
interface Cue { t: number; fn: () => void; }
let cues: Cue[] = [];
function at(t: number, fn: () => void): void { cues.push({ t, fn }); }
function runCues(now: number): void {
  if (!cues.length) return;
  const due = cues.filter(c => now >= c.t);
  if (!due.length) return;
  cues = cues.filter(c => now < c.t);
  due.sort((a, b) => a.t - b.t).forEach(c => c.fn());
}

function toast(text: string, t: number, dur = 1700): void {
  at(t, () => { view.toast = { text, start: t, until: t + dur }; });
}
function bubble(player: number, text: string, t: number, dur = 1300, big = false): void {
  at(t, () => { view.bubbles[player] = { text, start: t, until: t + dur, big }; });
}
function mood(player: number, m: Mood, t: number, dur = 1600): void {
  at(t, () => { view.moods[player] = { mood: m, until: t + dur }; });
}
function sound(name: SampleName, t: number, vol = 1): void {
  at(t, () => sfx(name, { vol }));
}
function shake(t: number, amp: number, dur = 320): void {
  at(t, () => { view.shakeStart = t; view.shakeUntil = t + dur; view.shakeAmp = amp; });
}

function centre(r: Rect): { x: number; y: number } { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }

function tilt(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (((h >>> 0) % 1000) / 1000 - 0.5) * 0.08;
}

// ── Events → animation and sound ──────────────────────────────────────────────
function present(s: GameState, events: GameEvent[], before: Map<string, Rect>, now: number): void {
  const k = speed();
  const l: Layout = lay(s);
  const after = handRects(s, l);
  const pileC = centre(l.pile);
  let t = Math.max(now, view.busyUntil);

  for (const e of events) {
    switch (e.t) {
      case 'leadPick':
        sound('pick', t + e.player * 90, 0.8);
        break;
      case 'leadWinner': {
        const n = s.players.length;
        view.leadRevealAt = t + 450;
        for (let i = 0; i < n; i++) sound('flip', view.leadRevealAt + i * LEAD_REVEAL_GAP + 120);
        t = view.leadRevealAt + n * LEAD_REVEAL_GAP + 200;
        sound('lead', t);
        mood(e.player, 'happy', t, 2600);
        if (e.player === 0) at(t, () => buzz([20, 40, 20]));
        t += 300;
        break;
      }
      case 'deal': {
        clearAnims();
        view.bubbles = []; view.moods = []; view.leadRevealAt = 0;
        sound('shuffle', t);
        t += 520 * k;
        const stagger = 58 * k, dur = 300 * k;
        let j = 0;
        for (let c = 0; c < s.options.handSize; c++) {
          s.players.forEach((p, pi) => {
            const card = p.hand[c];
            if (!card) return;
            const t0 = t + j * stagger;
            addFlight({
              card: pi === 0 ? card : null, backFirst: pi === 0, from: l.deck, to: pi === 0 ? (after.get(card.id) || seatCardRect(l, 0)) : seatCardRect(l, pi),
              t0, dur, rot0: 0, rot1: 0, lift: 14, hideId: pi === 0 ? card.id : null, seat: pi,
            });
            if (j % 2 === 0) sound('deal', t0, 0.6);
            j++;
          });
        }
        t += j * stagger + dur;
        const open = s.discard[0];
        addFlight({ card: open, backFirst: true, from: l.deck, to: l.pile, t0: t, dur: 340 * k, rot0: 0, rot1: tilt(open.id), lift: 26, hideId: open.id, seat: -1 });
        sound('flip', t + 120 * k);
        t += 420 * k;
        toast(e.leader === 0 ? '내가 선! 먼저 시작합니다' : `${PLAYER_NAME[s.players[e.leader].id]}부터 시작합니다`, t);
        break;
      }
      case 'play': {
        const mine = e.player === 0;
        const from = mine ? (before.get(e.card.id) || seatCardRect(l, 0)) : seatCardRect(l, e.player);
        const special = e.card.rank >= 11 || e.card.rank === 7 || e.card.rank <= 2;
        addFlight({
          card: e.card, backFirst: !mine, from, to: l.pile, t0: t, dur: 290 * k, rot0: mine ? 0 : -0.2, rot1: tilt(e.card.id),
          lift: mine ? 18 : 30, hideId: e.card.id, seat: -1,
        });
        sound(special ? 'play_2' : 'play_1', t + 270 * k);
        if (mine) at(t + 270 * k, () => buzz(special ? 18 : 8));
        t += 330 * k;
        break;
      }
      case 'attack': {
        const level: SampleName = e.total >= 8 ? 'attack_3' : e.total >= 4 ? 'attack_2' : 'attack_1';
        sound(level, t);
        shake(t, 6 + Math.min(10, e.total));
        at(t, () => { burst(pileC.x, pileC.y, t, '#ffb23e', 12 + Math.min(14, e.total * 2)); buzz([30, 30, 40]); });
        addFloat(e.total > e.added ? `공격 +${e.added}  (모두 ${e.total}장)` : `공격 +${e.added}`, pileC.x, l.pile.y - 6, t, '#ffd84a', 24);
        mood(e.player, 'happy', t, 1400);
        t += 480 * k;
        break;
      }
      case 'skip':
        sound('jump', t);
        addFloat('J 건너뛰기', pileC.x, l.pile.y - 6, t, '#9fe0ff', 22);
        bubble(e.skipped, '건너뜀…', t + 80, 1200);
        mood(e.skipped, 'sad', t, 1200);
        t += 420 * k;
        break;
      case 'reverse':
        sound('reverse', t);
        at(t, () => { view.spinStart = t; });
        addFloat('Q 방향 바꾸기', pileC.x, l.pile.y - 6, t, '#c9a6ff', 22);
        t += 420 * k;
        break;
      case 'again':
        sound('again', t);
        addFloat('K 한 번 더', pileC.x, l.pile.y - 6, t, '#a6f0b0', 22);
        t += 360 * k;
        break;
      case 'suit':
        sound('suit', t);
        at(t, () => { view.suitPopAt = t; });
        addFloat(`무늬 ${SUIT_SYMBOL[e.suit]} ${SUIT_NAME[e.suit]}`, pileC.x, l.pile.y - 6, t, e.suit === 'h' || e.suit === 'd' ? '#ff9aa2' : '#e6eefc', 22);
        t += 420 * k;
        break;
      case 'reshuffle':
        sound('shuffle', t);
        toast('버린 카드를 섞어 덱으로 돌립니다', t, 1300);
        t += 520 * k;
        break;
      case 'draw': {
        const n = e.cards.length;
        const name = PLAYER_NAME[s.players[e.player].id];
        if (e.why === 'attack') {
          sound('penalty', t);
          mood(e.player, 'sad', t, 2000);
          bubble(e.player, `으악! +${n}장`, t, 1500);
          if (e.player === 0) at(t, () => buzz([50, 40, 80]));
        } else if (e.why === 'missed') {
          sound('error', t);
          toast('원카드를 못 외쳤어요! 벌로 한 장', t, 1900);
          mood(0, 'sad', t, 1600);
        } else if (e.why === 'caught') {
          sound('finish', t, 0.7);
          toast(`잡았다! ${name}가 한 장 받습니다`, t, 1900);
          bubble(e.player, '앗, 깜빡!', t, 1500);
          mood(e.player, 'sad', t, 1800);
          mood(0, 'happy', t, 1500);
        }
        if (n === 0) {
          toast('더 뽑을 카드가 없습니다', t, 1200);
          t += 320 * k;
          break;
        }
        const stagger = Math.min(95, 620 / n) * k, dur = 310 * k;
        e.cards.forEach((card, j) => {
          const t0 = t + (e.why === 'attack' ? 260 * k : 0) + j * stagger;
          const mine = e.player === 0;
          addFlight({
            card: mine ? card : null, backFirst: mine, from: l.deck, to: mine ? (after.get(card.id) || seatCardRect(l, 0)) : seatCardRect(l, e.player),
            t0, dur, rot0: 0, rot1: 0, lift: 16, hideId: mine ? card.id : null, seat: e.player,
          });
          if (j < 8) sound('draw', t0, 0.75);
        });
        t += (e.why === 'attack' ? 260 * k : 0) + (n - 1) * stagger + dur + 80 * k;
        break;
      }
      case 'onecard':
        sound('onecard', t);
        bubble(e.player, '원카드!', t, 1500, true);
        mood(e.player, 'happy', t, 1500);
        if (e.player === 0) at(t, () => buzz([20, 30, 20]));
        t += 560 * k;
        break;
      case 'forgot':
        break;
      case 'bankrupt': {
        const name = PLAYER_NAME[s.players[e.player].id];
        sound('bankrupt', t);
        shake(t, 12, 450);
        toast(e.player === 0 ? `파산! 손패가 ${s.options.bankrupt}장을 넘었습니다` : `${name} 파산!`, t, 2200);
        mood(e.player, 'sad', t, 4000);
        const a = avatarCenter(l, e.player);
        at(t, () => burst(a.x, a.y, t, '#c8d0dc', 16, 200));
        t += 900 * k;
        break;
      }
      case 'over': {
        const won = e.winner === 0;
        stats.rounds++;
        if (won) stats.wins++;
        saveStats();
        if (won) {
          sound('finish', t);
          sound('win', t + 250);
          at(t + 200, () => { confetti(W, H, t + 200); buzz([30, 50, 30, 50, 80]); });
        } else {
          sound('lose', t + 150);
        }
        view.overAt = t + (won ? 1100 : 900);
        t = view.overAt;
        break;
      }
    }
  }

  // Tell the human it is their turn.
  if (s.phase === 'turn' && s.turn === 0 && events.length) {
    sound('turn', t, 0.8);
    at(t, () => buzz(12));
  }
  view.busyUntil = t;
}

function dispatch(a: Action): void {
  const s = view.state;
  if (!s) return;
  const now = performance.now();
  const before = s.phase === 'lead' || s.phase === 'leadDone' ? new Map<string, Rect>() : handRects(s);
  const events = apply(s, a);
  if (!events.length && a.t !== 'catchTimeout') return;       // nothing happened (action not allowed here)
  saveGame(s);
  view.stepTimer = 0;
  view.thinkFor = (480 + Math.random() * 520) * speed();
  present(s, events, before, now);
}

/** 카드 자동 뽑기: the human has nothing to play, so draw for them and say so. */
function autoDraw(s: GameState, now: number): void {
  const attacked = s.attack > 0;
  const before = s.players[0].hand.length;
  dispatch({ t: 'draw' });
  const got = s.players[0].hand.length - before;
  if (got <= 0) return;                         // nothing left to draw (that case shows its own message)
  const text = attacked ? `막을 카드가 없어 자동으로 ${got}장을 받았습니다` : '낼 카드가 없어 자동으로 한 장 뽑았습니다';
  view.toast = { text, start: now, until: now + 2200 };
}

// ── Starting, resuming, leaving ───────────────────────────────────────────────
function resetView(): void {
  clearAnims();
  cues = [];
  view.busyUntil = 0; view.stepTimer = 0; view.leadRevealAt = 0; view.overAt = 0;
  view.toast = null; view.moods = []; view.bubbles = []; view.badCard = null;
  view.shakeUntil = 0; view.spinStart = 0; view.suitPopAt = 0;
}

function startNewGame(): void {
  const ais = (['cheolsu', 'younghee', 'dongsu'] as AiId[]).filter(id => settings.ais[id]);
  if (ais.length === 0) return;
  resetView();
  view.state = newGame(ais, { ...DEFAULT_OPTIONS, handSize: settings.handSize, bankrupt: settings.bankrupt, autoShout: settings.autoShout,
                             level: settings.level });
  view.screen = 'game';
  view.modal = null;
  saveGame(view.state);
  sfx('shuffle');
}

function resume(s: GameState): void {
  resetView();
  view.state = s;
  view.screen = 'game';
  settings.autoShout = s.options.autoShout;
  settings.level = levelOf(s);                // the settings show what the resumed game is actually using
  const now = performance.now();
  view.thinkFor = 900;
  view.busyUntil = now + 500;                 // a short beat before anything moves
  view.toast = { text: '하던 판을 이어서 합니다', start: now, until: now + 2200 };
}

function backToSetup(): void {
  resetView();
  view.state = null;
  view.screen = 'setup';
  view.modal = null;
  saveGame(null);
}

// ── Handlers ──────────────────────────────────────────────────────────────────
function refuse(s: GameState, cardId: string): void {
  const now = performance.now();
  view.badCard = { id: cardId, at: now };
  sfx('error');
  buzz(25);
  const top = topCard(s);
  let why = '무늬나 숫자가 같은 카드를 내세요';
  if (s.attack > 0) why = '공격 중! 같거나 더 센 공격 카드로만 막을 수 있어요';
  else if (top && s.suit) why = `${SUIT_SYMBOL[s.suit]} ${SUIT_NAME[s.suit]} 무늬나 ${cardLabel(top).slice(1) || ''} 카드를 내세요`;
  view.toast = { text: why, start: now, until: now + 1600 };
}

function ready(): boolean { return performance.now() >= view.busyUntil && !view.modal; }

function wire(): void {
  handlers.onCard = id => {
    const s = view.state;
    if (!s || s.phase !== 'turn' || s.turn !== 0 || !ready()) return;
    const card = s.players[0].hand.find(c => c.id === id);
    if (!card) return;
    if (!canPlay(s, card)) { refuse(s, id); return; }
    dispatch({ t: 'play', cardId: id });
  };
  handlers.onDraw = () => {
    const s = view.state;
    if (!s || s.phase !== 'turn' || s.turn !== 0 || !ready()) return;
    dispatch({ t: 'draw' });
  };
  handlers.onShout = () => { if (view.state && view.state.phase === 'shout') dispatch({ t: 'shout' }); };
  handlers.onCatch = () => { if (view.state && view.state.phase === 'catch') dispatch({ t: 'catch' }); };
  handlers.onSuit = (suit: Suit) => { if (view.state && view.state.phase === 'chooseSuit') dispatch({ t: 'chooseSuit', suit }); };
  handlers.onLeadPick = i => { if (view.state && view.state.phase === 'lead') dispatch({ t: 'leadPick', index: i }); };
  handlers.onLeadStart = () => { if (view.state && view.state.phase === 'leadDone' && ready()) { sfx('click'); dispatch({ t: 'deal' }); } };
  handlers.onNextRound = () => { if (view.state && view.state.phase === 'over') { sfx('click'); view.overAt = 0; dispatch({ t: 'nextRound' }); } };
  handlers.onNewGame = () => { sfx('click'); if (view.state) view.modal = 'confirmNew'; else view.modal = null; };
  handlers.onConfirmNew = yes => { sfx('click'); if (yes) backToSetup(); else view.modal = null; };
  handlers.onOpenSettings = () => { sfx('click'); view.modal = 'settings'; };
  handlers.onCloseModal = () => { sfx('click'); view.modal = view.modal === 'help' ? view.helpBack : null; };
  handlers.onOpenHelp = () => { sfx('click'); view.helpBack = view.modal === 'settings' ? 'settings' : null; view.helpPage = 0; view.modal = 'help'; };
  handlers.onHelpPage = d => { sfx('click'); view.helpPage = Math.max(0, view.helpPage + d); };
  handlers.onToggle = key => {
    settings[key] = !settings[key];
    saveSettings();
    if (key === 'sfx' || key === 'music') applyVolumes();
    if (key === 'haptics' && settings.haptics) buzz(15);
    if (key === 'autoShout' && view.state) {
      const s = view.state;
      s.options.autoShout = settings.autoShout;
      saveGame(s);
      if (settings.autoShout && s.phase === 'shout') dispatch({ t: 'shout' });
      else if (settings.autoShout && s.phase === 'catch') dispatch({ t: 'catchTimeout' });
    }
    sfx('click');
  };
  handlers.onSetupAi = id => {
    const on = (['cheolsu', 'younghee', 'dongsu'] as AiId[]).filter(k => settings.ais[k]);
    if (settings.ais[id] && on.length === 1) { sfx('error'); return; }      // at least one friend stays
    settings.ais[id] = !settings.ais[id];
    saveSettings();
    sfx(settings.ais[id] ? 'pick' : 'click');
  };
  handlers.onSetupHand = n => { settings.handSize = n; saveSettings(); sfx('click'); };
  handlers.onSetupBankrupt = n => { settings.bankrupt = n; saveSettings(); sfx('click'); };
  handlers.onLevel = n => {
    settings.level = (n < 0 ? (settings.level + 1) % 3 : n) as Level;
    saveSettings();
    // Unlike the hand size, the level takes effect in the game in progress: from the AIs' next move.
    if (view.state) { view.state.options.level = settings.level; saveGame(view.state); }
    sfx('click');
  };
  handlers.onSetupStart = () => { startNewGame(); };
}

// ── Frame loop ────────────────────────────────────────────────────────────────
let last = 0;

function tick(now: number): void {
  const dt = Math.min(100, Math.max(0, now - last));
  last = now;
  runCues(now);
  stepAnims(now);
  const s = view.state;
  if (view.screen === 'game' && s && !view.modal && now >= view.busyUntil) {
    view.stepTimer += dt;
    if (s.phase === 'turn') {
      if (s.turn !== 0) {
        if (view.stepTimer >= view.thinkFor) dispatch(chooseAction(s, s.turn));
      } else if (settings.autoDraw && view.stepTimer >= AUTO_DRAW_MS * speed() && playable(s, 0).length === 0) {
        autoDraw(s, now);
      }
    } else if (s.phase === 'shout') {
      if (view.stepTimer >= SHOUT_MS) dispatch({ t: 'shoutTimeout' });
    } else if (s.phase === 'catch') {
      if (view.stepTimer >= CATCH_MS) dispatch({ t: 'catchTimeout' });
    } else if (s.phase === 'leadDone') {
      if (view.stepTimer >= LEAD_AUTO_MS) dispatch({ t: 'deal' });
    }
  }
  draw(now);
  requestAnimationFrame(tick);
}

// ── Input ─────────────────────────────────────────────────────────────────────
function pos(e: { clientX: number; clientY: number }): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / UI - safe.l, y: (e.clientY - r.top) / UI - safe.t };
}

let activeId: number | null = null;

function pressStart(id: number, e: { clientX: number; clientY: number }): void {
  unlockAudio();
  activeId = id;
  const p = pos(e);
  view.pressedTag = peekHit(p.x, p.y);
}
function pressMove(id: number, e: { clientX: number; clientY: number }): void {
  const p = pos(e);
  if (activeId === id && view.pressedTag !== null && peekHit(p.x, p.y) !== view.pressedTag) view.pressedTag = null;
  if (activeId === null) view.hoverTag = peekHit(p.x, p.y);
}
function pressEnd(id: number, e: { clientX: number; clientY: number } | undefined, cancel: boolean): void {
  if (activeId !== id) return;
  activeId = null;
  const tag = view.pressedTag;
  view.pressedTag = null;
  if (cancel || !e || tag === null) return;
  const p = pos(e);
  fireHit(p.x, p.y, tag);
}

function bindInput(): void {
  if (window.PointerEvent) {
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (e.pointerType !== 'mouse') view.hoverTag = null;
      pressStart(e.pointerId, e);
    });
    canvas.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse' && activeId !== e.pointerId) return;
      pressMove(e.pointerId, e);
    });
    canvas.addEventListener('pointerup', e => pressEnd(e.pointerId, e, false));
    canvas.addEventListener('pointercancel', e => pressEnd(e.pointerId, e, true));
    canvas.addEventListener('pointerleave', () => { view.hoverTag = null; });
  } else {
    const TOUCH = -1, MOUSE = -2;
    canvas.addEventListener('touchstart', e => { e.preventDefault(); pressStart(TOUCH, e.changedTouches[0]); }, { passive: false });
    canvas.addEventListener('touchmove', e => { e.preventDefault(); pressMove(TOUCH, e.changedTouches[0]); }, { passive: false });
    canvas.addEventListener('touchend', e => { e.preventDefault(); pressEnd(TOUCH, e.changedTouches[0], false); }, { passive: false });
    canvas.addEventListener('touchcancel', e => pressEnd(TOUCH, e.changedTouches[0], true));
    canvas.addEventListener('mousedown', e => pressStart(MOUSE, e));
    canvas.addEventListener('mousemove', e => pressMove(MOUSE, e));
    canvas.addEventListener('mouseup', e => pressEnd(MOUSE, e, false));
  }
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && view.modal && view.modal !== 'confirmNew') handlers.onCloseModal();
    else if ((e.key === ' ' || e.key === 'Enter') && view.state && !view.modal) {
      e.preventDefault();
      const s = view.state;
      if (s.phase === 'shout') handlers.onShout();
      else if (s.phase === 'catch') handlers.onCatch();
      else if (s.phase === 'leadDone') handlers.onLeadStart();
      else if (s.phase === 'turn' && s.turn === 0) handlers.onDraw();
    }
  });

  let resizeQueued = false;
  const queueResize = (): void => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; resizeCanvas(); });
  };
  window.addEventListener('resize', queueResize);
  window.addEventListener('orientationchange', () => { queueResize(); setTimeout(queueResize, 300); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', queueResize);
  window.addEventListener('pageshow', queueResize);
  // Write the game once more when the page goes to the background (it is already saved after every action).
  const flush = (): void => { if (view.state) saveGame(view.state); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else queueResize(); });
  window.addEventListener('pagehide', flush);
}

export async function initUI(): Promise<void> {
  canvas.style.display = 'block';
  resizeCanvas();
  drawLoading();
  wire();
  bindInput();
  await Promise.all([initStorage(), loadImages(), loadSounds()]);
  const saved = loadGame();
  if (saved) resume(saved);
  else view.screen = 'setup';
  last = performance.now();
  requestAnimationFrame(tick);
}
