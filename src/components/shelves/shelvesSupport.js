/**
 * The 3D shelf twin: when it may show. Kept free of three.js.
 *
 * Off by default (a prototype): the build switch VITE_SHELF_3D must be "true",
 * and then the stage's own tier decides: reduced motion, no WebGL2 or the Still
 * quality leave the flat shelf map, which is also the view while 3D loads.
 */
export const SHELF_3D_ENABLED = import.meta.env?.VITE_SHELF_3D === 'true';

/** Metres: one slot's width, a shelf's rise, how far one unit of depth stands back. */
export const SLOT_W = 0.5;
export const SHELF_RISE = 0.55;
export const UNIT_DEPTH = 0.1;
export const AISLE_GAP = 0.5;

/** Where each aisle, shelf and slot stands, from layoutAisles(): { aisles: [{ x, w, shelves: [{ y, slots: [{ product, x }] }] }], width, depth, height }. */
export function sceneShelves(aisles, slotsPerShelf = 4) {
  let cursor = 0;
  const placed = aisles.map((aisle) => {
    const w = slotsPerShelf * SLOT_W;
    const out = {
      id: aisle.id, name: aisle.name, x: cursor + w / 2, w,
      shelves: aisle.shelves.map((shelf, row) => ({
        id: shelf.id, y: 0.1 + row * SHELF_RISE,
        slots: shelf.slots.map((product, i) => ({ product, x: -w / 2 + SLOT_W * (i + 0.5) })),
      })),
    };
    cursor += w + AISLE_GAP;
    return out;
  });
  const width = Math.max(cursor - AISLE_GAP, SLOT_W * slotsPerShelf);
  const rows = Math.max(1, ...aisles.map((a) => a.shelves.length));
  // Centre the whole run on the origin so the stage frames it.
  placed.forEach((a) => { a.x -= width / 2; });
  return { aisles: placed, width, depth: 1.2, height: 0.2 + rows * SHELF_RISE };
}

const viewKey = (userId) => `azaman.shelf-view.${userId ?? 'anon'}`;

function safeStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The saved 2D/3D choice for this person ('2d' unless they chose 3D). */
export function readShelfView(userId, storage = safeStorage()) {
  try {
    return storage?.getItem(viewKey(userId)) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

export function saveShelfView(userId, view, storage = safeStorage()) {
  try {
    storage?.setItem(viewKey(userId), view === '3d' ? '3d' : '2d');
  } catch { /* private mode: the choice lasts for this visit only */ }
}
