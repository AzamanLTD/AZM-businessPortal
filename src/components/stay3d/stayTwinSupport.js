/**
 * The hotel building twin: when 3D may show, and the person's saved choice.
 * Free of three.js, so the page never loads the 3D code unless it is shown.
 *
 * 3D shows only when all of these hold:
 *   - the build switch VITE_BUILDING_3D is "true" (off by default: a prototype),
 *   - the stage tier is not Still (reduced motion, no WebGL2, or chosen).
 * Otherwise the flat plan is shown, which is complete on its own.
 */

export const BUILDING_3D_ENABLED = import.meta.env?.VITE_BUILDING_3D === 'true';

/** Why the stage is on its Still tier (the flat plan is shown instead of 3D). */
export function stillReason(win = typeof window === 'undefined' ? undefined : window) {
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

export const BLOCKER_TEXT = {
  off: 'The 3D building is not switched on yet.',
  chosen: 'The 3D view is off because the visual quality is set to Still.',
  'reduced-motion': 'The 3D view is off because this device asks for reduced motion.',
  'weak-device': 'The 3D view is off on this device to keep the page quick.',
  'no-webgl': 'This browser cannot draw the 3D view.',
  unsupported: 'This browser cannot draw the 3D view.',
};

const prefKey = (userId) => `azaman.building-view.${userId ?? 'anon'}`;

function safeStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The saved 2D/3D choice ('2d' unless the person chose 3D). */
export function readBuildingView(userId, storage = safeStorage()) {
  try {
    return storage?.getItem(prefKey(userId)) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

export function saveBuildingView(userId, view, storage = safeStorage()) {
  try {
    storage?.setItem(prefKey(userId), view === '3d' ? '3d' : '2d');
  } catch { /* private mode: the choice lasts for this visit only */ }
}
