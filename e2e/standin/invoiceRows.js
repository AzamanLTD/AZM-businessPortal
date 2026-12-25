// e2e/standin/invoiceRows.js
// =============================================================================
// The business's invoices and the customers they are for, as the server holds
// them. Test infrastructure only.
//
// home.js builds these ONCE per stand-in (`who.invoiceBook`) and answers the
// invoice figures from them (GET /api/business-os/invoices/stats); commerce.js
// answers the list, the detail and every change from the same rows, so an
// invoice sent, paid or voided on the Invoices page moves the figures on the
// home page. A stand-in used alone builds its own with the same function.
//
// An invoice here is { row, lineItems, taxLines, review, customer }: `row` is
// the BusinessInvoice row (Decimal columns are JSON NUMBERS; a cedi invoice,
// `currency: 'GHS'`, keeps its money in the *Ghs columns and 0 in the USDC ones).
// =============================================================================

import { inDays, PEOPLE, uid } from './kit.js';

const H = 3_600_000;
const r8 = (n) => Math.round(n * 1e8) / 1e8;
const r2 = (n) => Math.round(n * 100) / 100;
const ts = (ms) => new Date(ms).toISOString();

/** The business's customers (ids 301..316), one person everywhere. */
export function buildCustomers() {
  const customers = PEOPLE.map((full, i) => {
    const [first, ...rest] = full.split(' ');
    const handle = `${first}.${rest.join('.')}`.toLowerCase();
    const id = 301 + i;
    return {
      id, username: handle, displayName: full, azamanId: `AZM-${first.toUpperCase()}-${id}`,
      profilePictureUrl: null, phoneNumber: `+23324${5550100 + i}`, email: `${handle}@example.com`,
    };
  });
  customers[14].displayName = null; // a review shows the username when there is no display name
  customers[15].username = 'kobby.tetteh.the.third.of.east.legon.market.road';
  return customers;
}

// [status, customer, age (days), lines [description, qty, unit], taxes [name, type, value], extras]
export const INV_SPECS = [
  ['PAID', 0, 40, [['Staff lunch, 20 plates', 20, 5.5]], [['VAT', 'PERCENTAGE', 15], ['Service charge', 'PERCENTAGE', 5]], { tip: 5, loc: true, note: 'Delivered to the office on Ring Road.', review: { rating: 5, comment: 'Everything arrived hot and on time.' } }],
  ['PAID', 1, 33, [['Jollof rice with grilled chicken', 4, 6.5], ['Sobolo', 4, 1.5]], [['VAT', 'PERCENTAGE', 15]], { loc: true, table: 't4', tip: 2 }],
  ['PAID', 2, 29, [['Banku and tilapia', 2, 8]], [], { loc: true, customerNote: 'Thank you, lovely meal.' }],
  ['PAID', 3, 21, [['Cake platter (serves 12)', 1, 85], ['Delivery', 1, 6]], [['VAT', 'PERCENTAGE', 15]], { recurring: ['MONTHLY', 9] }],
  ['PAID', 4, 17, [['Waakye special', 3, 5]], [], { loc: true, table: 't6' }],
  ['PAID', 5, 12, [['Corporate breakfast tray', 2, 32.5]], [['VAT', 'PERCENTAGE', 15], ['Packaging', 'FLAT', 2.5]], { covered: true }],
  ['PAID', 14, 9, [['Dine-in tab, Table 6 (cash at counter)', 1, 95]], [], { ghs: true, loc: true, table: 't6' }],
  ['SENT', 6, 6, [['Weekly office lunch subscription', 5, 18]], [['VAT', 'PERCENTAGE', 15]], { recurring: ['WEEKLY', 3] }],
  ['SENT', 7, 4, [['Event catering deposit', 1, 150]], [], { note: 'Deposit for the 22nd. Balance due on the day.' }],
  ['SENT', 15, 2, [['Long-named customer lunch order', 2, 11.25], ['Fresh pineapple juice', 2, 2]], [['VAT', 'PERCENTAGE', 15]], {}],
  ['DRAFT', 8, 1, [['Kelewele (party size)', 6, 2], ['Sobolo', 6, 1.5]], [], { note: 'Waiting for the headcount.' }],
  ['DRAFT', 9, 1, [['Chef at home, 3 hours', 3, 40]], [['VAT', 'PERCENTAGE', 15]], {}],
  ['DRAFT', 10, 0, [['Tasting menu (4 courses)', 4, 22]], [], { loc: true }],
  ['VOIDED', 11, 26, [['Wedding tasting', 1, 60]], [], { sent: true }],
  ['VOIDED', 12, 14, [['Duplicate bill: Table 4', 1, 31]], [['VAT', 'PERCENTAGE', 15]], { loc: true, table: 't4' }],
  ['PAID', 13, 3, [['Goat light soup', 2, 7], ['Bofrot (3 pieces)', 2, 1.2]], [['VAT', 'PERCENTAGE', 15]], { loc: true, tip: 1 }],
];

/**
 * The invoices of one business, and the maker commerce.js adds new ones with.
 * @param {{ empty?: boolean, bizId?: string, locationId?: string, customers?: object[], now?: number }} [options]
 */
export function invoiceBook({ empty = false, bizId = 'biz-1', locationId = 'loc-1', customers = buildCustomers(), now = Date.now() } = {}) {
  const invoiceRef = (d, i) => `INV-${new Date(d).toISOString().slice(2, 10).replace(/-/g, '')}-${(0x3c20 + i * 0x17b1).toString(16).toUpperCase().slice(-4)}`;
  /** The invoice with its lines and taxes worked out the way utils/exactInvoiceMath.js does (8 places, half up). */
  const buildInvoice = (spec, i) => {
    const [status, ci, age, lines, taxes, x] = spec;
    const customer = customers[ci];
    const createdMs = now - age * 24 * H;
    const id = uid(2, i);
    const lineItems = lines.map(([description, quantity, unit], k) => ({
      id: uid(3, i * 10 + k), invoiceId: id, description, quantity,
      unitPriceGhs: x.ghs ? unit : null, lineTotalGhs: x.ghs ? r2(unit * quantity) : null,
      unitPrice: unit, lineTotal: r8(unit * quantity),
    }));
    const subtotal = r8(lineItems.reduce((s, l) => s + l.lineTotal, 0));
    const taxLines = taxes.map(([name, type, value], k) => {
      const amount = r8(type === 'PERCENTAGE' ? subtotal * value / 100 : value);
      return { id: uid(4, i * 10 + k), invoiceId: id, name, type, value, computedAmountGhs: x.ghs ? r2(amount) : null, computedAmount: amount };
    });
    const taxTotal = r8(taxLines.reduce((s, t) => s + t.computedAmount, 0));
    const bill = r8(subtotal + taxTotal);
    const paid = status === 'PAID';
    const sent = status !== 'DRAFT' && (status !== 'VOIDED' || x.sent);
    const tip = paid && x.tip ? x.tip : 0;
    const fee = paid && !x.ghs ? r8(bill * 0.01) : 0;
    const row = {
      id, businessProfileId: bizId, locationId: x.loc ? locationId : null, tableId: x.table || null, customerId: customer.id,
      invoiceRef: invoiceRef(createdMs, i), status, currency: x.ghs ? 'GHS' : null,
      subtotalGhs: x.ghs ? r2(subtotal) : null, taxTotalGhs: x.ghs ? r2(taxTotal) : null, tipGhs: x.ghs && paid ? 0 : null,
      billTotalGhs: x.ghs ? r2(bill) : null, customerPaidGhs: x.ghs && paid ? r2(bill) : null,
      subtotalUsdc: x.ghs ? 0 : subtotal, taxTotalUsdc: x.ghs ? 0 : taxTotal, tipUsdc: tip, billTotalUsdc: x.ghs ? 0 : bill,
      feeUsdc: fee, customerCoveredFee: !!(paid && x.covered), customerPaidUsdc: paid && !x.ghs ? r8(bill + tip + (x.covered ? fee : 0)) : null,
      customerNote: x.customerNote || null, businessNote: x.note || null,
      sentAt: sent ? ts(createdMs + 20 * 60_000) : null, paidAt: paid ? ts(createdMs + 3 * H) : null,
      voidedAt: status === 'VOIDED' ? ts(createdMs + 26 * H) : null,
      payTxHash: paid && !x.ghs ? `0x${(0xabc000 + i * 977).toString(16)}${'0'.repeat(58)}`.slice(0, 66) : null,
      paymentMethod: paid ? (x.ghs ? 'CASH' : 'AZAMAN_BALANCE') : null, idempotencyKey: null,
      isRecurring: !!x.recurring, recurringInterval: x.recurring ? x.recurring[0] : null,
      recurringNextDate: x.recurring ? inDays(x.recurring[1]) : null, recurringParentId: null,
      createdAt: ts(createdMs), updatedAt: ts(createdMs + (paid ? 3 : 1) * H),
    };
    const review = x.review ? {
      id: uid(5, i), businessProfileId: bizId, locationId: row.locationId, reviewerId: customer.id, rating: x.review.rating,
      comment: x.review.comment, sourceType: 'INVOICE', orderId: null, invoiceId: id, createdAt: ts(createdMs + 2 * 24 * H),
      photoUrls: null, reservationId: null, transitBookingId: null, businessResponse: null, businessResponseAt: null,
    } : null;
    return { row, lineItems, taxLines, review, customer };
  };
  const invoices = empty ? [] : INV_SPECS.map(buildInvoice);
  return { customers, invoices, buildInvoice };
}

/**
 * GET /api/business-os/invoices/stats (routes/businessOSRoutes.js):
 * counts by status, the sum of billTotalUsdc over PAID invoices as the
 * Decimal's own string (no trailing zeros; '0' when there are none), and
 * totalRevenueGhs: the sum of billTotalGhs over PAID cedi invoices at 2dp
 * ('0.00' when there are none). The two are never added by the server.
 * `waiting`: the cedi invoices still to be paid, and how many are late.
 */
export function invoiceStats(invoices) {
  const rows = invoices.map((v) => v.row);
  const n = (status) => rows.filter((r) => r.status === status).length;
  const paid = rows.filter((r) => r.status === 'PAID').reduce((s, r) => s + Number(r.billTotalUsdc || 0), 0);
  const paidGhs = rows.filter((r) => r.status === 'PAID' && r.currency === 'GHS').reduce((s, r) => s + Number(r.billTotalGhs || 0), 0);
  const today = new Date().toISOString().slice(0, 10);
  const open = rows.filter((r) => r.status === 'SENT' && r.currency === 'GHS');
  const late = open.filter((r) => r.dueDate && r.dueDate.slice(0, 10) < today);
  const ghs = (list) => list.reduce((s, r) => s + Number(r.billTotalGhs || 0), 0).toFixed(2);
  return {
    waiting: { count: open.length, ghs: ghs(open), late: late.length, lateGhs: ghs(late) },
    draft: n('DRAFT'), sent: n('SENT'), paid: n('PAID'), voided: n('VOIDED'),
    totalRevenueUsdc: String(r8(paid)), totalRevenueGhs: paidGhs.toFixed(2),
  };
}
