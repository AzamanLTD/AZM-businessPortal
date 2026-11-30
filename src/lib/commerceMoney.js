/**
 * Money on the commerce pages (reservations, orders, invoices, products,
 * retail stock): what the server sent, in the currency it sent it in.
 *
 *   - Cedi columns (`*Ghs`, an order or invoice with `currency: 'GHS'`) are
 *     shown as "GH₵ 1,250.00"; USDC columns as "$12.50". Cedis are never
 *     labelled as dollars, and amounts in two currencies are never added:
 *     a total is kept PER currency (see `addTo` / `showTotals`).
 *   - Decimals arrive as JSON numbers (the server's Decimal.toJSON returns
 *     a Number), except what the server stringifies itself (`priceGhs`, the
 *     invoice stats' `totalRevenueUsdc`). Both are read here.
 *   - A figure that is not there is `null`, never 0.
 */

/** A server decimal (number or exact string) as a finite number, or null. */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

const grouped = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "GH₵ 1,250.00"; "—" when there is no figure. */
export function fmtCedi(value) {
  const n = toNumber(value);
  return n === null ? '—' : `GH₵ ${grouped(n)}`;
}

/** "$12.50" (USDC); "—" when there is no figure. */
export function fmtDollar(value) {
  const n = toNumber(value);
  return n === null ? '—' : `$${grouped(n)}`;
}

/** One amount in its currency: { currency: 'GHS' | 'USDC', amount: number }. */
export const moneyIn = (currency, value) => {
  const amount = toNumber(value);
  return amount === null ? null : { currency: currency === 'GHS' ? 'GHS' : 'USDC', amount };
};

export const showMoney = (money) => (!money ? '—' : money.currency === 'GHS' ? fmtCedi(money.amount) : fmtDollar(money.amount));

/**
 * What an order is worth, in the currency it was made in. The server says
 * which: `currency` is 'GHS' (the cedi amount is `amountGhs`, and `amountUsdc`
 * is null), 'USDC', or null for an older order, which is USDC by history.
 */
export function orderMoney(order) {
  if (!order) return null;
  return order.currency === 'GHS' ? moneyIn('GHS', order.amountGhs) : moneyIn('USDC', order.amountUsdc);
}

/**
 * An invoice's money, in its currency (`currency: 'GHS'` keeps the cedi figures
 * in the `*Ghs` columns and leaves the USDC ones at 0). `field` is the stem:
 * 'billTotal', 'subtotal', 'taxTotal', 'tip', 'customerPaid'; `fee` is USDC only.
 */
export function invoiceMoney(invoice, field) {
  if (!invoice) return null;
  if (invoice.currency === 'GHS') return moneyIn('GHS', invoice[`${field}Ghs`]);
  return moneyIn('USDC', invoice[`${field}Usdc`]);
}

/** Add an amount to per-currency totals: { GHS: n, USDC: n } (a currency with no amounts is absent). */
export function addTo(totals, money) {
  if (!money) return totals;
  return { ...totals, [money.currency]: (totals[money.currency] || 0) + money.amount };
}

/** "GH₵ 1,250.00 · $38.00": each currency on its own, cedis first; "—" when there is none. */
export function showTotals(totals) {
  const parts = [];
  if (totals && totals.GHS !== undefined) parts.push(fmtCedi(totals.GHS));
  if (totals && totals.USDC !== undefined) parts.push(fmtDollar(totals.USDC));
  return parts.length ? parts.join(' · ') : '—';
}

/** A whole number of units, for counts and quantities. */
export const fmtCount = (value) => {
  const n = toNumber(value);
  return n === null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 0 });
};
