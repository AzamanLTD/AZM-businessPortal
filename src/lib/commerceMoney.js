/**
 * Money on the commerce pages (reservations, orders, invoices, products,
 * retail stock), shown to the business in cedis only (src/lib/cedi.js).
 *
 *   - Cedi columns (`*Ghs`, an order or invoice with `currency: 'GHS'`) are
 *     real cedis: "GH₵ 1,250.00".
 *   - A figure the server keeps only in dollars is shown as its cedi value
 *     at the server's rate, marked approximate: "≈ GH₵ 156.25". The dollar
 *     number is never shown. With no rate it is a dash.
 *   - A total over both is one cedi figure, "≈" when any part was converted.
 *   - Decimals arrive as JSON numbers (the server's Decimal.toJSON returns
 *     a Number), except what the server stringifies itself (`priceGhs`, the
 *     invoice stats' `totalRevenueUsdc`). Both are read here.
 *   - A figure that is not there is `null`, never 0.
 *
 * The functions that convert take the rate (cedis per dollar) as their last
 * argument; a screen gets it from useCedi() / useCediRate()
 * (src/lib/CediRate.jsx). Left out, there is no rate and a dollar figure is
 * a dash: never a dollar amount.
 */
import { cediFigure, fromUsdc, showCedi, sumFigures } from './cedi';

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

/**
 * A figure the server keeps in dollars, in cedis: "≈ GH₵ 156.25" at `rate`,
 * or "—" when there is no figure or no rate. Never a dollar amount.
 */
export function fmtUsdcAsCedi(value, rate = null) {
  return toNumber(value) === null ? '—' : fromUsdc(value, rate);
}

/** One amount in its currency: { currency: 'GHS' | 'USDC', amount: number }. */
export const moneyIn = (currency, value) => {
  const amount = toNumber(value);
  return amount === null ? null : { currency: currency === 'GHS' ? 'GHS' : 'USDC', amount };
};

/** One amount in cedis: real when it is cedis, "≈" converted at `rate` when it is dollars. */
export const showMoney = (money, rate = null) => (!money ? '—' : money.currency === 'GHS' ? fmtCedi(money.amount) : fmtUsdcAsCedi(money.amount, rate));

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

/** Per-currency totals as one cedi figure: { amount, approx, unavailable } (src/lib/cedi.js). */
export function totalsFigure(totals, rate = null) {
  if (!totals || (totals.GHS === undefined && totals.USDC === undefined)) return { amount: null, approx: false, unavailable: false };
  return cediFigure({ ghs: totals.GHS ?? null, usdc: totals.USDC ?? null }, rate);
}

/** Per-currency totals as one cedi figure: "GH₵ 1,250.00", "≈ GH₵ 1,725.00" when a dollar part was converted, "—" when there is none. */
export function showTotals(totals, rate = null) {
  return showCedi(totalsFigure(totals, rate));
}

export { sumFigures };

/** A whole number of units, for counts and quantities. */
export const fmtCount = (value) => {
  const n = toNumber(value);
  return n === null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 0 });
};
