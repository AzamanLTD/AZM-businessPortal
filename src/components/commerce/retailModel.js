/**
 * What the Products (retail stock) page knows about the server's rows, kept in
 * one place so the four tabs read them the same way.
 *
 * Server facts this file encodes (routes/businessOSRoutes.js, "PHASE 3 RETAIL"):
 *   - purchase orders are DRAFT | SUBMITTED | RECEIVED | CANCELLED; a new one is
 *     SUBMITTED; RECEIVED and CANCELLED are final; receiving adds each line's
 *     quantity to its product's stock, and only for a line tied to a product
 *     (`productId`); a line typed in by name alone changes no stock;
 *   - stock counts are OPEN | COUNTED | RECONCILED; a count's items carry only
 *     `productId`, never the product's name;
 *   - money on these rows (costPrice, unitCost, lineTotal, totalCost) is USDC.
 */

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

/** A status as words and a tone; a status this page does not know is shown as the server sent it. */
export const statusOf = (table, status) => table[status] || { label: status || '—', tone: 'neutral' };

/** A date as the person's own locale writes it; "—" when there is none (never "Invalid Date"). */
export function dateText(value, { time = false } = {}) {
  if (!value) return '—';
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return '—';
  return time ? when.toLocaleString() : when.toLocaleDateString();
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

/** An amount typed into a field: the number, or null when it is blank or not a number. */
export function amountNumber(text) {
  const t = String(text ?? '').trim();
  if (!/^-?\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
