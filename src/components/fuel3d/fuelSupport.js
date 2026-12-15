/**
 * The Fuel twin: when it may show, and where things stand in the scene. Kept
 * free of three.js.
 *
 * Off by default: the build switch VITE_FUEL_3D must be "true" (it shows the
 * Forecourt card on a fuel station's Home at all). Then the stage's own tier
 * decides 2D or 3D: reduced motion, no WebGL2, the Still quality and a weak
 * device keep the flat board, which is also the view while the 3D loads.
 */
export const FUEL_3D_ENABLED = import.meta.env?.VITE_FUEL_3D === 'true';

/** Metres. */
export const PUMP_GAP = 1.3;
export const ROW_GAP = 2.2;
export const TANK_GAP = 1.7;
export const TANK_R = 0.55;
export const TANK_H = 1.5;
/** Extra room between the last island and the tanks, so the tanks stand clear in the Walk view. */
export const TANK_SET_BACK = 1.2;

/**
 * Where each island, pump and tank stands. Islands are rows of pumps, one
 * under another; the tanks stand in a row below them. Centred on the origin.
 * { islands: [{ id, name, z, w, pumps: [{ ...pump, x }] }], tanks: [{ ...tank, x, z }], width, depth }
 */
export function sceneForecourt(fc) {
  const islands = fc?.islands || [];
  const tanks = fc?.tanks || [];
  const rows = islands.length + (tanks.length > 0 ? 1 : 0);
  const depth = Math.max(ROW_GAP, rows * ROW_GAP) + (tanks.length > 0 && islands.length > 0 ? TANK_SET_BACK : 0);
  const widest = Math.max(
    PUMP_GAP,
    ...islands.map((i) => i.pumps.length * PUMP_GAP),
    tanks.length * TANK_GAP,
  );
  const placedIslands = islands.map((island, row) => {
    const w = island.pumps.length * PUMP_GAP;
    return {
      id: island.id, name: island.name, w, z: -depth / 2 + ROW_GAP * (row + 0.5),
      pumps: island.pumps.map((p, i) => ({ ...p, x: -w / 2 + PUMP_GAP * (i + 0.5) })),
    };
  });
  const tankZ = -depth / 2 + ROW_GAP * (islands.length + 0.5) + (islands.length > 0 ? TANK_SET_BACK : 0);
  const tw = tanks.length * TANK_GAP;
  return {
    islands: placedIslands,
    tanks: tanks.map((t, i) => ({ ...t, x: -tw / 2 + TANK_GAP * (i + 0.5), z: tankZ })),
    width: widest + 1.8,
    depth: depth + 1,
  };
}
