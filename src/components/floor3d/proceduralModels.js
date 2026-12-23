/**
 * The restaurant floor's furniture, made in code: low-poly, flat-shaded, two
 * tones from the portal's palette, one merged geometry per piece (vertex
 * colours, no textures, nothing downloaded). Reached only through
 * modelRegistry.js, so the Blender models can replace any of it later.
 *
 * Every builder returns a BufferGeometry with position, normal and colour
 * attributes, in metres, standing on y = 0.
 */
import { BoxGeometry, Color, CylinderGeometry, Float32BufferAttribute, Matrix4 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { chairSpots } from './floor3dSupport';

export const TABLE_HEIGHT = 0.75;
export const TOP_THICKNESS = 0.045;
const SEAT_HEIGHT = 0.45;

/** Stand a primitive where it belongs, colour it, and make it mergeable. */
function piece(geometry, color, x = 0, y = 0, z = 0, turn = 0) {
  geometry.applyMatrix4(new Matrix4().makeRotationY(turn).setPosition(x, y, z));
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  const c = new Color(color);
  const count = flat.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
  flat.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return flat;
}

/** A box whose underside sits at y. */
const box = (w, h, d, color, x, y, z, turn) => piece(new BoxGeometry(w, h, d), color, x, y + h / 2, z, turn);
/** A round post or disc whose underside sits at y. */
const post = (rTop, rBottom, h, seg, color, x, y, z) => piece(new CylinderGeometry(rTop, rBottom, h, seg), color, x, y + h / 2, z);

const merged = (parts) => {
  const out = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return out;
};

/* ---------- Tables ---------- */

export function buildRoundTable({ dims, palette }) {
  const r = dims.radius;
  const foot = Math.min(0.3, Math.max(0.2, r * 0.42));
  return merged([
    post(r, r, TOP_THICKNESS, 24, palette.top, 0, TABLE_HEIGHT - TOP_THICKNESS, 0),
    post(0.04, 0.05, TABLE_HEIGHT - TOP_THICKNESS - 0.04, 8, palette.frame, 0, 0.04, 0),
    post(0.06, foot, 0.04, 16, palette.frame, 0, 0, 0),
  ]);
}

export function buildRectTable({ dims, palette }) {
  const { width, depth } = dims;
  const legH = TABLE_HEIGHT - TOP_THICKNESS;
  const lx = width / 2 - 0.08;
  const lz = depth / 2 - 0.08;
  const xs = width > 2.4 ? [-lx, 0, lx] : [-lx, lx];
  return merged([
    box(width, TOP_THICKNESS, depth, palette.top, 0, legH, 0),
    ...xs.flatMap((x) => [-lz, lz].map((z) => box(0.06, legH, 0.06, palette.frame, x, 0, z))),
  ]);
}

/* ---------- A chair (faces -z, back at +z) ---------- */

export function buildChair({ palette }) {
  const legs = [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]];
  return merged([
    box(0.44, 0.045, 0.42, palette.seat, 0, SEAT_HEIGHT - 0.045, 0),
    ...legs.map(([x, z]) => box(0.035, SEAT_HEIGHT - 0.045, 0.035, palette.chair, x, 0, z)),
    box(0.42, 0.34, 0.035, palette.chair, 0, SEAT_HEIGHT, 0.2),
  ]);
}

/* ---------- What is on the table ---------- */

const TOP = TABLE_HEIGHT;

/** Where a place is laid for a chair: between the chair and the middle of the table. */
function placeFor(item, chair) {
  if (item.shape === 'round') {
    const len = Math.hypot(chair.x, chair.z) || 1;
    const k = Math.max(0, len - 0.5) / len;
    return { x: chair.x * k, z: chair.z * k };
  }
  return { x: chair.x, z: chair.z - Math.sign(chair.z || 1) * 0.5 };
}

const plate = (palette, x, y, z) => post(0.11, 0.095, 0.014, 14, palette.plate, x, y, z);
const napkin = (palette, x, z, turn) => box(0.1, 0.012, 0.07, palette.paper, x, TOP, z, turn);
const glass = (palette, x, z) => post(0.03, 0.025, 0.09, 8, palette.glass, x, TOP, z);

/** The bill folder at the table's edge, in the status's own tone, with the seal on it once paid. */
function folder(item, palette, tone, sealed) {
  const edge = item.shape === 'round' ? item.dims.radius - 0.14 : item.dims.depth / 2 - 0.12;
  const parts = [box(0.17, 0.018, 0.11, tone, 0, TOP, edge)];
  if (sealed) parts.push(post(0.035, 0.035, 0.008, 14, palette.go, 0, TOP + 0.018, edge));
  return parts;
}

/**
 * The table's dressing for one state of the server's: 'free', 'seated',
 * 'ordered', 'bill', 'paid', 'clearing'. 'unknown' (and anything else) is
 * bare: an unknown state is never dressed as another. Seats that were never
 * recorded get no places laid, only the pieces that need none.
 */
export function buildDressing({ dressing, item, palette }) {
  const places = chairSpots(item.shape, item.seats, item.dims).map((c) => placeFor(item, c));
  const parts = [];
  if (dressing === 'free') {
    places.forEach((p, i) => { parts.push(plate(palette, p.x, TOP, p.z), napkin(palette, p.x + 0.16, p.z, i * 0.3)); });
  } else if (dressing === 'seated') {
    places.forEach((p) => parts.push(glass(palette, p.x + 0.14, p.z)));
    parts.push(box(0.14, 0.012, 0.2, palette.paper, 0, TOP, 0, 0.4));
  } else if (dressing === 'ordered') {
    places.forEach((p) => parts.push(plate(palette, p.x, TOP, p.z), glass(palette, p.x + 0.17, p.z)));
  } else if (dressing === 'bill') {
    places.forEach((p) => parts.push(glass(palette, p.x + 0.14, p.z)));
    parts.push(...folder(item, palette, palette.stop, false));
  } else if (dressing === 'paid') {
    parts.push(...folder(item, palette, palette.chair, true));
  } else if (dressing === 'clearing') {
    [0, 0.014, 0.028].forEach((y) => parts.push(plate(palette, 0, TOP + y, 0)));
    parts.push(box(0.09, 0.03, 0.07, palette.paper, 0.22, TOP, 0.1, 0.7));
  }
  return parts.length ? merged(parts) : null;
}
