// e2e/standin/home.js
// =============================================================================
// A stand-in server for the home page and the "today" feeds.
//
// It answers AS THE SERVER DOES, not as a page would like: every answer is
// the real route's shape and every refusal the real route's rule, each named
// beside it. When a route changes, change it here. Test infrastructure only.
// =============================================================================

import { buildOrderRows, listOrders, orderStats } from './orderRows.js';
import { buildProductRows, buildTaxPresets, lowStock } from './catalogRows.js';
import { invoiceBook, invoiceStats } from './invoiceRows.js';

// routes/businessRoutes.js:58-70 — the rights the reservation, check-in and review counts are answered for.
const RESERVATION_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
const REVIEW_READ = ['marketing.view', 'reviews.view', 'reviews.respond'];

export function homeStandIn(q) {
  const as = q.get('as') || 'owner';
  const type = q.get('type') || 'RESTAURANT';
  const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));
  const empty = q.has('empty');

  const OWNER_ID = 20;
  const isOwner = as === 'owner';
  const isAdmin = as === 'admin';
  // `emp=3` signs in as the hotel's employee 3 (hotel.js: user 600 + n), who may have tasks of their own.
  const user = { id: isOwner ? OWNER_ID : q.has('emp') ? 600 + Number(q.get('emp')) : 77, role: isAdmin ? 'ADMIN' : 'USER' };
  // GET /api/business/me gives staff their employer's profile; `userId` is the
  // owner's, which is how the portal knows this person is not the owner.
  const bizProfile = {
    id: 'biz-1', bizId: 'BIZ-1', userId: OWNER_ID, businessName: q.has('fashion') && type === 'RETAIL' ? 'Studio Lane' : 'Chef Abby Kitchen',
    // `category` is the column the server sends; the portal maps it to a kind of business.
    category: type, business_type: type, businessType: type, kybStatus: 'VERIFIED',
    selfServiceDineIn: type === 'RESTAURANT',
  };
  const rights = isOwner || isAdmin
    ? ['*']
    : (q.get('rights') ?? 'orders.view,restaurant.kitchen.view,reservations.manage').split(',').filter(Boolean);
  const holds = (...keys) => rights.includes('*') || keys.some((k) => rights.includes(k));

  const today = new Date();
  const day = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d.toISOString(); };
  const inHours = (h) => new Date(Date.now() + h * 3600_000).toISOString();
  // The business's orders, built once, as the server sends them (see orderRows.js). commerce.js
  // answers the detail and the changes from these same rows (`who.orders`).
  const orders = buildOrderRows({ empty, bizId: bizProfile.id, bizName: bizProfile.businessName });
  // Its products and tax presets (catalogRows.js: counter.js lists them, commerce.js changes
  // them) and its invoices (invoiceRows.js: commerce.js lists and changes them), built once.
  const products = buildProductRows({ empty, bizId: bizProfile.id, bizName: bizProfile.businessName });
  const taxPresets = buildTaxPresets({ none: q.get('tax') === 'none', bizId: bizProfile.id });
  const book = invoiceBook({ empty, bizId: bizProfile.id });

  const ok = (body) => ({ status: 200, body });
  const need = (key) => ({ status: 403, body: { success: false, message: `You do not have permission to perform this action. Required: ${key}`, requiredPermission: key } });
  const minutesAgoIso = (m) => new Date(Date.now() - m * 60_000).toISOString();
  const ki = (order, n, name, quantity, station, status, modifiers = [], productId = null) => ({ id: `ki-${order}-${n}`, kitchenOrderId: order, productId, name, quantity, modifiers, station, status, bumpedAt: null, createdAt: minutesAgoIso(1) });
  const cooking = () => [
    { id: 'k1', businessProfileId: 'biz-1', locationId: 'loc-1', businessOrderId: null, ticketNumber: 7, tableNumber: 'Table 6', serverName: 'Akosua Asante', status: 'NEW', sentAt: minutesAgoIso(24), startedAt: null, readyAt: null, servedAt: null, station: 'HOT', prepTimeMinutes: 15, allergyAlerts: ['PEANUT'], specialInstructions: 'Starters first, then mains together', isRush: false, employeeId: null, createdAt: minutesAgoIso(24), updatedAt: minutesAgoIso(24), businessOrder: null,
      items: [ki('k1', 1, 'Jollof rice with grilled chicken', 2, 'GRILL', 'NEW', ['NO PEPPER'], 'p1'), ki('k1', 2, 'Kelewele', 1, 'FRY', 'NEW', ['EXTRA GINGER'], 'p4'), ki('k1', 3, 'Sobolo', 2, 'BAR', 'NEW', [], 'p7')] },
    { id: 'k2', businessProfileId: 'biz-1', locationId: 'loc-1', businessOrderId: null, ticketNumber: 8, tableNumber: 'Table 4', serverName: 'Kwame Nkansah', status: 'PREPARING', sentAt: minutesAgoIso(6), startedAt: minutesAgoIso(4), readyAt: null, servedAt: null, station: 'HOT', prepTimeMinutes: 12, allergyAlerts: [], specialInstructions: null, isRush: true, employeeId: 'emp-2', createdAt: minutesAgoIso(6), updatedAt: minutesAgoIso(4), businessOrder: null,
      items: [ki('k2', 1, 'Banku and tilapia', 1, 'GRILL', 'PREPARING', ['WELL DONE', 'EXTRA SHITO'], 'p3'), ki('k2', 2, 'Fresh pineapple juice', 2, 'BAR', 'READY', [], 'p8')] },
    { id: 'k3', businessProfileId: 'biz-1', locationId: 'loc-1', businessOrderId: null, ticketNumber: 9, tableNumber: null, serverName: null, status: 'NEW', sentAt: minutesAgoIso(2), startedAt: null, readyAt: null, servedAt: null, station: 'HOT', prepTimeMinutes: null, allergyAlerts: [], specialInstructions: null, isRush: false, employeeId: null, createdAt: minutesAgoIso(2), updatedAt: minutesAgoIso(2), businessOrder: null,
      items: [ki('k3', 1, 'Waakye special with fried egg, shito, gari, spaghetti, extra wele and a side of salad for the whole table', 1, null, 'NEW', [], 'p2')] },
  ];
  const refused = (message = 'You do not have permission for this.') => ({ status: 403, body: { success: false, message } });

  // [pattern, feed name for ?fail=, answer]. First match wins.
  const routes = [
    [/^\/api\/business-os\/duty-handovers\?kind=(ROOM|STOCK)$/, 'duty-handovers', (url) => {
      const right = url.endsWith('=ROOM') ? 'hotel.housekeeping.manage' : 'retail.manage';
      return !isAdmin && holds(right) ? ok({ success: true, offers: [], eligible: [], review: [] }) : need(right);
    }],
    // routes/configRoutes.js GET /api/config/money-actions — public; { success, actions: { <action>: boolean } }.
    // The stand-in runs them all; ?money=closed answers as the launch server does.
    [/\/api\/config\/money-actions/, 'config', () => ok({
      success: true,
      actions: Object.fromEntries(['payrollDisburse', 'earlyWageWithdraw', 'orderRefund', 'businessPayout', 'tripSettle', 'tripCancel']
        .map((name) => [name, q.get('money') !== 'closed'])),
    })],
    // routes/businessOSFinanceRoutes.js:81-84 — requirePermission('finance.view'); { data: mapDashboard(stats) }.
    // Money is USDC numbers (Decimal.toJSON is Number) over the last 30 days against the 30 before, with the
    // cedi rows apart in `nativeGhs` (strings); the server ignores ?days. A refusal names the key (middleware/requirePermission.js:267).
    [/\/api\/business-os\/finance\/dashboard/, 'money', () => (holds('finance.view')
      ? ok({ data: empty
        ? { revenue: 0, revenuePrevious: 0, revenueDelta: 0, expenses: 0, expensesPrevious: 0, expenseDelta: 0, netProfit: 0, previousNetProfit: 0, profit: { current: 0, previous: 0 }, totalEntries: 0,
          nativeGhs: { currency: 'GHS', revenue: { current: '0.00', previous: '0.00' }, expenses: { current: '0.00', previous: '0.00' }, profit: { current: '0.00', previous: '0.00' } } }
        : { revenue: 5681.26, revenuePrevious: 5680.25, revenueDelta: 0.02, expenses: 3271.16, expensesPrevious: 3100.4, expenseDelta: 5.5, netProfit: 2410.1, previousNetProfit: 2579.85, profit: { current: 2410.1, previous: 2579.85 }, totalEntries: 184,
          // The cedi rows of the same windows (businessLedgerService getDashboardStats `nativeGhs`), exact strings.
          nativeGhs: { currency: 'GHS', revenue: { current: '1250.00', previous: '980.00' }, expenses: { current: '120.00', previous: '0.00' }, profit: { current: '1130.00', previous: '980.00' } } } })
      : { status: 403, body: { success: false, message: 'You do not have permission to perform this action. Required: finance.view', requiredPermission: 'finance.view' } })],
    // routes/businessOSRoutes.js GET /finance/escrow-held — finance.view. The business's SmartEscrows still held
    // (tied to its orders, stays, trips or tabs), USDC: { data: { totalHeld, escrowCount, escrows } }, totalHeld a
    // Decimal (a number in JSON). It used to read a model the schema lacks and answer 400; checked against the
    // server on 30 Nov.
    [/\/api\/business-os\/finance\/escrow-held/, 'money', () => (holds('finance.view')
      ? ok({ success: true, data: empty
        ? { totalHeld: 0, escrowCount: 0, escrows: [] }
        : { totalHeld: 64.5, escrowCount: 3, escrows: [
          { id: 'esc-1', amountUsdc: 18, status: 'FUNDED' }, { id: 'esc-2', amountUsdc: 31.5, status: 'FUNDED' }, { id: 'esc-3', amountUsdc: 15, status: 'DISPUTED' },
        ] } })
      : { status: 403, body: { success: false, message: 'You do not have permission to perform this action. Required: finance.view', requiredPermission: 'finance.view' } })],
    // routes/businessOSRoutes.js — requirePermission('analytics.view'). The links
    // are the server's own, several of which are not pages of this portal.
    [/\/api\/business-os\/dashboard\/at-risk/, 'alerts', () => (holds('analytics.view')
      ? ok({ success: true, items: empty ? [] : [
        { type: 'KITCHEN_AGING', severity: 'urgent', title: 'Kitchen ticket waiting 24min', subtitle: 'Table 6 — 3 items', link: '/restaurant/kitchen' },
        { type: 'RESERVATION_PENDING', severity: 'warning', title: 'Reservation awaiting confirmation', subtitle: 'Tonight 7:30pm, party of 4', link: '/reservations' },
        { type: 'LOW_STOCK', severity: 'warning', title: 'Low stock: Plantain', subtitle: '4 kg left (min: 10)', link: '/restaurant/inventory' },
      ] })
      : refused())],
    // routes/businessOSRoutes.js GET /dashboard/employee-stats — analytics.view. totalEmployees counts ACTIVE
    // employees, activeShifts the shifts clocked into now (CLOCKED_IN or LATE: who is on duty), pendingTimeOff the
    // requests waiting, monthlyPayroll this month's PROCESSED net pay as toFixed(2), a string. A failing count is a
    // 500, never a 0 (it used to count columns the schema lacks and answer 0 for every business; checked 30 Nov).
    [/\/api\/business-os\/dashboard\/employee-stats/, 'team', () => (holds('analytics.view')
      ? ok({ success: true, stats: empty
        ? { totalEmployees: 0, activeShifts: 0, pendingTimeOff: 0, monthlyPayroll: '0.00' }
        : { totalEmployees: 7, activeShifts: 4, pendingTimeOff: 5, monthlyPayroll: '6120.00' } })
      : { status: 403, body: { success: false, message: 'You do not have permission to perform this action. Required: analytics.view', requiredPermission: 'analytics.view' } })],
    // routes/businessOSRoutes.js:136-168 GET /employees/me — the caller's own employment and effective rights;
    // { success, employee: null } for anyone who is not an ACTIVE employee (the owner, an admin). This is the
    // one place in the harness that answers it, so `?as=staff&rights=…` is what the portal sees.
    [/\/api\/business-os\/employees\/me/, null, () => ok(isOwner || isAdmin
      ? { success: true, employee: null }
      : { success: true, employee: { id: 'emp-1', businessProfileId: bizProfile.id, userId: user.id, status: 'ACTIVE', role: q.get('driver') === '1' ? 'DRIVER' : 'STAFF', effectivePermissions: rights } })],
    // routes/businessOSRoutes.js:2684-2708 — requirePermission('invoices.view') (a scoped admin passes; invoices.manage
    // alone does not); counted from the invoices commerce.js lists (invoiceRows.js invoiceStats), so they agree.
    [/\/api\/business-os\/invoices\/stats/, 'invoices', () => (holds('invoices.view')
      ? ok({ success: true, stats: invoiceStats(book.invoices) })
      : need('invoices.view'))],
    // controllers/businessOrderController.js getBusinessStats — the owner, or staff holding orders.view or orders.manage, else 403
    // (an admin is not an actor there, so is refused too); { success, stats } counted from the rows (orderRows.js orderStats)
    [/\/api\/business\/orders\/stats/, 'orders', () => (!isAdmin && holds('orders.view', 'orders.manage')
      ? ok({ success: true, stats: orderStats(orders, { empty }) })
      : refused("You do not have permission for this business's orders."))],
    // controllers/businessOrderController.js listBusinessOrders — same rule; honours ?status, ?customerId, ?productId,
    // ?dateFrom, ?dateTo, ?limit (default 20, at most 50) and ?cursor; { success, orders, hasMore, nextCursor, total }
    [/\/api\/business\/orders(\?|$)/, 'orders', (url) => (!isAdmin && holds('orders.view', 'orders.manage')
      ? listOrders(orders, new URL(url, 'http://stand-in.invalid').searchParams)
      : refused("You do not have permission for this business's orders."))],
    // routes/businessRoutes.js:38-70, 169-197, 263-280 — the owner, staff holding one of the rights
    // (resolveBusinessActor), or an admin scoped to the business (requirePermission); anyone else 403 with
    // the route's own words. Bare, no `stats`. The check-in count (GET /checkin/stats) is hotel.js's: it is
    // counted from the stays it keeps, and the harness serves it ahead of everything else.
    [/\/api\/business\/reservations\/stats/, 'reservations', () => (isAdmin || holds(...RESERVATION_READ)
      ? ok(empty
        ? { total: 0, pending: 0, confirmed: 0, cancelled: 0, checkedIn: 0, completed: 0, noShow: 0 }
        : { total: 58, pending: 2, confirmed: 31, cancelled: 6, checkedIn: 3, completed: 15, noShow: 1 })
      : refused("You do not have permission to see this business's reservations."))],
    [/\/api\/business\/reviews\/stats/, 'reviews', () => (isAdmin || holds(...REVIEW_READ)
      ? ok(empty
        ? { total: 0, average: 0, distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 } }
        : { total: 58, average: 4.6, distribution: { 5: 40, 4: 12, 3: 4, 2: 1, 1: 1 } })
      : refused("You do not have permission to see this business's reviews."))],
    // controllers/marketplaceController.js listMyTransitTrips — transit.trips.view or .manage, else 404;
    // ?status= keeps one status; departureAt ascending; take 100
    [/\/api\/marketplace\/business\/trips/, 'trips', (url) => {
      if (!holds('transit.trips.view', 'transit.trips.manage')) return { status: 404, body: { success: false, message: 'Business profile not found.' } };
      const all = empty ? [] : [
        { id: 't1', routeName: 'Accra - Kumasi', origin: 'Accra', destination: 'Kumasi', departureAt: inHours(2), status: 'SCHEDULED', fareUsdc: '12', fareGhs: '120.00', vehicle: { capacity: 45 }, _count: { bookings: 20, seats: 31 } },
        { id: 't2', routeName: 'Accra - Cape Coast', origin: 'Accra', destination: 'Cape Coast', departureAt: inHours(5), status: 'SCHEDULED', fareUsdc: '9', fareGhs: '90.00', vehicle: { capacity: 30 }, _count: { bookings: 22, seats: 30 } },
        { id: 't4', routeName: 'Accra - Tamale', origin: 'Accra', destination: 'Tamale', departureAt: inHours(26), status: 'SCHEDULED', fareUsdc: '20', fareGhs: '200.00', vehicle: null, _count: { bookings: 4, seats: 6 } },
        { id: 't3', routeName: 'Accra - Tema', origin: 'Accra', destination: 'Tema', departureAt: inHours(-26), status: 'COMPLETED', fareUsdc: '3', fareGhs: '30.00', vehicle: { capacity: 30 }, _count: { bookings: 30, seats: 30 } },
      ];
      const status = new URL(url, 'http://localhost').searchParams.get('status');
      return ok({ success: true, trips: status ? all.filter((t) => t.status === status) : all });
    }],
    // ── "today" feeds ──
    // routes/businessOSRoutes.js GET /restaurant/kds — requirePermission('restaurant.kitchen.view') (the manage right alone is refused);
    // no status = the tickets being cooked (NEW and PREPARING). A ticket and its items are the KitchenOrder and KitchenOrderItem rows; the
    // ids, ticket numbers and items match e2e/standin/restaurant.js, which answers the other statuses and the changes.
    [/\/api\/business-os\/restaurant\/kds(\?(?![^#]*status=)[^#]*)?$/, 'kitchen', () => (holds('restaurant.kitchen.view')
      ? ok({ success: true, board: { allOrders: empty ? [] : cooking(), byStation: {}, totalActive: empty ? 0 : 3, rushCount: empty ? 0 : 1 } })
      : need('restaurant.kitchen.view'))],
    // routes/dineInRoutes.js — restaurant.dinein.manage; OPEN and FINALIZED tabs
    [/\/api\/dine-in\/tabs$/, 'tabs', () => (holds('restaurant.dinein.manage')
      ? ok({ success: true, tabs: empty ? [] : [
        { id: 'tab1', status: 'OPEN', billRequestedAt: new Date().toISOString(), items: [] },
        { id: 'tab2', status: 'OPEN', billRequestedAt: null, items: [] },
        { id: 'tab3', status: 'OPEN', billRequestedAt: null, items: [] },
        { id: 'tab4', status: 'FINALIZED', billRequestedAt: null, items: [] },
      ] })
      : refused())],
    // routes/businessOSRoutes.js GET /restaurant/86ed-items — requirePermission('restaurant.menu.view') and nothing else;
    // BusinessProduct rows with isAvailable false
    [/\/api\/business-os\/restaurant\/86ed-items/, 'soldout', () => (holds('restaurant.menu.view')
      ? ok({ success: true, items: empty ? [] : [{ id: 'p6', name: 'Goat light soup', isAvailable: false }, { id: 'p9', name: 'Bottled water', isAvailable: false }] })
      : need('restaurant.menu.view'))],
    // The hotel's front desk and housekeeping board are hotel.js's (built from the rooms, stays and
    // tasks it keeps); this file no longer answers them.
    // routes/businessOSRoutes.js:5165-5181 — requirePermission('retail.view') (retail.manage alone is refused; a scoped
    // admin passes): every ACTIVE product with a stock count at or under its threshold, from the same rows
    // counter.js lists. Menu items are on it: createProduct leaves them at the column default, stock 0.
    [/\/api\/business-os\/retail\/low-stock/, 'lowstock', () => (holds('retail.view')
      ? ok({ success: true, items: lowStock(products) })
      : need('retail.view'))],
  ];
  return {
    user, bizProfile, isOwner, isAdmin, rights, failing,
    // What the other stand-ins need to answer as the same business, to the same person.
    who: { isOwner, isAdmin, holds, empty, type, bizProfile, user, OWNER_ID, orders, products, taxPresets, invoiceBook: book },
    routes: routes.map(([pattern, feed, answer]) => ({ verb: 'GET', pattern, feed, full: true, answer: (match, body, url) => answer(url) })),
  };
}
