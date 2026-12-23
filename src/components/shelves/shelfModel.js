/**
 * The shelf twin's facts, kept free of React and three.js.
 *
 * What the server sends of a product (GET /api/business/products): `stockQty`
 * (a whole number, or null when the stock is not tracked), `lowStockThreshold`
 * (null means 5, the server's own rule in /retail/low-stock), `priceGhs`,
 * `isActive`, `isAvailable`, `catalogSectionId` and the first of `imageUrls`.
 * It sends NO shelf, aisle or slot position and no per-product shelf capacity.
 *
 * So the layout built here is only for display: the shop's own sections become
 * aisles, and each aisle's products are dealt onto shelves in name order. It is
 * never saved and never presented as where the products really stand (see
 * AZM-Planning/design-notes/2026-12-14_shop-portal-backend-needs.md).
 */
import { NO_SECTION, sortedSections } from '@/lib/productsModel';

/** The server's own alert level when a product has none. */
export const DEFAULT_ALERT = 5;
/** How many bars show stock depth. */
export const MAX_BARS = 5;
/** Slots on one shelf, and shelves in one aisle, before the next shelf or aisle starts. */
export const SLOTS_PER_SHELF = 4;
export const SHELVES_PER_AISLE = 4;

const asList = (v) => (Array.isArray(v) ? v : []);
const isCount = (v) => typeof v === 'number' && Number.isFinite(v);

/** The alert level the server applies: the product's own, or 5. */
export const alertLevel = (product) => (isCount(product?.lowStockThreshold) && product.lowStockThreshold > 0 ? product.lowStockThreshold : DEFAULT_ALERT);

/**
 * What the server decided about a product's stock (GET /api/business/products):
 * `stockLevel` is OUT | LOW | OK | UNTRACKED and `lowStockAt` the alert level
 * it used. An older server sends neither; then the chip is a dash and nothing
 * is worked out here.
 */
const SERVER_LEVEL = { OUT: 'empty', LOW: 'low', OK: 'full', UNTRACKED: 'unknown' };
const CHIPS = {
  OUT: { key: 'out', label: 'Sold out', tone: 'stop' },
  LOW: { key: 'low', label: 'Low stock', tone: 'hold' },
  OK: { key: 'ok', label: 'In stock', tone: 'go' },
};

/** The server's own alert level for a product, or null when it did not send one. */
export const serverAlert = (product) => (isCount(product?.lowStockAt) && product.lowStockAt > 0 ? product.lowStockAt : null);

/**
 * The stock chip for a product, from the server's `stockLevel` alone.
 *   null                 UNTRACKED: nothing is shown
 *   { key: 'unknown' }   the server did not say (older server): a dash
 *   { key, label, tone } OUT, LOW or OK
 */
export function stockChip(product) {
  const level = product?.stockLevel;
  if (level === 'UNTRACKED') return null;
  return CHIPS[level] || { key: 'unknown', label: '—', tone: 'neutral' };
}

/**
 * How full a product's slot is.
 *   unknown : stock not tracked or not sent: no bars, a dash, never a zero
 *   empty   : sold out: a gap
 *   low     : at or below the alert level: 1 or 2 bars, an amber clip
 *   full    : above it: 3 to 5 bars (twice, three times, more than three times the alert level)
 * The level and the alert level are the server's (`stockLevel`, `lowStockAt`)
 * when it sends them. The bar count is a display scale against the alert
 * level, not a shelf capacity: the server holds none.
 */
export function stockDepth(product) {
  const qty = product?.stockQty;
  const alert = serverAlert(product) ?? alertLevel(product);
  const given = SERVER_LEVEL[product?.stockLevel];
  if (!isCount(qty) || given === 'unknown') return { level: 'unknown', bars: 0, qty: null, alert, label: 'Stock not tracked' };
  if (given === 'empty' || (!given && qty <= 0)) return { level: 'empty', bars: 0, qty: Math.max(0, qty), alert, label: 'Sold out' };
  if (given === 'low' || (!given && qty <= alert)) return { level: 'low', bars: qty * 2 <= alert ? 1 : 2, qty, alert, label: `Low: ${qty} left` };
  const bars = qty <= alert * 2 ? 3 : qty <= alert * 3 ? 4 : 5;
  return { level: 'full', bars, qty, alert, label: `${qty} in stock` };
}

/** The sentence a screen reader hears for a slot. */
export function spokenSlot(product) {
  const depth = stockDepth(product);
  const name = product?.name || 'Unnamed product';
  if (product?.isAvailable === false) return `${name}, ${depth.label}, switched off for customers`;
  return `${name}, ${depth.label}`;
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''));

const chunk = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

/**
 * Aisles for display: one per catalogue section (in the owner's own order),
 * then one for products with no section. Active products only; an inactive one
 * is not on sale, so it has no slot and is counted in `inactive`.
 *
 * Returns { aisles: [{ id, name, count, shelves: [{ id, slots: [product] }] }],
 *           inactive, saved: false }.
 */
export function layoutAisles(products, sections) {
  const all = asList(products);
  const active = all.filter((p) => p && p.isActive !== false);
  const sectionList = sortedSections(asList(sections));
  const known = new Set(sectionList.map((s) => s.id));
  const groups = sectionList.map((s) => ({ id: s.id, name: s.name || 'Section', items: active.filter((p) => p.catalogSectionId === s.id) }));
  // A product whose section the server did not send is treated as having none, never dropped.
  groups.push({ id: NO_SECTION, name: 'No section yet', items: active.filter((p) => !p.catalogSectionId || !known.has(p.catalogSectionId)) });

  const aisles = [];
  groups.filter((g) => g.items.length > 0).forEach((g) => {
    const rows = chunk([...g.items].sort(byName), SLOTS_PER_SHELF);
    // A very long section is split into aisles of a few shelves, so no aisle runs off the screen.
    chunk(rows, SHELVES_PER_AISLE).forEach((aisleRows, n) => {
      aisles.push({
        id: n === 0 ? g.id : `${g.id}:${n + 1}`,
        name: n === 0 ? g.name : `${g.name} (${n + 1})`,
        count: aisleRows.reduce((sum, r) => sum + r.length, 0),
        shelves: aisleRows.map((slots, i) => ({ id: `${g.id}:${n}:${i}`, slots })),
      });
    });
  });
  return { aisles, inactive: all.length - active.length, saved: false };
}

/** Counts across what is on the shelves. */
export function shelfCounts(aisles) {
  const out = { total: 0, low: 0, empty: 0, unknown: 0 };
  aisles.forEach((a) => a.shelves.forEach((s) => s.slots.forEach((p) => {
    out.total += 1;
    const { level } = stockDepth(p);
    if (level === 'low') out.low += 1;
    else if (level === 'empty') out.empty += 1;
    else if (level === 'unknown') out.unknown += 1;
  })));
  return out;
}
