// src/lib/floorAlertSound.js
// The sound and the voice of a new floor alert. Both stay off until the person
// turns them on with a tap, which is also what lets a browser play them.

// The portal's own three notes, G4, D5 and B4: up, then settling. The kitchen
// and the shop orders beep on one high pitch, so this is never taken for them.
export const FLOOR_NOTES = [
  { hz: 392, at: 0, lasts: 0.16 },
  { hz: 587.33, at: 0.15, lasts: 0.16 },
  { hz: 493.88, at: 0.3, lasts: 0.34 },
];
const LOUDNESS = 0.18;
const SILENT = 0.0001;
const WAKES_WITHIN = 1_000;

const audioClass = () => (typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext || null);
export const canChime = () => Boolean(audioClass());
export const canSpeak = () => typeof window !== 'undefined'
  && Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);

/** The three notes, ready to play. Call it from a tap; it throws when the browser will not play sound. */
export async function openChime() {
  const ctx = new (audioClass())();
  const close = () => { try { ctx.close?.()?.catch?.(() => {}); } catch { /* already closed */ } };
  const play = async () => {
    // A phone suspends the sound when another app takes over.
    // A browser that blocks sound may leave the request open for ever.
    if (ctx.state !== 'running') {
      let timer;
      await Promise.race([ctx.resume(), new Promise((done) => { timer = setTimeout(done, WAKES_WITHIN); })])
        .finally(() => clearTimeout(timer));
    }
    if (ctx.state !== 'running') throw new Error('Sound is blocked');
    for (const { hz, at, lasts } of FLOOR_NOTES) {
      const start = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(SILENT, start);
      gain.gain.exponentialRampToValueAtTime(LOUDNESS, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(SILENT, start + lasts);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + lasts + 0.02);
    }
  };
  return { play, close };
}

// A room can hear these, and some browsers send the words to a speech service,
// so they carry no table name, guest, dish or amount.
const SPOKEN = {
  ESTIMATE: 'The kitchen has updated a ready time.',
  ARRIVAL: 'Guests have arrived.',
  BILL: 'A table has asked for the bill.',
  READY: 'Food is ready to serve.',
  ORDER: 'An order is waiting for you.',
};
/** What is said for new alerts: one sentence for each reason, however many tables. */
export const spokenFor = (alerts) => [...new Set(alerts.map(({ kind }) => SPOKEN[kind]))].filter(Boolean).join(' ');

export function speak(text) {
  if (!text || !canSpeak()) return;
  try {
    const words = new window.SpeechSynthesisUtterance(text);
    words.lang = 'en-GB';
    window.speechSynthesis.speak(words);
  } catch { /* the alert is still on screen */ }
}
export function hush() {
  try { if (canSpeak()) window.speechSynthesis.cancel(); } catch { /* nothing was being said */ }
}
