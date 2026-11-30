// e2e/standin/commerce.js
// =============================================================================
// A stand-in server for the commerce pages: reservations, orders (list and
// detail), invoices, products and menu sections, retail inventory, reviews.
//
// It answers AS THE SERVER DOES, not as a page would like: every answer is the
// real route's shape and every refusal the real route's rule, each named beside
// it (backend at main, fa2312d). When a route changes, change it here. It keeps
// its state in memory, so an action on a page shows on the next load.
// Test infrastructure only.
//
// Things this file does on purpose, because the server does them:
//   * Prisma Decimal columns reach the page as JSON NUMBERS, not strings:
//     src/config/baseServices.js:13 sets Prisma.Decimal.prototype.toJSON to
//     Number(this.toString()). A figure the server stringifies itself (the
//     invoice stats) is a string; everything read straight off a row is a number.
//   * Dates are ISO strings.
//   * A caller who "acts for" a business (resolveBusinessActor / actorProfile)
//     is the owner, or ACTIVE staff holding one of the named rights. An admin is
//     NOT an actor there (the admin scope is read by requirePermission only), so
//     an admin is refused on those routes and let through on requirePermission ones.
//
// Routes home.js and counter.js answer first (and so are NOT answered here):
//   GET /api/business/reservations/stats, /orders, /orders/stats,
//   GET /api/business-os/invoices/stats, /retail/low-stock, /restaurant/86ed-items,
//   GET /api/business/reviews/stats, GET /api/business/locations,
//   GET /api/business/products (and every GET under it), GET /api/business-os/tax-presets.
// So: product, location and tax-preset LISTS are theirs and do not reflect the
// changes made here; see the report for where their answers differ from the server.
// =============================================================================

import { ok, created, notFound, invalid, broken, daysAgo, inDays, pick, PEOPLE, PLACES } from './kit.js';

export function commerceStandIn(q, who) {
  const { isOwner, isAdmin, holds, empty } = who;
  const BIZ = (who.bizProfile && who.bizProfile.id) || 'biz-1';
  const BIZ_ID = (who.bizProfile && who.bizProfile.bizId) || 'BIZ-1';
  const BIZ_NAME = (who.bizProfile && who.bizProfile.businessName) || 'Chef Abby Kitchen';
  const OWNER = who.OWNER_ID ?? 20;

  // ── Small tools ─────────────────────────────────────────────────────────────
  const reply = (status, body) => ({ status, body });
  const H = 3_600_000;
  const t0 = Date.now();
  const ts = (ms) => new Date(ms).toISOString();
  const nowIso = () => new Date().toISOString();
  const r8 = (n) => Math.round(n * 1e8) / 1e8;
  const r2 = (n) => Math.round(n * 100) / 100;
  const queryOf = (url) => new URL(url, 'http://stand-in.invalid').searchParams;
  const bare = ({ customer, ...row }) => row;
  /** A uuid-shaped id that is the same on every load. */
  const uid = (ns, n) => {
    const h = (k) => (Math.imul(ns * 1009 + n * 7919 + k * 104729, 2654435761) >>> 0).toString(16).padStart(8, '0');
    return `${h(1)}-${h(2).slice(0, 4)}-4${h(3).slice(0, 3)}-a${h(4).slice(0, 3)}-${h(5)}${h(6).slice(0, 4)}`;
  };
  let seq = 1000;

  // ── Who the server lets through ────────────────────────────────────────────
  // Every right any route below names. Staff who hold none of them are, for the
  // server, people with an empty stored permission set: resolveBusinessActor
  // answers null for them (no business at all), not "lacks this right".
  const PROBE = [
    'reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view',
    'orders.view', 'orders.manage', 'orders.refund', 'invoices.view', 'invoices.manage', 'invoices.void',
    'restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage',
    'restaurant.inventory.view', 'restaurant.inventory.manage', 'marketing.view', 'marketing.publish',
    'reviews.view', 'reviews.respond', 'settings.manage', 'locations.manage', 'restaurant.tables.manage',
    'restaurant.dinein.manage', 'restaurant.kitchen.view', 'restaurant.kitchen.manage', 'analytics.view',
    'finance.view', 'transit.trips.view', 'transit.trips.manage',
  ];
  /** resolveBusinessActor(..., { anyOf }): the owner, or active staff holding one. An admin is not an actor. */
  const actsFor = (...anyOf) => isOwner || (!isAdmin && holds(...anyOf));
  /** resolveBusinessActor(...) with no `anyOf` is null: not the owner, and no stored rights at all (or an unscoped admin). */
  const noActor = () => isAdmin || (!isOwner && !holds(...PROBE));

  const RESERVATION_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
  const RESERVATION_WORK = ['reservations.manage', 'hotel.front_desk.manage'];
  const ORDER_READ = ['orders.view', 'orders.manage'];
  const ORDER_WORK = ['orders.manage'];
  const INVOICE_READ = ['invoices.view', 'invoices.manage'];
  const INVOICE_WORK = ['invoices.manage'];
  const INVOICE_VOID = ['invoices.void'];
  const PRODUCT_WORK = ['restaurant.menu.manage', 'retail.manage'];
  const SECTION_READ = ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'];
  const SECTION_WORK = ['restaurant.menu.manage', 'retail.manage'];

  // controllers/reservationController.js _notPermitted
  const NOT_PERMITTED = reply(403, { success: false, code: 'NOT_PERMITTED', message: 'You do not have permission to manage reservations for this business.' });
  // controllers/businessOrderController.js — list, stats and hand-over
  const ORDERS_REFUSED = reply(403, { success: false, message: 'You do not have permission for this business\'s orders.' });
  // middleware/requirePermission.js — the refusal a missing right gets (admins pass)
  const permRefusal = (keys) => reply(403, {
    success: false,
    message: `You do not have permission to perform this action. Required: ${keys.join(' or ')}`,
    requiredPermission: keys.length === 1 ? keys[0] : keys,
  });
  const permitted = (keys, run) => (m, b, u) => (holds(...keys) ? run(m, b, u) : permRefusal(keys));
  // controllers/businessInvoiceController.js _ownedProfile
  const invoiceGate = (anyOf, run) => (m, b, u) => {
    if (noActor()) return reply(404, { success: false, message: 'No business profile found.' });
    if (!actsFor(...anyOf)) return reply(403, { success: false, message: 'You do not have permission for this.' });
    return run(m, b, u);
  };
  // Prisma's own validation text is long and carries the arguments; the
  // wording below is the shape of it, not a copy.
  const prismaFault = (call, arg, expected) => `\nInvalid \`${call}\` invocation:\n\n\nInvalid value for argument \`${arg}\`. Expected ${expected}.`;

  // ── People ──────────────────────────────────────────────────────────────────
  const CUSTOMERS = PEOPLE.map((full, i) => {
    const [first, ...rest] = full.split(' ');
    const handle = `${first}.${rest.join('.')}`.toLowerCase();
    const id = 301 + i;
    return {
      id, username: handle, displayName: full, azamanId: `AZM-${first.toUpperCase()}-${id}`,
      profilePictureUrl: null, phoneNumber: `+23324${5550100 + i}`, email: `${handle}@example.com`,
    };
  });
  CUSTOMERS[14].displayName = null; // a review shows the username when there is no display name
  CUSTOMERS[15].username = 'kobby.tetteh.the.third.of.east.legon.market.road';
  const slim = (c) => ({ id: c.id, username: c.username, profilePictureUrl: c.profilePictureUrl });
  const LOC = { id: 'loc-1', label: 'Osu branch', address: '14 Oxford Street, Osu, Accra' };
  const TABLES = { t4: { id: 't4', label: 'Table 4' }, t6: { id: 't6', label: 'Table 6' } };

  // ── Menu products and retail stock (the rows the other routes point at) ─────
  // Ids and names follow counter.js's menu (p1..p10) and home.js's low-stock rows (r1, r2).
  const product = (id, name, priceUsdc, over = {}) => ({
    id, businessProfileId: BIZ, name, description: over.description ?? null, priceUsdc, imageUrls: [],
    category: over.category ?? 'FOOD_BEVERAGE', isActive: over.isActive ?? true,
    slug: `${BIZ_NAME}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80),
    totalOrders: over.totalOrders ?? 0, totalRevenue: over.totalRevenue ?? 0,
    locationId: null, deliveryTerms: null, estimatedDelivery: null,
    catalogSectionId: over.section ?? null, isAvailable: over.isAvailable ?? true,
    preparationMins: over.prep ?? null, tags: over.tags ?? [],
    sku: over.sku ?? null, barcode: over.barcode ?? null, costPrice: over.costPrice ?? null,
    // createProduct never sets stockQty, so a menu item is stored with the column default, 0 (tracked, at zero).
    stockQty: over.stockQty === undefined ? 0 : over.stockQty, lowStockThreshold: over.threshold ?? 5, supplierId: over.supplierId ?? null,
    calorieCount: over.calories ?? null, variants: over.variants ?? [], modifierGroups: over.modifierGroups ?? [],
    createdAt: daysAgo(over.age ?? 60), updatedAt: daysAgo(over.age ? over.age - 2 : 20),
  });
  const products = empty ? [] : [
    product('p1', 'Jollof rice with grilled chicken', 6.5, { section: 'sec-3', description: 'Smoky party jollof, grilled chicken thigh, shito and kelewele.', prep: 20, tags: ['POPULAR', 'SPICY'], calories: 780, totalOrders: 96, totalRevenue: 624, age: 90,
      variants: [{ name: 'Regular', priceDelta: 0 }, { name: 'Large', priceDelta: 2 }], modifierGroups: [{ name: 'Add-ons', maxSelection: 3, options: [{ name: 'Extra chicken', priceDelta: 2.5 }, { name: 'Fried egg', priceDelta: 0.8 }] }] }),
    product('p2', 'Waakye special', 5, { section: 'sec-1', description: 'Rice and beans with spaghetti, gari, egg and shito.', prep: 15, tags: ['POPULAR'], totalOrders: 71, totalRevenue: 355, age: 88 }),
    product('p3', 'Banku and tilapia', 8, { section: 'sec-3', description: 'Fermented corn and cassava banku, grilled tilapia, hot pepper.', prep: 30, tags: ['SPICY'], calories: 910, totalOrders: 52, totalRevenue: 416, age: 80 }),
    product('p4', 'Kelewele', 2, { section: 'sec-2', description: 'Spiced fried plantain.', prep: 10, tags: ['VEGAN', 'GLUTEN_FREE'], totalOrders: 64, totalRevenue: 128, age: 75 }),
    product('p5', 'Red red with plantain', 4.5, { section: 'sec-3', description: 'Black-eyed bean stew, fried ripe plantain, gari.', prep: 20, tags: ['VEGAN'], totalOrders: 33, totalRevenue: 148.5, age: 70 }),
    product('p6', 'Goat light soup', 7, { section: 'sec-3', description: 'Light pepper soup with goat meat and fufu.', prep: 35, tags: ['SPICY', 'NEW'], totalOrders: 18, totalRevenue: 126, isAvailable: false, age: 40 }),
    product('p7', 'Sobolo', 1.5, { section: 'sec-4', description: 'Chilled hibiscus drink with ginger and cloves.', prep: 2, tags: ['VEGAN', 'GLUTEN_FREE'], totalOrders: 88, totalRevenue: 132, age: 85 }),
    product('p8', 'Fresh pineapple juice', 2, { section: 'sec-4', prep: 5, tags: ['VEGAN'], totalOrders: 41, totalRevenue: 82, age: 60 }),
    product('p9', 'Bottled water', 0.8, { section: 'sec-4', prep: 1, totalOrders: 120, totalRevenue: 96, age: 85 }),
    product('p10', 'Bofrot (3 pieces)', 1.2, { section: 'sec-5', description: 'Golden doughnuts, dusted with sugar.', prep: 8, tags: ['NEW'], totalOrders: 27, totalRevenue: 32.4, age: 30 }),
    product('p11', 'Inactive: seasonal ofam stew tasting platter for two with all the trimmings', 14, { section: 'sec-3', isActive: false, isAvailable: false, totalOrders: 3, totalRevenue: 42, age: 120 }),
    // retail stock (low-stock ones are home.js's r1 and r2)
    product('r1', 'Shea butter 250g', 9, { category: 'RETAIL', sku: 'SB-250', barcode: '6291003040017', costPrice: 4.2, stockQty: 2, threshold: 5, supplierId: 'sup-1', age: 150 }),
    product('r2', 'Black soap', 3.5, { category: 'RETAIL', sku: 'BS-1', barcode: '6291003040024', costPrice: 1.4, stockQty: 0, threshold: 5, supplierId: 'sup-1', age: 150 }),
    product('r3', 'Kente strip scarf', 24, { category: 'RETAIL', sku: 'KS-01', barcode: '6291003040031', costPrice: 11, stockQty: 14, threshold: 4, supplierId: 'sup-2', age: 120 }),
    product('r4', 'Cocoa powder 500g', 7.5, { category: 'RETAIL', sku: 'CP-500', barcode: '6291003040048', costPrice: 3.6, stockQty: 31, threshold: 10, supplierId: 'sup-3', age: 110 }),
    product('r5', 'Palm oil 1L', 4, { category: 'RETAIL', sku: 'PO-1L', costPrice: 2.1, stockQty: 6, threshold: 8, supplierId: 'sup-3', age: 110 }),
    product('r6', 'Raffia market basket', 16, { category: 'RETAIL', sku: 'RB-02', barcode: '6291003040055', costPrice: 7, stockQty: 9, threshold: 3, supplierId: 'sup-2', age: 100 }),
    product('r7', 'Krobo bead necklace', 12, { category: 'RETAIL', sku: 'BN-07', costPrice: 5.5, stockQty: 22, threshold: 5, supplierId: 'sup-2', age: 100 }),
    product('r8', 'Dried hibiscus (sobolo) 250g', 3, { category: 'RETAIL', sku: 'DH-250', barcode: '6291003040062', costPrice: 1.3, stockQty: 40, threshold: 12, supplierId: 'sup-3', age: 90 }),
  ];
  const findProduct = (id) => products.find((p) => p.id === id);

  // ═══════════════════════════════════════════════════════════════════════════
  // RESERVATIONS
  // ═══════════════════════════════════════════════════════════════════════════
  const RES_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'COMPLETED', 'CANCELLED_CUSTOMER', 'CANCELLED_BUSINESS', 'NO_SHOW'];
  // [status, start (hours from now), length (hours), party, amountUsdc, customer, extras]
  const RES_SPECS = [
    ['COMPLETED', -26 * 24, 3, 4, 60, 0, {}],
    ['CHECKED_OUT', -22 * 24, 2, 2, 35, 1, {}],
    ['NO_SHOW', -19 * 24, 2, 6, 90, 2, { pct: 0.25 }],
    ['CANCELLED_CUSTOMER', -17 * 24, 2, 3, 45, 3, {}],
    ['COMPLETED', -15 * 24, 2, 2, 28, 4, {}],
    ['CANCELLED_BUSINESS', -13 * 24, 4, 8, 120, 5, { bnote: 'Kitchen closed for a private event.' }],
    ['CHECKED_OUT', -11 * 24, 2, 5, 75, 6, {}],
    ['NO_SHOW', -9 * 24, 2, 2, 30, 7, {}],
    ['COMPLETED', -7 * 24, 3, 4, 55, 8, {}],
    ['CONFIRMED', -72, 2, 3, 40, 9, {}], // its time has passed and nobody marked it: overdue
    ['CONFIRMED', -30, 2, 2, 25, 10, { loc: null }], // overdue, no branch recorded
    ['CHECKED_IN', -2, 3, 4, 52, 11, {}],
    ['CONFIRMED', 3, 2, 3, 38, 12, { paid: true }], // paid in the app: staff cannot check it in by hand
    ['PENDING', 6, 2, 2, 24, 13, {}],
    ['CONFIRMED', 26, 2, 6, 85, 14, {}],
    ['PENDING', 30, 2, 4, 48, 15, { pend: { startH: 54, message: 'Could we move this to Saturday evening instead?' } }],
    ['CONFIRMED', 50, 2, 2, 22, 0, { loc: null, cnote: null }],
    ['PENDING', 74, 3, 10, 150, 1, { pct: 0.5, cnote: 'Birthday lunch. We are bringing our own cake, please allow it.' }],
    ['CONFIRMED', 98, 2, 4, 56, 2, {}],
    ['PENDING', 122, 2, 2, 30, 3, {}],
    ['CONFIRMED', 146, 2, 3, 42, 4, {}],
    ['CONFIRMED', 218, 2, 5, 70, 5, {}],
    ['PENDING', 290, 2, 2, 26, 6, {}],
    ['CONFIRMED', 434, 3, 8, 110, 7, {}],
  ];
  const reservations = empty ? [] : RES_SPECS.map(([status, startH, lenH, party, amount, ci, x], i) => {
    const start = t0 + startH * H;
    const end = start + lenH * H;
    const booked = Math.min(t0 - 2 * H, start - 96 * H);
    const customer = CUSTOMERS[ci];
    const cancelled = status.startsWith('CANCELLED');
    const arrived = ['CHECKED_IN', 'CHECKED_OUT', 'COMPLETED'].includes(status);
    const left = ['CHECKED_OUT', 'COMPLETED'].includes(status);
    const charged = status === 'NO_SHOW' && x.pct;
    return {
      id: uid(1, i), reservationRef: `RES-${(0x4c1a2000 + i * 0x2f5b7).toString(16).toUpperCase()}`,
      clientRequestKey: null, requestFingerprint: null, businessProfileId: BIZ,
      locationId: x.loc === undefined ? LOC.id : x.loc, customerId: customer.id, serviceItemId: null, status,
      startDatetime: ts(start), endDatetime: ts(end), partySize: party, amountUsdc: amount, depositUsdc: x.paid ? amount : 0,
      cancellationPolicy: null, customerNotes: x.cnote === undefined ? (i % 3 === 0 ? 'Window table if possible.' : null) : x.cnote,
      businessNotes: x.bnote || null,
      confirmedAt: status !== 'PENDING' && !cancelled ? ts(booked + 3 * H) : null,
      cancelledAt: cancelled ? ts(booked + 20 * H) : null,
      checkedInAt: arrived ? ts(start + 10 * 60_000) : null,
      checkedOutAt: left ? ts(end) : null,
      escrowId: x.paid ? `esc-res-${i}` : null, metadata: x.paid ? { paidStay: true } : null,
      createdAt: ts(booked), updatedAt: ts(left ? end : arrived ? start + 10 * 60_000 : booked + 3 * H),
      noShowPenaltyPct: x.pct ?? null, noShowPenaltyUsdc: null,
      penaltyAmountUsdc: charged ? r2(amount * x.pct) : null, penaltyChargedAt: charged ? ts(end + 12 * H) : null,
      ticketId: null,
      proposedStartDatetime: x.pend ? ts(t0 + x.pend.startH * H) : null,
      proposedEndDatetime: x.pend ? ts(t0 + x.pend.startH * H + lenH * H) : null,
      counterProposeMessage: x.pend ? x.pend.message : null, counterProposedAt: x.pend ? ts(t0 - 5 * H) : null,
      customer: { id: customer.id, username: customer.username, profilePictureUrl: customer.profilePictureUrl, phoneNumber: customer.phoneNumber },
    };
  });
  const findReservation = (id) => reservations.find((r) => r.id === id);
  let overbooking = false;

  // ═══════════════════════════════════════════════════════════════════════════
  // ORDERS
  // ═══════════════════════════════════════════════════════════════════════════
  // The first 24 are home.js's own orders (same ids o0..o23, status and amount),
  // so a row opened from its list opens here. o24..o29 add the states its list never shows.
  const HOME_STATUS = ['COMPLETED', 'COMPLETED', 'PAID', 'DELIVERED', 'AWAITING_PAYMENT'];
  const EXTRA_STATUS = ['DISPUTED', 'REFUNDED', 'CANCELLED', 'CANCELLED', 'COMPLETED', 'PAID'];
  const ESCROW_OF = { AWAITING_PAYMENT: 'DRAFT', PAID: 'FUNDED', DELIVERED: 'FUNDED', COMPLETED: 'SETTLED', DISPUTED: 'DISPUTED', REFUNDED: 'REFUNDED' };
  const menu = products.filter((p) => /^p\d+$/.test(p.id) && p.isActive);
  const orders = empty ? [] : Array.from({ length: 30 }, (_, i) => {
    const status = i < 24 ? HOME_STATUS[i % 5] : EXTRA_STATUS[i - 24];
    const ghs = i === 28 || i === 29; // native cedi orders carry no USDC amount at all
    const cash = ghs || i % 7 === 2; // hand-written / counter orders: no escrow
    const escrowState = cash || status === 'CANCELLED' ? null : ESCROW_OF[status];
    const amount = i < 24 ? 18 + ((i * 7) % 60) : [64, 31, 22, 40, 0, 0][i - 24];
    const created = new Date(t0); created.setDate(created.getDate() - (i < 24 ? i % 14 : 15 + (i - 24)));
    const createdMs = created.getTime();
    const item = pick(menu, i);
    const customer = CUSTOMERS[(i * 5) % CUSTOMERS.length];
    const delivered = ['DELIVERED', 'COMPLETED'].includes(status) || (status === 'REFUNDED' && i % 2 === 0);
    const day = created.toISOString().slice(2, 10).replace(/-/g, '');
    return {
      id: `o${i}`, businessProfileId: BIZ, customerId: customer.id, productId: item.id,
      escrowId: escrowState ? `esc-o${i}` : null, ticketId: null, status,
      orderRef: `ORD-${day}-${(0xa1b0 + i * 0x9d3).toString(16).toUpperCase().slice(-4)}`,
      title: item.name, description: null,
      amountUsdc: ghs ? null : amount, currency: ghs ? 'GHS' : (i % 2 ? null : 'USDC'), amountGhs: ghs ? (i === 28 ? 120 : 95.5) : null,
      customerNotes: i % 4 === 1 ? 'Please pack the pepper separately.' : null,
      deliveryNotes: delivered ? 'Handed to rider Kwesi at the Osu branch counter.' : null,
      deliveredAt: delivered ? ts(createdMs + 4 * H) : null,
      completedAt: status === 'COMPLETED' ? ts(createdMs + 30 * H) : null,
      cancelledAt: status === 'CANCELLED' ? ts(createdMs + 2 * H) : null,
      createdAt: ts(createdMs), paymentMethod: cash ? 'CASH' : 'AZAMAN_BALANCE',
      idempotencyKey: null, idempotencyRequestHash: null,
      cashReceived: cash ? (ghs ? Math.ceil((i === 28 ? 120 : 95.5) / 10) * 10 : amount) : null,
      cashChange: cash ? (ghs ? Math.ceil((i === 28 ? 120 : 95.5) / 10) * 10 - (i === 28 ? 120 : 95.5) : 0) : null,
      inventoryDeductedAt: null, updatedAt: ts(createdMs + (delivered ? 4 : 1) * H),
      customer: { id: customer.id, username: customer.username, profilePictureUrl: customer.profilePictureUrl, azamanId: customer.azamanId },
      product: { id: item.id, name: item.name, slug: item.slug, imageUrls: item.imageUrls },
      escrow: escrowState ? {
        id: `esc-o${i}`, status: escrowState, amountUsdc: amount, feeUsdc: r8(amount * 0.005),
        fundedAt: escrowState === 'DRAFT' ? null : ts(createdMs + 10 * 60_000),
        settledAt: escrowState === 'SETTLED' ? ts(createdMs + 30 * H) : null,
        payerSatisfied: escrowState === 'SETTLED', payeeSatisfied: ['SETTLED'].includes(escrowState) || status === 'DELIVERED',
      } : null,
      ticket: null,
    };
  });
  const findOrder = (id) => orders.find((o) => o.id === id);

  // ═══════════════════════════════════════════════════════════════════════════
  // INVOICES
  // ═══════════════════════════════════════════════════════════════════════════
  // [status, customer, age (days), lines [description, qty, unit], taxes [name, type, value], extras]
  const INV_SPECS = [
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
  const invoiceRef = (d, i) => `INV-${new Date(d).toISOString().slice(2, 10).replace(/-/g, '')}-${(0x3c20 + i * 0x17b1).toString(16).toUpperCase().slice(-4)}`;
  /** The invoice with its lines and taxes worked out the way utils/exactInvoiceMath.js does (8 places, half up). */
  const buildInvoice = (spec, i) => {
    const [status, ci, age, lines, taxes, x] = spec;
    const customer = CUSTOMERS[ci];
    const createdMs = t0 - age * 24 * H;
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
      id, businessProfileId: BIZ, locationId: x.loc ? LOC.id : null, tableId: x.table || null, customerId: customer.id,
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
      id: uid(5, i), businessProfileId: BIZ, locationId: row.locationId, reviewerId: customer.id, rating: x.review.rating,
      comment: x.review.comment, sourceType: 'INVOICE', orderId: null, invoiceId: id, createdAt: ts(createdMs + 2 * 24 * H),
      photoUrls: null, reservationId: null, transitBookingId: null, businessResponse: null, businessResponseAt: null,
    } : null;
    return { row, lineItems, taxLines, review, customer };
  };
  const invoices = empty ? [] : INV_SPECS.map(buildInvoice);
  const findInvoice = (id) => invoices.find((v) => v.row.id === id);
  const withLocation = (row, full) => ({
    location: row.locationId ? (full ? { id: LOC.id, label: LOC.label, address: LOC.address } : { label: LOC.label }) : null,
    table: row.tableId ? ((t) => (full ? { ...t } : { label: t.label }))(TABLES[row.tableId] || { id: row.tableId, label: row.tableId }) : null,
  });
  // listInvoicesForBusiness: the row, customer, location, table (no lines, no taxes)
  const listed = (v) => ({ ...v.row, customer: slim(v.customer), ...withLocation(v.row, false) });
  // getInvoice: everything, the review and the business included
  const detailed = (v) => ({
    ...v.row, lineItems: v.lineItems, taxLines: v.taxLines, review: v.review, customer: slim(v.customer),
    businessProfile: { id: BIZ, bizId: BIZ_ID, businessName: BIZ_NAME, logoUrl: null }, ...withLocation(v.row, true),
  });
  const plain = (v) => ({ ...v.row, lineItems: v.lineItems, taxLines: v.taxLines });
  const withCustomer = (v) => ({ ...plain(v), customer: slim(v.customer) });
  // Tax presets: counter.js answers the list; this keeps its one preset so a change can be answered.
  const taxPresets = [{ id: 'tax-1', businessProfileId: BIZ, name: 'Levies', type: 'PERCENTAGE', value: 2.5, isDefault: true, createdAt: daysAgo(60), updatedAt: daysAgo(60) }];

  // ═══════════════════════════════════════════════════════════════════════════
  // MENU SECTIONS, KITCHEN STOCK, RECIPES
  // ═══════════════════════════════════════════════════════════════════════════
  const sections = empty ? [] : [
    ['sec-1', 'Breakfast', 'Served until 11am', 1, '06:00', '11:00', 'MEALS'],
    ['sec-2', 'Starters and sides', null, 2, null, null, 'SIDES'],
    ['sec-3', 'Mains', 'Rice, banku and soups', 3, null, null, 'MEALS'],
    ['sec-4', 'Drinks', null, 4, null, null, 'DRINKS'],
    ['sec-5', 'Desserts', 'Something sweet', 5, null, null, 'DESSERTS'],
  ].map(([id, name, description, displayOrder, availableFrom, availableTo, taxonomy], i) => ({
    id, businessProfileId: BIZ, locationId: null, name, description, displayOrder, availableFrom, availableTo, imageUrl: null,
    isActive: true, taxonomy, createdAt: daysAgo(70 - i), updatedAt: daysAgo(10 + i),
  }));
  // [name, unit, currentStock, minimumStock, costPerUnit (GHS), category, supplier]
  const inventory = empty ? [] : [
    ['Tomatoes', 'kg', 18, 10, 12, 'Vegetables', 'Makola Fresh Produce'],
    ['Palm oil', 'litres', 9, 12, 38, 'Dry Goods', 'Kumasi Oil Mills'],
    ['Tilapia (whole)', 'kg', 22, 15, 55, 'Proteins', 'Tema Fishermen Co-op'],
    ['Jasmine rice', 'kg', 60, 25, 22, 'Dry Goods', null],
    ['Plantain', 'pieces', 140, 60, 2.5, 'Vegetables', 'Makola Fresh Produce'],
    ['Onions', 'kg', 4, 8, 9, 'Vegetables', 'Makola Fresh Produce'],
    ['Chicken thighs', 'kg', 16, 12, 48, 'Proteins', 'Accra Poultry Hub'],
    ['Gari', 'kg', 30, 10, 14, 'Dry Goods', null],
    ['Scotch bonnet pepper', 'kg', 2, 3, 60, 'Vegetables', 'Makola Fresh Produce'],
    ['Bottled water (500ml)', 'pieces', 0, 48, 3, 'Beverages', 'Voltic Distribution'],
  ].map(([name, unit, currentStock, minimumStock, costPerUnit, category, supplier], i) => ({
    id: uid(6, i), businessProfileId: BIZ, name, unit, currentStock, minimumStock, costPerUnit, category, supplier,
    isActive: true, createdAt: daysAgo(80), updatedAt: daysAgo(i % 6),
  }));
  const itemNamed = (name) => inventory.find((it) => it.name === name);
  // [product, [ingredient, quantity per serving]]
  const links = [];
  if (!empty) {
    [
      ['p1', [['Jasmine rice', 0.25], ['Tomatoes', 0.15], ['Chicken thighs', 0.2], ['Onions', 0.05], ['Scotch bonnet pepper', 0.01], ['Palm oil', 0.03]]],
      ['p2', [['Jasmine rice', 0.2], ['Gari', 0.03]]],
      ['p3', [['Tilapia (whole)', 0.4], ['Tomatoes', 0.1], ['Onions', 0.05], ['Scotch bonnet pepper', 0.02]]],
      ['p4', [['Plantain', 2], ['Scotch bonnet pepper', 0.01]]],
      ['p5', [['Plantain', 2], ['Palm oil', 0.05], ['Tomatoes', 0.1], ['Gari', 0.04]]],
      ['p9', [['Bottled water (500ml)', 1]]],
    ].forEach(([productId, list]) => list.forEach(([name, quantityRequired]) => {
      links.push({ id: uid(7, links.length), productId, inventoryItemId: itemNamed(name).id, quantityRequired });
    }));
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RETAIL: suppliers, purchase orders, stock counts
  // ═══════════════════════════════════════════════════════════════════════════
  const suppliers = empty ? [] : [
    ['sup-1', 'Tamale Shea Women\'s Cooperative', 'Hajia Memuna', 'orders@tamaleshea.example', '+233244000111', `Gumani, ${PLACES[4]}`, 'Pays on delivery. Minimum 20 units.', true],
    ['sup-2', 'Bonwire Kente Weavers Association', 'Nana Yaw', null, '+233208000222', `Bonwire, ${PLACES[1]}`, null, true],
    ['sup-3', 'Kumasi Central Market Wholesale Dried Goods and Provisions Limited', 'Auntie Dora', 'dora@kcmwholesale.example', '+233277000333', `Kejetia, ${PLACES[1]}`, 'Cash only. Closed Sundays.', true],
    ['sup-4', 'Cape Coast Raffia Crafts', 'Kojo', 'kojo@raffia.example', null, `Elmina Road, ${PLACES[3]}`, null, true],
    ['sup-5', 'Old Packaging Supplies (Tema)', null, null, '+233302000555', `Tema Industrial Area, ${PLACES[7]}`, 'Stopped supplying in March.', false],
  ].map(([id, name, contactName, email, phone, address, notes, isActive], i) => ({
    id, businessProfileId: BIZ, name, contactName, email, phone, address, notes, isActive, createdAt: daysAgo(160 - i * 10), updatedAt: daysAgo(30),
  }));
  let poSeq = 0;
  let scSeq = 0;
  const poItem = (poId, productId, name, sku, quantity, unitCost, received = 0) => ({
    id: uid(9, ++seq), purchaseOrderId: poId, productId, productName: name, sku, quantity, unitCost, lineTotal: r8(quantity * unitCost), receivedQty: received, createdAt: daysAgo(10),
  });
  const mkPurchaseOrder = (supplierId, status, age, lineSpecs, notes) => {
    const id = uid(8, ++poSeq);
    const items = lineSpecs.map(([pid, name, sku, qty, cost]) => poItem(id, pid, name, sku, qty, cost, status === 'RECEIVED' ? qty : 0));
    return {
      id, businessProfileId: BIZ, poNumber: `PO-${String(poSeq).padStart(5, '0')}`, supplierId, status,
      totalCost: r8(items.reduce((s, it) => s + it.lineTotal, 0)), notes: notes || null,
      expectedDate: status === 'SUBMITTED' ? inDays(5) : null, receivedDate: status === 'RECEIVED' ? daysAgo(age - 4) : null,
      createdById: OWNER, createdAt: daysAgo(age), updatedAt: daysAgo(Math.max(age - 4, 0)), items,
    };
  };
  const purchaseOrders = empty ? [] : [
    mkPurchaseOrder('sup-1', 'SUBMITTED', 2, [['r1', 'Shea butter 250g', 'SB-250', 40, 4.2], ['r2', 'Black soap', 'BS-1', 60, 1.4]], 'Deliver to the Osu shop before Friday.'),
    mkPurchaseOrder('sup-3', 'SUBMITTED', 4, [['r5', 'Palm oil 1L', 'PO-1L', 24, 2.1], ['r4', 'Cocoa powder 500g', 'CP-500', 30, 3.6]], null),
    mkPurchaseOrder('sup-2', 'SUBMITTED', 6, [['r3', 'Kente strip scarf', 'KS-01', 12, 11], [null, 'Gift wrapping rolls', null, 4, 6.5]], 'Include a certificate of origin.'),
    mkPurchaseOrder('sup-3', 'RECEIVED', 18, [['r8', 'Dried hibiscus (sobolo) 250g', 'DH-250', 50, 1.3]], null),
    mkPurchaseOrder('sup-2', 'RECEIVED', 25, [['r6', 'Raffia market basket', 'RB-02', 10, 7], ['r7', 'Krobo bead necklace', 'BN-07', 25, 5.5]], null),
    mkPurchaseOrder('sup-1', 'RECEIVED', 33, [['r1', 'Shea butter 250g', 'SB-250', 30, 4.2]], 'First order of the season.'),
    mkPurchaseOrder('sup-5', 'CANCELLED', 40, [[null, 'Carrier bags (500)', null, 2, 45]], 'Cancelled: supplier stopped trading.'),
    mkPurchaseOrder('sup-4', 'DRAFT', 1, [['r6', 'Raffia market basket', 'RB-02', 6, 7.5]], null),
  ];
  const mkCount = (status, age, counted, notes) => {
    const id = uid(10, ++scSeq);
    const tracked = products.filter((p) => /^r\d+$/.test(p.id));
    const items = tracked.map((p, k) => {
      const done = status === 'RECONCILED' || counted > k;
      const systemQty = status === 'OPEN' ? p.stockQty : Math.max(p.stockQty - (k % 3), 0);
      const countedQty = done ? Math.max(systemQty + (k % 4 === 1 ? -2 : k % 5 === 2 ? 3 : 0), 0) : null;
      return {
        id: uid(11, scSeq * 100 + k), stockCountId: id, productId: p.id, systemQty, countedQty,
        discrepancy: countedQty === null ? null : countedQty - systemQty, notes: done && k % 4 === 1 ? 'Two damaged jars removed.' : null, createdAt: daysAgo(age),
      };
    });
    return {
      id, businessProfileId: BIZ, countNumber: `SC-${String(scSeq).padStart(5, '0')}`, status, notes: notes || null, createdById: OWNER,
      reconciledAt: status === 'RECONCILED' ? daysAgo(age - 1) : null, createdAt: daysAgo(age), updatedAt: daysAgo(Math.max(age - 1, 0)), items,
    };
  };
  const stockCounts = empty ? [] : [mkCount('RECONCILED', 60, 0, 'Quarter end'), mkCount('RECONCILED', 28, 0, null), mkCount('OPEN', 1, 3, 'Monthly count')];
  const nextNumber = (list) => list.length + 1;

  // ═══════════════════════════════════════════════════════════════════════════
  // REVIEWS
  // ═══════════════════════════════════════════════════════════════════════════
  const LONG_REVIEW = 'We booked the private room for my mother\'s seventieth birthday and I cannot thank the team enough. The jollof was exactly like home, the grilled tilapia came out perfectly charred, and the kelewele disappeared before the main course had even been served. Abena at the front kept checking on the older guests, found extra chairs when three more cousins turned up, and quietly brought a candle for the cake we had smuggled in. The only small thing: the sobolo ran out by eight, so we switched to pineapple juice, which was also lovely. We will be back for her next birthday and for every Sunday in between.';
  // [rating, source, customer (null = deleted account), comment, age (days), reply]
  const REVIEW_SPECS = [
    [5, 'ORDER', 0, 'Jollof was perfect and it arrived hot.', 1, 'Thank you Ama, see you soon!'],
    [5, 'RESERVATION', 12, LONG_REVIEW, 2, 'What a lovely message. Happy birthday to your mother!'],
    [4, 'INVOICE', 1, 'Good food, a little slow on a Friday night.', 3, null],
    [5, 'ORDER', 2, 'Best banku in Osu.', 4, null],
    [2, 'ORDER', 3, 'Order came without the pepper and the chicken was cold.', 5, 'We are sorry about this. Please message us so we can make it right.'],
    [5, 'TRANSIT', 4, 'The staff were kind to my grandmother.', 6, null],
    [3, 'RESERVATION', 5, null, 7, null],
    [4, 'ORDER', 6, 'Tasty waakye, portions could be bigger.', 8, null],
    [5, 'INVOICE', 14, 'Paid in seconds, no fuss.', 9, null],
    [1, 'ORDER', 7, 'Waited 90 minutes for a delivery that never came.', 10, 'We have refunded this order. Our apologies.'],
    [5, 'RESERVATION', 8, 'Lovely evening, will book again.', 11, null],
    [4, 'ORDER', 9, 'Kelewele is addictive.', 12, null],
    [3, 'ORDER', 10, 'Fine, nothing special.', 14, null],
    [5, 'ORDER', 11, 'Sobolo is the real thing.', 15, 'Medaase!'],
    [4, 'RESERVATION', 13, 'Table was ready when we arrived.', 17, null],
    [2, 'INVOICE', 15, 'The bill included a service charge I was not told about.', 19, null],
    [5, 'ORDER', 0, 'Second time ordering. Still great.', 21, null],
    [4, 'ORDER', 2, 'Fresh and on time.', 24, null],
    [5, 'TRANSIT', 1, 'Packed lunch for the Kumasi bus was a lifesaver.', 28, null],
    [1, 'ORDER', 5, 'Wrong item sent twice.', 33, null],
    [4, 'RESERVATION', 3, 'Nice atmosphere.', 40, null],
    [5, 'INVOICE', 6, 'Very professional catering.', 48, 'Thank you for trusting us with your event.'],
  ];
  const reviewRows = empty ? [] : REVIEW_SPECS.map(([rating, sourceType, ci, comment, age, reply], i) => ({
    id: uid(12, i), businessProfileId: BIZ, locationId: i % 4 === 0 ? null : LOC.id, reviewerId: CUSTOMERS[ci].id, rating, comment, sourceType,
    orderId: sourceType === 'ORDER' ? `o${i}` : null, invoiceId: sourceType === 'INVOICE' ? uid(2, i % INV_SPECS.length) : null,
    reservationId: sourceType === 'RESERVATION' ? uid(1, i % RES_SPECS.length) : null, transitBookingId: sourceType === 'TRANSIT' ? uid(13, i) : null,
    photoUrls: null, createdAt: daysAgo(age, 9 + (i % 9)), businessResponse: reply, businessResponseAt: reply ? daysAgo(Math.max(age - 1, 0), 10) : null,
    _reviewer: CUSTOMERS[ci], _location: i % 4 === 0 ? null : LOC.label,
  })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : (a.id < b.id ? 1 : -1)));
  // routes/businessOSRoutes.js GET /marketing/reviews: the page's own list, one row per review
  const feedRow = (r) => ({
    id: r.id, rating: r.rating, comment: r.comment, photoUrls: r.photoUrls || [], createdAt: r.createdAt,
    source: r.sourceType ? String(r.sourceType).toLowerCase() : null,
    verified: Boolean(r.orderId || r.invoiceId || r.reservationId || r.transitBookingId),
    hasOrderRef: Boolean(r.orderId || r.invoiceId),
    customerName: (r._reviewer && (r._reviewer.displayName || r._reviewer.username)) || null,
    customerAzamanId: (r._reviewer && r._reviewer.azamanId) || null,
    location: r._location || null, ownerResponse: r.businessResponse || null, ownerResponseAt: r.businessResponseAt || null,
  });
  const rawReview = ({ _reviewer, _location, ...row }) => row;

  // ═══════════════════════════════════════════════════════════════════════════
  // THE ROUTES
  // ═══════════════════════════════════════════════════════════════════════════
  const routes = [];
  const route = (verb, pattern, feed, answer) => routes.push({ verb, pattern, feed, answer });

  // ── Reservations ────────────────────────────────────────────────────────────
  // routes/reservationRoutes.js GET /api/reservations/business/:bizId — resolveBusinessActor with a reservations or front-desk right, else 403 NOT_PERMITTED;
  // { success, reservations, hasMore, nextCursor }. The server reads only status, limit (default 20, most 50) and cursor, oldest start first; the page's locationId, startDate, endDate and search are ignored.
  route('GET', /^\/api\/reservations\/business\/([^/]+)$/, 'reservation-list', (m, b, url) => {
    if (!actsFor(...RESERVATION_READ)) return NOT_PERMITTED;
    const p = queryOf(url);
    const status = p.get('status');
    const take = Math.min(parseInt(p.get('limit'), 10) || 20, 50);
    const cursor = p.get('cursor');
    let rows = reservations.slice().sort((a, c) => (a.startDatetime < c.startDatetime ? -1 : a.startDatetime > c.startDatetime ? 1 : 0));
    if (status) {
      if (!RES_STATUSES.includes(status)) return reply(500, { success: false, message: prismaFault('prisma.reservation.findMany()', 'status', 'ReservationStatus') });
      rows = rows.filter((r) => r.status === status);
    }
    let from = 0;
    if (cursor) {
      const at = rows.findIndex((r) => r.id === cursor);
      if (at < 0) return broken();
      from = at + 1;
    }
    const page = rows.slice(from, from + take + 1);
    const hasMore = page.length > take;
    return ok({ success: true, reservations: hasMore ? page.slice(0, take) : page, hasMore, nextCursor: hasMore ? page[take - 1].id : null });
  });
  // routes/reservationRoutes.js PATCH /:reservationId/confirm — reservations.manage or hotel.front_desk.manage, else 403 NOT_PERMITTED; only PENDING; { success, reservation }
  route('PATCH', /^\/api\/reservations\/([^/]+)\/confirm$/, 'reservation-act', (m, body) => {
    if (!actsFor(...RESERVATION_WORK)) return NOT_PERMITTED;
    const row = findReservation(m[1]);
    if (!row) return notFound('Reservation not found.');
    if (row.status !== 'PENDING') return reply(409, { success: false, message: `Reservation is already ${row.status}.` });
    Object.assign(row, { status: 'CONFIRMED', confirmedAt: nowIso(), businessNotes: body.businessNotes || null, updatedAt: nowIso() });
    return ok({ success: true, reservation: bare(row) });
  });
  // routes/reservationRoutes.js PATCH /:reservationId/cancel — the GUEST's cancel (protectActive, no business check): it finds the reservation by the caller's own customerId, so the business is answered 404
  route('PATCH', /^\/api\/reservations\/([^/]+)\/cancel$/, 'reservation-act', () => notFound('Reservation not found.'));
  // routes/reservationRoutes.js PATCH /:reservationId/checkin — front-desk right; a stay paid in the app is refused 409 QR_CHECKIN_REQUIRED; only CONFIRMED; { success, reservation }
  route('PATCH', /^\/api\/reservations\/([^/]+)\/checkin$/, 'reservation-act', (m) => {
    if (!actsFor(...RESERVATION_WORK)) return NOT_PERMITTED;
    const row = findReservation(m[1]);
    if (!row) return notFound('Reservation not found.');
    if (row.escrowId && ['CONFIRMED', 'PENDING'].includes(row.status)) {
      return reply(409, { success: false, code: 'QR_CHECKIN_REQUIRED', message: 'This stay is paid in Azaman. Scan the guest\'s check-in QR to check them in.' });
    }
    if (row.status === 'CHECKED_IN') return ok({ success: true, reservation: bare(row) });
    if (row.status !== 'CONFIRMED') return reply(409, { success: false, code: 'RESERVATION_NOT_CHECKIN_READY', message: `Reservation is ${row.status}, cannot check in.` });
    Object.assign(row, { status: 'CHECKED_IN', checkedInAt: nowIso(), updatedAt: nowIso() });
    return ok({ success: true, reservation: bare(row) });
  });
  // routes/reservationRoutes.js PATCH /:reservationId/checkout — front-desk right; only CHECKED_IN; { success, reservation }
  route('PATCH', /^\/api\/reservations\/([^/]+)\/checkout$/, 'reservation-act', (m) => {
    if (!actsFor(...RESERVATION_WORK)) return NOT_PERMITTED;
    const row = findReservation(m[1]);
    if (!row) return notFound('Reservation not found.');
    if (row.status === 'CHECKED_OUT') return ok({ success: true, reservation: bare(row) });
    if (row.status !== 'CHECKED_IN') return reply(409, { success: false, message: `Reservation is ${row.status}, cannot check out.` });
    Object.assign(row, { status: 'CHECKED_OUT', checkedOutAt: nowIso(), updatedAt: nowIso() });
    return ok({ success: true, reservation: bare(row) });
  });
  // routes/reservationRoutes.js PATCH /:reservationId/no-show — front-desk right; only CONFIRMED and only once its end has passed (a paid stay: from noon on its check-out day); { success, reservation }
  route('PATCH', /^\/api\/reservations\/([^/]+)\/no-show$/, 'reservation-act', (m) => {
    if (!actsFor(...RESERVATION_WORK)) return NOT_PERMITTED;
    const row = findReservation(m[1]);
    if (!row) return notFound('Reservation not found.');
    if (row.status === 'NO_SHOW') return ok({ success: true, reservation: bare(row) });
    if (row.status !== 'CONFIRMED') return reply(409, { success: false, message: `Reservation is ${row.status}, cannot mark no-show.` });
    if (row.checkedInAt || new Date(row.endDatetime).getTime() >= Date.now()) {
      return reply(409, { success: false, message: row.escrowId ? 'A paid stay can be marked no-show from noon on its check-out day.' : 'Reservation cannot be marked no-show before its end time.' });
    }
    const penalised = Number(row.noShowPenaltyPct) > 0 || Number(row.noShowPenaltyUsdc) > 0;
    Object.assign(row, { status: 'NO_SHOW', penaltyChargedAt: penalised ? nowIso() : null, penaltyAmountUsdc: penalised ? 0 : null, updatedAt: nowIso() });
    return ok({ success: true, reservation: bare(row) });
  });
  // routes/businessOSRoutes.js POST /reservations/:id/propose-reschedule — requirePermission('reservations.manage'); the server reads proposedStartDatetime, proposedEndDatetime and message
  // (the page sends businessNotes, which it ignores); { success, reservation }
  route('POST', /^\/api\/business-os\/reservations\/([^/]+)\/propose-reschedule$/, 'reservation-act', permitted(['reservations.manage'], (m, body) => {
    if (!body.proposedStartDatetime) return invalid('proposedStartDatetime is required.');
    const row = findReservation(m[1]);
    if (!row) return notFound('Reservation not found.');
    if (row.status !== 'PENDING' && row.status !== 'CONFIRMED') return invalid('Can only reschedule PENDING or CONFIRMED reservations.');
    if (row.escrowId) return reply(409, { success: false, code: 'PAID_DATES_FIXED', message: 'This booking is paid in Azaman, so its dates can\'t be moved. Cancel it (the guest gets the price back) and book the new dates.' });
    Object.assign(row, {
      proposedStartDatetime: new Date(body.proposedStartDatetime).toISOString(),
      proposedEndDatetime: body.proposedEndDatetime ? new Date(body.proposedEndDatetime).toISOString() : null,
      counterProposeMessage: body.message || null, counterProposedAt: nowIso(), updatedAt: nowIso(),
    });
    return ok({ success: true, reservation: bare(row) });
  }));
  // routes/businessOSRoutes.js POST /reservations/:id/respond-reschedule — requirePermission('reservations.manage'); { success, reservation, action: 'accepted' | 'rejected' }
  route('POST', /^\/api\/business-os\/reservations\/([^/]+)\/respond-reschedule$/, 'reservation-act', permitted(['reservations.manage'], (m, body) => {
    const row = findReservation(m[1]);
    if (!row) return notFound('Reservation not found.');
    if (!row.proposedStartDatetime) return invalid('No pending reschedule proposal.');
    const clear = { proposedStartDatetime: null, proposedEndDatetime: null, counterProposeMessage: null, counterProposedAt: null, updatedAt: nowIso() };
    if (body.accept) {
      if (row.escrowId) return reply(409, { success: false, code: 'PAID_DATES_FIXED', message: 'This booking is paid in Azaman, so its dates can\'t be moved. Cancel it (the guest gets the price back) and book the new dates.' });
      Object.assign(row, { startDatetime: row.proposedStartDatetime, endDatetime: row.proposedEndDatetime || row.endDatetime }, clear);
      return ok({ success: true, reservation: bare(row), action: 'accepted' });
    }
    Object.assign(row, clear);
    return ok({ success: true, reservation: bare(row), action: 'rejected' });
  }));
  // routes/businessOSRoutes.js PATCH /overbooking — requirePermission('settings.manage'); { success, allowOverbooking }
  route('PATCH', /^\/api\/business-os\/overbooking$/, 'reservation-act', permitted(['settings.manage'], (m, body) => {
    overbooking = !!body.allowed;
    return ok({ success: true, allowOverbooking: overbooking });
  }));
  // routes/businessOSRoutes.js GET /booking/dashboard — requirePermission('reservations.view').
  // The handler counts BusinessOrder rows with status 'PENDING' and 'CONFIRMED', which BusinessOrderStatus does not have, so Prisma refuses the query for everyone with a business
  // and wrap() answers 400 { success: false, message: <Prisma's text> }. The wording of that text is Prisma's and is not traceable here.
  route('GET', /^\/api\/business-os\/booking\/dashboard$/, 'booking-dashboard', permitted(['reservations.view'], () => reply(400, {
    success: false, message: prismaFault('prisma.businessOrder.count()', 'status', 'BusinessOrderStatus'),
  })));
  // routes/businessOSRoutes.js GET /availability/slots-preview?days= — requirePermission('reservations.view'); { success, slots: [{ date, dayName, open, windows }], allowOverbooking: true }.
  // `open` is true when a rule's dayOfWeek (an Int[] column) === the day's NAME (a string), which is never so: every day is closed with no windows. (Whether Prisma also refuses the orderBy on a list column is not traceable without the generated client.)
  route('GET', /^\/api\/business-os\/availability\/slots-preview$/, 'slots', permitted(['reservations.view'], (m, b, url) => {
    const days = parseInt(queryOf(url).get('days'), 10) || 7;
    const names = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const slots = Array.from({ length: days }, (_, d) => {
      const date = new Date(start); date.setDate(date.getDate() + d);
      const name = names[date.getDay()];
      return { date: date.toISOString().slice(0, 10), dayName: name.charAt(0) + name.slice(1).toLowerCase(), open: false, windows: [] };
    });
    return ok({ success: true, slots, allowOverbooking: true });
  }));

  // ── Orders ──────────────────────────────────────────────────────────────────
  // controllers/businessOrderController.js getOrder — GET /api/business/orders/:orderId: { success, order } (the order is NESTED under `order`, not the body).
  // order = the row (amountUsdc / amountGhs / currency, not `amount`) + customer { id, username, profilePictureUrl, azamanId } + product { id, name, slug, imageUrls } + escrow + ticket.
  // 404 when there is no such order; 403 'Not authorized to view this order.' unless the caller is the buyer or acts for the business with orders.view or orders.manage.
  route('GET', /^\/api\/business\/orders\/(?!stats$)([^/]+)$/, 'order-detail', (m) => {
    const order = findOrder(m[1]);
    if (!order) return notFound('Order not found.');
    if (!actsFor(...ORDER_READ)) return reply(403, { success: false, message: 'Not authorized to view this order.' });
    return ok({ success: true, order });
  });
  // controllers/businessOrderController.js markDelivered — PATCH /api/business/orders/:orderId/delivered — orders.manage (else 403); { success, order }
  // only a PAID order (an escrow-backed one only while its payment is held, else 409 ORDER_NOT_PAID); any other refusal is 400 { success: false, message }
  route('PATCH', /^\/api\/business\/orders\/([^/]+)\/delivered$/, 'order-act', (m, body) => {
    if (!actsFor(...ORDER_WORK)) return ORDERS_REFUSED;
    const order = findOrder(m[1]);
    if (!order) return invalid('Order not found.');
    if (order.escrow && !['FUNDED', 'IN_PROGRESS', 'PENDING_SETTLEMENT'].includes(order.escrow.status)) {
      return reply(409, { success: false, code: 'ORDER_NOT_PAID', message: 'This order is not paid (or its payment is no longer held), so it cannot be marked handed over.' });
    }
    if (order.status !== 'PAID') return invalid(`Order must be in PAID status to mark as delivered. Current status: ${order.status}.`);
    Object.assign(order, {
      status: 'DELIVERED', deliveredAt: nowIso(), deliveryNotes: body.deliveryNotes ? String(body.deliveryNotes).slice(0, 500) : null, updatedAt: nowIso(),
    });
    if (order.escrow) order.escrow.payeeSatisfied = true;
    return ok({ success: true, order });
  });
  // routes/businessOSRoutes.js POST /orders/bulk-status — requirePermission('orders.manage'); { success, updated, skipped }, or 409 { success: false, message, skipped } when none moved.
  // Only orders with NO escrow move, and only from the states that may reach the new one.
  route('POST', /^\/api\/business-os\/orders\/bulk-status$/, 'order-act', permitted(['orders.manage'], (m, body) => {
    const { orderIds, status } = body;
    if (!Array.isArray(orderIds) || !status) return invalid('orderIds (array) and status are required.');
    if (!['PAID', 'DELIVERED', 'COMPLETED', 'CANCELLED'].includes(status)) return invalid('Invalid status.');
    const from = { PAID: ['AWAITING_PAYMENT'], DELIVERED: ['PAID'], COMPLETED: ['PAID', 'DELIVERED'], CANCELLED: ['AWAITING_PAYMENT', 'PAID', 'DELIVERED'] }[status];
    const eligible = orders.filter((o) => orderIds.includes(o.id));
    const moving = eligible.filter((o) => !o.escrowId && from.includes(o.status));
    if (moving.length === 0 && eligible.length > 0) {
      return reply(409, {
        success: false, skipped: eligible.length,
        message: 'No order is in a state that allows this transition (escrow-owned, terminal or mismatched statuses are never bulk-overwritten).'
          + (status === 'CANCELLED' ? ' Escrow-backed orders must be cancelled via the refund path.' : ''),
      });
    }
    moving.forEach((o) => {
      Object.assign(o, { status, updatedAt: nowIso() });
      if (status === 'DELIVERED') o.deliveredAt = nowIso();
      if (status === 'COMPLETED') o.completedAt = nowIso();
      if (status === 'CANCELLED') o.cancelledAt = nowIso();
    });
    return ok({ success: true, updated: moving.length, skipped: eligible.length - moving.length });
  }));
  // routes/businessOSRoutes.js POST /orders/:id/refund — requirePermission('orders.refund'); needs a reason and an escrow; raises a dispute on the escrow: { success, escrow, orderRef }.
  // What utils/escrow.dispute returns is not traceable here; the escrow is sent as { id, status } only.
  route('POST', /^\/api\/business-os\/orders\/([^/]+)\/refund$/, 'order-act', permitted(['orders.refund'], (m, body) => {
    if (!body.reason) return invalid('A reason is required for refunds.');
    const order = findOrder(m[1]);
    if (!order) return notFound('Order not found.');
    if (!order.escrow) return invalid('No escrow linked to this order. Cannot process refund.');
    if (['REFUNDED', 'DISPUTED'].includes(order.escrow.status)) return invalid(`Escrow already ${order.escrow.status.toLowerCase()}.`);
    order.escrow.status = 'DISPUTED';
    Object.assign(order, { status: 'DISPUTED', updatedAt: nowIso() });
    return ok({ success: true, escrow: { id: order.escrow.id, status: 'DISPUTED' }, orderRef: order.orderRef });
  }));

  // ── Invoices ────────────────────────────────────────────────────────────────
  // controllers/businessInvoiceController.js listInvoices — GET /api/business/invoices: not an actor at all 404 'No business profile found.', lacking invoices.view / invoices.manage 403 'You do not have permission for this.';
  // { success, invoices, hasMore, nextCursor }; limit defaults to 20 and is capped at 50 (the page asks 100), newest first. Each invoice has customer { id, username, profilePictureUrl } (no azamanId), location { label }, table { label }, no lines.
  route('GET', /^\/api\/business\/invoices$/, 'invoice-list', invoiceGate(INVOICE_READ, (m, b, url) => {
    const p = queryOf(url);
    const take = Math.min(parseInt(p.get('limit'), 10) || 20, 50);
    const status = p.get('status');
    let rows = invoices.slice().sort((a, c) => (a.row.createdAt < c.row.createdAt ? 1 : -1));
    if (status) {
      if (!['DRAFT', 'SENT', 'PAID', 'VOIDED'].includes(status)) return invalid(prismaFault('prisma.businessInvoice.findMany()', 'status', 'InvoiceStatus'));
      rows = rows.filter((v) => v.row.status === status);
    }
    let from = 0;
    if (p.get('cursor')) {
      const at = rows.findIndex((v) => v.row.id === p.get('cursor'));
      if (at < 0) return invalid('Invoice not found.');
      from = at + 1;
    }
    const page = rows.slice(from, from + take + 1);
    const hasMore = page.length > take;
    const shown = hasMore ? page.slice(0, take) : page;
    return ok({ success: true, invoices: shown.map(listed), hasMore, nextCursor: hasMore ? page[take - 1].row.id : null });
  }));
  // controllers/businessInvoiceController.js lookupCustomer — GET /api/business/customers/lookup?azamanId= — invoices.manage; 404 'Customer not found.'; { success, customer: { id, username, profilePictureUrl, azamanId } }
  route('GET', /^\/api\/business\/customers\/lookup$/, 'customer-lookup', invoiceGate(INVOICE_WORK, (m, b, url) => {
    const azamanId = (queryOf(url).get('azamanId') || '').trim();
    const customer = azamanId ? CUSTOMERS.find((c) => c.azamanId === azamanId) : null;
    if (!customer) return notFound('Customer not found.');
    return ok({ success: true, customer: { ...slim(customer), azamanId: customer.azamanId } });
  }));
  // controllers/businessInvoiceController.js lookupByAzmId — GET /api/business/invoices/lookup/:azmId — invoices.manage; 400 unless it starts AZM-; 404; { success, customer: { id, username, displayName, profilePictureUrl, azamanId } }
  route('GET', /^\/api\/business\/invoices\/lookup\/([^/]+)$/, 'customer-lookup', invoiceGate(INVOICE_WORK, (m) => {
    if (!m[1].startsWith('AZM-')) return invalid('Valid AZM-ID required (AZM-XXXXXXXXX).');
    const customer = CUSTOMERS.find((c) => c.azamanId === m[1]);
    if (!customer) return notFound('Customer not found.');
    return ok({ success: true, customer: { id: customer.id, username: customer.username, displayName: customer.displayName, profilePictureUrl: customer.profilePictureUrl, azamanId: customer.azamanId } });
  }));
  // controllers/businessInvoiceController.js getInvoice — GET /api/business/invoices/:invoiceId — 404 'Invoice not found.'; 403 'Not authorized.' unless the buyer or acting for the business with invoices.view / invoices.manage;
  // { success, invoice } with lineItems, taxLines, review, customer { id, username, profilePictureUrl }, businessProfile, location { id, label, address }, table { id, label }
  route('GET', /^\/api\/business\/invoices\/([^/]+)$/, 'invoice-detail', (m) => {
    const v = findInvoice(m[1]);
    if (!v) return notFound('Invoice not found.');
    if (!actsFor(...INVOICE_READ)) return reply(403, { success: false, message: 'Not authorized.' });
    return ok({ success: true, invoice: detailed(v) });
  });
  // controllers/businessInvoiceController.js createInvoice — POST /api/business/invoices — invoices.manage; 400 'customerId required.'; the lines and taxes are worked out to 8 places (utils/exactInvoiceMath.js);
  // 201 { success, invoice } with lineItems and taxLines (no customer). Every refusal from the service is 400 { success: false, message }.
  route('POST', /^\/api\/business\/invoices$/, 'invoice-act', invoiceGate(INVOICE_WORK, (m, body) => {
    if (!body.customerId) return invalid('customerId required.');
    if (!Array.isArray(body.lineItems) || body.lineItems.length === 0) return invalid('At least one line item is required.');
    if (body.lineItems.length > 50) return invalid('Maximum 50 line items per invoice.');
    const customer = CUSTOMERS.find((c) => c.id === body.customerId);
    const bad = body.lineItems.find((l) => !(Number.isInteger(Number(l.quantity)) && Number(l.quantity) >= 1) || !(Number(l.unitPrice) >= 0));
    if (bad) return invalid(`line item '${String(bad.description || '').trim()}' quantity must be a positive integer and unitPrice a non-negative number.`);
    const badTax = (body.taxLines || []).find((t) => !String(t.name || '').trim() || !['FLAT', 'PERCENTAGE'].includes(t.type));
    if (badTax) return invalid(String(badTax.name || '').trim() ? `Unsupported tax line type for '${String(badTax.name).trim()}'.` : 'Tax line name is required.');
    if (!customer) return invalid('Customer not found.');
    const spec = ['DRAFT', CUSTOMERS.indexOf(customer), 0, body.lineItems.map((l) => [String(l.description || '').trim().slice(0, 200), Number(l.quantity), Number(l.unitPrice)]),
      (body.taxLines || []).map((t) => [String(t.name).trim().slice(0, 100), t.type, Number(t.value)]), { note: body.businessNote ? String(body.businessNote).slice(0, 500) : null, loc: !!body.locationId, table: body.tableId || null }];
    const built = buildInvoice(spec, ++seq);
    built.row.createdAt = nowIso(); built.row.updatedAt = nowIso();
    invoices.unshift(built);
    return created({ success: true, invoice: plain(built) });
  }));
  // controllers/businessInvoiceController.js sendInvoice — POST /api/business/invoices/:invoiceId/send — invoices.manage; DRAFT to SENT (already SENT answers the same); { success, invoice } with lines, taxes, customer; refusals 400 { success: false, message }
  route('POST', /^\/api\/business\/invoices\/([^/]+)\/send$/, 'invoice-act', invoiceGate(INVOICE_WORK, (m) => {
    const v = findInvoice(m[1]);
    if (!v) return invalid('Invoice not found.');
    if (v.row.status === 'SENT') return ok({ success: true, invoice: withCustomer(v) });
    if (v.row.status !== 'DRAFT') return invalid(`Cannot send invoice with status ${v.row.status}.`);
    Object.assign(v.row, { status: 'SENT', sentAt: nowIso(), updatedAt: nowIso() });
    return ok({ success: true, invoice: withCustomer(v) });
  }));
  // controllers/businessInvoiceController.js emailInvoice — POST /api/business/invoices/:invoiceId/email — invoices.manage; 404 'Invoice not found.'; 400 when there is no address; { success, message: 'Invoice emailed to <address>' }
  route('POST', /^\/api\/business\/invoices\/([^/]+)\/email$/, 'invoice-act', invoiceGate(INVOICE_WORK, (m, body) => {
    const v = findInvoice(m[1]);
    if (!v) return notFound('Invoice not found.');
    const to = body.email || v.customer.email;
    if (!to) return invalid('No email address available for this customer.');
    return ok({ success: true, message: `Invoice emailed to ${to}` });
  }));
  // controllers/businessInvoiceController.js voidInvoice — POST /api/business/invoices/:invoiceId/void — needs invoices.void (not invoices.manage); DRAFT or SENT to VOIDED; a reason is neither read nor stored; { success, invoice } (the row only)
  route('POST', /^\/api\/business\/invoices\/([^/]+)\/void$/, 'invoice-act', invoiceGate(INVOICE_VOID, (m) => {
    const v = findInvoice(m[1]);
    if (!v) return invalid('Invoice not found.');
    if (v.row.status === 'VOIDED') return ok({ success: true, invoice: v.row });
    if (!['DRAFT', 'SENT'].includes(v.row.status)) return invalid(`Cannot void invoice with status ${v.row.status}.`);
    Object.assign(v.row, { status: 'VOIDED', voidedAt: nowIso(), updatedAt: nowIso() });
    return ok({ success: true, invoice: v.row });
  }));
  // routes/businessOSRoutes.js GET /invoices/recurring — requirePermission('invoices.view'). The handler selects `full_name` on the customer, a column User does not have,
  // so Prisma refuses the query and wrap() answers 400 { success: false, message: <Prisma's text> } for everyone with a business.
  route('GET', /^\/api\/business-os\/invoices\/recurring$/, 'recurring', permitted(['invoices.view'], () => reply(400, {
    success: false, message: '\nInvalid `prisma.businessInvoice.findMany()` invocation:\n\n\nUnknown field `full_name` for select statement on model `User`.',
  })));
  // routes/businessOSRoutes.js POST /invoices/:id/enable-recurring — requirePermission('invoices.manage'); interval DAILY|WEEKLY|MONTHLY|QUARTERLY|YEARLY else 400 'Invalid interval.'; { success, invoice } with lineItems
  route('POST', /^\/api\/business-os\/invoices\/([^/]+)\/enable-recurring$/, 'invoice-act', permitted(['invoices.manage'], (m, body) => {
    if (!['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'].includes(body.interval)) return invalid('Invalid interval.');
    const v = findInvoice(m[1]);
    if (!v) return invalid('Record to update not found.');
    const next = new Date();
    ({ DAILY: () => next.setDate(next.getDate() + 1), WEEKLY: () => next.setDate(next.getDate() + 7), MONTHLY: () => next.setMonth(next.getMonth() + 1), QUARTERLY: () => next.setMonth(next.getMonth() + 3), YEARLY: () => next.setFullYear(next.getFullYear() + 1) })[body.interval]();
    Object.assign(v.row, { isRecurring: true, recurringInterval: body.interval, recurringNextDate: next.toISOString(), updatedAt: nowIso() });
    return ok({ success: true, invoice: { ...v.row, lineItems: v.lineItems } });
  }));
  // routes/businessOSRoutes.js POST /invoices/:id/disable-recurring — requirePermission('invoices.manage'); { success, invoice } (the row only)
  route('POST', /^\/api\/business-os\/invoices\/([^/]+)\/disable-recurring$/, 'invoice-act', permitted(['invoices.manage'], (m) => {
    const v = findInvoice(m[1]);
    if (!v) return invalid('Record to update not found.');
    Object.assign(v.row, { isRecurring: false, recurringInterval: null, recurringNextDate: null, updatedAt: nowIso() });
    return ok({ success: true, invoice: v.row });
  }));
  // routes/businessOSRoutes.js POST /invoices/process-recurring — requirePermission('invoices.manage'); { success, generated, invoices: [{ id, ref }] }; a due template that has tax lines fails (the clone writes `label` and `amount`, which tax lines do not have): 400
  route('POST', /^\/api\/business-os\/invoices\/process-recurring$/, 'invoice-act', permitted(['invoices.manage'], () => {
    const due = invoices.filter((v) => v.row.isRecurring && v.row.recurringNextDate && new Date(v.row.recurringNextDate) <= new Date() && ['PAID', 'SENT'].includes(v.row.status));
    if (due.some((v) => v.taxLines.length)) return invalid('\nInvalid `prisma.businessInvoice.create()` invocation:\n\n\nUnknown argument `label`. Available options are listed in green.');
    return ok({ success: true, generated: 0, invoices: [] });
  }));
  // routes/businessOSRoutes.js GET /invoices/:id/pdf — requirePermission('invoices.view'), and the handler only finds the OWNER's invoices. The page calls it with a raw fetch and the
  // header "Bearer <localStorage azaman_token>"; the portal keeps its token in memory, so that is "Bearer null" and middleware/authMiddleware.js protect answers 401.
  route('GET', /^\/api\/business-os\/invoices\/([^/]+)\/pdf$/, 'invoice-pdf', () => reply(401, { success: false, message: 'Not authorized: Invalid token.' }));
  // routes/businessTaxPresetCanonicalRoutes.js POST /tax-presets — requirePermission('settings.manage'); 400 INVALID_TAX_PRESET messages from services/businessTaxPresetService.js; 201 { success, preset }
  const checkPreset = (input, partial) => {
    const out = {};
    if (!partial || input.name !== undefined) {
      const name = String(input.name ?? '').trim();
      if (!name) return 'name is required.';
      if (name.length > 100) return 'name must be 100 characters or fewer.';
      out.name = name;
    }
    if (!partial || input.type !== undefined) {
      if (!['PERCENTAGE', 'FLAT'].includes(input.type)) return 'type must be PERCENTAGE or FLAT.';
      out.type = input.type;
    }
    if (!partial || input.value !== undefined) {
      const n = Number(input.value);
      if (!Number.isFinite(n) || n < 0) return 'value must be a finite non-negative number.';
      out.value = n;
    }
    if (input.isDefault !== undefined || !partial) out.isDefault = Boolean(input.isDefault);
    return out;
  };
  const presetFault = (message) => reply(400, { success: false, message, code: 'INVALID_TAX_PRESET' });
  route('POST', /^\/api\/business-os\/tax-presets$/, 'tax-act', permitted(['settings.manage'], (m, body) => {
    const out = checkPreset(body, false);
    if (typeof out === 'string') return presetFault(out);
    if (out.isDefault) taxPresets.forEach((t) => { t.isDefault = false; });
    const preset = { id: `tax-${++seq}`, businessProfileId: BIZ, ...out, createdAt: nowIso(), updatedAt: nowIso() };
    taxPresets.push(preset);
    return created({ success: true, preset });
  }));
  // routes/businessTaxPresetCanonicalRoutes.js PATCH /tax-presets/:id — requirePermission('settings.manage'); 404 TAX_PRESET_NOT_FOUND; { success, preset }
  route('PATCH', /^\/api\/business-os\/tax-presets\/([^/]+)$/, 'tax-act', permitted(['settings.manage'], (m, body) => {
    const out = checkPreset(body, true);
    if (typeof out === 'string') return presetFault(out);
    if (Object.keys(out).length === 0) return presetFault('At least one field is required.');
    const preset = taxPresets.find((t) => t.id === m[1]);
    if (!preset) return reply(404, { success: false, message: 'Tax preset not found.', code: 'TAX_PRESET_NOT_FOUND' });
    if (out.isDefault === true) taxPresets.forEach((t) => { if (t.id !== preset.id) t.isDefault = false; });
    Object.assign(preset, out, { updatedAt: nowIso() });
    return ok({ success: true, preset });
  }));
  // routes/businessTaxPresetCanonicalRoutes.js DELETE /tax-presets/:id — requirePermission('settings.manage'); { success, message: 'Tax preset deleted.' }
  route('DELETE', /^\/api\/business-os\/tax-presets\/([^/]+)$/, 'tax-act', permitted(['settings.manage'], (m) => {
    const at = taxPresets.findIndex((t) => t.id === m[1]);
    if (at < 0) return reply(404, { success: false, message: 'Tax preset not found.', code: 'TAX_PRESET_NOT_FOUND' });
    taxPresets.splice(at, 1);
    return ok({ success: true, message: 'Tax preset deleted.' });
  }));

  // ── Menu sections, products, kitchen stock ──────────────────────────────────
  // controllers/catalogSectionController.js listMySections — GET /api/business/catalog/sections — acting for the business with a menu or retail right, else 404 'Business profile not found.';
  // { success, sections } (an object, not an array; the server ignores ?locationId); each section carries `products` (active and available ones, most ordered first)
  route('GET', /^\/api\/business\/catalog\/sections$/, 'sections', (m) => {
    if (!actsFor(...SECTION_READ)) return notFound('Business profile not found.');
    return ok({
      success: true,
      sections: sections.filter((s) => s.isActive).sort((a, c) => a.displayOrder - c.displayOrder).map((s) => ({
        ...s, products: products.filter((p) => p.catalogSectionId === s.id && p.isActive && p.isAvailable).sort((a, c) => c.totalOrders - a.totalOrders),
      })),
    });
  });
  // controllers/catalogSectionController.js createSection — POST /api/business/catalog/sections — menu.manage or retail.manage, else 404 'Business profile not found.'; 400 'Section name is required.'; 201 { success, section }
  route('POST', /^\/api\/business\/catalog\/sections$/, 'section-act', (m, body) => {
    if (!actsFor(...SECTION_WORK)) return notFound('Business profile not found.');
    if (!body.name || !String(body.name).trim()) return invalid('Section name is required.');
    const section = {
      id: `sec-${++seq}`, businessProfileId: BIZ, locationId: body.locationId || null, name: String(body.name).trim().slice(0, 100),
      description: body.description ? String(body.description).trim().slice(0, 300) : null, displayOrder: parseInt(body.displayOrder, 10) || 0,
      availableFrom: body.availableFrom || null, availableTo: body.availableTo || null, imageUrl: body.imageUrl || null,
      isActive: true, taxonomy: 'UNMAPPED', createdAt: nowIso(), updatedAt: nowIso(),
    };
    sections.push(section);
    return created({ success: true, section });
  });
  // controllers/catalogSectionController.js updateSection — PATCH /api/business/catalog/sections/:sectionId — same right; only name, description, displayOrder, availableFrom, availableTo, imageUrl, isActive are taken; 404 'Section not found.'; { success, section }
  route('PATCH', /^\/api\/business\/catalog\/sections\/([^/]+)$/, 'section-act', (m, body) => {
    if (!actsFor(...SECTION_WORK)) return notFound('Business profile not found.');
    const section = sections.find((s) => s.id === m[1]);
    if (!section) return notFound('Section not found.');
    for (const key of ['name', 'description', 'displayOrder', 'availableFrom', 'availableTo', 'imageUrl', 'isActive']) if (key in body) section[key] = body[key];
    if (body.name) section.name = String(body.name).trim().slice(0, 100);
    section.updatedAt = nowIso();
    return ok({ success: true, section });
  });
  // controllers/catalogSectionController.js deleteSection — DELETE /api/business/catalog/sections/:sectionId — same right; its products are un-sectioned and the section is switched off; { success, message: 'Section removed.' }
  route('DELETE', /^\/api\/business\/catalog\/sections\/([^/]+)$/, 'section-act', (m) => {
    if (!actsFor(...SECTION_WORK)) return notFound('Business profile not found.');
    const section = sections.find((s) => s.id === m[1]);
    if (!section) return notFound('Section not found.');
    products.forEach((p) => { if (p.catalogSectionId === section.id) p.catalogSectionId = null; });
    section.isActive = false;
    return ok({ success: true, message: 'Section removed.' });
  });
  // controllers/businessProductController.js createProduct — POST /api/business/products — 400 'name and priceUsdc are required.' first, then menu.manage or retail.manage else 403 'You do not own a business profile.';
  // services/businessProductService.js validation (400 { success: false, message }); 201 { success, product } (the product is NESTED under `product`)
  const CATEGORIES = ['FREELANCE_SERVICES', 'RETAIL', 'FOOD_BEVERAGE', 'TECHNOLOGY', 'REAL_ESTATE', 'EDUCATION', 'HEALTH_WELLNESS', 'ENTERTAINMENT', 'LOGISTICS', 'FINANCIAL_SERVICES', 'OTHER'];
  const checkProduct = (b, partial) => {
    const out = {};
    if (b.name !== undefined || !partial) {
      const name = String(b.name || '').trim();
      if (name.length < 2 || name.length > 200) return 'name must be 2–200 chars.';
      out.name = name;
    }
    if (b.priceUsdc !== undefined || !partial) {
      const price = Number(b.priceUsdc);
      if (!Number.isFinite(price) || price <= 0) return 'priceUsdc must be a positive finite number.';
      out.priceUsdc = price;
    }
    if (b.imageUrls !== undefined) {
      if (!Array.isArray(b.imageUrls) || !b.imageUrls.every((u) => typeof u === 'string')) return 'imageUrls must be an array of strings.';
      out.imageUrls = b.imageUrls;
    }
    if (b.description !== undefined) out.description = b.description ? String(b.description) : null;
    if (b.category !== undefined) {
      if (b.category != null && !CATEGORIES.includes(b.category)) return `category must be one of: ${CATEGORIES.join(', ')}`;
      out.category = b.category || null;
    }
    if (b.tags !== undefined) {
      if (!Array.isArray(b.tags) || !b.tags.every((t) => typeof t === 'string')) return 'tags must be an array of strings.';
      out.tags = b.tags.map((t) => t.trim()).filter(Boolean).slice(0, 30);
    }
    for (const key of ['calorieCount', 'preparationMins']) {
      if (b[key] !== undefined) {
        if (b[key] === null || b[key] === '') out[key] = null;
        else if (!Number.isInteger(Number(b[key])) || Number(b[key]) < 0 || Number(b[key]) > 100000) return `${key} must be a non-negative integer.`;
        else out[key] = Number(b[key]);
      }
    }
    for (const [key, label] of [['variants', 'variants'], ['modifierGroups', 'modifierGroups']]) {
      if (b[key] !== undefined) {
        if (!Array.isArray(b[key])) return `${label} must be an array.`;
        for (const [k, row] of b[key].entries()) {
          if (!row || typeof row !== 'object' || String(row.name ?? '').trim().length < 1 || String(row.name ?? '').trim().length > 100) return `${label}[${k}].name must be 1–100 chars.`;
        }
        out[key] = b[key];
      }
    }
    if (b.catalogSectionId !== undefined) out.catalogSectionId = b.catalogSectionId && sections.some((s) => s.id === b.catalogSectionId) ? b.catalogSectionId : null;
    if (b.locationId !== undefined) out.locationId = b.locationId === LOC.id ? LOC.id : null;
    if (b.deliveryTerms !== undefined) out.deliveryTerms = b.deliveryTerms ? String(b.deliveryTerms) : null;
    if (b.estimatedDelivery !== undefined) out.estimatedDelivery = b.estimatedDelivery ? String(b.estimatedDelivery) : null;
    if (b.isAvailable !== undefined) out.isAvailable = !!b.isAvailable;
    return out;
  };
  const productRefusal = reply(403, { success: false, message: 'You do not own a business profile.' });
  route('POST', /^\/api\/business\/products$/, 'product-act', (m, body) => {
    if (!body.name || body.priceUsdc === undefined || body.priceUsdc === null) return invalid('name and priceUsdc are required.');
    if (!actsFor(...PRODUCT_WORK)) return productRefusal;
    const out = checkProduct(body, false);
    if (typeof out === 'string') return invalid(out);
    const made = product(`prod-${++seq}`, out.name, out.priceUsdc, { age: 0 });
    Object.assign(made, { imageUrls: [], category: null, variants: [], modifierGroups: [], tags: [], createdAt: nowIso(), updatedAt: nowIso() }, out);
    products.unshift(made);
    return created({ success: true, product: made });
  });
  // controllers/businessProductController.js updateProduct — PATCH /api/business/products/:productId — menu.manage or retail.manage else 403 'You do not own a business profile.'; 400 { success: false, message } for a missing product or a bad value; { success, product }
  route('PATCH', /^\/api\/business\/products\/([^/]+)$/, 'product-act', (m, body) => {
    if (!actsFor(...PRODUCT_WORK)) return productRefusal;
    const row = findProduct(m[1]);
    if (!row) return invalid('Product not found.');
    const allowed = ['name', 'description', 'priceUsdc', 'imageUrls', 'category', 'isActive', 'catalogSectionId', 'tags', 'calorieCount', 'preparationMins', 'variants', 'modifierGroups', 'locationId', 'deliveryTerms', 'estimatedDelivery', 'isAvailable'];
    const picked = Object.fromEntries(Object.entries(body).filter(([k]) => allowed.includes(k)));
    const out = checkProduct(picked, true);
    if (typeof out === 'string') return invalid(out);
    if ('isActive' in picked) out.isActive = !!picked.isActive;
    if (Object.keys(out).length === 0) return invalid('No valid fields to update.');
    Object.assign(row, out, { updatedAt: nowIso() });
    return ok({ success: true, product: row });
  });
  // controllers/businessProductController.js deleteProduct — DELETE /api/business/products/:productId — same right; a product with open orders is refused 400; otherwise it is only switched off (never removed): { success, product, message: 'Product deactivated.' }
  route('DELETE', /^\/api\/business\/products\/([^/]+)$/, 'product-act', (m) => {
    if (!actsFor(...PRODUCT_WORK)) return productRefusal;
    const row = findProduct(m[1]);
    if (!row) return invalid('Product not found.');
    if (orders.some((o) => o.productId === row.id && !['COMPLETED', 'REFUNDED', 'CANCELLED'].includes(o.status))) {
      return invalid('Cannot delete a product with active orders. Mark it inactive instead.');
    }
    row.isActive = false;
    row.updatedAt = nowIso();
    return ok({ success: true, product: row, message: 'Product deactivated.' });
  });
  // routes/businessOSRoutes.js POST /restaurant/toggle-86 — requirePermission('restaurant.menu.manage'); the service reads `is86ed` (the page sends `isSoldOut`, so it is undefined and the product is always put BACK on sale); { success, product }
  route('POST', /^\/api\/business-os\/restaurant\/toggle-86$/, 'soldout-act', permitted(['restaurant.menu.manage'], (m, body) => {
    const row = findProduct(body.productId);
    if (!row) return invalid('Product not found.');
    row.isAvailable = !body.is86ed;
    row.updatedAt = nowIso();
    return ok({ success: true, product: row });
  }));
  // routes/businessOSRoutes.js GET /restaurant/inventory — requirePermission('restaurant.inventory.view'); { success, items } (an object, not an array); each item has isLowStock, isOutOfStock, totalCostGhs and recipeIngredients [{ ..., product: { name, id } }]; the field is `currentStock`, not `quantity`
  route('GET', /^\/api\/business-os\/restaurant\/inventory$/, 'inventory', permitted(['restaurant.inventory.view'], () => ok({
    success: true,
    items: inventory.filter((it) => it.isActive).map((it) => ({
      ...it,
      recipeIngredients: links.filter((l) => l.inventoryItemId === it.id).map((l) => ({ ...l, product: { name: (findProduct(l.productId) || {}).name, id: l.productId } })),
      isLowStock: it.currentStock <= it.minimumStock, isOutOfStock: it.currentStock <= 0, totalCostGhs: r8(it.currentStock * it.costPerUnit),
    })).sort((a, c) => String(a.category).localeCompare(String(c.category)) || a.name.localeCompare(c.name)),
  })));
  // routes/businessOSRoutes.js GET /restaurant/recipes — requirePermission('restaurant.inventory.view'); { success, products: [{ id, name, priceUsdc, ingredients: [{ id, inventoryItemId, inventoryItemName, unit, quantityRequired, costGhs }], totalCostGhs }] }
  // (a LIST of every product, not an object keyed by product id)
  route('GET', /^\/api\/business-os\/restaurant\/recipes$/, 'recipes', permitted(['restaurant.inventory.view'], () => ok({
    success: true,
    products: products.map((p) => {
      const ingredients = links.filter((l) => l.productId === p.id).map((l) => {
        const item = inventory.find((it) => it.id === l.inventoryItemId);
        return { id: l.id, inventoryItemId: l.inventoryItemId, inventoryItemName: item.name, unit: item.unit, quantityRequired: l.quantityRequired, costGhs: r8(l.quantityRequired * item.costPerUnit) };
      });
      return { id: p.id, name: p.name, priceUsdc: p.priceUsdc, ingredients, totalCostGhs: r8(ingredients.reduce((s, i) => s + i.costGhs, 0)) };
    }),
  })));
  // routes/businessOSRoutes.js POST /restaurant/recipes/:productId/link — requirePermission('restaurant.inventory.manage'); 400 / 404 messages as in the handler; { success, link }
  route('POST', /^\/api\/business-os\/restaurant\/recipes\/([^/]+)\/link$/, 'recipe-act', permitted(['restaurant.inventory.manage'], (m, body) => {
    if (!body.inventoryItemId || typeof body.inventoryItemId !== 'string') return invalid('inventoryItemId is required');
    const qty = Number(body.quantityRequired);
    if (!Number.isFinite(qty) || qty <= 0 || Math.abs(qty * 1e8 - Math.round(qty * 1e8)) > 1e-6) return invalid('quantityRequired must be a positive number with at most 8 decimal places');
    if (!findProduct(m[1])) return notFound('Product not found');
    if (!inventory.some((it) => it.id === body.inventoryItemId)) return notFound('Inventory item not found');
    let link = links.find((l) => l.productId === m[1] && l.inventoryItemId === body.inventoryItemId);
    if (link) link.quantityRequired = qty;
    else { link = { id: uid(7, ++seq), productId: m[1], inventoryItemId: body.inventoryItemId, quantityRequired: qty }; links.push(link); }
    return ok({ success: true, link });
  }));
  // routes/businessOSRoutes.js DELETE /restaurant/recipes/:productId/link/:itemId — requirePermission('restaurant.inventory.manage'); 404 'Recipe link not found'; { success }
  route('DELETE', /^\/api\/business-os\/restaurant\/recipes\/([^/]+)\/link\/([^/]+)$/, 'recipe-act', permitted(['restaurant.inventory.manage'], (m) => {
    if (!findProduct(m[1])) return notFound('Product not found');
    if (!inventory.some((it) => it.id === m[2])) return notFound('Inventory item not found');
    const at = links.findIndex((l) => l.productId === m[1] && l.inventoryItemId === m[2]);
    if (at < 0) return notFound('Recipe link not found');
    links.splice(at, 1);
    return ok({ success: true });
  }));

  // ── Retail inventory ────────────────────────────────────────────────────────
  // Every retail route is requirePermission('retail.view') to read, ('retail.manage') to change.
  // routes/businessOSRoutes.js GET /retail/suppliers — retail.view; { success, suppliers } by name
  route('GET', /^\/api\/business-os\/retail\/suppliers$/, 'suppliers', permitted(['retail.view'], () => ok({
    success: true, suppliers: suppliers.slice().sort((a, c) => a.name.localeCompare(c.name)),
  })));
  // routes/businessOSRoutes.js POST /retail/suppliers — retail.manage; 400 'Supplier name is required.'; { success, supplier } (status 200)
  route('POST', /^\/api\/business-os\/retail\/suppliers$/, 'supplier-act', permitted(['retail.manage'], (m, body) => {
    if (!body.name) return invalid('Supplier name is required.');
    const supplier = {
      id: `sup-${++seq}`, businessProfileId: BIZ, name: body.name, contactName: body.contactName ?? null, email: body.email ?? null, phone: body.phone ?? null,
      address: body.address ?? null, notes: body.notes ?? null, isActive: true, createdAt: nowIso(), updatedAt: nowIso(),
    };
    suppliers.push(supplier);
    return ok({ success: true, supplier });
  }));
  // routes/businessOSRoutes.js PATCH /retail/suppliers/:id — retail.manage; { success, supplier }; a supplier that is not this business's is refused by Prisma (400, its own text)
  route('PATCH', /^\/api\/business-os\/retail\/suppliers\/([^/]+)$/, 'supplier-act', permitted(['retail.manage'], (m, body) => {
    const supplier = suppliers.find((s) => s.id === m[1]);
    if (!supplier) return invalid('\nInvalid `prisma.supplier.update()` invocation:\n\n\nAn operation failed because it depends on one or more records that were required but not found. Record to update not found.');
    Object.assign(supplier, body, { updatedAt: nowIso() });
    return ok({ success: true, supplier });
  }));
  // routes/businessOSRoutes.js DELETE /retail/suppliers/:id — retail.manage; { success }
  route('DELETE', /^\/api\/business-os\/retail\/suppliers\/([^/]+)$/, 'supplier-act', permitted(['retail.manage'], (m) => {
    const at = suppliers.findIndex((s) => s.id === m[1]);
    if (at < 0) return invalid('\nInvalid `prisma.supplier.delete()` invocation:\n\n\nAn operation failed because it depends on one or more records that were required but not found. Record to delete does not exist.');
    suppliers.splice(at, 1);
    return ok({ success: true });
  }));
  // routes/businessOSRoutes.js GET /retail/purchase-orders — retail.view; { success, purchaseOrders } newest first (100 at most), each with supplier and items
  route('GET', /^\/api\/business-os\/retail\/purchase-orders$/, 'purchase-orders', permitted(['retail.view'], () => ok({
    success: true,
    purchaseOrders: purchaseOrders.slice().sort((a, c) => (a.createdAt < c.createdAt ? 1 : -1)).slice(0, 100).map((po) => ({ ...po, supplier: suppliers.find((s) => s.id === po.supplierId) || null })),
  })));
  // routes/businessOSRoutes.js POST /retail/purchase-orders — retail.manage; supplier and at least one item required (400); status SUBMITTED; poNumber PO-00001...; { success, purchaseOrder } with supplier and items
  route('POST', /^\/api\/business-os\/retail\/purchase-orders$/, 'purchase-order-act', permitted(['retail.manage'], (m, body) => {
    if (!body.supplierId) return invalid('Supplier is required.');
    if (!Array.isArray(body.items) || body.items.length === 0) return invalid('At least one item is required.');
    const supplier = suppliers.find((s) => s.id === body.supplierId);
    if (!supplier) return invalid('Supplier not found.');
    const ids = [...new Set(body.items.map((i) => i.productId).filter(Boolean))];
    if (ids.some((id) => !findProduct(id))) return invalid('One or more products do not belong to this business.');
    const id = uid(8, ++seq);
    poSeq = Math.max(poSeq, purchaseOrders.length) + 1;
    const items = body.items.map((it) => {
      const quantity = parseInt(it.quantity, 10) || 1;
      const unitCost = parseFloat(it.unitCost) || 0;
      return { id: uid(9, ++seq), purchaseOrderId: id, productId: it.productId || null, productName: it.productName, sku: it.sku || null, quantity, unitCost, lineTotal: r8(quantity * unitCost), receivedQty: 0, createdAt: nowIso() };
    });
    const po = {
      id, businessProfileId: BIZ, poNumber: `PO-${String(poSeq).padStart(5, '0')}`, supplierId: body.supplierId, status: 'SUBMITTED',
      totalCost: r8(items.reduce((s, it) => s + it.lineTotal, 0)), notes: body.notes ?? null, expectedDate: body.expectedDate ? new Date(body.expectedDate).toISOString() : null,
      receivedDate: null, createdById: user().id, createdAt: nowIso(), updatedAt: nowIso(), items,
    };
    purchaseOrders.unshift(po);
    return ok({ success: true, purchaseOrder: { ...po, supplier } });
  }));
  // routes/businessOSRoutes.js PATCH /retail/purchase-orders/:id — retail.manage; DRAFT/SUBMITTED to RECEIVED or CANCELLED, RECEIVED and CANCELLED are final; receiving adds the quantities to the products' stock once; { success, purchaseOrder }
  route('PATCH', /^\/api\/business-os\/retail\/purchase-orders\/([^/]+)$/, 'purchase-order-act', permitted(['retail.manage'], (m, body) => {
    const transitions = { DRAFT: ['SUBMITTED', 'RECEIVED', 'CANCELLED'], SUBMITTED: ['RECEIVED', 'CANCELLED'], RECEIVED: [], CANCELLED: [] };
    if (body.status !== undefined && !Object.prototype.hasOwnProperty.call(transitions, body.status)) return invalid(`Unknown purchase order status: ${body.status}`);
    const po = purchaseOrders.find((p) => p.id === m[1]);
    if (!po) return notFound('Purchase order not found.');
    if (body.status !== undefined && body.status !== po.status && !transitions[po.status].includes(body.status)) return invalid(`Cannot move purchase order from ${po.status} to ${body.status}.`);
    if (body.status === 'RECEIVED') {
      if (po.status === 'RECEIVED') return invalid('Purchase order already received.');
      po.items.forEach((it) => { const p = it.productId && findProduct(it.productId); if (p) p.stockQty = (p.stockQty || 0) + it.quantity; });
      po.receivedDate = nowIso();
    }
    if (body.status !== undefined) po.status = body.status;
    if (body.notes !== undefined) po.notes = body.notes;
    if (body.expectedDate !== undefined) po.expectedDate = body.expectedDate ? new Date(body.expectedDate).toISOString() : null;
    po.updatedAt = nowIso();
    return ok({ success: true, purchaseOrder: { ...po, supplier: suppliers.find((s) => s.id === po.supplierId) || null } });
  }));
  // routes/businessOSRoutes.js GET /retail/stock-counts — retail.view; { success, stockCounts } newest first (50), each with items { id, stockCountId, productId, systemQty, countedQty, discrepancy, notes }
  route('GET', /^\/api\/business-os\/retail\/stock-counts$/, 'stock-counts', permitted(['retail.view'], () => ok({
    success: true, stockCounts: stockCounts.slice().sort((a, c) => (a.createdAt < c.createdAt ? 1 : -1)).slice(0, 50),
  })));
  // routes/businessOSRoutes.js POST /retail/stock-counts — retail.manage; opens a count of every active product whose stock is tracked; { success, stockCount }
  route('POST', /^\/api\/business-os\/retail\/stock-counts$/, 'stock-count-act', permitted(['retail.manage'], (m, body) => {
    const id = uid(10, ++seq);
    const number = nextNumber(stockCounts);
    const items = products.filter((p) => p.isActive && p.stockQty !== null).map((p) => ({
      id: uid(11, ++seq), stockCountId: id, productId: p.id, systemQty: p.stockQty || 0, countedQty: null, discrepancy: null, notes: null, createdAt: nowIso(),
    }));
    const count = {
      id, businessProfileId: BIZ, countNumber: `SC-${String(number).padStart(5, '0')}`, status: 'OPEN', notes: body.notes ?? null, createdById: user().id,
      reconciledAt: null, createdAt: nowIso(), updatedAt: nowIso(), items,
    };
    stockCounts.unshift(count);
    return ok({ success: true, stockCount: count });
  }));
  // routes/businessOSRoutes.js PATCH /retail/stock-counts/:id/items/:itemId — retail.manage; 404 'Stock count item not found.'; 400 once reconciled; { success, item }
  route('PATCH', /^\/api\/business-os\/retail\/stock-counts\/([^/]+)\/items\/([^/]+)$/, 'stock-count-act', permitted(['retail.manage'], (m, body) => {
    const count = stockCounts.find((c) => c.id === m[1]);
    const item = count && count.items.find((it) => it.id === m[2]);
    if (!item) return notFound('Stock count item not found.');
    if (count.status === 'RECONCILED') return invalid('This stock count has already been reconciled.');
    const has = body.countedQty !== null && body.countedQty !== undefined;
    item.countedQty = has ? parseInt(body.countedQty, 10) : null;
    item.discrepancy = has ? item.countedQty - item.systemQty : null;
    if (body.notes !== undefined) item.notes = body.notes;
    return ok({ success: true, item });
  }));
  // routes/businessOSRoutes.js POST /retail/stock-counts/:id/reconcile — retail.manage; writes the counted figures to the products and closes the count; 404 / 400 'Already reconciled.'; { success, stockCount }
  route('POST', /^\/api\/business-os\/retail\/stock-counts\/([^/]+)\/reconcile$/, 'stock-count-act', permitted(['retail.manage'], (m) => {
    const count = stockCounts.find((c) => c.id === m[1]);
    if (!count) return notFound('Stock count not found.');
    if (count.status === 'RECONCILED') return invalid('Already reconciled.');
    for (const it of count.items) {
      if (it.countedQty === null || it.countedQty === undefined) continue;
      const p = findProduct(it.productId);
      if (!p) return reply(400, { success: false, message: `Product ${it.productId} no longer belongs to this business — reconciliation aborted with no stock changes applied.` });
    }
    count.items.forEach((it) => { if (it.countedQty !== null && it.countedQty !== undefined) findProduct(it.productId).stockQty = it.countedQty; });
    Object.assign(count, { status: 'RECONCILED', reconciledAt: nowIso(), updatedAt: nowIso() });
    return ok({ success: true, stockCount: count });
  }));
  // routes/businessOSRoutes.js PATCH /retail/products/:id/barcode — retail.manage; sku, barcode, costPrice, stockQty, lowStockThreshold, supplierId; { success, product: { id, name, sku, barcode, costPrice, stockQty, lowStockThreshold, supplierId } }
  route('PATCH', /^\/api\/business-os\/retail\/products\/([^/]+)\/barcode$/, 'barcode-act', permitted(['retail.manage'], (m, body) => {
    const p = findProduct(m[1]);
    if (!p) return invalid('\nInvalid `prisma.businessProduct.update()` invocation:\n\n\nAn operation failed because it depends on one or more records that were required but not found. Record to update not found.');
    if (body.sku && products.some((o) => o.id !== p.id && o.sku === body.sku)) return invalid('\nInvalid `prisma.businessProduct.update()` invocation:\n\n\nUnique constraint failed on the fields: (`sku`)');
    for (const key of ['sku', 'barcode', 'costPrice', 'stockQty', 'lowStockThreshold', 'supplierId']) if (body[key] !== undefined) p[key] = body[key];
    p.updatedAt = nowIso();
    return ok({ success: true, product: { id: p.id, name: p.name, sku: p.sku, barcode: p.barcode, costPrice: p.costPrice, stockQty: p.stockQty, lowStockThreshold: p.lowStockThreshold, supplierId: p.supplierId } });
  }));

  // ── Reviews ─────────────────────────────────────────────────────────────────
  // routes/businessOSRoutes.js GET /marketing/reviews?rating=&source=&limit=&cursor= — requirePermission(['marketing.view', 'reviews.view', 'reviews.respond']);
  // { success, reviews: [{ id, rating, comment, photoUrls, createdAt, source, verified, hasOrderRef, customerName, customerAzamanId, location, ownerResponse, ownerResponseAt }], hasMore, nextCursor }; 50 a page (100 at most), newest first
  route('GET', /^\/api\/business-os\/marketing\/reviews$/, 'review-list', permitted(['marketing.view', 'reviews.view', 'reviews.respond'], (m, b, url) => {
    const p = queryOf(url);
    let rows = reviewRows;
    if (p.get('rating') !== null && p.get('rating') !== 'all') {
      const rating = Number(p.get('rating'));
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return invalid('Rating must be 1 to 5.');
      rows = rows.filter((r) => r.rating === rating);
    }
    if (p.get('source') !== null && p.get('source') !== 'all') {
      const sourceType = { order: 'ORDER', invoice: 'INVOICE', reservation: 'RESERVATION', transit: 'TRANSIT' }[String(p.get('source')).toLowerCase()];
      if (!sourceType) return invalid('Unknown review source.');
      rows = rows.filter((r) => r.sourceType === sourceType);
    }
    const take = Math.min(Math.max(parseInt(p.get('limit'), 10) || 50, 1), 100);
    let from = 0;
    if (p.get('cursor')) {
      const at = rows.findIndex((r) => r.id === p.get('cursor'));
      if (at < 0) return reply(400, { success: false, message: 'Record not found.' });
      from = at + 1;
    }
    const page = rows.slice(from, from + take + 1);
    const hasMore = page.length > take;
    const reviews = page.slice(0, take).map(feedRow);
    return ok({ success: true, reviews, hasMore, nextCursor: hasMore ? reviews[reviews.length - 1].id : null });
  }));
  // routes/businessOSRoutes.js POST /marketing/reviews/:id/respond — requirePermission(['marketing.publish', 'reviews.respond']); 400 { message: 'Response text required' } (no `success`); 404 { message: 'Review not found' }; { data: <the review row> } (no `success`)
  route('POST', /^\/api\/business-os\/marketing\/reviews\/([^/]+)\/respond$/, 'review-act', permitted(['marketing.publish', 'reviews.respond'], (m, body) => {
    if (!body.response || !String(body.response).trim()) return reply(400, { message: 'Response text required' });
    const row = reviewRows.find((r) => r.id === m[1]);
    if (!row) return reply(404, { message: 'Review not found' });
    Object.assign(row, { businessResponse: String(body.response).trim(), businessResponseAt: nowIso() });
    return ok({ data: rawReview(row) });
  }));
  // routes/businessOSRoutes.js POST /marketing/reviews/:id/flag — requirePermission(['marketing.publish', 'reviews.respond']); writes an audit entry whatever the id; { ok: true, message: 'Review flagged for admin review' }
  route('POST', /^\/api\/business-os\/marketing\/reviews\/([^/]+)\/flag$/, 'review-act', permitted(['marketing.publish', 'reviews.respond'], () => ok({ ok: true, message: 'Review flagged for admin review' })));

  // `user()` is the caller, for rows that record who made them.
  function user() { return who.user || { id: OWNER }; }

  return { routes };
}
