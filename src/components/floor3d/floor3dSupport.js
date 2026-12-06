/**
 * The 3D restaurant floor: when it may show, and where things go.
 *
 * Kept free of three.js so the page (and its tests) never load the 3D code
 * unless the scene is actually shown. The scene itself is lazy-loaded.
 *
 * When it may show (all must hold):
 *   - the build switch VITE_FLOOR_3D is "true" (off by default: a prototype),
 *   - the browser can make a WebGL context,
 *   - the person has not asked for reduced motion,
 *   - the device is not weak (2 or fewer cores, or 2 GB or less memory).
 * Otherwise the 2D floor plan is shown, as it always was.
 */

export const FLOOR_3D_ENABLED = import.meta.env?.VITE_FLOOR_3D === 'true';

/** Why 3D is not offered on this device, or null when it is. */
export function floor3dBlocker(win = typeof window === 'undefined' ? undefined : window) {
  if (!win) return 'unsupported';
  try {
    if (win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return 'reduced-motion';
  } catch { /* no matchMedia: carry on */ }
  const nav = win.navigator || {};
  if ((nav.hardwareConcurrency && nav.hardwareConcurrency <= 2) || (nav.deviceMemory && nav.deviceMemory <= 2)) {
    return 'weak-device';
  }
  try {
    const canvas = win.document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return 'no-webgl';
  } catch {
    return 'no-webgl';
  }
  return null;
}

export const BLOCKER_TEXT = {
  'reduced-motion': 'The 3D view is off because this device asks for reduced motion.',
  'weak-device': 'The 3D view is off on this device to keep the page quick.',
  'no-webgl': 'This browser cannot draw the 3D view.',
  unsupported: 'This browser cannot draw the 3D view.',
};

const prefKey = (userId) => `azaman.floor-view.${userId ?? 'anon'}`;

/** The saved 2D/3D choice for this person ('2d' unless they chose 3D). */
export function readFloorView(userId, storage = safeStorage()) {
  try {
    return storage?.getItem(prefKey(userId)) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

export function saveFloorView(userId, view, storage = safeStorage()) {
  try {
    storage?.setItem(prefKey(userId), view === '3d' ? '3d' : '2d');
  } catch { /* private mode: the choice lasts for this visit only */ }
}

function safeStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Floor-plan pixels to scene units: one 2D grid square (20px) is half a metre. */
export const PX_PER_UNIT = 40;

/**
 * Scene placement for each table, from the same layout the 2D plan uses.
 * Seats are drawn only when the business recorded them; never guessed.
 */
export function sceneTables(tables, layoutOf, tile) {
  const spots = tables.map((t, i) => ({ table: t, spot: layoutOf(t, i) }));
  if (spots.length === 0) return { items: [], center: [0, 0], span: 1 };
  const xs = spots.map(({ spot }) => spot.x + tile / 2);
  const ys = spots.map(({ spot }) => spot.y + tile / 2);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), tile) / PX_PER_UNIT;
  return {
    center: [0, 0],
    span,
    items: spots.map(({ table, spot }) => ({
      id: table.id,
      label: table.label,
      x: (spot.x + tile / 2 - cx) / PX_PER_UNIT,
      z: (spot.y + tile / 2 - cy) / PX_PER_UNIT,
      shape: spot.shape,
      seats: Number.isFinite(spot.seats) && spot.seats > 0 ? Math.min(spot.seats, 12) : null,
    })),
  };
}

/** Chair positions around a table of the given shape, in table-local units. */
export function chairSpots(shape, seats) {
  if (!seats) return [];
  if (shape === 'round') {
    return Array.from({ length: seats }, (_, i) => {
      const a = (i / seats) * Math.PI * 2;
      return { x: Math.cos(a) * 1.05, z: Math.sin(a) * 1.05, rot: -a + Math.PI / 2 };
    });
  }
  // Rectangle: split the seats across the two long sides.
  const top = Math.ceil(seats / 2);
  const bottom = seats - top;
  const row = (n, z, rot) => Array.from({ length: n }, (_, i) => ({ x: ((i + 0.5) / n - 0.5) * 1.6, z, rot }));
  return [...row(top, -0.95, 0), ...row(bottom, 0.95, Math.PI)];
}
