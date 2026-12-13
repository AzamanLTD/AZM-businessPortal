/** Camera modes and the 400 ms tween between them. Pure maths, no three.js. */

export const CAMERA_TWEEN_MS = 400;

export const CAMERA_MODES = {
  // Top-down, orthographic, for editing. Looks straight down; "up" on screen is -z.
  plan: { position: [0, 20, 0.001], target: [0, 0, 0], zoom: 60, ortho: true },
  // Perspective, a person-height-ish three-quarter view for live work and demos.
  walk: { position: [6, 6, 8], target: [0, 0.6, 0], zoom: 1, ortho: false },
};

export function easeInOutCubic(t) {
  const k = Math.min(1, Math.max(0, t));
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}

const lerp = (a, b, t) => (t >= 1 ? b : t <= 0 ? a : a + (b - a) * t);
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * Pose part-way between two modes. `elapsedMs` since the switch began.
 * Under reduced motion pass durationMs = 0 to jump straight there.
 */
export function cameraPoseAt(from, to, elapsedMs, durationMs = CAMERA_TWEEN_MS) {
  const a = CAMERA_MODES[from];
  const b = CAMERA_MODES[to];
  const raw = durationMs <= 0 ? 1 : elapsedMs / durationMs;
  const t = easeInOutCubic(raw);
  return {
    position: lerp3(a.position, b.position, t),
    target: lerp3(a.target, b.target, t),
    // Blend between the two projections: perspective for the whole tween, ortho only at the end of 'plan'.
    zoom: lerp(a.zoom, b.zoom, t),
    done: raw >= 1,
    // Which projection to render with: ortho only when settled on plan, or while the tween is heading to plan past its midpoint.
    ortho: t >= 1 ? b.ortho : t <= 0 ? a.ortho : t > 0.5 ? b.ortho : a.ortho,
  };
}
