/**
 * The hotel's objects, made in code: low-poly, flat-shaded, two tones from the
 * portal's palette, one merged geometry per piece (vertex colours, no
 * textures, nothing downloaded). Reached only through stayModelRegistry.js, so
 * the Blender models can replace any of it later.
 *
 * Every builder returns a BufferGeometry with position, normal and colour
 * attributes, in metres, standing on y = 0 at the middle of a room.
 */
import { BoxGeometry, Color, Float32BufferAttribute, Matrix4 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROOM_D, ROOM_W } from './stayTwinModel';

export const SLAB = 0.08;
export const WALL_H = 0.9;
const WALL_T = 0.08;

/** Stand a box where it belongs, colour it, and make it mergeable. `turn` is about the vertical, `tilt` about x. */
function box(w, h, d, color, x, y, z, turn = 0, tilt = 0) {
  const g = new BoxGeometry(w, h, d);
  const m = new Matrix4().makeRotationY(turn).multiply(new Matrix4().makeRotationX(tilt)).setPosition(x, y + h / 2, z);
  g.applyMatrix4(m);
  const flat = g.toNonIndexed();
  flat.deleteAttribute('uv');
  const c = new Color(color);
  const count = flat.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
  flat.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.dispose();
  return flat;
}

const merged = (parts) => {
  const out = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return out;
};

/** The room: its floor tile, and the two walls on the far sides (a dollhouse, open to the viewer). */
export function buildRoomShell({ palette }) {
  return merged([
    box(ROOM_W, SLAB, ROOM_D, palette.floor, 0, 0, 0),
    box(ROOM_W, WALL_H, WALL_T, palette.wall, 0, SLAB, -ROOM_D / 2 + WALL_T / 2),
    box(WALL_T, WALL_H, ROOM_D - WALL_T, palette.wall, -ROOM_W / 2 + WALL_T / 2, SLAB, WALL_T / 2),
  ]);
}

// The bed stands against the far wall, head to the wall, on the room's floor tile.
const BED = { x: 0.1, z: -0.24, w: 0.9, d: 0.95 };

/** A made bed: tidy blanket, two pillows. */
export function buildBedMade({ palette }) {
  const y0 = SLAB;
  return merged([
    box(BED.w, 0.16, BED.d, palette.frame, BED.x, y0, BED.z),
    box(BED.w - 0.06, 0.12, BED.d - 0.06, palette.top, BED.x, y0 + 0.16, BED.z),
    box(BED.w - 0.04, 0.05, BED.d * 0.62, palette.seat, BED.x, y0 + 0.28, BED.z + 0.17),
    box(0.34, 0.09, 0.2, palette.plate, BED.x - 0.2, y0 + 0.28, BED.z - BED.d / 2 + 0.2),
    box(0.34, 0.09, 0.2, palette.plate, BED.x + 0.2, y0 + 0.28, BED.z - BED.d / 2 + 0.2),
  ]);
}

/** An unmade bed: the blanket thrown to one side, pillows askew. */
export function buildBedUnmade({ palette }) {
  const y0 = SLAB;
  return merged([
    box(BED.w, 0.16, BED.d, palette.frame, BED.x, y0, BED.z),
    box(BED.w - 0.06, 0.12, BED.d - 0.06, palette.top, BED.x, y0 + 0.16, BED.z),
    box(0.4, 0.14, BED.d * 0.7, palette.seat, BED.x - 0.18, y0 + 0.28, BED.z + 0.12, 0.2, 0.18),
    box(0.34, 0.09, 0.2, palette.plate, BED.x - 0.18, y0 + 0.28, BED.z - BED.d / 2 + 0.22, 0.4),
    box(0.34, 0.09, 0.2, palette.plate, BED.x + 0.28, y0 + 0.3, BED.z - 0.1, -0.7, 0.1),
  ]);
}

/** A suitcase standing at the foot of the bed. */
export function buildSuitcase({ palette }) {
  const y0 = SLAB;
  return merged([
    box(0.5, 0.36, 0.2, palette.chair, -0.45, y0, 0.3, 0.3),
    box(0.3, 0.04, 0.04, palette.frame, -0.45, y0 + 0.36, 0.3, 0.3),
  ]);
}

/** A welcome card standing on the foot of the bed. */
export function buildWelcomeCard({ palette }) {
  const y0 = SLAB + 0.28;
  return merged([
    box(0.3, 0.2, 0.025, palette.plate, BED.x, y0, BED.z + BED.d / 2 - 0.1, 0, -0.35),
    box(0.3, 0.02, 0.06, palette.frame, BED.x, y0, BED.z + BED.d / 2 - 0.05),
  ]);
}

/** The housekeeping cart, in the doorway corner. */
export function buildCart({ palette }) {
  const y0 = SLAB;
  return merged([
    box(0.5, 0.05, 0.3, palette.frame, 0.5, y0 + 0.3, 0.5),
    box(0.5, 0.05, 0.3, palette.frame, 0.5, y0 + 0.08, 0.5),
    box(0.04, 0.6, 0.04, palette.frame, 0.28, y0 + 0.08, 0.38),
    box(0.04, 0.6, 0.04, palette.frame, 0.72, y0 + 0.08, 0.38),
    box(0.36, 0.14, 0.2, palette.top, 0.5, y0 + 0.35, 0.5),
  ]);
}

/** A toolbox on the floor: the room is out of order. */
export function buildToolbox({ palette }) {
  const y0 = SLAB;
  return merged([
    box(0.42, 0.18, 0.22, palette.stop, -0.4, y0, 0.35, -0.25),
    box(0.3, 0.04, 0.04, palette.frame, -0.4, y0 + 0.18, 0.35, -0.25),
  ]);
}
