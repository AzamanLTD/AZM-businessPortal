// e2e/standin/orderRows.js
// =============================================================================
// The business's orders, as the server holds and sends them. Test infrastructure
// only.
//
// home.js builds these ONCE per stand-in and answers the list and the stats from
// them (`who.orders`); commerce.js answers the detail and the changes from the
// same rows, so what a page changes shows in the next list. A caller that has no
// `who.orders` (a stand-in used alone) builds its own with the same function.
//
// A row is a BusinessOrder with services/businessOrderService.js ORDER_INCLUDE:
// every column, plus customer { id, username, profilePictureUrl, azamanId },
// product { id, name, slug, imageUrls }, escrow { id, status, amountUsdc, feeUsdc,
// fundedAt, settledAt, payerSatisfied, payeeSatisfied } and ticket { id, name,
// status }, and `items`: the order's BusinessOrderItem lines { id, productId, name,
// unitPrice, quantity, notes, lineTotal } in the order's currency, oldest first
// (none for a single-product order, which keeps `product`).
// Decimal columns are JSON NUMBERS (src/config/baseServices.js:13); the
// statistics' per-currency `revenue` strings are the server's own.
// =============================================================================

import { PEOPLE, pick } from './kit.js';

const H = 3_600_000;
const r8 = (n) => Math.round(n * 1e8) / 1e8;
const r2 = (n) => Math.round(n * 100) / 100;

// The same people commerce.js uses (ids 301..316), so a customer is one person everywhere.
export const orderCustomers = PEOPLE.map((full, i) => {
  const [first, ...rest] = full.split(' ');
  const handle = `${first}.${rest.join('.')}`.toLowerCase();
  const id = 301 + i;
  return { id, username: handle, azamanId: `AZM-${first.toUpperCase()}-${id}`, profilePictureUrl: null };
});
orderCustomers[15].username = 'kobby.tetteh.the.third.of.east.legon.market.road';

// The active menu items of counter.js and commerce.js (p1..p10).
const MENU_NAMES = [
  ['p1', 'Jollof rice with grilled chicken'], ['p2', 'Waakye special'], ['p3', 'Banku and tilapia'], ['p4', 'Kelewele'],
  ['p5', 'Red red with plantain'], ['p6', 'Goat light soup'], ['p7', 'Sobolo'], ['p8', 'Fresh pineapple juice'],
  ['p9', 'Bottled water'], ['p10', 'Bofrot (3 pieces)'],
];

const HOME_STATUS = ['COMPLETED', 'COMPLETED', 'PAID', 'DELIVERED', 'AWAITING_PAYMENT'];
const EXTRA_STATUS = ['DISPUTED', 'REFUNDED', 'CANCELLED', 'CANCELLED', 'COMPLETED', 'PAID'];
const ESCROW_OF = { AWAITING_PAYMENT: 'DRAFT', PAID: 'FUNDED', DELIVERED: 'FUNDED', COMPLETED: 'SETTLED', DISPUTED: 'DISPUTED', REFUNDED: 'REFUNDED' };

export const ORDER_STATUSES = ['AWAITING_PAYMENT', 'PAID', 'DELIVERED', 'COMPLETED', 'DISPUTED', 'REFUNDED', 'CANCELLED'];

/**
 * 30 orders: o0..o23 (statuses, amounts and ids as home.js has always had them), and
 * o24..o29 for the states its list never showed. o28 and o29 are native cedi orders
 * (`currency: 'GHS'`, `amountGhs`, no USDC amount, paid in cash, no escrow).
 * @param {{ empty?: boolean, bizId?: string, bizName?: string, now?: number }} [options]
 */
export function buildOrderRows({ empty = false, bizId = 'biz-1', bizName = 'Chef Abby Kitchen', now = Date.now() } = {}) {
  if (empty) return [];
  const ts = (ms) => new Date(ms).toISOString();
  const slug = (name) => `${bizName}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  const menu = MENU_NAMES.map(([id, name]) => ({ id, name, slug: slug(name), imageUrls: [] }));
  return Array.from({ length: 30 }, (_, i) => {
    const status = i < 24 ? HOME_STATUS[i % 5] : EXTRA_STATUS[i - 24];
    const ghs = i === 28 || i === 29;
    const cash = ghs || i % 7 === 2; // hand-written / counter orders: no escrow
    const escrowState = cash || status === 'CANCELLED' ? null : ESCROW_OF[status];
    const amount = i < 24 ? 18 + ((i * 7) % 60) : [64, 31, 22, 40, 0, 0][i - 24];
    const cedis = i === 28 ? 120 : 95.5;
    const created = new Date(now); created.setDate(created.getDate() - (i < 24 ? i % 14 : 15 + (i - 24)));
    // A few minutes apart, so the newest-first order is never a tie.
    const createdMs = created.getTime() - ((i * 13) % 40) * 60_000;
    const item = pick(menu, i);
    const customer = orderCustomers[(i * 5) % orderCustomers.length];
    const delivered = ['DELIVERED', 'COMPLETED'].includes(status) || (status === 'REFUNDED' && i % 2 === 0);
    const day = new Date(createdMs).toISOString().slice(2, 10).replace(/-/g, '');
    return {
      id: `o${i}`, businessProfileId: bizId, customerId: customer.id, productId: item.id,
      escrowId: escrowState ? `esc-o${i}` : null, ticketId: null, status,
      orderRef: `ORD-${day}-${(0xa1b0 + i * 0x9d3).toString(16).toUpperCase().slice(-4)}`,
      title: item.name, description: null,
      amountUsdc: ghs ? null : amount, currency: ghs ? 'GHS' : (i % 2 ? null : 'USDC'), amountGhs: ghs ? cedis : null,
      customerNotes: i % 4 === 1 ? 'Please pack the pepper separately.' : null,
      deliveryNotes: delivered ? 'Handed to rider Kwesi at the Osu branch counter.' : null,
      deliveredAt: delivered ? ts(createdMs + 4 * H) : null,
      completedAt: status === 'COMPLETED' ? ts(createdMs + 30 * H) : null,
      cancelledAt: status === 'CANCELLED' ? ts(createdMs + 2 * H) : null,
      createdAt: ts(createdMs), paymentMethod: cash ? 'CASH' : 'AZAMAN_BALANCE',
      idempotencyKey: null, idempotencyRequestHash: null,
      cashReceived: cash ? (ghs ? Math.ceil(cedis / 10) * 10 : amount) : null,
      cashChange: cash ? (ghs ? r2(Math.ceil(cedis / 10) * 10 - cedis) : 0) : null,
      inventoryDeductedAt: null, updatedAt: ts(createdMs + (delivered ? 4 : 1) * H),
      customer: { id: customer.id, username: customer.username, profilePictureUrl: customer.profilePictureUrl, azamanId: customer.azamanId },
      product: { id: item.id, name: item.name, slug: item.slug, imageUrls: item.imageUrls },
      escrow: escrowState ? {
        id: `esc-o${i}`, status: escrowState, amountUsdc: amount, feeUsdc: r8(amount * 0.005),
        fundedAt: escrowState === 'DRAFT' ? null : ts(createdMs + 10 * 60_000),
        settledAt: escrowState === 'SETTLED' ? ts(createdMs + 30 * H) : null,
        payerSatisfied: escrowState === 'SETTLED', payeeSatisfied: escrowState === 'SETTLED' || status === 'DELIVERED',
      } : null,
      ticket: null,
      items: LINES[`o${i}`] || [],
    };
  });
}

// The lines of the orders made from a cart (the rest are single-product orders).
// o3 is in USDC (39.00 in all), o28 in cedis (120.00 in all).
const line = (orderId, n, productId, name, unitPrice, quantity, notes = null) => ({
  id: `${orderId}-l${n}`, productId, name, unitPrice, quantity, notes, lineTotal: r8(unitPrice * quantity),
});
const LINES = {
  o3: [
    line('o3', 1, 'p1', 'Jollof rice with grilled chicken', 6.5, 2, 'One without pepper'),
    line('o3', 2, 'p3', 'Banku and tilapia', 8, 2),
    line('o3', 3, 'p4', 'Kelewele', 2, 5),
  ],
  o28: [
    line('o28', 1, 'p1', 'Jollof rice with grilled chicken', 95, 1),
    line('o28', 2, 'p4', 'Kelewele', 25, 1),
  ],
};

// ── GET /api/business/orders ─────────────────────────────────────────────────
// services/businessOrderService.js listOrdersForBusiness: newest first (createdAt, then id,
// both descending); `limit` defaults to 20 and is clamped to 1..50; `status`, `customerId`,
// `productId`, `dateFrom`, `dateTo` narrow it; `cursor` is the id of the last row of the page
// before, and must be a row of the same narrowed set. { orders, hasMore, nextCursor, total }:
// `total` counts the whole narrowed set. Anything refused is 400 { success: false, message }.

const refusal = (message) => ({ status: 400, body: { success: false, message } });
const prismaStatusFault = (call) => `\nInvalid \`${call}\` invocation:\n\n\nInvalid value for argument \`status\`. Expected BusinessOrderStatus.`;
const newestFirst = (a, c) => (a.createdAt < c.createdAt ? 1 : a.createdAt > c.createdAt ? -1 : (a.id < c.id ? 1 : a.id > c.id ? -1 : 0));
const asDate = (value, name) => {
  if (value == null || value === '') return { date: null };
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? { error: `${name} must be a valid date.` } : { date };
};

/** @param {Array<object>} rows @param {URLSearchParams} p */
export function listOrders(rows, p) {
  const take = Math.min(Math.max(parseInt(p.get('limit'), 10) || 20, 1), 50);
  const from = asDate(p.get('dateFrom'), 'dateFrom');
  const to = asDate(p.get('dateTo'), 'dateTo');
  if (from.error) return refusal(from.error);
  if (to.error) return refusal(to.error);
  if (from.date && to.date && from.date > to.date) return refusal('dateFrom must be earlier than or equal to dateTo.');
  const status = p.get('status');
  if (status && !ORDER_STATUSES.includes(status)) return refusal(prismaStatusFault('prisma.businessOrder.count()'));
  const customerId = p.get('customerId') ? parseInt(p.get('customerId'), 10) : null;
  const productId = p.get('productId') || null;
  const scope = rows.filter((o) => (!status || o.status === status)
    && (customerId == null || o.customerId === customerId)
    && (!productId || o.productId === productId)
    && (!from.date || new Date(o.createdAt) >= from.date)
    && (!to.date || new Date(o.createdAt) <= to.date)).sort(newestFirst);
  let start = 0;
  if (p.get('cursor')) {
    const at = scope.findIndex((o) => o.id === p.get('cursor'));
    if (at < 0) return refusal('cursor must reference an existing order in the requested scope.');
    start = at + 1;
  }
  const page = scope.slice(start, start + take + 1);
  const hasMore = page.length > take;
  const orders = hasMore ? page.slice(0, take) : page;
  return { status: 200, body: { success: true, orders, hasMore, nextCursor: hasMore ? orders[orders.length - 1].id : null, total: scope.length } };
}

// ── GET /api/business/orders/stats ───────────────────────────────────────────
// services/businessOrderService.js getBusinessStats, with src/lib/businessRevenueAggregate.js:
//   totalOrders        every order
//   completedOrders    COMPLETED
//   pendingOrders      AWAITING_PAYMENT + PAID + DELIVERED
//   disputedOrders     DISPUTED
//   cancelledOrders    REFUNDED + CANCELLED (together)
//   totalRevenue       USDC ONLY (a cedi order carries no USDC amount), a number
//   revenue            COMPLETED orders per currency, never merged: { GHS: '0.00', USDC: '0.00000000', counts }
//                      (a null currency is a legacy USDC order)
//   headline           cedis when any cedi order is completed, else USDC, else null
//   avgOrderValueByCurrency  exact mean per currency, or null
//   avgOrderValue      totalRevenue / completedOrders, which mixes USDC revenue with the count of ALL completed orders
//   recentOrders       the 5 newest, in full
//   revenueByDay       30 UTC days to today: { date, label, revenue (USDC scalar), byCurrency: { GHS, USDC } (null when no activity) }
//   invoiceStats       { sent, paid, paidRevenue }

/** @param {Array<object>} rows */
export function orderStats(rows, { empty = false, now = Date.now() } = {}) {
  const count = (...statuses) => rows.filter((o) => statuses.includes(o.status)).length;
  const completed = rows.filter((o) => o.status === 'COMPLETED');
  const cedi = (o) => o.currency === 'GHS';
  const sums = { GHS: 0, USDC: 0, counts: { GHS: 0, USDC: 0 } };
  completed.forEach((o) => {
    if (cedi(o)) { sums.GHS += Number(o.amountGhs); sums.counts.GHS += 1; } else { sums.USDC += Number(o.amountUsdc); sums.counts.USDC += 1; }
  });
  const revenue = { GHS: sums.GHS.toFixed(2), USDC: sums.USDC.toFixed(8), counts: sums.counts };
  const headline = sums.counts.GHS > 0 ? { currency: 'GHS', amount: revenue.GHS } : (sums.counts.USDC > 0 ? { currency: 'USDC', amount: revenue.USDC } : null);
  const totalRevenue = Number(sums.USDC.toFixed(8));
  const mean = (currency, places) => (sums.counts[currency] > 0 ? (sums[currency] / sums.counts[currency]).toFixed(places) : null);

  const to = new Date(now);
  const first = new Date(to); first.setUTCHours(0, 0, 0, 0); first.setUTCDate(first.getUTCDate() - 29);
  const revenueByDay = [];
  for (const cursor = new Date(first); cursor <= to; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const key = cursor.toISOString().slice(0, 10);
    const that = completed.filter((o) => new Date(o.createdAt) >= first && o.createdAt.slice(0, 10) === key);
    const ghs = that.filter(cedi); const usdc = that.filter((o) => !cedi(o));
    const usdcSum = usdc.reduce((s, o) => s + Number(o.amountUsdc), 0);
    revenueByDay.push({
      date: key,
      label: new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(cursor),
      revenue: usdcSum,
      byCurrency: {
        GHS: ghs.length ? ghs.reduce((s, o) => s + Number(o.amountGhs), 0).toFixed(2) : null,
        USDC: usdc.length ? usdcSum.toFixed(8) : null,
      },
    });
  }
  return {
    totalOrders: rows.length,
    completedOrders: completed.length,
    pendingOrders: count('AWAITING_PAYMENT', 'PAID', 'DELIVERED'),
    disputedOrders: count('DISPUTED'),
    cancelledOrders: count('REFUNDED', 'CANCELLED'),
    totalRevenue,
    revenue,
    headline,
    revenueBasis: 'PER_CURRENCY',
    avgOrderValueByCurrency: { GHS: mean('GHS', 2), USDC: mean('USDC', 8) },
    avgOrderValue: completed.length > 0 ? totalRevenue / completed.length : 0,
    recentOrders: rows.slice().sort(newestFirst).slice(0, 5),
    revenueByDay,
    revenueByDayBasis: 'PER_CURRENCY',
    invoiceStats: empty ? { sent: 0, paid: 0, paidRevenue: 0 } : { sent: 2, paid: 11, paidRevenue: 1840 },
  };
}
