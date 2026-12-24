// src/lib/orderSound.js
// The sound of a new order, on the kitchen board and the orders board.
//
// One chime, made here and not from a file: three soft bells, E5, B5 and A5.
// It is not the floor's three notes (lib/floorAlertSound.js), so nobody has to
// look up to know which screen is calling.
//
// Volume and mute belong to the device, not to the account: the kitchen tablet
// and the counter computer each keep their own. A browser keeps a page silent
// until somebody has touched it, so the state is always one of four, and the
// page says which:
//   'on'           a new order will be heard
//   'muted'        somebody turned it off here
//   'blocked'      the browser is waiting for a touch
//   'unsupported'  this browser cannot make sound

export const ORDER_NOTES = [
  { hz: 659.25, at: 0, lasts: 0.45 },
  { hz: 987.77, at: 0.14, lasts: 0.45 },
  { hz: 880, at: 0.3, lasts: 0.95 },
];
/** The kitchen's two softer notices about a ticket's time. */
const TONES = {
  warning: [{ hz: 440, at: 0, lasts: 0.4 }],
  overtime: [{ hz: 698.46, at: 0, lasts: 0.18 }, { hz: 698.46, at: 0.22, lasts: 0.3 }],
};

export const SOUND_SETTINGS_KEY = 'az.orderSound';
const OLD_SHOP_KEY = 'az.shopOrders.sound';
const LAST_RING_KEY = 'az.orderSound.lastRing';
export const DEFAULT_VOLUME = 70;
/** Two boards, or two tabs, hearing of one order ring once between them. */
export const RINGS_APART = 1_500;
const LOUDEST = 0.5;
const SILENT = 0.0001;
const WAKES_WITHIN = 1_000;

const audioClass = () => (typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext || null);
const store = () => { try { return window.localStorage; } catch { return null; } };
const read = (key) => { try { return store()?.getItem(key) ?? null; } catch { return null; } };
const write = (key, value) => { try { store()?.setItem(key, value); } catch { /* private window: kept for this visit */ } };

const volumeFrom = (value) => (Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : DEFAULT_VOLUME);

/** The settings kept on this device; a shop that had turned the old buzz off stays quiet. */
export function readSettings() {
  try {
    const kept = JSON.parse(read(SOUND_SETTINGS_KEY));
    if (kept && typeof kept === 'object') {
      return { volume: volumeFrom(kept.volume), muted: kept.muted === true, asked: kept.asked === true };
    }
  } catch { /* not ours: start again */ }
  return { volume: DEFAULT_VOLUME, muted: read(OLD_SHOP_KEY) === 'off', asked: false };
}

let ctx = null;
let settings = null;
let state = null;
let lastRing = 0;
const listeners = new Set();

function statusNow() {
  if (!audioClass()) return 'unsupported';
  if (settings.muted || settings.volume === 0) return 'muted';
  return ctx?.state === 'running' ? 'on' : 'blocked';
}

function publish() {
  const next = { ...settings, status: statusNow() };
  if (state && Object.keys(next).every((key) => next[key] === state[key])) return;
  state = next;
  listeners.forEach((tell) => tell());
}

/** { volume, muted, asked, status }: the same object until something changes. */
export function getOrderSound() {
  if (!state) { settings = readSettings(); publish(); }
  return state;
}

function change(next) {
  getOrderSound();
  settings = { ...settings, ...next };
  write(SOUND_SETTINGS_KEY, JSON.stringify(settings));
  publish();
}

function context() {
  const Audio = audioClass();
  if (!Audio) return null;
  if (!ctx || ctx.state === 'closed') {
    try { ctx = new Audio(); } catch { return null; }
    // A phone suspends the sound when another app takes over: say so at once.
    ctx.onstatechange = publish;
  }
  return ctx;
}

/** Ask the browser to let this page be heard. Works when called from a press. */
export async function wakeOrderSound() {
  getOrderSound();
  const audio = context();
  if (!audio) { publish(); return false; }
  if (audio.state !== 'running') {
    // A browser that blocks sound may leave the request open for ever.
    let timer;
    await Promise.race([
      Promise.resolve(audio.resume?.()).catch(() => {}),
      new Promise((done) => { timer = setTimeout(done, WAKES_WITHIN); }),
    ]).finally(() => clearTimeout(timer));
  }
  const running = audio.state === 'running';
  if (running && !settings.asked) change({ asked: true });
  publish();
  return running;
}

function play(notes) {
  const audio = ctx;
  if (!audio || audio.state !== 'running') return false;
  try {
    // Loudness is heard as a curve: the square makes half way sound half as loud.
    const peak = Math.max(SILENT * 2, LOUDEST * (settings.volume / 100) ** 2);
    for (const { hz, at, lasts } of notes) {
      // A soft overtone an octave and a fifth above turns a plain tone into a bell.
      for (const [ratio, share] of [[1, 1], [3, 0.16]]) {
        const start = audio.currentTime + at;
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = 'sine';
        osc.frequency.value = hz * ratio;
        gain.gain.setValueAtTime(SILENT, start);
        gain.gain.exponentialRampToValueAtTime(Math.max(SILENT * 2, peak * share), start + 0.015);
        gain.gain.exponentialRampToValueAtTime(SILENT, start + lasts);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(start);
        osc.stop(start + lasts + 0.02);
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Ring for a new order. Says whether it was heard here. */
export function ringNewOrder(now = Date.now()) {
  if (getOrderSound().status !== 'on') return false;
  const last = Math.max(lastRing, Number(read(LAST_RING_KEY)) || 0);
  if (now >= last && now - last < RINGS_APART) return false;
  if (!play(ORDER_NOTES)) return false;
  lastRing = now;
  write(LAST_RING_KEY, String(now));
  return true;
}

/** A ticket near ('warning') or past ('overtime') its time. */
export function playTicketTone(kind) {
  if (getOrderSound().status !== 'on') return false;
  return play(TONES[kind] || TONES.warning);
}

/** Turn it on from a press, and let the person hear what they chose. */
export async function turnOrderSoundOn() {
  getOrderSound();
  change({ muted: false, asked: true, ...(settings.volume === 0 ? { volume: DEFAULT_VOLUME } : {}) });
  if (!(await wakeOrderSound())) return false;
  // Orders already waiting may have rung as the sound came back: one chime is enough.
  ringNewOrder();
  return true;
}
export function muteOrderSound() { change({ muted: true, asked: true }); }
export function setOrderVolume(volume) { change({ volume: volumeFrom(Number(volume)) }); }

/** The test button plays the real chime at the chosen volume, muted or not. */
export async function testOrderSound() {
  if (!(await wakeOrderSound())) return false;
  lastRing = Date.now();
  return play(ORDER_NOTES);
}

function onTouch() { if (getOrderSound().status === 'blocked') wakeOrderSound(); }
function onStorage(event) {
  if (event.key !== null && event.key !== SOUND_SETTINGS_KEY) return;
  settings = readSettings();
  publish();
}
function onVisible() { if (!document.hidden) onTouch(); }

/** While a board is open: hear of changes, and take the first touch as leave to play. */
export function subscribeOrderSound(tell) {
  if (listeners.size === 0) {
    getOrderSound();
    // Some browsers allow sound straight away for a page used often.
    if (!settings.muted) context();
    publish();
    // A click is a mouse, a finger or a button pressed from the keyboard. Heard
    // last, so "Keep it off" is answered before the page takes it as leave.
    window.addEventListener('click', onTouch);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
  }
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
    if (listeners.size > 0) return;
    window.removeEventListener('click', onTouch);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

/** For tests only: forget the page's audio and what was read from the device. */
export function resetOrderSound() {
  try { ctx?.close?.(); } catch { /* already closed */ }
  ctx = null; settings = null; state = null; lastRing = 0;
}
