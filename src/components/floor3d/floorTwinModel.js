/**
 * The restaurant floor twin, as plain data: what each table shows, where it
 * stands, and the rules the editor keeps. No three.js here, so the flat plan,
 * the page and the tests never load the 3D code.
 *
 * Scene units are metres, x to the right and z down the plan, with the origin at
 * the middle of the room. The saved layout is in plan pixels (PX_PER_UNIT per
 * metre) from the plan's top-left, as the server keeps it.
 */
import { snapRotation, snapToGrid, GRID_STEP_M, ROTATION_STEP_DEG } from '@/stage/gridMath';
import { isKnownTableStatus, tableState } from '@/lib/restaurantModel';
import { chairSpots, PX_PER_UNIT, tableDimensions } from './floor3dSupport';

/* ---------- What a table shows ---------- */

/**
 * What is on the table for each status the server can report. Only statuses the
 * server really sent are dressed: a reserved tent card or a waiting-too-long
 * ring would need data the floor does not have, so they are not drawn.
 */
const DRESSING = {
  FREE: 'free',          // clean place settings, napkins
  OPEN: 'seated',        // a tab is open: guests are in, chairs pulled out
  SEATED: 'seated',
  ORDERED: 'ordered',    // a plate per place
  EATING: 'ordered',
  BILLING: 'bill',       // the bill folder on the table edge
  FINALIZED: 'bill',
  PAID: 'paid',          // only once the server says paid
  CANCELLED: 'clearing',
  CLEANING: 'clearing',  // stacked plates, a crumpled napkin
};

export const UNKNOWN_LABEL = '—';

/**
 * { key, label, tone, group, known, dressing } for a table row from the server.
 * A status this portal does not know (or a tab with no status) is unknown:
 * label "—", neutral, nothing on the table. It is never read as free or paid.
 */
export function twinVisual(table) {
  if (!table) return { key: null, label: UNKNOWN_LABEL, tone: 'neutral', group: 'unknown', known: false, dressing: 'unknown' };
  if (table.currentTab && !isKnownTableStatus(table.currentTab.status)) {
    return { key: table.currentTab.status ?? null, label: UNKNOWN_LABEL, tone: 'neutral', group: 'unknown', known: false, dressing: 'unknown' };
  }
  const st = tableState(table);
  return { ...st, known: true, dressing: DRESSING[st.key] || 'unknown' };
}

/** The word a screen reader hears for a table's status. */
export const spokenStatus = (visual) => (visual.known ? visual.label : 'status unknown');

/**
 * What the server reports for a table, in the shape TwinStateFrame compares:
 * the status key, or undefined while it has not been reported.
 */
export const serverStatusOf = (table) => (table ? (table.currentTab ? table.currentTab.status ?? null : table.needsCleaning ? 'CLEANING' : 'FREE') : undefined);

/* ---------- Placing tables ---------- */

const MIN_ROOM = { width: 8, depth: 6 };
export const ROOM_MARGIN_M = 1.5;
/** Narrowest aisle the plan accepts between two tables, with their chairs (plan V.3). */
export const AISLE_MIN_M = 0.9;

const toM = (px) => px / PX_PER_UNIT;
const degToRad = (d) => (d * Math.PI) / 180;

/**
 * The room and every table in it, from the saved layout.
 * `layoutOf(table, index)` gives { x, y, w, h, shape, size, seats, rotation? } in plan pixels.
 */
export function layoutScene(tables, layoutOf) {
  const spots = tables.map((table, i) => ({ table, spot: layoutOf(table, i) }));
  let minX = 0;
  let minZ = 0;
  let maxX = MIN_ROOM.width;
  let maxZ = MIN_ROOM.depth;
  if (spots.length) {
    minX = Math.min(...spots.map(({ spot }) => toM(spot.x))) - ROOM_MARGIN_M;
    minZ = Math.min(...spots.map(({ spot }) => toM(spot.y))) - ROOM_MARGIN_M;
    maxX = Math.max(...spots.map(({ spot }) => toM(spot.x + spot.w))) + ROOM_MARGIN_M;
    maxZ = Math.max(...spots.map(({ spot }) => toM(spot.y + spot.h))) + ROOM_MARGIN_M;
  }
  // A small floor is still a room, centred on its tables.
  const growX = Math.max(0, MIN_ROOM.width - (maxX - minX)) / 2;
  const growZ = Math.max(0, MIN_ROOM.depth - (maxZ - minZ)) / 2;
  minX -= growX; maxX += growX; minZ -= growZ; maxZ += growZ;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const room = { width: maxX - minX, depth: maxZ - minZ, x0: minX - cx, z0: minZ - cz, x1: maxX - cx, z1: maxZ - cz };
  const items = spots.map(({ table, spot }) => {
    const seats = Number.isFinite(spot.seats) && spot.seats > 0 ? Math.floor(spot.seats) : null;
    return {
      id: table.id,
      label: table.label,
      x: toM(spot.x + spot.w / 2) - cx,
      z: toM(spot.y + spot.h / 2) - cz,
      w: toM(spot.w),
      h: toM(spot.h),
      shape: spot.shape,
      size: spot.size || null,
      seats,
      rotationDeg: Number.isFinite(spot.rotation) ? spot.rotation : 0,
      rotation: degToRad(Number.isFinite(spot.rotation) ? spot.rotation : 0),
      dims: tableDimensions(spot.shape, spot.size, seats),
      visual: twinVisual(table),
    };
  });
  return { room, items, origin: { x: cx, z: cz } };
}

/**
 * A dragged table's new place, from where its centre was carried in the scene.
 * Snaps the table's corner to the 10 cm grid of the plan, keeps it inside the
 * room, and returns the saved layout's pixels.
 */
export function sceneToSpot(centre, item, scene) {
  const { room, origin } = scene;
  const halfW = item.w / 2;
  const halfH = item.h / 2;
  const cxm = Math.min(Math.max(centre[0], room.x0 + halfW), room.x1 - halfW);
  const czm = Math.min(Math.max(centre[1], room.z0 + halfH), room.z1 - halfH);
  const left = snapToGrid(cxm + origin.x - halfW, GRID_STEP_M);
  const top = snapToGrid(czm + origin.z - halfH, GRID_STEP_M);
  return { x: Math.max(0, Math.round(left * PX_PER_UNIT)), y: Math.max(0, Math.round(top * PX_PER_UNIT)) };
}

/**
 * A heading in radians from the pick-and-drag hook (the way the pointer lies
 * from the table, 0 = towards the bottom of the plan) as the saved turn: whole
 * degrees clockwise on the plan, 0..345, a multiple of 15.
 */
export function radiansToStoredDegrees(radians) {
  const deg = -Math.round((snapRotation(radians, ROTATION_STEP_DEG) * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}

/** The centre of a table, in scene metres, for a top-left in plan pixels. */
export function spotToScene(spot, item, origin) {
  return [toM(spot.x) + item.w / 2 - origin.x, toM(spot.y) + item.h / 2 - origin.z];
}

/** Turn by whole 15 degree steps (negative turns the other way), staying in 0..345. */
export function turnDegrees(current, steps = 1) {
  const base = Number.isFinite(current) ? current : 0;
  const snapped = Math.round(base / ROTATION_STEP_DEG) * ROTATION_STEP_DEG;
  return (((snapped + steps * ROTATION_STEP_DEG) % 360) + 360) % 360;
}

/**
 * Keyboard moves for the flat plan: an arrow key moves one 10 cm grid step,
 * with Shift one metre. Returns the new top-left in plan pixels, never below 0.
 */
export function nudgeSpot(spot, key, big = false) {
  const stepPx = Math.round(GRID_STEP_M * PX_PER_UNIT) * (big ? 10 : 1);
  const d = { ArrowLeft: [-stepPx, 0], ArrowRight: [stepPx, 0], ArrowUp: [0, -stepPx], ArrowDown: [0, stepPx] }[key];
  if (!d) return null;
  return { x: Math.max(0, spot.x + d[0]), y: Math.max(0, spot.y + d[1]) };
}

/* ---------- Editing rules ---------- */

/**
 * Pairs of tables whose footprints (the box the plan draws: the top and its
 * chairs) overlap or leave an aisle narrower than 90 cm. A turned table is
 * still measured by that box.
 */
export function aisleWarnings(items, minAisle = AISLE_MIN_M) {
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i];
      const b = items[j];
      const gx = Math.abs(a.x - b.x) - (a.w + b.w) / 2;
      const gz = Math.abs(a.z - b.z) - (a.h + b.h) / 2;
      const overlap = gx < 0 && gz < 0;
      const gap = overlap ? 0 : Math.round(Math.hypot(Math.max(gx, 0), Math.max(gz, 0)) * 100) / 100;
      if (overlap || gap < minAisle) out.push({ a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, overlap, gapM: gap });
    }
  }
  return out;
}

export const aisleText = (w) => (w.overlap
  ? `${w.aLabel} and ${w.bLabel} overlap.`
  : `${w.aLabel} and ${w.bLabel} leave ${Math.round(w.gapM * 100)} cm for an aisle; it needs 90 cm.`);

/** Chair places for a table, each with how far it sits pulled out from the table. */
export function chairPlaces(item) {
  const pulled = item.visual.dressing === 'free' || item.visual.dressing === 'unknown' ? -0.08 : 0.1;
  return chairSpots(item.shape, item.seats, item.dims).map((c) => {
    const len = Math.hypot(c.x, c.z) || 1;
    return { x: c.x + (c.x / len) * pulled, z: c.z + (c.z / len) * pulled, rot: c.rot };
  });
}
