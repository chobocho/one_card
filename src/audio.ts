// ── Audio ─────────────────────────────────────────────────────────────────
// Sound effects and table music from the gamemaker "원카드판" asset pack
// (asset/snd/onecard_*.wav). Every sample is synthesised by code in that pack:
// no recordings, no third-party sounds. A missing sample is simply silent.
import { embeddedAssets } from './assets';
import { settings } from './persistence';

let _ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;

const MUSIC_VOLUME = 0.2;

function ac(): AudioContext {
  if (!_ctx) {
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    _ctx = new Ctor();
    sfxBus = _ctx.createGain();
    sfxBus.connect(_ctx.destination);
    musicBus = _ctx.createGain();
    musicBus.connect(_ctx.destination);
    applyVolumes();
  }
  // Mobile browsers start (or re-suspend after backgrounding) the context suspended.
  if (_ctx.state === 'suspended' && !document.hidden) { _ctx.resume().catch(() => {}); }
  return _ctx;
}

/** Call after a sound switch in the settings changed. */
export function applyVolumes(): void {
  if (!_ctx || !sfxBus || !musicBus) return;
  sfxBus.gain.value = settings.sfx ? 1 : 0;
  musicBus.gain.value = settings.music ? MUSIC_VOLUME : 0;
  if (settings.music) startMusic(); else stopMusic();
}

/** Short vibration on phones that support it (ignored elsewhere). */
export function buzz(pattern: number | number[]): void {
  if (!settings.haptics) return;
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (_) { /* unsupported */ }
}

const SAMPLE_NAMES = [
  'play_1', 'play_2', 'draw', 'deal', 'flip', 'shuffle', 'pick', 'click', 'turn', 'error',
  'attack_1', 'attack_2', 'attack_3', 'penalty', 'jump', 'reverse', 'again', 'suit', 'onecard',
  'lead', 'finish', 'win', 'lose', 'bankrupt', 'music_table',
] as const;
export type SampleName = typeof SAMPLE_NAMES[number];

const raw = new Map<SampleName, ArrayBuffer>();
const buffers = new Map<SampleName, AudioBuffer>();
let decodeStarted = false;

function dataUriToBuffer(uri: string): ArrayBuffer | null {
  const comma = uri.indexOf(',');
  if (comma < 0) return null;
  try {
    const bin = atob(uri.slice(comma + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  } catch (_) { return null; }
}

/** Fetches the WAV bytes (no AudioContext needed yet). Never rejects. */
export function loadSounds(): Promise<void> {
  const emb = embeddedAssets();
  const jobs = SAMPLE_NAMES.map(name => {
    const path = `asset/snd/onecard_${name}.wav`;
    const uri = emb && emb[path];
    if (uri) {
      const buf = dataUriToBuffer(uri);
      if (buf) raw.set(name, buf);
      return Promise.resolve();
    }
    if (typeof fetch !== 'function') return Promise.resolve();
    return fetch(path)
      .then(r => (r.ok ? r.arrayBuffer() : null))
      .then(buf => { if (buf) raw.set(name, buf); })
      .catch(() => { /* silent */ });
  });
  return Promise.all(jobs).then(() => { if (_ctx) decodeAll(); });
}

function decodeAll(): void {
  if (!_ctx) return;
  decodeStarted = true;
  const c = _ctx;
  raw.forEach((buf, name) => {
    raw.delete(name);
    try {
      // Callback form: Safari < 14.1 has no promise form.
      c.decodeAudioData(buf, decoded => {
        buffers.set(name, decoded);
        if (name === 'music_table' && settings.music) startMusic();
      }, () => { /* silent */ });
    } catch (_) { /* silent */ }
  });
}

/** Call from a user gesture so later (timer-driven) sounds are allowed to play. */
export function unlockAudio(): void {
  try {
    ac();
    if (!decodeStarted || raw.size > 0) decodeAll();
    if (settings.music) startMusic();
  } catch (_) { /* audio unavailable */ }
}

export interface PlayOpts { vol?: number; rate?: number; jitter?: number; delay?: number; }

export function sfx(name: SampleName, opts: PlayOpts = {}): void {
  if (!settings.sfx || !_ctx) return;
  const buf = buffers.get(name);
  if (!buf) return;
  try {
    const c = ac();
    const src = c.createBufferSource();
    src.buffer = buf;
    const j = opts.jitter || 0;
    src.playbackRate.value = (opts.rate || 1) * (1 + (Math.random() * 2 - 1) * j);
    const g = c.createGain();
    g.gain.value = opts.vol ?? 1;
    src.connect(g); g.connect(sfxBus || c.destination);
    src.start(c.currentTime + (opts.delay || 0));
  } catch (_) { /* ignore */ }
}

let musicSrc: AudioBufferSourceNode | null = null;

function startMusic(): void {
  if (musicSrc || !_ctx || !musicBus) return;
  const buf = buffers.get('music_table');
  if (!buf) return;
  try {
    const src = _ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(musicBus);
    src.start();
    musicSrc = src;
  } catch (_) { musicSrc = null; }
}

function stopMusic(): void {
  if (!musicSrc) return;
  try { musicSrc.stop(); } catch (_) { /* already stopped */ }
  musicSrc = null;
}

// Silence everything while the tab/app is in the background.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!_ctx) return;
    if (document.hidden) _ctx.suspend().catch(() => {});
    else _ctx.resume().catch(() => {});
  });
}
