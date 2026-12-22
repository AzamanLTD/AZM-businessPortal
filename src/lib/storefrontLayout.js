/**
 * The rules a storefront page follows, in one place: what the server accepts
 * (saveDraftSchema), when two pages are the same design, and how a section
 * trades places with its neighbour.
 */
import { stableJson } from './storefrontVersions';

export const LAYOUT_SCHEMA_VERSION = 1;
export const GRID_COLUMNS = 4;
export const MAX_ROW_SPAN = 6;

const whole = (value, fallback, min, max = Infinity) => {
  const n = value === null || value === '' ? NaN : Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** 'hero_header' → 'Hero header' */
export function sectionName(widgetType) {
  const text = String(widgetType || '').replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** An id the server accepts: tile_ and 4 to 16 letters or digits. */
export function newTileId() {
  return `tile_${Math.random().toString(36).substring(2, 10).padEnd(8, '0')}`;
}

function positionOf(tile) {
  const p = tile?.position || {};
  const colSpan = whole(p.colSpan, GRID_COLUMNS, 1, GRID_COLUMNS);
  return {
    row: whole(p.row, 0, 0),
    col: whole(p.col, 0, 0, GRID_COLUMNS - colSpan),
    rowSpan: whole(p.rowSpan, 2, 1, MAX_ROW_SPAN),
    colSpan,
  };
}

/**
 * A layout as the server's schema wants it. Templates and generated layouts
 * are only `{ tiles }`; without the version and the column count every one of
 * them was refused with "Validation failed".
 */
export function layoutForServer(layoutJson) {
  const layout = layoutJson && typeof layoutJson === 'object' ? layoutJson : {};
  return {
    ...layout,
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    gridColumns: GRID_COLUMNS,
    tiles: (Array.isArray(layout.tiles) ? layout.tiles : []).map((tile) => ({
      id: tile.id, widgetType: tile.widgetType, position: positionOf(tile), props: tile.props || {},
    })),
  };
}

/**
 * Whether two drafts are the same page: the same theme and the same tiles.
 * The Experience settings are left out, because the editor does not change
 * them; the order of an object's keys is, because the database changes it.
 */
export function sameDesign(a, b) {
  if (!a || !b) return false;
  const design = (d) => stableJson(JSON.parse(JSON.stringify([d.themeId ?? null, layoutForServer(d.layoutJson).tiles])));
  return design(a) === design(b);
}

/** Tiles as they are read on the page: top to bottom, then left to right. */
export function inReadingOrder(tiles) {
  return [...(tiles || [])].sort((a, b) => (
    (a.position?.row ?? 0) - (b.position?.row ?? 0) || (a.position?.col ?? 0) - (b.position?.col ?? 0)
  ));
}

/**
 * Trade a section's place with the one before (-1) or after (+1) it, and
 * stack the page again so that no section lies over another. Two sections
 * side by side trade columns. Null when there is nowhere to go.
 */
export function moveSection(tiles, id, step) {
  const order = inReadingOrder(tiles).map((tile) => ({ ...tile, position: { ...tile.position, ...positionOf(tile) } }));
  const from = order.findIndex((tile) => tile.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return null;

  const [first, second] = [order[Math.min(from, to)], order[Math.max(from, to)]];
  const a = first.position;
  const b = second.position;
  if (a.col + a.colSpan <= b.col && b.row < a.row + a.rowSpan) {
    b.col = a.col;
    a.col = b.col + b.colSpan;
  }
  [order[from], order[to]] = [order[to], order[from]];

  const depth = Array(GRID_COLUMNS).fill(0); // the first free row in each column
  for (const { position } of order) {
    const end = position.col + position.colSpan;
    position.row = Math.max(...depth.slice(position.col, end));
    depth.fill(position.row + position.rowSpan, position.col, end);
  }
  return order;
}
