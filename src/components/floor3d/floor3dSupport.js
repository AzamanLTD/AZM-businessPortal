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

/**
 * Why the stage is on its Still tier (the flat plan is shown instead of 3D):
 * the person asked for reduced motion, the browser has no WebGL2, or the
 * person chose Still for visual quality.
 */
export function stillReason(win = typeof window === 'undefined' ? undefined : window) {
  if (!win) return 'unsupported';
  try {
    if (win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return 'reduced-motion';
  } catch { /* no matchMedia: carry on */ }
  try {
    const gl = win.document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'no-webgl';
  } catch {
    return 'no-webgl';
  }
  return 'chosen';
}

export const BLOCKER_TEXT = {
  chosen: 'The 3D view is off because the visual quality is set to Still.',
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
 * Table sizes. The business picks one in the table dialog and it is kept in
 * the table's metadata as `size`. A table with no recorded size is drawn at
 * the middle size, the way a table with no recorded shape is drawn square.
 */
export const TABLE_SIZES = ['small', 'medium', 'large'];
export const SIZE_LABEL = { small: 'Small', medium: 'Medium', large: 'Large' };

/** The recorded size, or null when none (or an unknown word) was recorded. */
export const recordedSize = (value) => (TABLE_SIZES.includes(value) ? value : null);

/** Most seats a table is drawn with: the dialog's own limit. */
export const MAX_SEATS = 30;

// Metres. Round: the top's diameter. Square/long: [length, depth] before seats.
const ROUND_DIAMETER = { small: 0.8, medium: 1.1, large: 1.5 };
const RECT_TOP = { small: [0.75, 0.75], medium: [1.2, 0.8], large: [1.6, 0.95] };
/** Room each chair needs along a table's edge. */
export const CHAIR_PITCH = 0.62;
/** From the table's edge to the middle of a chair's seat. */
export const CHAIR_GAP = 0.3;
/** From the table's edge to the back of a chair: the table's footprint on the floor. */
export const CHAIR_REACH = 0.55;
/** 2D tile pixels per metre of footprint, and the smallest tile (its words must fit). */
export const TILE_PX_PER_UNIT = 44;
export const MIN_TILE = 84;

const seatCount = (seats) => (Number.isFinite(seats) && seats > 0 ? Math.min(Math.floor(seats), MAX_SEATS) : 0);

/**
 * A table's top, in metres. A round table widens and a long table grows in
 * length when its recorded seats would not fit around the chosen size; with no
 * seats recorded it keeps the chosen size.
 */
export function tableDimensions(shape, size, seats) {
  const s = recordedSize(size) || 'medium';
  const n = seatCount(seats);
  if (shape === 'round') {
    const fit = n ? (n * CHAIR_PITCH) / (2 * Math.PI) - CHAIR_GAP : 0;
    const radius = Math.max(ROUND_DIAMETER[s] / 2, fit);
    return { shape: 'round', size: s, width: radius * 2, depth: radius * 2, radius };
  }
  const [length, depth] = RECT_TOP[s];
  const perSide = Math.ceil(n / 2);
  const width = Math.max(length, perSide * CHAIR_PITCH + 0.2);
  return { shape: 'rectangle', size: s, width, depth, radius: null };
}

/** The 2D tile for a table: its top plus the chairs around it, never smaller than MIN_TILE. */
export function tileSize(dims) {
  const px = (m) => Math.max(MIN_TILE, Math.round(((m + 2 * CHAIR_REACH) * TILE_PX_PER_UNIT) / 2) * 2);
  return { w: px(dims.width), h: px(dims.depth) };
}

/**
 * Scene placement for each table, from the same layout the 2D plan uses.
 * Seats are drawn only when the business recorded them; never guessed.
 * A spot may carry its own tile size (w, h); `tile` is used when it does not.
 */
export function sceneTables(tables, layoutOf, tile) {
  const spots = tables.map((t, i) => {
    const spot = layoutOf(t, i);
    return { table: t, spot, w: spot.w ?? tile, h: spot.h ?? tile };
  });
  if (spots.length === 0) return { items: [], center: [0, 0], span: 1, spanX: 1, spanZ: 1 };
  const lefts = spots.map(({ spot }) => spot.x);
  const rights = spots.map(({ spot, w }) => spot.x + w);
  const tops = spots.map(({ spot }) => spot.y);
  const bottoms = spots.map(({ spot, h }) => spot.y + h);
  const cx = (Math.min(...lefts) + Math.max(...rights)) / 2;
  const cy = (Math.min(...tops) + Math.max(...bottoms)) / 2;
  const spanX = (Math.max(...rights) - Math.min(...lefts)) / PX_PER_UNIT;
  const spanZ = (Math.max(...bottoms) - Math.min(...tops)) / PX_PER_UNIT;
  return {
    center: [0, 0],
    span: Math.max(spanX, spanZ, tile / PX_PER_UNIT),
    spanX,
    spanZ,
    items: spots.map(({ table, spot, w, h }) => {
      const seats = seatCount(spot.seats) || null;
      return {
        id: table.id,
        label: table.label,
        x: (spot.x + w / 2 - cx) / PX_PER_UNIT,
        z: (spot.y + h / 2 - cy) / PX_PER_UNIT,
        shape: spot.shape,
        size: recordedSize(spot.size),
        seats,
        dims: tableDimensions(spot.shape, spot.size, seats),
      };
    }),
  };
}

/**
 * Chair positions around a table, in table-local metres, each turned to face
 * the table (rot is the turn about the vertical, a chair faces -z at rot 0).
 * One chair per recorded seat; none when no seats were recorded.
 */
export function chairSpots(shape, seats, dims = tableDimensions(shape, null, seats)) {
  const n = seatCount(seats);
  if (!n) return [];
  if (shape === 'round') {
    const ring = dims.radius + CHAIR_GAP;
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + Math.PI / 2;
      const x = Math.cos(a) * ring;
      const z = Math.sin(a) * ring;
      return { x, z, rot: Math.atan2(x, z) };
    });
  }
  // Square or long: the seats split across the two long sides, facing in.
  const far = Math.ceil(n / 2);
  const near = n - far;
  const edge = dims.depth / 2 + CHAIR_GAP;
  const row = (count, z, rot) => Array.from({ length: count }, (_, i) => ({ x: ((i + 0.5) / count - 0.5) * dims.width, z, rot }));
  return [...row(far, -edge, Math.PI), ...row(near, edge, 0)];
}
