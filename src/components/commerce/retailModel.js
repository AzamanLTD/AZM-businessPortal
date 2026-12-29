/**
 * What the Products (retail stock) page knows about the server's rows, kept in
 * one place so the four tabs read them the same way.
 *
 * Server facts this file encodes (routes/businessOSRoutes.js, "PHASE 3 RETAIL"):
 *   - purchase orders are DRAFT | SUBMITTED | RECEIVED | CANCELLED; a new one is
 *     SUBMITTED; RECEIVED and CANCELLED are final; receiving adds each line's
 *     quantity to its product's stock, and only for a line tied to a product
 *     (`productId`); a line typed in by name alone changes no stock;
 *   - a line with `unitsPerPack` was ordered in packs: its `quantity` is packs
 *     and its `unitCostGhs` is the cost of one pack; stock moves by
 *     quantity x unitsPerPack. Without it, quantity is single units;
 *   - stock counts are OPEN | COUNTED | RECONCILED; a count's items carry only
 *     `productId`, never the product's name;
 *   - `stockQty` is what can still be sold. `reservedQty` is the units set aside
 *     for app orders awaiting handover: they are ALREADY off `stockQty` and must
 *     never be subtracted again. null means not known (or not tracked);
 *   - cost is kept in cedis: a product's `costPriceGhs`, a purchase order line's
 *     `unitCostGhs` and `lineTotalGhs`, an order's `totalCostGhs` (exact pesewas;
 *     JSON numbers or 2dp strings). They are sent as exact 2dp strings. Older
 *     rows have only the USDC columns (costPrice, unitCost, lineTotal, totalCost):
 *     those are never shown, and never converted; the row says it has no cedi
 *     cost yet.
 */

import { fmtCount } from '@/lib/commerceMoney';

/** A server list, or an empty one when the answer is not the list we asked for. */
export const asList = (value) => (Array.isArray(value) ? value : []);

/** A purchase order that can still be received or cancelled. */
export const PO_OPEN = ['DRAFT', 'SUBMITTED'];

export const PO_STATUS = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  SUBMITTED: { label: 'Waiting for delivery', tone: 'hold' },
  RECEIVED: { label: 'Received', tone: 'go' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const COUNT_STATUS = {
  OPEN: { label: 'Open', tone: 'hold' },
  COUNTED: { label: 'Counted', tone: 'neutral' },
  RECONCILED: { label: 'Reconciled', tone: 'go' },
};

/**
 * A stock count line against what the product has now. An open count's lines
 * carry `currentQty` and `stockState` (SAME | CHANGED | NOT_TRACKED | MISSING);
 * a closed count's do not, and stand as they were recorded.
 *   counted   the figure entered, or null
 *   now       the figure to count against
 *   moved     the product's figure is not the one on the line
 *   recount   it was counted, then its stock moved: count it again
 *   unusable  why it cannot be counted at all, or null
 */
export function countLine(item) {
  const counted = item.countedQty ?? null;
  const moved = item.stockState === 'CHANGED';
  return {
    counted,
    now: moved ? item.currentQty : item.systemQty,
    moved,
    recount: moved && counted !== null,
    unusable: { NOT_TRACKED: 'Its stock is no longer tracked.', MISSING: 'It is no longer in your shop.' }[item.stockState] || null,
  };
}

/**
 * Units of a product set aside for orders awaiting handover, from the
 * reserved-stock feed, or null when not known. The feed says which stock figure
 * its own belongs to; when the product on the page has another one, stock moved
 * between the two reads and the pair would not add up, so nothing is claimed.
 */
export function reservedUnits(product, feed) {
  const row = asList(feed?.items).find((r) => r.id === product?.id);
  return row && row.stockQty === product.stockQty ? row.reservedQty ?? null : null;
}

/** A status as words and a tone; a status this page does not know is shown as the server sent it. */
export const statusOf = (table, status) => table[status] || { label: status || '—', tone: 'neutral' };

/** A date as Ghana writes it, whatever the computer is set to: 27 Dec 2026; "—" when there is none (never "Invalid Date"). */
export function dateText(value, { time = false } = {}) {
  if (!value) return '—';
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return '—';
  return time ? when.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * What the server said, as one plain line. Prisma's own refusals run to several
 * lines naming the call and its arguments; those are not for the person, so
 * they are replaced by `fallback`.
 */
export function plainMessage(error, fallback) {
  const text = String(error?.message || '').trim();
  if (!text || /invalid `prisma|invocation:|\n/i.test(text)) return fallback;
  return text;
}

/**
 * Product names by id, from the freshest source that has one: the product
 * list, then the low-stock list (both current), then the lines of purchase
 * orders (the name as it was typed when the order was made). A stock count's
 * items hold only an id, and an id is shown only when none of these knows it.
 */
export function nameLookup({ products, lowStock, purchaseOrders }) {
  const names = new Map();
  const put = (id, name) => { if (id && name && !names.has(id)) names.set(id, name); };
  asList(products).forEach((p) => put(p.id, p.name));
  asList(lowStock).forEach((p) => put(p.id, p.name));
  asList(purchaseOrders).forEach((po) => asList(po.items).forEach((it) => put(it.productId, it.productName)));
  return names;
}

/** The last six characters of an id, for a row whose product no list knows. */
export const idTail = (id) => (id ? String(id).slice(-6) : '');

/** A whole number typed into a field: the number, or null when it is blank or not whole. */
export function wholeNumber(text) {
  const t = String(text ?? '').trim();
  if (!/^-?\d+$/.test(t)) return null;
  return Number.parseInt(t, 10);
}

/** The most units the server takes on one line ordered in packs. */
export const MAX_PACK_LINE_UNITS = 1_000_000;

/** "5 packs of 24"; one pack is "1 pack of 24". */
export const packsText = (count, size) => `${fmtCount(count)} ${count === 1 ? 'pack' : 'packs'} of ${fmtCount(size)}`;

/** "120 units"; one is "1 unit". */
export const unitCountText = (n) => `${fmtCount(n)} ${n === 1 ? 'unit' : 'units'}`;

/** How many single units a purchase order line is, whether it was ordered in packs or not. */
export const unitsOfLine = (line) => line.quantity * (line.unitsPerPack || 1);

/** An amount typed into a field: the number, or null when it is blank or not a number. */
export function amountNumber(text) {
  const t = String(text ?? '').trim();
  if (!/^-?\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** What an older row, whose only cost is not in cedis, shows instead of a figure. */
export const NO_CEDI_COST = 'No cedi cost yet';

/** True when the server sent a figure in this field (0 is a figure; null and '' are not). */
export const hasFigure = (value) => value !== null && value !== undefined && value !== '';

/**
 * A cedi amount typed into a field, in whole pesewas: "12.5" is 1250. null when
 * it is blank, negative, not a number or finer than a pesewa (never rounded).
 */
export function pesewasOf(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** Whole pesewas as the exact string the server takes: 1250 is "12.50". */
export const pesewasText = (pesewas) => `${Math.floor(pesewas / 100)}.${String(pesewas % 100).padStart(2, '0')}`;

/** A cedi figure from the server (number or exact string) as field text: 50.4 is "50.40"; '' when there is none. */
export function cediFieldText(value) {
  if (!hasFigure(value)) return '';
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? pesewasText(Math.round(n * 100)) : '';
}

// The open ledger counts packs. Available stock already excludes customer holds.
const count = value => Number.isSafeInteger(value) && value >= 0;

function checkedTotals(totals, visible) {
  if (!totals || typeof totals !== 'object' || Array.isArray(totals)) return null;
  const full = new Map(Object.entries(totals));
  for (const [id, units] of full) if (!id.trim() || id.trim() !== id || !count(units)) return null;
  for (const [id, units] of visible) if ((full.get(id) ?? 0) < units) return null;
  return full;
}

export function incomingByProduct(data) {
  const orders = data?.purchaseOrders;
  if (!Array.isArray(orders)) return null;
  const visible = new Map();
  const submitted = new Map();
  let hasDraft = false;
  const ids = new Set();
  for (const order of orders) {
    if (!order?.id || ids.has(order.id)) return null;
    ids.add(order.id);
    if (['CANCELLED', 'RECEIVED'].includes(order.status)) continue;
    if (!['DRAFT', 'SUBMITTED'].includes(order.status) || !Array.isArray(order.items)) return null;
    if (order.status === 'DRAFT') hasDraft = true;
    for (const line of order.items) {
      if (!line) return null;
      if (!line.productId) continue;
      const pack = line.unitsPerPack ?? 1;
      if (!count(line.quantity) || line.quantity < 1 || !count(line.receivedQty) || line.receivedQty > line.quantity || !count(pack) || pack < 1) return null;
      const pending = (line.quantity - line.receivedQty) * pack;
      const units = (visible.get(line.productId) ?? 0) + pending;
      if (!count(units)) return null;
      visible.set(line.productId, units);
      if (order.status === 'SUBMITTED') {
        submitted.set(line.productId, (submitted.get(line.productId) ?? 0) + pending);
      }
    }
  }
  if (orders.length < 100) return submitted;
  // The legacy aggregate includes drafts. Once one is visible, subtracting
  // just the displayed drafts still risks counting others beyond the cap.
  const allOpen = checkedTotals(data.incomingUnits, visible);
  if (!allOpen) return null;
  if (!Object.hasOwn(data, 'submittedUnits')) return hasDraft ? null : allOpen;
  const deliveries = checkedTotals(data.submittedUnits, submitted);
  if (!deliveries || deliveries.size !== allOpen.size) return null;
  for (const [id, units] of deliveries) {
    const drafts = (visible.get(id) ?? 0) - (submitted.get(id) ?? 0);
    if (!allOpen.has(id) || units > allOpen.get(id) - drafts) return null;
  }
  return deliveries;
}

export function replenishmentHint(item, incoming) {
  if (!incoming || !count(item.stockQty)) return null;
  const threshold = item.lowStockThreshold ?? 5;
  if (!count(threshold)) return null;
  const due = incoming.get(item.id) ?? 0;
  const needed = threshold + 1 - item.stockQty - due;
  const arriving = due ? due + ' incoming' : '';
  return [arriving, needed > 0 ? 'Reorder ' + needed + (needed === 1 ? ' unit' : ' units') : 'Covered'].filter(Boolean).join(' · ');
}
