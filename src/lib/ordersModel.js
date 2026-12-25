/**
 * What the Orders and Order pages know about an order, kept apart from how they
 * draw it. Pure functions apart from useOrderRights.
 *
 * The server (controllers/businessOrderController.js, services/businessOrderService.js):
 *   - an order is a BusinessOrder row with its customer { id, username,
 *     profilePictureUrl, azamanId }, product { id, name, slug, imageUrls },
 *     escrow { id, status, amountUsdc, feeUsdc, fundedAt, settledAt,
 *     payerSatisfied, payeeSatisfied } and ticket; it carries no lines;
 *   - `amountUsdc` is null for a cedi order (`currency: 'GHS'`, `amountGhs`);
 *     `currency` null is a USDC order from before the currency was kept;
 *   - the order's own timestamps are createdAt, deliveredAt, completedAt,
 *     cancelledAt, updatedAt; "paid at" is the escrow's fundedAt, and there is no
 *     time at all for a dispute or a refund;
 *   - statuses (BusinessOrderStatus): AWAITING_PAYMENT, PAID, DELIVERED, COMPLETED,
 *     DISPUTED, REFUNDED, CANCELLED; the escrow has its own (EscrowStatus).
 */
import { useCallback } from 'react';
import { usePermission } from '@/hooks/usePermission';
import { toNumber } from '@/lib/commerceMoney';
import { RATE_UNAVAILABLE, cediFigure, showCedi } from '@/lib/cedi';

/** GET /api/business/orders, /orders/stats and /orders/:id need one of these. */
export const ORDER_READ = ['orders.view', 'orders.manage'];
/** PATCH /orders/:id/delivered and POST /business-os/orders/bulk-status. */
export const ORDER_WORK = 'orders.manage';
/** POST /business-os/orders/:id/refund. */
export const ORDER_REFUND = 'orders.refund';

/**
 * The seven order statuses, in the order an order moves through them. `tone` is
 * the Tag's; `dot` is the colour of a board column's dot.
 */
export const ORDER_STATUSES = [
  { value: 'AWAITING_PAYMENT', label: 'Awaiting payment', tone: 'hold', dot: 'var(--hold)', hint: 'The customer has not paid yet.' },
  { value: 'PAID', label: 'Paid', tone: 'cool', dot: 'var(--cool)', hint: 'Paid, and waiting to be handed over.' },
  { value: 'DELIVERED', label: 'Delivered', tone: 'neutral', dot: 'var(--accent-ink)', hint: 'Handed over, waiting for the customer.' },
  { value: 'COMPLETED', label: 'Completed', tone: 'go', dot: 'var(--go)', hint: 'Done.' },
  { value: 'DISPUTED', label: 'Disputed', tone: 'stop', dot: 'var(--stop)', hint: 'A dispute is open on the payment.' },
  { value: 'REFUNDED', label: 'Refunded', tone: 'neutral', dot: 'var(--text-3)', hint: 'The payment went back to the customer.' },
  { value: 'CANCELLED', label: 'Cancelled', tone: 'neutral', dot: 'var(--text-3)', hint: 'Cancelled.' },
];
const BY_STATUS = Object.fromEntries(ORDER_STATUSES.map((s) => [s.value, s]));
const words = (value) => String(value || '').toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** A status the page does not know is shown in plain words, never hidden or called something else. */
export const statusOf = (value) => BY_STATUS[value] || { value, label: value ? words(value) : 'Unknown', tone: 'neutral', dot: 'var(--text-3)', hint: '' };
export const isStatus = (value) => Boolean(BY_STATUS[value]);

/** The escrow's statuses (EscrowStatus), as a person would say them. */
const ESCROW = {
  DRAFT: { label: 'Not paid yet', tone: 'neutral', says: 'The buyer has not paid. Nothing is held.' },
  FUNDED: { label: 'Payment held', tone: 'hold', says: 'The buyer has paid. Azaman holds the money until the order is handed over and confirmed.' },
  IN_PROGRESS: { label: 'Payment held, both sides ready', tone: 'hold', says: 'The buyer has paid and both sides have said they are ready. Azaman still holds the money.' },
  PENDING_SETTLEMENT: { label: 'Waiting for the other side', tone: 'hold', says: 'One side has confirmed. The payment is paid out when the other does.' },
  SETTLED: { label: 'Paid out to the store', tone: 'go', says: 'Both sides confirmed, and the payment was released to the store.' },
  DISPUTED: { label: 'In dispute', tone: 'stop', says: 'A dispute is open. The payment stays held until it is ruled on.' },
  ADMIN_REVIEW: { label: 'With Azaman to rule', tone: 'stop', says: 'The dispute was passed to Azaman, who decide whether the buyer is refunded or the store is paid.' },
  RELEASED: { label: 'Paid out after a ruling', tone: 'go', says: 'Azaman ruled for the store, and the payment was released to it.' },
  REFUNDED: { label: 'Refunded to the buyer', tone: 'neutral', says: 'Azaman ruled for the buyer, and the payment went back to them.' },
  EXPIRED: { label: 'Expired', tone: 'neutral', says: 'The buyer did not pay in time, or nothing happened for 30 days, so the escrow was closed.' },
};
export const escrowOf = (status) => ESCROW[status] || { label: words(status) || 'Unknown', tone: 'neutral', says: 'This page does not know that escrow status.' };

/** The escrow statuses a payment can still be disputed from (services/escrowService.js raiseDispute). */
const DISPUTABLE = ['FUNDED', 'IN_PROGRESS', 'PENDING_SETTLEMENT'];
/** The escrow statuses a store may hand an order over from (businessOrderService.markDelivered). */
const HANDOVER = ['FUNDED', 'IN_PROGRESS', 'PENDING_SETTLEMENT'];

/** A refund is a dispute on the escrow: only an order whose payment is held can have one raised. */
export const canRefund = (order) => Boolean(order?.escrow) && DISPUTABLE.includes(order.escrow.status);
/** A cash sale rung up at the till that can still be taken back. The till's references start with POS-. */
export const canUndoSale = (order) => String(order?.orderRef || '').startsWith('POS-') && order.status === 'COMPLETED' && order.currency === 'GHS';
/** Only a PAID order is handed over; an escrow-backed one only while its payment is still held. */
export const canHandOver = (order) => order?.status === 'PAID' && (!order.escrow || HANDOVER.includes(order.escrow.status));

/** How the buyer paid (BusinessOrder.paymentMethod), or null when the order does not say. */
export const PAYMENT_METHODS = { AZAMAN_BALANCE: 'Azaman balance', CASH: 'Cash', SPLIT: 'Cash and Azaman balance' };
export const paymentMethodOf = (order) => (order?.paymentMethod ? (PAYMENT_METHODS[order.paymentMethod] || words(order.paymentMethod)) : null);

/** The buyer, as the server names them: a username (and the Azaman id), never a name it does not send. */
export const buyerOf = (order) => (order?.customer?.username ? `@${order.customer.username}` : null);

// ── Rights ──────────────────────────────────────────────────────────────────

/**
 * What the signed-in person may do with orders. `ready` is false while their
 * rights are still being found out (show loading, not a refusal); `can` is true
 * when they hold the right or when their rights could not be fetched (unknown:
 * ask, and show the server's refusal honestly).
 */
export function useOrderRights() {
  const { hasPermission, status } = usePermission();
  const ready = status !== 'unresolved';
  const can = useCallback((keys) => (status === 'unavailable' ? true : hasPermission(keys)), [hasPermission, status]);
  return { ready, can };
}

// ── The list ────────────────────────────────────────────────────────────────

/** Search over what is loaded: the reference, the buyer, the product and what was ordered. */
export function matches(order, term) {
  const needle = String(term || '').trim().toLowerCase();
  if (!needle) return true;
  return [order.orderRef, order.customer?.username, order.customer?.azamanId, order.title, order.product?.name]
    .some((v) => String(v || '').toLowerCase().includes(needle));
}

/** The server's `dateFrom`/`dateTo` for two calendar days (YYYY-MM-DD): the start of the first and the end of the last, local time. */
export function dayBounds(from, to) {
  const at = (day, end) => {
    const [y, m, d] = String(day).split('-').map(Number);
    if (!y || !m || !d) return null;
    const date = end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
  const out = {};
  if (from && at(from, false)) out.dateFrom = at(from, false);
  if (to && at(to, true)) out.dateTo = at(to, true);
  return out;
}

/**
 * The orders a bulk change would really move. The server moves an order only from the
 * right status and never an escrow-backed one (POST /business-os/orders/bulk-status:
 * BULK_ALLOWED_FROM, and `escrowId: null`); the rest are skipped.
 */
const BULK_FROM = { DELIVERED: ['PAID'], CANCELLED: ['AWAITING_PAYMENT', 'PAID', 'DELIVERED'] };
export const canMoveInBulk = (order, to) => !order.escrowId && !order.escrow && (BULK_FROM[to] || []).includes(order.status);

// ── The figures ─────────────────────────────────────────────────────────────

/** The answer's `stats`, or null when it is not in the shape the server sends (so the tiles say they failed, not 0). */
export function readStats(answer) {
  const s = answer && answer.stats;
  if (!s || typeof s !== 'object' || toNumber(s.totalOrders) === null) return null;
  return s;
}

const noun = (n) => `${n} completed order${n === 1 ? '' : 's'}`;

/**
 * Revenue from completed orders, as one cedi figure (`stats.revenue`: exact
 * strings per currency, with how many orders each is from). Cedi orders are
 * real cedis; orders the server still keeps in dollars are converted at
 * `rate` and make the figure "≈" (src/lib/cedi.js). With no rate for a part
 * that needs one, the figure is a dash and `unavailable` is set. `null` when
 * the answer has no per-currency revenue at all.
 */
export function revenueTiles(stats, rate = null) {
  const revenue = stats && stats.revenue;
  const counts = revenue && revenue.counts;
  if (!revenue || !counts) return null;
  const ghsCount = toNumber(counts.GHS) > 0 ? toNumber(counts.GHS) : 0;
  const usdcCount = toNumber(counts.USDC) > 0 ? toNumber(counts.USDC) : 0;
  const total = ghsCount + usdcCount;
  if (total === 0) return [{ key: 'revenue', label: 'Revenue', value: '—', hint: 'No completed orders yet.' }];
  const figure = cediFigure({ ghs: ghsCount ? revenue.GHS : null, usdc: usdcCount ? revenue.USDC : null }, rate);
  const mean = figure.amount === null ? figure : { ...figure, amount: figure.amount / total };
  return [{
    key: 'revenue',
    label: 'Revenue',
    value: showCedi(figure),
    hint: `${noun(total)}, average ${showCedi(mean)}${figure.unavailable ? ` · ${RATE_UNAVAILABLE}` : ''}`,
    approx: figure.approx,
    unavailable: figure.unavailable,
  }];
}

// ── One order ───────────────────────────────────────────────────────────────

/** The buyer has this long, from the later of the hand-over and the payment, to confirm or report a problem (services/businessOrderService.js). */
export const RELEASE_AFTER_HANDOVER_HOURS = 72;

/** When the store is paid if the buyer says nothing, for an escrow-backed order handed over and still held; otherwise null. */
export function paidOutAt(order) {
  if (!order || order.status !== 'DELIVERED' || !order.escrow || !HANDOVER.includes(order.escrow.status)) return null;
  const handed = Date.parse(order.deliveredAt);
  if (!Number.isFinite(handed)) return null;
  const funded = Date.parse(order.escrow.fundedAt);
  return new Date(Math.max(handed, Number.isFinite(funded) ? funded : 0) + RELEASE_AFTER_HANDOVER_HOURS * 3_600_000).toISOString();
}

/**
 * What happened to an order, with only the times the server holds. A step that
 * happened but has no time (a cash order has no "paid at"; a dispute and a refund
 * have none) says so; one that has not happened yet is marked as waiting.
 * @returns {Array<{ key: string, label: string, at: string|null, reached: boolean, current: boolean }>}
 */
export function timelineOf(order) {
  if (!order) return [];
  const e = order.escrow || null;
  const status = order.status;
  const ended = ['DISPUTED', 'REFUNDED', 'CANCELLED'].includes(status);
  const steps = [
    { key: 'placed', label: 'Placed', at: order.createdAt || null, reached: true },
    { key: 'paid', label: 'Paid', at: (e && e.fundedAt) || null, reached: ['PAID', 'DELIVERED', 'COMPLETED'].includes(status) || Boolean(e && e.fundedAt) },
    { key: 'delivered', label: 'Handed over', at: order.deliveredAt || null, reached: ['DELIVERED', 'COMPLETED'].includes(status) || Boolean(order.deliveredAt) },
    { key: 'completed', label: 'Completed', at: order.completedAt || null, reached: status === 'COMPLETED' || Boolean(order.completedAt) },
  ];
  if (e && e.settledAt) steps.push({ key: 'released', label: 'Payment paid out to the store', at: e.settledAt, reached: true });
  const shown = steps.filter((s) => !(ended && s.key === 'completed' && !s.reached));
  if (status === 'DISPUTED') shown.push({ key: 'disputed', label: 'Disputed', at: null, reached: true });
  if (status === 'REFUNDED') shown.push({ key: 'refunded', label: 'Refunded', at: null, reached: true });
  if (status === 'CANCELLED') shown.push({ key: 'cancelled', label: 'Cancelled', at: order.cancelledAt || null, reached: true });
  const last = shown.reduce((at, s, i) => (s.reached ? i : at), 0);
  return shown.map((s, i) => ({ ...s, current: i === last }));
}

// ── Keeping an open order current ───────────────────────────────────────────

/** How often an open order is asked for again while it can still change. */
export const ORDER_REFRESH_MS = 30_000;

/** The statuses an order never leaves (services/businessOrderService.js): nothing more can happen to it. */
export const FINAL_ORDER_STATUSES = ['COMPLETED', 'REFUNDED', 'CANCELLED'];

/** True only for an order the server says is final. An unknown status is not final. */
export const isFinalOrder = (order) => Boolean(order) && FINAL_ORDER_STATUSES.includes(order.status);

/**
 * The refresh interval for the order on screen: every ORDER_REFRESH_MS while it
 * can still change (or while there is none yet), never once it is final.
 */
export const orderRefreshInterval = (order) => (isFinalOrder(order) ? false : ORDER_REFRESH_MS);

/**
 * How current the order on screen is, from its query:
 *   - 'stale': the last ask failed; what is shown is the last answer, from `at`;
 *   - 'final': the order is final and is no longer asked for;
 *   - 'live': it is asked for again every ORDER_REFRESH_MS (paused while the tab is hidden).
 * `at` is when the shown answer arrived, or null when that is not known.
 * @param {{ data?: unknown, dataUpdatedAt?: number, isError?: boolean }} query
 * @returns {{ state: 'stale' | 'final' | 'live', at: string | null }}
 */
export function freshnessOf(query) {
  const at = query && query.dataUpdatedAt > 0 ? new Date(query.dataUpdatedAt).toISOString() : null;
  if (query && query.isError) return { state: 'stale', at };
  if (isFinalOrder(query && query.data)) return { state: 'final', at };
  return { state: 'live', at };
}
