/**
 * Why a 3D twin is not shown, or null when it may be. One rule for every twin
 * (floor, building, shelves, the floor card on Home), kept free of three.js.
 *
 *   off             the twin's build switch is not "true" (off by default)
 *   reduced-motion  the person asked their device for less motion
 *   no-webgl        this browser cannot make a WebGL2 context
 *   chosen          the person set the visual quality to Still
 *   weak-device     2 or fewer cores, or 2 GB or less memory, and the person has not chosen a quality
 *
 * The flat 2D view is always complete on its own; a blocker only ever sends
 * the person there.
 */
import { readOverride } from './tier';

export const TWIN_BLOCKER_TEXT = {
  off: 'The 3D view is not switched on yet.',
  chosen: 'The 3D view is off because the visual quality is set to Still.',
  'reduced-motion': 'The 3D view is off because this device asks for reduced motion.',
  'weak-device': 'The 3D view is off on this device to keep the page quick.',
  'no-webgl': 'This browser cannot draw the 3D view.',
  unsupported: 'This browser cannot draw the 3D view.',
};

const defaultWin = () => (typeof window === 'undefined' ? undefined : window);

export function isWeakDevice(win = defaultWin()) {
  const nav = win?.navigator || {};
  return (Number.isFinite(nav.hardwareConcurrency) && nav.hardwareConcurrency <= 2)
    || (Number.isFinite(nav.deviceMemory) && nav.deviceMemory <= 2);
}

/** Why the stage is on its Still tier: reduced motion, no WebGL2, or the person's own choice. */
export function stillBecause(win = defaultWin()) {
  if (!win) return 'unsupported';
  try {
    if (win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return 'reduced-motion';
  } catch { /* no matchMedia: carry on */ }
  try {
    if (!win.document.createElement('canvas').getContext('webgl2')) return 'no-webgl';
  } catch {
    return 'no-webgl';
  }
  return 'chosen';
}

/**
 * @param {{enabled: boolean, tier: 'full'|'lite'|'still', win?: Window}} s
 * @returns {null|keyof typeof TWIN_BLOCKER_TEXT}
 */
export function twinBlocker({ enabled, tier, win = defaultWin() }) {
  if (!enabled) return 'off';
  if (tier === 'still') return stillBecause(win);
  let storage = null;
  try { storage = win?.localStorage ?? null; } catch { /* blocked */ }
  // A person who picked Lite or Full themselves has said they want it.
  if (isWeakDevice(win) && !readOverride(storage)) return 'weak-device';
  return null;
}
