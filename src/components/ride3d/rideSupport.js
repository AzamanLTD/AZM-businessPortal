/**
 * The Ride twin: when it may show, and where things stand in the scene. Kept
 * free of three.js.
 *
 * Off by default: the build switch VITE_RIDE_3D must be "true" (it shows the
 * route board at all; without it the Trips page is exactly the table it was).
 * Then the stage's own tier decides 2D or 3D: reduced motion, no WebGL2, the
 * Still quality and a weak device keep the flat board, which is also the view
 * while the 3D loads.
 */
export const RIDE_3D_ENABLED = import.meta.env?.VITE_RIDE_3D === 'true';

/** Metres: the ribbon's length, the gap between vehicles on it, and between lines. */
export const LINE_LEN = 9;
export const SLOT_GAP = 1.05;
export const ROW_GAP = 2.1;

/**
 * Where each line, post and vehicle stands. Lines run along x, one row each;
 * start-side vehicles queue from the start post, end-side vehicles from the
 * end post. Centred on the origin so the stage frames it.
 * { lines: [{ id, name, z, vehicles: [{ ...vehicle, x }] }], width, depth }
 */
export function sceneRoutes(board) {
  const lines = board?.lines || [];
  const depth = Math.max(ROW_GAP, lines.length * ROW_GAP);
  const placed = lines.map((line, row) => {
    const gapFor = (n) => (n > 1 ? Math.min(SLOT_GAP, (LINE_LEN / 2 - 1) / (n - 1)) : SLOT_GAP);
    const startGap = gapFor(line.vehicles.filter((v) => v.at !== 'end').length);
    const endGap = gapFor(line.vehicles.filter((v) => v.at === 'end').length);
    let s = 0; let e = 0;
    const vehicles = line.vehicles.map((v) => ({
      ...v,
      x: v.at === 'end' ? LINE_LEN / 2 - 0.9 - endGap * e++ : -LINE_LEN / 2 + 0.9 + startGap * s++,
    }));
    return { id: line.id, name: line.name, origin: line.origin, destination: line.destination, z: -depth / 2 + ROW_GAP * (row + 0.5), vehicles };
  });
  return { lines: placed, width: LINE_LEN + 2.4, depth: depth + 1.2 };
}
