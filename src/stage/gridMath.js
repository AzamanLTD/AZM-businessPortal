/**
 * Grid and rotation snapping for every twin editor. World units are metres.
 * 10 cm grid, 15 degree turns.
 */

export const GRID_STEP_M = 0.1;
export const ROTATION_STEP_DEG = 15;

/** Strip float noise (0.30000000000000004 -> 0.3). */
function clean(v) {
  return Math.round(v * 1e6) / 1e6;
}

export function snapToGrid(value, step = GRID_STEP_M) {
  if (!Number.isFinite(value)) return 0;
  const out = clean(Math.round(value / step) * step);
  return Object.is(out, -0) ? 0 : out;
}

/** Snap a point on the floor. Returns [x, z]; the floor is the x/z plane. */
export function snapPoint(x, z, step = GRID_STEP_M) {
  return [snapToGrid(x, step), snapToGrid(z, step)];
}

/** Snap an angle in radians to the nearest step (default 15 degrees), result in (-pi, pi]. */
export function snapRotation(radians, stepDeg = ROTATION_STEP_DEG) {
  if (!Number.isFinite(radians)) return 0;
  const step = (stepDeg * Math.PI) / 180;
  let out = clean(Math.round(radians / step) * step);
  while (out > Math.PI + 1e-5) out -= 2 * Math.PI;
  while (out <= -Math.PI + 1e-5) out += 2 * Math.PI;
  return Object.is(out, -0) ? 0 : out;
}

export function radToDeg(r) {
  return Math.round(((r * 180) / Math.PI) * 1e4) / 1e4;
}

/**
 * Move a picked item. `grab` is the offset between the pointer and the item's
 * centre when the drag started, so the item does not jump to the pointer.
 * Returns the new snapped [x, z] centre.
 */
export function dragTo(pointer, grab = [0, 0], opts = {}) {
  const { step = GRID_STEP_M, snap = true } = opts;
  const x = pointer[0] - grab[0];
  const z = pointer[1] - grab[1];
  return snap ? snapPoint(x, z, step) : [clean(x), clean(z)];
}
