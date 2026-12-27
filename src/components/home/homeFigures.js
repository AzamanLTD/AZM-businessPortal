/**
 * The home page's counts, read from the server's own answers (backend main).
 *
 * Each reader takes one answer as the route really sends it and returns null
 * when the answer is not in that shape, so the page says the figure failed
 * instead of drawing 0. A real 0 from the server stays 0.
 *
 *   GET /api/business/reservations/stats   bare { total, pending, confirmed, cancelled, checkedIn, completed, noShow }
 *   GET /api/business/checkin/stats        bare { today, week, month }
 *   GET /api/business/reviews/stats        bare { total, average, distribution }
 *     (routes/businessRoutes.js:58-70, 169-280: the owner, staff holding one
 *     of the rights below, or an admin scoped to the business; anyone else 403)
 *   GET /api/business-os/invoices/stats    { success, stats: { draft, sent, paid, voided, totalRevenueUsdc: string, totalRevenueGhs?: string } }
 *     (routes/businessOSRoutes.js:2684, requirePermission('invoices.view'))
 *   GET /api/business-os/dashboard/employee-stats  { success, stats: { totalEmployees, activeShifts, pendingTimeOff, monthlyPayroll } }
 *     (routes/businessOSRoutes.js:3057, requirePermission('analytics.view'))
 *   GET /api/business/orders/stats         { success, stats: { …, revenueByDay: [{ date, label, revenue, byCurrency: { GHS, USDC } }] } }
 *     (services/businessOrderService.js:68-164, 499-557)
 */
import { toNumber } from '@/lib/commerceMoney';
import { RATE_UNAVAILABLE, cediFigure, showCedi } from '@/lib/cedi';
import { isRefusal, rightsText } from '@/lib/refusal';

/** The rights the reservation and check-in counts are answered for (businessRoutes.js RESERVATION_READ). */
export const RESERVATION_COUNTS = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
/** The rights the review counts are answered for (businessRoutes.js REVIEW_READ). */
export const REVIEW_COUNTS = ['marketing.view', 'reviews.view', 'reviews.respond'];

/** A count the server sent: a whole number of 0 or more, else null. */
const count = (value) => {
  const n = toNumber(value);
  return n !== null && Number.isInteger(n) && n >= 0 ? n : null;
};
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const allKnown = (out) => Object.values(out).every((v) => v !== null);

/** { total, pending, confirmed, noShows }, or null. */
export function reservationFigures(answer) {
  if (!isObject(answer)) return null;
  const out = {
    total: count(answer.total),
    pending: count(answer.pending),
    confirmed: count(answer.confirmed),
    noShows: count(answer.noShow),
  };
  return allKnown(out) ? out : null;
}

/** Guests checked in today, in the last 7 days and the last 30, or null. */
export function checkInFigures(answer) {
  if (!isObject(answer)) return null;
  const out = { today: count(answer.today), week: count(answer.week), month: count(answer.month) };
  return allKnown(out) ? out : null;
}

/** { total, average }, or null. `average` is out of five, and 0 when there are no reviews. */
export function reviewFigures(answer) {
  if (!isObject(answer)) return null;
  const total = count(answer.total);
  const average = toNumber(answer.average);
  if (total === null || average === null || average < 0 || average > 5) return null;
  return { total, average };
}

/**
 * Invoices by state: `sent` is sent and not yet paid. `paidUsdc` is the server's
 * sum of billTotalUsdc over paid invoices, a string it builds itself: a cedi
 * invoice keeps its money in the *Ghs columns and adds 0 to it. `paidGhs` is
 * the paid cedi invoices' own total (billTotalGhs), from a server that sends
 * it, else null. The page shows the two as one cedi figure (src/lib/cedi.js).
 * `paidUsdc` is null when it is missing (the counts can still be read).
 */
export function invoiceFigures(answer) {
  const s = isObject(answer) ? answer.stats : null;
  if (!isObject(s)) return null;
  const counts = { draft: count(s.draft), sent: count(s.sent), paid: count(s.paid), voided: count(s.voided) };
  if (!allKnown(counts)) return null;
  return { ...counts, paidUsdc: toNumber(s.totalRevenueUsdc), paidGhs: toNumber(s.totalRevenueGhs) };
}

/**
 * The team figures (GET /api/business-os/dashboard/employee-stats,
 * routes/businessOSRoutes.js), as the server counts them since it stopped
 * asking for columns the schema lacks:
 *   totalEmployees  ACTIVE employees
 *   activeShifts    shifts someone is clocked into now (CLOCKED_IN or LATE):
 *                   who is on duty, not shifts nobody has clocked into
 *   pendingTimeOff  time-off requests waiting for an answer
 *   monthlyPayroll  this month's PROCESSED payroll, net, a USDC string (shown converted to cedis)
 *   wagesPaid       the same in cedis, exact where pay is agreed in cedis (absent from an older server)
 * A figure missing from the answer makes the whole answer unreadable: a
 * failure, never a zero.
 */
export function teamFigures(answer) {
  const s = isObject(answer) ? answer.stats : null;
  if (!isObject(s)) return null;
  const out = {
    employees: count(s.totalEmployees),
    onDuty: count(s.activeShifts),
    timeOffWaiting: count(s.pendingTimeOff),
    paidThisMonth: toNumber(s.monthlyPayroll),
  };
  return allKnown(out) ? { ...out, ...(isObject(s.wagesPaid) ? { wagesPaid: s.wagesPaid } : {}) } : null;
}

/**
 * Completed orders' revenue by day, one series per currency, never added
 * together. A day with no activity in a currency is the server's null, which
 * is a real nothing (no completed orders placed that day), drawn as 0.
 * Returns { days: [{ date, label, GHS, USDC }], currencies: ['GHS'|'USDC'], totals }
 * or null when `revenueByDay` is missing or not per currency.
 */
export function revenueByDay(stats) {
  const rows = stats && stats.revenueByDay;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const totals = { GHS: 0, USDC: 0 };
  const seen = { GHS: false, USDC: false };
  const days = [];
  for (const row of rows) {
    if (!isObject(row) || !isObject(row.byCurrency) || typeof row.date !== 'string') return null;
    const day = { date: row.date, label: row.label || row.date };
    for (const currency of ['GHS', 'USDC']) {
      const raw = row.byCurrency[currency];
      if (raw === null || raw === undefined) { day[currency] = 0; continue; }
      const n = toNumber(raw);
      if (n === null) return null;
      day[currency] = n;
      totals[currency] += n;
      seen[currency] = true;
    }
    days.push(day);
  }
  return { days, currencies: ['GHS', 'USDC'].filter((c) => seen[c]), totals };
}

/** The orders of a GET /api/business/orders answer, or null. */
export const ordersOf = (answer) => (isObject(answer) && Array.isArray(answer.orders) ? answer.orders : null);

const FUNDED = ['PAID', 'DELIVERED', 'COMPLETED', 'DISPUTED'];
const HANDED_OVER = ['DELIVERED', 'COMPLETED'];

/**
 * How far the latest orders got, from one page of the list (the server gives
 * 50 at most). `of` is the business's whole count when the server sent it, so
 * the page can say the funnel is the latest few and not all of them.
 */
export function funnelOf(answer) {
  const orders = ordersOf(answer);
  if (!orders) return null;
  return {
    shown: orders.length,
    of: count(answer.total),
    stages: [
      { label: 'Placed', count: orders.length },
      { label: 'Paid', count: orders.filter((o) => FUNDED.includes(o.status)).length },
      { label: 'Handed over', count: orders.filter((o) => HANDED_OVER.includes(o.status)).length },
      { label: 'Completed', count: orders.filter((o) => o.status === 'COMPLETED').length },
    ],
  };
}

/**
 * Where a feed is: 'off' (not asked for this person), 'loading', 'refused'
 * (the server said 403), 'failed' (any other error, or an answer the reader
 * could not read) or 'ready' with what the reader made of it. A refused feed
 * carries the server's error, so it is said as what it is (refusalWords in
 * src/lib/refusal.js): a business not verified yet is not a missing right.
 */
export function feedOf(query, read, enabled = true) {
  if (!enabled) return { state: 'off', data: null };
  if (query.isError) return isRefusal(query.error) ? { state: 'refused', data: null, error: query.error } : { state: 'failed', data: null };
  if (query.data === undefined) return { state: query.isFetching || query.isPending ? 'loading' : 'failed', data: null };
  const data = read(query.data);
  return data === null ? { state: 'failed', data: null } : { state: 'ready', data };
}

/** A right or a list of rights, as words: "a or b or c". */
export { rightsText };

/**
 * Money in today: the completed orders' revenue for today, per currency, from
 * the last day of `revenueByDay` (services/businessOrderService.js
 * _getRevenueByDay). The server's days are UTC days, which in Ghana (GMT all
 * year) are the local day. A sale counts on the day it completed.
 *
 * Returns { GHS, USDC } (0 is a real nothing: no completed sale in that
 * currency today), or null when the series is unreadable or has no row for
 * today (an answer from yesterday's cache, or a server that stopped sending
 * the day): the page then shows no figure, never 0.
 */
export function takenToday(stats, now = new Date()) {
  const daily = revenueByDay(stats);
  if (!daily) return null;
  const key = new Date(now).toISOString().slice(0, 10);
  const today = daily.days.find((d) => d.date === key);
  return today ? { GHS: today.GHS, USDC: today.USDC } : null;
}

/**
 * "Money in today" as a cedi figure: cedi sales as they are, the rest
 * converted at the rate (≈). A day with no completed sale is a real nothing
 * and says so; a day the server did not send is no figure at all.
 */
export function todayFigure(today, rate) {
  if (!today) return { value: '—', hint: "Today's takings were not in Azaman's answer" };
  if (!(today.GHS > 0) && !(today.USDC > 0)) return { value: 'None yet', hint: 'No order completed today' };
  const f = cediFigure({ ghs: today.GHS, usdc: today.USDC }, rate);
  return {
    value: showCedi(f),
    hint: f.unavailable ? RATE_UNAVAILABLE : 'From orders completed today',
  };
}

/**
 * The days in cedis: each day's cedi sales plus its other sales at the rate.
 * Returns { days: [{ date, label, value }], total: figure } or null when a
 * day needs converting and there is no rate.
 */
export function cediByDay(daily, rate) {
  if (!daily) return null;
  let approx = false;
  let total = 0;
  const days = [];
  for (const d of daily.days) {
    const f = cediFigure({ ghs: d.GHS, usdc: d.USDC }, rate);
    if (f.unavailable) return null;
    approx = approx || f.approx;
    total += f.amount || 0;
    days.push({ date: d.date, label: d.label, value: f.amount || 0 });
  }
  return { days, total: { amount: total, approx, unavailable: false } };
}
