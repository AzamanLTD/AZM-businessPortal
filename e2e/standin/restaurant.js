// e2e/standin/restaurant.js
// =============================================================================
// A stand-in server for the restaurant pages: the kitchen display, the floor
// plan, stock, the guest book's request, customer messages and notifications.
//
// It answers AS THE SERVER DOES, not as a page would like: every answer is the
// real route's shape and every refusal the real route's rule, each named
// beside it. Keep state in memory so the pages reflect what they change.
//
// Two facts about the real server that shape every number below:
//   - Prisma Decimal columns reach the client as JSON NUMBERS, not strings
//     (src/config/baseServices.js sets Prisma.Decimal.prototype.toJSON to
//     return Number). Float columns (InventoryItem) are numbers too. Only
//     columns that are String in the schema (InventoryRestockIntent.quantity)
//     are strings.
//   - A refusal from requirePermission is 403
//     { success:false, message:'You do not have permission to perform this
//     action. Required: <key> or <key>', requiredPermission }.
//
// Where the real answer depends on something this file cannot follow (the
// text of a Prisma validation error, whether the walk-in guest user exists) the
// line says so. Test infrastructure only; nothing here is imported by the app.
// =============================================================================

import { ok, created, refused, notFound, invalid, daysAgo, hoursAgo, minutesAgo, PEOPLE } from './kit.js';

export function restaurantStandIn(q, who) {
  const { isOwner, isAdmin, holds, empty, bizProfile, user } = who;
  const BIZ = bizProfile.id;
  const viewerId = user.id;
  const LOC = 'loc-1';

  // ── Shared answers ──────────────────────────────────────────────────────────
  const fail = (status, message, extra = {}) => (status === 400 ? invalid(message, extra) : status === 404 ? notFound(message) : { status, body: { success: false, message, ...extra } });
  const handle = (i) => PEOPLE[i].toLowerCase().replace(/ /g, '.');   // 'Ama Owusu' -> 'ama.owusu'
  // middleware/requirePermission.js — 403 with the keys it wanted
  const need = (...keys) => fail(403, `You do not have permission to perform this action. Required: ${keys.join(' or ')}`, { requiredPermission: keys.length === 1 ? keys[0] : keys });
  const when = (keys, run) => (m, body, url) => (holds(...keys) ? run(m, body, url) : need(...keys));
  const params = (url) => new URL(url, 'http://localhost').searchParams;
  const nowIso = () => new Date().toISOString();
  const dec8 = (n) => Number(Number(n).toFixed(8));
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  let seq = 1000;
  const nextId = (prefix) => `${prefix}-${seq++}`;

  // ═══════════════════════════════════════════════════════════════════════════
  // PEOPLE: the business's employees (GET /api/business-os/employees)
  // ═══════════════════════════════════════════════════════════════════════════
  // EmployeeService.listEmployees: every BusinessEmployee column plus
  // user { id, username, email }. There is NO name/firstName column. The owner
  // is not a BusinessEmployee. Decimal columns are numbers.
  const employee = (n, userId, username, role, over = {}) => ({
    id: `emp-${n}`, businessProfileId: BIZ, userId, role, status: 'ACTIVE', title: null, department: null,
    payrollType: 'SALARY', salaryAmount: 180, hourlyRate: null, paymentPreference: 'AZAMAN_BALANCE', smartRouteId: null,
    permissions: [], totalShifts: 30 + n * 4, totalHours: 240 + n * 12.5, lateCount: n % 3, noShowCount: 0, rating: 4.6, ratingCount: 12 + n,
    accruedWages: 0, withdrawnEarly: 0, ewaEligible: true, hireDate: daysAgo(40 + n * 31, 9), terminationDate: null,
    emergencyContact: null, notes: null, pinCode: null, createdAt: daysAgo(40 + n * 31, 9), updatedAt: daysAgo(n, 10),
    user: { id: userId, username, email: `${username}@chefabby.example` }, ...over,
  });
  const EMPLOYEES = empty ? [] : [
    employee(1, 77, 'kofi', 'STAFF', { title: 'Floor staff', department: 'Front of house', permissions: ['orders.view', 'restaurant.kitchen.view', 'reservations.manage'] }),
    employee(2, 201, handle(0), 'CHEF', { title: 'Head chef', department: 'Kitchen', salaryAmount: 320, rating: 4.9 }),
    employee(3, 202, handle(3), 'CHEF', { title: 'Sous chef', department: 'Kitchen', salaryAmount: 260 }),
    employee(4, 203, handle(2), 'MANAGER', { title: 'Restaurant manager', department: 'Management', salaryAmount: 380, permissions: ['*'] }),
    employee(5, 204, handle(4), 'WAITER', { title: 'Waiter', department: 'Front of house', payrollType: 'HOURLY', salaryAmount: null, hourlyRate: 2.5 }),
    employee(6, 205, handle(5), 'WAITER', { title: 'Waiter', department: 'Front of house', payrollType: 'HOURLY', salaryAmount: null, hourlyRate: 2.5, lateCount: 4 }),
    employee(7, 206, handle(6), 'CHEF', { title: 'Pastry chef — desserts, bofrot and fresh breads for the weekend', department: 'Kitchen', status: 'ON_LEAVE' }),
    employee(8, 207, handle(7), 'SECURITY', { title: 'Door security', department: 'Front of house', status: 'SUSPENDED', noShowCount: 2 }),
    employee(9, 208, handle(8), 'RECEPTIONIST', { title: 'Host', department: 'Front of house' }),
  ];
  const STATUS_ORDER = ['ACTIVE', 'SUSPENDED', 'TERMINATED', 'ON_LEAVE'];
  const ROLE_ORDER = ['OWNER', 'MANAGER', 'SUPERVISOR', 'STAFF', 'DRIVER', 'HOUSEKEEPER', 'WAITER', 'CHEF', 'RECEPTIONIST', 'CONCIERGE', 'SECURITY'];

  // ═══════════════════════════════════════════════════════════════════════════
  // KITCHEN: tickets (KitchenOrder + KitchenOrderItem)
  // ═══════════════════════════════════════════════════════════════════════════
  const KDS_FLOW = ['NEW', 'PREPARING', 'READY', 'SERVED'];            // RestaurantOpsService.ORDER_FLOW
  const KDS_STATUSES = ['PENDING', 'HELD', ...KDS_FLOW, 'CANCELLED'];                     // enum KitchenOrderStatus
  const KDS_ACTIVE = ['NEW', 'PREPARING'];                               // the board with no status asked for
  const ticket = (spec) => {
    const sent = spec.sent;
    const row = {
      id: spec.id, businessProfileId: BIZ, locationId: LOC, businessOrderId: null,
      ticketNumber: spec.n, tableNumber: spec.table ?? null, serverName: spec.server ?? null, status: spec.status,
      sentAt: minutesAgo(sent), startedAt: spec.started != null ? minutesAgo(spec.started) : null,
      readyAt: spec.ready != null ? minutesAgo(spec.ready) : null, servedAt: spec.served != null ? minutesAgo(spec.served) : null,
      station: spec.station ?? null, prepTimeMinutes: spec.prep ?? null, allergyAlerts: spec.allergy || [],
      specialInstructions: spec.note ?? null, isRush: Boolean(spec.rush), employeeId: spec.chef ?? null,
      createdAt: minutesAgo(sent), updatedAt: minutesAgo(Math.min(sent, spec.served ?? spec.ready ?? spec.started ?? sent)),
    };
    row.items = spec.items.map(([name, quantity, station, status, modifiers = [], productId = null], i) => ({
      id: `ki-${spec.id}-${i + 1}`, kitchenOrderId: spec.id, productId, name, quantity, modifiers, station, status,
      bumpedAt: status === 'SERVED' ? minutesAgo(spec.served ?? 1) : null, createdAt: minutesAgo(sent),
    }));
    return row;
  };
  const YESTERDAY = 26 * 60;   // minutes ago, so the numbers repeat as they do on a new day
  // k1-k3 are the three tickets home.js shows on the board, so a bump from the
  // board finds them here. Items name the station the page paints (GRILL, FRY,
  // SAUTE, COLD, BAR, EXPEDITE, DESSERT) or the server's own default, HOT.
  const tickets = empty ? [] : [
    ticket({ id: 'k1', n: 7, status: 'NEW', table: 'Table 6', server: 'Akosua Asante', sent: 24, station: 'HOT', prep: 15, allergy: ['PEANUT'],
      note: 'Starters first, then mains together', items: [
        ['Jollof rice with grilled chicken', 2, 'GRILL', 'NEW', ['NO PEPPER'], 'p1'], ['Kelewele', 1, 'FRY', 'NEW', ['EXTRA GINGER'], 'p4'], ['Sobolo', 2, 'BAR', 'NEW', [], 'p7']] }),
    ticket({ id: 'k2', n: 8, status: 'PREPARING', table: 'Table 4', server: 'Kwame Nkansah', sent: 6, started: 4, station: 'HOT', prep: 12, rush: true, chef: 'emp-2', items: [
      ['Banku and tilapia', 1, 'GRILL', 'PREPARING', ['WELL DONE', 'EXTRA SHITO'], 'p3'], ['Fresh pineapple juice', 2, 'BAR', 'READY', [], 'p8']] }),
    ticket({ id: 'k3', n: 9, status: 'NEW', table: null, server: null, sent: 2, station: 'HOT', prep: null, items: [
      ['Waakye special with fried egg, shito, gari, spaghetti, extra wele and a side of salad for the whole table', 1, null, 'NEW', [], 'p2']] }),
    ticket({ id: 'k4', n: 5, status: 'READY', table: 'Table 2', server: 'Akosua Asante', sent: 31, started: 28, ready: 3, station: 'GRILL', prep: 20, chef: 'emp-3', items: [
      ['Red red with plantain', 2, 'FRY', 'READY', [], 'p5'], ['Goat light soup', 1, 'SAUTE', 'READY', ['NO FUFU'], 'p6']] }),
    ticket({ id: 'k5', n: 6, status: 'READY', table: 'VIP Room', server: 'Kwame Nkansah', sent: 22, started: 20, ready: 1, station: 'DESSERT', prep: 15, allergy: ['SHELLFISH', 'GLUTEN'],
      note: 'Birthday dessert with a candle', chef: 'emp-2', items: [['Bofrot (3 pieces)', 4, 'DESSERT', 'READY', [], 'p10'], ['Bottled water', 4, 'COLD', 'READY', [], 'p9']] }),
    ticket({ id: 'k6', n: 1, status: 'SERVED', table: 'Table 3', server: 'Akosua Asante', sent: 150, started: 147, ready: 132, served: 128, station: 'GRILL', prep: 15, chef: 'emp-2', items: [
      ['Jollof rice with grilled chicken', 3, 'GRILL', 'SERVED', [], 'p1'], ['Sobolo', 3, 'BAR', 'SERVED', [], 'p7']] }),
    ticket({ id: 'k7', n: 2, status: 'SERVED', table: 'Table 1', server: 'Kwame Nkansah', sent: 140, started: 137, ready: 120, served: 116, station: 'FRY', prep: 15, chef: 'emp-3', items: [
      ['Kelewele', 2, 'FRY', 'SERVED', [], 'p4'], ['Banku and tilapia', 2, 'GRILL', 'SERVED', ['EXTRA PEPPER'], 'p3']] }),
    ticket({ id: 'k8', n: 3, status: 'SERVED', table: null, server: 'Adwoa Sarpong', sent: 125, started: 123, ready: 112, served: 110, station: 'BAR', prep: 5, items: [
      ['Fresh pineapple juice', 1, 'BAR', 'SERVED', [], 'p8']] }),
    ticket({ id: 'k9', n: 4, status: 'SERVED', table: 'Table 9', server: 'Akosua Asante', sent: 100, started: 96, ready: 70, served: 66, station: 'HOT', prep: 25, chef: 'emp-2', items: [
      ['Goat light soup', 2, 'SAUTE', 'SERVED', [], 'p6'], ['Waakye special', 1, 'GRILL', 'SERVED', ['NO EGG'], 'p2']] }),
    ticket({ id: 'k10', n: 10, status: 'CANCELLED', table: 'Table 5', server: 'Kwame Nkansah', sent: 70, station: 'HOT', prep: 15, note: 'Guest left before the order was sent through', items: [
      ['Red red with plantain', 1, 'FRY', 'CANCELLED', [], 'p5']] }),
    ticket({ id: 'k11', n: 1, status: 'SERVED', table: 'Table 7', server: 'Akosua Asante', sent: YESTERDAY, started: YESTERDAY - 3, ready: YESTERDAY - 18, served: YESTERDAY - 22, station: 'GRILL', prep: 15, chef: 'emp-2', items: [
      ['Jollof rice with grilled chicken', 2, 'GRILL', 'SERVED', [], 'p1']] }),
    ticket({ id: 'k12', n: 2, status: 'SERVED', table: 'Table 4', server: 'Kwame Nkansah', sent: YESTERDAY - 14, started: YESTERDAY - 16, ready: YESTERDAY - 32, served: YESTERDAY - 36, station: 'GRILL', prep: 20, chef: 'emp-3', items: [
      ['Banku and tilapia', 3, 'GRILL', 'SERVED', [], 'p3'], ['Sobolo', 3, 'BAR', 'SERVED', [], 'p7']] }),
    ticket({ id: 'k13', n: 3, status: 'SERVED', table: 'VIP Room', server: 'Efua Mensah', sent: YESTERDAY - 40, started: YESTERDAY - 42, ready: YESTERDAY - 60, served: YESTERDAY - 63, station: 'HOT', prep: 30, allergy: ['PEANUT'], note: 'Allergy: no groundnut paste in anything', chef: 'emp-2', items: [
      ['Goat light soup', 4, 'SAUTE', 'SERVED', [], 'p6']] }),
    ticket({ id: 'k14', n: 4, status: 'SERVED', table: null, server: null, sent: YESTERDAY - 70, started: YESTERDAY - 71, ready: YESTERDAY - 76, served: YESTERDAY - 78, station: 'BAR', prep: 5, items: [
      ['Bottled water', 6, 'COLD', 'SERVED', [], 'p9']] }),
    ticket({ id: 'k15', n: 5, status: 'CANCELLED', table: 'Table 2', server: 'Akosua Asante', sent: YESTERDAY - 95, station: 'HOT', prep: 15, items: [
      ['Waakye special', 2, 'GRILL', 'CANCELLED', [], 'p2']] }),
  ];
  const ticketRow = ({ items, ...row }) => ({ ...row, businessOrder: null });  // include: { businessOrder: { include: { customer } } } — null: none of these came from a business order
  const findTicket = (id) => tickets.find((t) => t.id === id);

  // services/businessOS/restaurantOpsService.js getKDSBoard
  const kdsBoard = (url) => {
    const p = params(url);
    const status = p.get('status');
    const locationId = p.get('locationId');
    // `where.status = status` goes to Prisma as is; a value that is not a KitchenOrderStatus
    // makes Prisma throw and the route's wrap answers 400 with its message (text approximated here).
    if (status && !KDS_STATUSES.includes(status)) {
      return fail(400, `Invalid \`this.prisma.kitchenOrder.findMany()\` invocation: Invalid value for argument \`status\`. Expected KitchenOrderStatus.`);
    }
    // ?oldserver=1 answers as a server from before backend #494 did: no targetPrepMinutes, and ?since= / ?limit= are ignored.
    const older = q.get('oldserver') === '1';
    const served = status === 'SERVED';
    let since = null;
    let limit = null;
    if (!older && p.get('since')) {
      since = new Date(p.get('since'));
      if (Number.isNaN(since.getTime())) return fail(400, 'since must be a date and time.', { code: 'INVALID_INPUT' });
    }
    if (!older && p.get('limit')) {
      limit = Number(p.get('limit'));
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return fail(400, 'limit must be a whole number from 1 to 200.', { code: 'INVALID_INPUT' });
    }
    // services/businessOS/restaurantOpsService.js getKDSBoard: a served list is newest handed over first; targetPrepMinutes is the ticket's own target, else null.
    let orders = tickets
      .filter((t) => (status ? t.status === status : KDS_ACTIVE.includes(t.status)) && (!locationId || t.locationId === locationId))
      .filter((t) => !since || new Date(served ? t.servedAt : t.sentAt) >= since)
      .sort((a, b) => (served ? new Date(b.servedAt || 0) - new Date(a.servedAt || 0)
        : a.isRush && !b.isRush ? -1 : !a.isRush && b.isRush ? 1 : a.ticketNumber - b.ticketNumber));
    if (limit) orders = orders.slice(0, limit);
    orders = orders.map((o) => (older ? { ...o } : { ...o, targetPrepMinutes: o.prepTimeMinutes ?? null }));
    const byStation = {};
    orders.forEach((order) => {
      (order.items || []).forEach((item) => {
        const station = item.station || order.station || 'HOT';
        if (!byStation[station]) byStation[station] = [];
        if (!byStation[station].find((o) => o.id === order.id)) {
          byStation[station].push({ ...order, businessOrder: null, stationItems: order.items.filter((i) => (i.station || order.station) === station) });
        }
      });
    });
    return ok({ success: true, board: { allOrders: orders.map((o) => ({ ...o, businessOrder: null })), byStation, totalActive: orders.length, rushCount: orders.filter((o) => o.isRush).length } });
  };

  // services/businessOS/restaurantOpsService.js getKDSStats — over every ticket of the business
  const kdsStats = () => {
    const timed = tickets.filter((o) => o.readyAt && o.sentAt);
    const avg = timed.reduce((sum, o) => sum + ((new Date(o.readyAt) - new Date(o.sentAt)) / 60000), 0) / (timed.length || 1);
    const count = (s) => tickets.filter((o) => o.status === s).length;
    return ok({ success: true, stats: {
      totalOrders: tickets.length, newCount: count('NEW'), preparingCount: count('PREPARING'), readyCount: count('READY'),
      servedCount: count('SERVED'), cancelledCount: count('CANCELLED'), rushCount: tickets.filter((o) => o.isRush).length,
      avgPrepTimeMinutes: Math.round(avg * 10) / 10,
    } });
  };

  // restaurantOpsService.updateOrderStatus: forward one step only; the same status is a no-op
  const moveTicket = (order, status) => {
    if (!KDS_FLOW.includes(status)) return fail(400, `Invalid kitchen order status: ${status}`);
    if (order.status === status) return ok({ success: true, order: ticketRow(order) });
    const from = KDS_FLOW.indexOf(order.status);
    if (from === -1 || KDS_FLOW.indexOf(status) !== from + 1) return fail(400, `Invalid status transition ${order.status} → ${status}.`);
    order.status = status;
    if (status === 'PREPARING' && !order.startedAt) order.startedAt = nowIso();
    if (status === 'READY') order.readyAt = nowIso();
    if (status === 'SERVED') order.servedAt = nowIso();
    return ok({ success: true, order: ticketRow(order) });
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // TABLES: BusinessTable + the DineInTab on it
  // ═══════════════════════════════════════════════════════════════════════════
  // Tab ids tab-1, tab-5 and tab-8 are the ids counter.js gives its three tabs, so
  // opening those tables finds a tab through GET /api/dine-in/tabs/:id. The other
  // tabs have no counterpart there (the harness answers those 400).
  const tabItem = (tabId, i, name, quantity, usdc, ghs = null, productId = null) => ({
    id: `${tabId}-i${i}`, dineInTabId: tabId, productId, name,
    unitPriceGhs: ghs, lineTotalGhs: ghs == null ? null : dec8(ghs * quantity),
    unitPriceUsdc: ghs == null ? usdc : 0, quantity, lineTotalUsdc: ghs == null ? dec8(usdc * quantity) : 0,
    addedAt: minutesAgo(10 + i * 3), addedBy: 77,
  });
  const tab = (id, tableId, status, customerId, username, opened, items = [], over = {}) => ({
    id, businessProfileId: BIZ, locationId: LOC, tableId, customerId, status, openedAt: minutesAgo(opened), closedAt: null,
    currency: null, subtotalGhs: null, taxTotalGhs: null, tipGhs: null, grandTotalGhs: null,
    subtotalUsdc: 0, taxTotalUsdc: 0, tipUsdc: 0, grandTotalUsdc: 0, invoiceId: null, escrowId: null,
    paymentMethod: null, idempotencyKey: null, cashReceived: null, items, customer: { username }, ...over,
  });
  const tableRow = (id, label, metadata, tabs = []) => ({ id, locationId: LOC, label, isActive: true, metadata, createdAt: daysAgo(90, 10), tabs });
  const plan = (x, y, shape, seats) => ({ positionX: x, positionY: y, shape, seats, rotation: 0 });
  const tables = empty ? [] : [
    tableRow('tb1', 'Bar 1', plan(20, 20, 'rectangle', 2)),
    tableRow('t1', 'Table 1', plan(160, 20, 'round', 4), [tab('tab-t1', 't1', 'SEATED', 301, 'ama.serwaa', 12)]),
    tableRow('t2', 'Table 2', null, [tab('tab-t2', 't2', 'EATING', 302, 'yawdarko', 48, [tabItem('tab-t2', 1, 'Red red with plantain', 2, 4.5), tabItem('tab-t2', 2, 'Goat light soup', 1, 7)])]),
    tableRow('t3', 'Table 3', null),
    tableRow('t4', 'Table 4', plan(300, 20, 'rectangle', 6), [tab('tab-5', 't4', 'OPEN', 302, 'yawdarko', 18, [tabItem('tab-5', 1, 'Banku and tilapia', 1, 8), tabItem('tab-5', 2, 'Fresh pineapple juice', 2, 2)])]),
    { ...tableRow('t5', 'Table 5', null), needsCleaningAt: minutesAgo(6) },
    tableRow('t6', 'Table 6', plan(440, 20, 'round', 4), [tab('tab-1', 't6', 'OPEN', 301, 'ama.serwaa', 42, [
      tabItem('tab-1', 1, 'Jollof rice with grilled chicken', 2, 0, 95, 'p1'), tabItem('tab-1', 2, 'Sobolo', 2, 0, 18, 'p7'), tabItem('tab-1', 3, 'Kelewele', 1, 0, 25.5, 'p4'),
      // ?unpriced=1: a line with no cedi price on the cedi tab (an item priced in dollars only).
      ...(q.get('unpriced') === '1' ? [tabItem('tab-1', 4, 'Imported wine', 1, 0, null, 'p9')] : [])], { currency: 'GHS' })]),
    tableRow('t7', 'Table 7', null, [tab('tab-t7', 't7', 'ORDERED', 304, 'kwesi', 9, [tabItem('tab-t7', 1, 'Waakye special', 2, 5)])]),
    tableRow('t8', 'Table 8', null, [tab('tab-t8', 't8', 'BILLING', 305, 'akua.frimpong', 95, [tabItem('tab-t8', 1, 'Jollof rice with grilled chicken', 3, 6.5), tabItem('tab-t8', 2, 'Sobolo', 3, 1.5)])]),
    tableRow('t9', 'Table 9', null),
    tableRow('t10', 'Table 10', null),
    tableRow('t11', 'Garden terrace long table (parties of ten or more)', plan(20, 300, 'rectangle', 12)),
    tableRow('tv', 'VIP Room', plan(300, 300, 'rectangle', 8), [tab('tab-8', 'tv', 'FINALIZED', 303, 'efua_m', 65, [tabItem('tab-8', 1, 'Jollof rice with grilled chicken', 2, 6.5)],
      { subtotalUsdc: 13, taxTotalUsdc: 0.325, grandTotalUsdc: 13.325 })]),
  ];
  // services/tableState.js TAB_OVER: a bill in one of these no longer holds its table.
  const isOver = (x) => ['CLOSED', 'PAID', 'CANCELLED'].includes(x.status);
  const activeTabOf = (t) => t.tabs.filter((x) => !isOver(x)).sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1))[0] || null;
  // restaurantOpsService.getTableFloor
  const floorRow = (t) => {
    const open = t.tabs.filter((x) => !isOver(x)).sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1));
    const active = open[0] || null;
    return {
      id: t.id, label: t.label, locationId: t.locationId, isActive: t.isActive, metadata: t.metadata,
      status: active?.status || (t.needsCleaningAt ? 'CLEANING' : 'OPEN'),
      needsCleaning: Boolean(t.needsCleaningAt), needsCleaningSince: t.needsCleaningAt || null,
      dineInTabs: open,
      currentTab: active ? {
        id: active.id, status: active.status, customerName: active.customer?.username || active.guestLabel || 'Walk-in', itemCount: active.items.length,
        totalAmount: active.items.reduce((s, i) => s + parseFloat(i.unitPriceUsdc) * i.quantity, 0),
        openedAt: active.openedAt, durationMinutes: Math.round((Date.now() - new Date(active.openedAt)) / 60000),
      } : null,
    };
  };
  // A cedi bill for somebody without an account, under the name given.
  const openWalkIn = (table, guestLabel) => {
    const opened = tab(nextId('tab'), table.id, 'OPEN', null, null, 0, [], { currency: 'GHS', customer: null, guestLabel });
    table.tabs.push(opened);
    table.needsCleaningAt = null;
    return opened;
  };
  const TABLE_STATUSES = ['OPEN', 'SEATED', 'ORDERED', 'EATING', 'BILLING', 'CLEANING'];
  // RestaurantWaitlistEntry (status is a free string: WAITING, NOTIFIED, SEATED, LEFT, CANCELLED)
  const wait = (n, partyName, phone, partySize, quoted, status, minsAgo) => ({
    id: `wl-${n}`, businessProfileId: BIZ, locationId: LOC, partyName, phone, partySize, quotedWaitMinutes: quoted, status,
    notifiedAt: status === 'NOTIFIED' ? minutesAgo(minsAgo - 5) : null, seatedAt: null, tableId: null, createdAt: minutesAgo(minsAgo), updatedAt: minutesAgo(minsAgo),
  });
  const waitlist = empty ? [] : [
    wait(1, 'Ama Owusu party', '0244123456', 4, 20, 'WAITING', 14),
    wait(2, 'Kofi Boateng', '0201234567', 2, 10, 'WAITING', 9),
    wait(3, 'Efua Mensah and colleagues from the Ministries office', null, 9, null, 'WAITING', 4),
    wait(4, 'Yaw Darko', '0558765432', 3, 15, 'NOTIFIED', 22),
  ];
  // Efua has Azaman (she joined from her phone); the others were written down.
  if (waitlist[2]) waitlist[2].customerId = 303;
  const inQueue = (w) => ['WAITING', 'NOTIFIED'].includes(w.status);
  const notCleared = (table) => fail(409, `${table.label} still has an open bill. Settle or close it first.`, { code: 'TABLE_NOT_CLEARED' });

  // ── Table bookings (tableBookingService.bookingView). Ghana's day is UTC's. ──
  const BOOKINGS_READ = ['reservations.view', 'reservations.manage', 'restaurant.tables.manage', 'restaurant.floor.serve'];
  const BOOKINGS_WRITE = ['reservations.manage', 'restaurant.tables.manage'];
  const dayOf = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const booking = (id, startsAt, partySize, over = {}) => ({
    id, ref: `TB-${String(id).replace(/\W/g, '').toUpperCase().padStart(8, '0').slice(-8)}`, businessProfileId: BIZ, locationId: LOC, table: null, customer: null, guestName: null, phone: null, partySize,
    startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 90 * 60_000).toISOString(), status: 'BOOKED', note: null, confirmedAt: null,
    dineInTabId: null, seatedAt: null, cancelledAt: null, cancelledBy: null, createdAt: hoursAgo(30), ...over,
  });
  // Kept inside today whatever the hour the page is looked at.
  const midnight = Date.parse(`${dayOf(0)}T00:00:00Z`);
  const near = (mins) => new Date(Math.min(midnight + 1439 * 60_000, Math.max(midnight, Date.now() + mins * 60_000)));
  const on = (days, time) => new Date(`${dayOf(days)}T${time}:00Z`);
  const bookings = empty ? [] : [
    booking('b1', near(-70), 4, { guestName: 'Mensah family', phone: '0244 555 010', status: 'SEATED', table: { id: 't4', label: 'Table 4' }, confirmedAt: hoursAgo(20), seatedAt: minutesAgo(18) }),
    booking('b2', near(-25), 2, { customer: { id: 301, username: 'ama.serwaa' }, table: { id: 't6', label: 'Table 6' }, confirmedAt: hoursAgo(5) }),
    booking('b3', near(50), 6, { customer: { id: 302, username: 'yawdarko' }, table: { id: 't3', label: 'Table 3' }, note: 'A birthday. A quiet corner if you can.' }),
    booking('b4', near(110), 2, { guestName: 'Mr Addo', phone: '020 123 4567', table: { id: 'tb1', label: 'Bar 1' }, confirmedAt: hoursAgo(2) }),
    booking('b5', near(110), 3, { customer: { id: 305, username: 'akua.frimpong' }, status: 'CANCELLED', cancelledAt: hoursAgo(1), cancelledBy: 'GUEST' }),
    booking('b6', on(1, '19:00'), 8, { customer: { id: 303, username: 'efua_m' }, table: { id: 'tv', label: 'VIP Room' } }),
    booking('b7', on(3, '13:00'), 2, { customer: { id: 304, username: 'kwesi' }, table: { id: 't9', label: 'Table 9' } }),
    booking('b8', on(3, '20:00'), 5, { guestName: 'Church committee', phone: '0302 000 111', table: { id: 't10', label: 'Table 10' }, confirmedAt: hoursAgo(9) }),
  ];
  const waitRow = (w) => ({ ...w, table: w.tableId ? { label: tables.find((t) => t.id === w.tableId)?.label, id: w.tableId } : null });
  // controllers/businessLocationController.js _ownedProfile: no business at all (an admin owns none and is
  // nobody's employee here) is 404, a business without the right is 403
  const actorFor = (...anyOf) => {
    if (isAdmin && !isOwner) return fail(404, 'No business profile found.');
    if (!holds(...anyOf)) return fail(403, 'You do not have permission for this.');
    return null;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // STOCK: InventoryItem, RecipeIngredient, InventoryRestockIntent
  // ═══════════════════════════════════════════════════════════════════════════
  const stockItem = (n, name, unit, currentStock, minimumStock, costPerUnit, category, supplier) => ({
    id: `inv-${n}`, businessProfileId: BIZ, name, unit, currentStock, minimumStock, costPerUnit, category, supplier, isActive: true,
    createdAt: daysAgo(120 - n, 9), updatedAt: daysAgo(n % 6, 15),
  });
  const stock = empty ? [] : [
    stockItem(1, 'Chicken thighs', 'kg', 18.5, 10, 42, 'Proteins', 'Accra Poultry Traders'),
    stockItem(2, 'Tilapia (whole, cleaned)', 'kg', 6, 8, 38.5, 'Proteins', 'Tema Fishing Cooperative'),
    stockItem(3, 'Goat meat', 'kg', 0, 5, 85, 'Proteins', null),
    stockItem(4, 'Eggs', 'pieces', 120, 60, 1.8, 'Proteins', 'Kasoa Egg Farms'),
    stockItem(5, 'Tomatoes', 'kg', 22, 15, 18, 'Vegetables', 'Makola Market — Madam Gifty'),
    stockItem(6, 'Onions', 'kg', 14, 10, 12, 'Vegetables', 'Makola Market — Madam Gifty'),
    stockItem(7, 'Garden eggs', 'kg', 3.2, 4, 15, 'Vegetables', null),
    stockItem(8, 'Ripe plantain', 'pieces', 48, 40, 3.5, 'Vegetables', 'Kumasi Central Grocers'),
    stockItem(9, 'Jasmine rice', 'kg', 60, 40, 14.5, 'Dry Goods', 'Makola Wholesale Foods'),
    stockItem(10, 'Gari', 'kg', 12, 10, 9, 'Dry Goods', 'Makola Wholesale Foods'),
    stockItem(11, 'Banku mix (corn and cassava dough)', 'kg', 9, 12, 11, 'Dry Goods', 'Makola Wholesale Foods'),
    stockItem(12, 'Vegetable oil', 'liters', 28, 20, 32, 'Dry Goods', 'Tema Oil Distributors'),
    stockItem(13, 'Organic cold-pressed palm kernel oil, premium reserve from the Kumasi women\'s cooperative', 'liters', 5, 2, 96, 'Dry Goods', 'Kumasi Women\'s Cooperative'),
    stockItem(14, 'Bottled water 75cl', 'pieces', 96, 48, 2.2, 'Beverages', 'Tema Beverage Depot'),
    stockItem(15, 'Sobolo concentrate', 'liters', 4.5, 6, 20, 'Beverages', null),
    stockItem(16, 'Fresh milk', 'liters', 8, 5, 24, 'Dairy', 'Accra Dairy Co-op'),
    stockItem(17, 'Shito (pepper sauce)', 'kg', 1.2, 2, 75, 'Spices', 'Nana Efua\'s Kitchen'),
    stockItem(18, 'Charcoal (50kg sack)', 'kg', 150, 100, 3.8, null, null),
  ];
  const nextStockNumber = () => 100 + stock.length;
  // Products the recipes route lists (every BusinessProduct of the business). Ids and names as counter.js.
  const PRODUCTS = empty ? [] : [
    ['p1', 'Jollof rice with grilled chicken', 6.5], ['p2', 'Waakye special', 5], ['p3', 'Banku and tilapia', 8], ['p4', 'Kelewele', 2],
    ['p5', 'Red red with plantain', 4.5], ['p6', 'Goat light soup', 7], ['p7', 'Sobolo', 1.5], ['p8', 'Fresh pineapple juice', 2],
    ['p9', 'Bottled water', 0.8], ['p10', 'Bofrot (3 pieces)', 1.2],
  ].map(([id, name, priceUsdc], i) => ({
    id, businessProfileId: BIZ, name, description: null, priceUsdc, imageUrls: null, category: null, isActive: true, slug: `chef-abby-${id}`,
    totalOrders: 20 + i * 7, totalRevenue: dec8((20 + i * 7) * priceUsdc), locationId: null, deliveryTerms: null, estimatedDelivery: null,
    catalogSectionId: null, isAvailable: id !== 'p6', preparationMins: 10 + (i % 4) * 5, tags: [], sku: null, barcode: null, costPrice: null,
    stockQty: null, lowStockThreshold: 5, supplierId: null, calorieCount: null, variants: null, modifierGroups: null,
    createdAt: daysAgo(100, 9), updatedAt: daysAgo(i + 1, 11),
  }));
  let linkSeq = 1;
  const links = empty ? [] : [
    ['p1', 'inv-9', 0.25], ['p1', 'inv-1', 0.35], ['p1', 'inv-5', 0.15], ['p1', 'inv-6', 0.08], ['p1', 'inv-12', 0.05],
    ['p2', 'inv-9', 0.2], ['p2', 'inv-4', 1], ['p2', 'inv-10', 0.05], ['p2', 'inv-17', 0.03],
    ['p3', 'inv-11', 0.3], ['p3', 'inv-2', 0.6], ['p3', 'inv-5', 0.1], ['p3', 'inv-6', 0.05],
    ['p4', 'inv-8', 2], ['p4', 'inv-12', 0.04],
    ['p5', 'inv-8', 2], ['p5', 'inv-12', 0.06], ['p5', 'inv-5', 0.1], ['p5', 'inv-6', 0.05],
    ['p6', 'inv-3', 0.4], ['p6', 'inv-5', 0.2], ['p6', 'inv-7', 0.1], ['p6', 'inv-6', 0.08],
    ['p7', 'inv-15', 0.25], ['p9', 'inv-14', 1],
  ].map(([productId, inventoryItemId, quantityRequired]) => ({ id: `rl-${linkSeq++}`, productId, inventoryItemId, quantityRequired }));
  const stockById = (id) => stock.find((s) => s.id === id);
  const productById = (id) => PRODUCTS.find((p) => p.id === id);
  const stockRow = (s) => ({ ...s });
  const cmpStock = (a, b) => {   // orderBy category asc (nulls last), name asc
    if ((a.category === null) !== (b.category === null)) return a.category === null ? 1 : -1;
    return byText(a.category || '', b.category || '') || byText(a.name, b.name);
  };
  const inventoryError = (status, code, message) => ({ status, body: { success: false, code, message } });   // businessOSInventoryRoutes wrap
  const intents = empty ? [] : [
    { id: 'rs-1', businessProfileId: BIZ, itemId: 'inv-1', quantity: '12.5', status: 'EXECUTED',
      executionResult: { item: { ...stock.find((s) => s.id === 'inv-1') }, totalCostGhs: 525, ledgerWritten: true, operationId: 'op-1' },
      executedAt: minutesAgo(50), acknowledgedAt: null, createdBy: viewerId, createdAt: minutesAgo(52), updatedAt: minutesAgo(50) },
    { id: 'rs-2', businessProfileId: BIZ, itemId: 'inv-5', quantity: '20', status: 'PENDING', executionResult: null, executedAt: null,
      acknowledgedAt: null, createdBy: viewerId, createdAt: minutesAgo(25), updatedAt: minutesAgo(25) },
  ];
  const operations = new Map();   // idempotency key -> { fingerprint, result }
  const DECIMAL_STRING = /^-?\d+(?:\.\d+)?$/;

  // ═══════════════════════════════════════════════════════════════════════════
  // MESSAGES: BusinessConversation + Message
  // ═══════════════════════════════════════════════════════════════════════════
  const USERS = { 20: 'abby', 77: 'kofi', 301: 'ama.serwaa', 302: 'yawdarko', 303: 'efua_m', 304: 'kwesi', 305: 'akua.frimpong',
    306: 'kobby.tetteh', 307: 'nana.agyeman.of.kumasi.heights', 308: 'afia.badu', 309: 'fiifi.ansah', 310: 'dede.lartey' };
  const PICTURES = { 305: 'https://res.cloudinary.com/azaman/image/upload/avatars/u305.jpg' };
  let msgSeq = 1;
  const msg = (senderId, content, minsAgo) => ({ id: `m-${msgSeq++}`, senderId, messageType: 'TEXT', content, createdAt: minutesAgo(minsAgo) });
  const conv = (n, a, b, channel, messages, over = {}) => {
    const last = messages[messages.length - 1];
    return { id: `bc-${n}`, businessProfileId: BIZ, conversationId: `conv-${n}`, participantAId: a, participantBId: b, createdBy: a, channel,
      lastMessageAt: last ? last.createdAt : daysAgo(30, 10), lastMessagePreview: last ? last.content.substring(0, 200) : null, messages, ...over };
  };
  const convs = empty ? [] : [
    conv(1, 20, 301, 'CUSTOMER_SUPPORT', [msg(301, 'Hello, is the restaurant open on Sunday?', 95), msg(20, 'Yes, we open at 11am and close at 9pm.', 90), msg(301, 'Great, I will book a table for six. Do you take MoMo for the deposit?', 8)]),
    conv(2, 20, 302, 'CUSTOMER_SUPPORT', [msg(302, 'Is my order ORD-261128-4F2A ready? We are at the gate.', 3)]),
    // Started by Kofi (user 77), who works here: the inbox still names the customer, for everybody.
    conv(3, 77, 303, 'CUSTOMER_SUPPORT', [msg(303, 'Can I change the table to the VIP room?', 40), msg(77, 'Let me check with the manager and come back to you.', 36)]),
    conv(4, 20, 304, null, [msg(20, 'Thank you for your business!', 1500), msg(304, 'Thanks, the banku was excellent.', 1490)]),
    conv(5, 20, 305, 'CUSTOMER_SUPPORT', [msg(305, 'Do you cater for naming ceremonies? I need food for about 120 guests at Tema Community 5, and we would like jollof, waakye, grilled tilapia and chicken, with sobolo for everyone.', 300)]),
    conv(6, 20, 306, 'CUSTOMER_SUPPORT', [msg(306, 'Please confirm my reservation for Friday 7:30pm', 1700), msg(20, 'Confirmed. See you Friday.', 1690)]),
    conv(7, 20, 307, 'CUSTOMER_SUPPORT', [msg(307, 'Are you hiring waiters?', 4000)]),
    conv(8, 20, 308, 'CUSTOMER_SUPPORT', []),
    conv(9, 20, 309, 'CUSTOMER_SUPPORT', [msg(309, 'Sorry, wrong number.', 9000)]),
    // A picture alone: the inbox has its preview, the thread has no words to show.
    conv(11, 20, 310, 'CUSTOMER_SUPPORT', [], { lastMessagePreview: 'Picture', lastMessageAt: minutesAgo(600) }),
    // GET /business-inbox leaves out what colleagues write to each other.
    conv(10, 20, 77, 'INTERNAL', [msg(20, 'Please restock plantain before lunch.', 150), msg(77, 'Will do.', 147)]),
  ];
  const userName = (id) => USERS[id];
  // People who have had a tab here (ids and AZM-IDs as counter.js gives its guests)
  const GUESTS = [301, 302, 303, 304, 305, 306, 307, 308, 309].map((id) => ({
    id, username: USERS[id], azamanId: `AZM-${USERS[id].split(/[._]/)[0].toUpperCase().slice(0, 8)}-${id}`,
  }));
  // services/businessOS/businessDirectMessageService.js — owner, admin looking in, or staff with customers.messages
  const mayReadChats = () => isOwner || isAdmin || holds('customers.messages');
  const summary = (c) => {
    const otherId = c.channel === 'CUSTOMER_SUPPORT' || c.participantAId === viewerId ? c.participantBId : c.participantAId;
    // What the customer wrote since anybody here answered; only for customer chats.
    const lastOurs = c.messages.reduce((at, m) => (m.senderId !== c.participantBId && m.createdAt > at ? m.createdAt : at), '');
    const waiting = c.channel === 'CUSTOMER_SUPPORT' ? c.messages.filter((m) => m.senderId === c.participantBId && m.createdAt > lastOurs).length : 0;
    return { id: c.conversationId, user: { id: otherId, name: userName(otherId), avatarUrl: PICTURES[otherId] ?? null },
      lastMessagePreview: c.lastMessagePreview, lastMessageTime: c.lastMessageAt, unreadCount: waiting };
  };
  const bubble = (customerId) => (m) => ({ id: m.id, text: m.content, createdAt: m.createdAt, senderId: m.senderId,
    senderType: m.senderId === customerId ? 'user' : 'business', by: m.senderId === customerId || m.senderId === viewerId ? null : userName(m.senderId) });
  const findConversation = (userId) => convs.find((c) => c.channel === 'CUSTOMER_SUPPORT' && c.participantBId === userId)
    || convs.find((c) => c.channel === null && (c.participantAId === userId || c.participantBId === userId)) || null;

  // ═══════════════════════════════════════════════════════════════════════════
  // NOTIFICATIONS: BusinessNotification (copy as services/bizNotificationService.js writes it)
  // ═══════════════════════════════════════════════════════════════════════════
  const refOf = (n) => `ORD-261${120 + (n % 9)}-${(0x4f2a + n * 977).toString(16).toUpperCase().slice(-4)}`;
  const orderMeta = (n, productId, amount) => ({ orderId: `ord-${n}`, orderRef: refOf(n), ticketId: `tkt-${n}`, escrowId: `esc-${n}`, productId, amount });
  const tabLabel = (n) => `Tab ${(0x7a3f21c9 + n * 40503).toString(16).slice(-8)}`;
  let noteSeq = 1;
  const note = (type, title, body, metadata, at, isRead = true) => ({
    id: `ntf-${noteSeq++}`, businessProfileId: BIZ, type, title, body, metadata, isRead, createdAt: at,
  });
  const notes = empty ? [] : [
    note('NEW_ORDER', 'New Order', 'New order "Banku and tilapia" · 8 USDC', orderMeta(1, 'p3', 8), minutesAgo(4), false),
    note('DINE_IN_BILL_REQUESTED', 'A table asks for the bill', `${tabLabel(1)}: the customer would like the bill.`, { tabId: 'tab-5' }, minutesAgo(9), false),
    note('BUSINESS_UPDATE', 'Day off asked', 'Kofi asks for Friday off.', { requestId: 'off-1', opens: 'TIME_OFF' }, minutesAgo(20)),
    note('ORDER_FUNDED', 'Escrow Funded', `A buyer locked 13 USDC for order ${refOf(2)}.`, orderMeta(2, 'p1', 13), minutesAgo(35), false),
    note('DINE_IN_TAB_PAID', 'Dine-in Tab Paid', `${tabLabel(2)} has been paid and closed.`, { tabId: 'tab-9' }, hoursAgo(2)),
    note('DINE_IN_TAB_FINALIZED', 'Dine-in Tab Finalized', `${tabLabel(3)} is awaiting customer payment · 13.325 USDC.`, { tabId: 'tab-8', totalAmount: 13.325 }, hoursAgo(2.5)),
    note('NEW_ORDER', `New Storefront Order — ${refOf(3)}`, 'Ama Owusu ordered 2x Jollof rice with grilled chicken, 1x Kelewele (15.00 USDC). Status: Awaiting Payment.',
      { orderId: 'ord-3', orderRef: refOf(3), amount: 15, itemCount: 2, source: 'cart_checkout' }, hoursAgo(4)),
    note('ORDER_SATISFIED', 'Order Marked Satisfied', `The buyer marked order ${refOf(4)} satisfied.`, orderMeta(4, 'p2', 5), hoursAgo(5)),
    note('ORDER_SETTLED', 'Order Settled', `Escrow released — 8 USDC delivered for order ${refOf(5)}.`, orderMeta(5, 'p3', 8), hoursAgo(6)),
    note('DINE_IN_TAB_OPENED', 'Dine-in Tab Opened', `${tabLabel(4)} was opened.`, { tabId: 'tab-1' }, hoursAgo(7)),
    note('NEW_ORDER', 'New Order', 'New order "Waakye special" · 5 USDC', orderMeta(6, 'p2', 5), hoursAgo(20)),
    note('ORDER_DISPUTED', 'Dispute Raised', `A dispute was raised on order ${refOf(7)}.`, orderMeta(7, 'p6', 14), hoursAgo(26)),
    note('ORDER_REFUNDED', 'Order Refunded', `Order ${refOf(8)} was refunded to the buyer.`, orderMeta(8, 'p6', 7), hoursAgo(28)),
    note('ORDER_CANCELLED', 'Order Cancelled', `Order ${refOf(9)} was cancelled before funding.`, orderMeta(9, 'p5', 4.5), hoursAgo(30)),
    note('KYB_STATUS_CHANGED', 'Business Verified', 'Your KYB documents were approved — your business is now verified and publicly visible.', { decision: 'APPROVED', kybStatus: 'VERIFIED' }, daysAgo(3, 10)),
    note('NEW_ORDER', `New Storefront Order — ${refOf(10)}`, 'Kobby Tetteh ordered 12x Bofrot (3 pieces), 4x Sobolo, 2x Bottled water, 6x Fresh pineapple juice, 3x Kelewele (46.60 USDC). Status: Awaiting Payment.',
      { orderId: 'ord-10', orderRef: refOf(10), amount: 46.6, itemCount: 5, source: 'cart_checkout' }, daysAgo(4, 13)),
    note('ORDER_FUNDED', 'Escrow Funded', `A buyer locked 6.5 USDC for order ${refOf(11)}.`, orderMeta(11, 'p1', 6.5), daysAgo(4, 15)),
    note('ORDER_SETTLED', 'Order Settled', `Escrow released — 6.5 USDC delivered for order ${refOf(11)}.`, orderMeta(11, 'p1', 6.5), daysAgo(5, 11)),
    note('DINE_IN_TAB_PAID', 'Dine-in Tab Paid', `${tabLabel(5)} has been paid and closed.`, { tabId: 'tab-12' }, daysAgo(5, 20)),
    note('NEW_ORDER', 'New Order', 'New order "Goat light soup" · 7 USDC', orderMeta(12, 'p6', 7), daysAgo(6, 12)),
    note('ORDER_SATISFIED', 'Order Marked Satisfied', `The buyer marked order ${refOf(12)} satisfied.`, orderMeta(12, 'p6', 7), daysAgo(6, 18)),
    note('ORDER_SETTLED', 'Order Settled', `Escrow released — 7 USDC delivered for order ${refOf(12)}.`, orderMeta(12, 'p6', 7), daysAgo(7, 9)),
    note('DINE_IN_TAB_OPENED', 'Dine-in Tab Opened', `${tabLabel(6)} was opened.`, { tabId: 'tab-13' }, daysAgo(8, 19)),
    note('DINE_IN_TAB_FINALIZED', 'Dine-in Tab Finalized', `${tabLabel(7)} is awaiting customer payment.`, { tabId: 'tab-14' }, daysAgo(8, 20)),
    note('ORDER_CANCELLED', 'Order Cancelled', `Order ${refOf(13)} was cancelled before funding.`, orderMeta(13, 'p4', 2), daysAgo(9, 14)),
    note('NEW_ORDER', 'New Order', 'New order "Kelewele" · 2 USDC', orderMeta(14, 'p4', 2), daysAgo(10, 12)),
    note('ORDER_REFUNDED', 'Order Refunded', `Order ${refOf(14)} was refunded to the buyer.`, orderMeta(14, 'p4', 2), daysAgo(11, 16)),
  ];
  // services/bizNotificationService.js _encodeCursor: base64url of { createdAt, id }
  const encodeCursor = (n) => btoa(unescape(encodeURIComponent(JSON.stringify({ createdAt: new Date(n.createdAt).toISOString(), id: n.id }))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const decodeCursor = (cursor) => {
    try {
      const parsed = JSON.parse(decodeURIComponent(escape(atob(cursor.replace(/-/g, '+').replace(/_/g, '/')))));
      if (parsed && typeof parsed.id === 'string') return parsed.id;
    } catch (e) { /* not an encoded cursor: the id itself */ }
    return cursor;
  };
  // services/businessNoticeReaders.js: the owner all of them, staff those of their work, each with their own marks.
  const NOTICES_OF = {
    'orders.view': ['NEW_ORDER', 'ORDER_SATISFIED', 'ORDER_CANCELLED'],
    'orders.manage': ['NEW_ORDER', 'ORDER_SATISFIED', 'ORDER_CANCELLED', 'ORDER_DISPUTED'],
    'restaurant.dinein.manage': ['DINE_IN_TAB_OPENED', 'DINE_IN_TAB_FINALIZED', 'DINE_IN_TAB_PAID', 'DINE_IN_BILL_REQUESTED'],
    'restaurant.floor.serve': ['DINE_IN_TAB_OPENED', 'DINE_IN_TAB_FINALIZED', 'DINE_IN_TAB_PAID', 'DINE_IN_BILL_REQUESTED'],
  };
  const myNotices = () => {
    if (isOwner) return notes;
    if (isAdmin || !holds('notifications.view')) return null;
    const types = Object.keys(NOTICES_OF).filter((right) => holds(right)).flatMap((right) => NOTICES_OF[right]);
    return types.length ? notes.filter((n) => types.includes(n.type)) : null;
  };
  const withNotices = (run) => (m, body, url) => { const mine = myNotices(); return mine ? run(mine, m, body, url) : refused('There are no business notices for you here.'); };

  // ═══════════════════════════════════════════════════════════════════════════
  // ROUTES. First match wins; home.js and counter.js are asked before these.
  // ═══════════════════════════════════════════════════════════════════════════
  const routes = [
    // ── Kitchen display ─────────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /api/business-os/restaurant/kds?status=… — requirePermission('restaurant.kitchen.view');
    // { success, board:{ allOrders, byStation, totalActive, rushCount } }. ONE status (PENDING|HELD|NEW|PREPARING|READY|SERVED|CANCELLED) or none.
    // home.js also matches this path WITH a query (its pattern ends in `(\?|$)`), so this is not reached while home.js is asked first.
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/kds\?(?:[^#]*&)?status=/, full: true, feed: 'kitchen',
      answer: when(['restaurant.kitchen.view'], (m, body, url) => kdsBoard(url)) },
    // routes/businessOSRoutes.js GET /api/business-os/restaurant/kds/stats — requirePermission('restaurant.kitchen.view'); { success, stats }
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/kds\/stats$/, feed: 'kdsstats',
      answer: when(['restaurant.kitchen.view'], () => kdsStats()) },
    // routes/businessOSRoutes.js GET /api/business-os/employees — requirePermission('employees.view'); { success, employees: [row + user] }
    { verb: 'GET', pattern: /^\/api\/business-os\/employees$/, feed: 'employees',
      answer: when(['employees.view'], (m, body, url) => {
        const p = params(url);
        const list = EMPLOYEES.filter((e) => (!p.get('role') || e.role === p.get('role')) && (!p.get('status') || e.status === p.get('status')))
          .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || (a.hireDate < b.hireDate ? 1 : -1));
        return ok({ success: true, employees: list });
      }) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/kds/:id/bump — requirePermission('restaurant.kitchen.manage');
    // NEW→PREPARING→READY→SERVED; SERVED stays SERVED; a CANCELLED ticket is refused (400 Invalid kitchen order status); { success, order }
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/kds\/([^/]+)\/bump$/, feed: 'bump',
      answer: when(['restaurant.kitchen.manage'], (m) => {
        const order = findTicket(m[1]);
        if (!order) return fail(400, 'Kitchen order not found.');
        const index = KDS_FLOW.indexOf(order.status);
        return moveTicket(order, index >= 0 && index < KDS_FLOW.length - 1 ? KDS_FLOW[index + 1] : order.status);
      }) },
    // routes/businessOSRoutes.js PATCH /api/business-os/restaurant/kds/:id/item-status { itemId, status } — kitchen.manage;
    // one step forward only (SERVED→NEW is refused); the ticket moves forward when every item is READY or SERVED; { success, order+items }
    { verb: 'PATCH', pattern: /^\/api\/business-os\/restaurant\/kds\/([^/]+)\/item-status$/, feed: 'itemstatus',
      answer: when(['restaurant.kitchen.manage'], (m, body) => {
        const order = findTicket(m[1]);
        if (!body.itemId || typeof body.itemId !== 'string') return fail(400, 'A kitchen item id is required.');
        if (!KDS_FLOW.includes(body.status)) return fail(400, `Invalid kitchen item status: ${body.status}`);
        if (!order) return fail(400, 'Order not found.');
        const item = order.items.find((i) => i.id === body.itemId);
        if (!item) return fail(400, 'Kitchen item not found.');
        if (item.status !== body.status) {
          const from = KDS_FLOW.indexOf(item.status);
          if (from === -1 || KDS_FLOW.indexOf(body.status) !== from + 1) return fail(400, `Invalid item status transition ${item.status} → ${body.status}.`);
          item.status = body.status;
          if (body.status === 'SERVED') item.bumpedAt = nowIso();
        }
        const allServed = order.items.every((i) => i.status === 'SERVED');
        const allReady = order.items.every((i) => i.status === 'READY' || i.status === 'SERVED');
        const derived = allServed ? 'SERVED' : allReady ? 'READY' : null;
        if (derived && KDS_FLOW.indexOf(derived) > KDS_FLOW.indexOf(order.status)) {
          order.status = derived;
          if (derived === 'SERVED') order.servedAt = nowIso(); else order.readyAt = nowIso();
        }
        return ok({ success: true, order: { ...order } });
      }) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/kds/:id/assign-chef { employeeId } — kitchen.manage;
    // only a CHEF or MANAGER; it also sets the ticket to PREPARING whatever it was; { success, order } (the row, no items)
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/kds\/([^/]+)\/assign-chef$/, feed: 'chef',
      answer: when(['restaurant.kitchen.manage'], (m, body) => {
        const person = EMPLOYEES.find((e) => e.id === body.employeeId);
        if (!person) return fail(400, 'Employee not found.');
        if (person.role !== 'CHEF' && person.role !== 'MANAGER') return fail(400, 'Only chefs or managers can be assigned to orders.');
        const order = findTicket(m[1]);
        if (!order) return fail(400, 'Kitchen order not found.');
        Object.assign(order, { employeeId: person.id, status: 'PREPARING', startedAt: nowIso() });
        return ok({ success: true, order: (({ items, ...row }) => row)(order) });
      }) },
    // routes/businessOSRoutes.js PATCH /api/business-os/restaurant/kds/:id/status { status } — kitchen.manage; one step forward; { success, order }
    { verb: 'PATCH', pattern: /^\/api\/business-os\/restaurant\/kds\/([^/]+)\/status$/, feed: 'kdsstatus',
      answer: when(['restaurant.kitchen.manage'], (m, body) => {
        if (!KDS_FLOW.includes(body.status)) return fail(400, `Invalid kitchen order status: ${body.status}`);
        const order = findTicket(m[1]);
        return order ? moveTicket(order, body.status) : fail(400, 'Kitchen order not found.');
      }) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/toggle-86 — requirePermission('restaurant.menu.manage') (not kitchen.manage);
    // reads { productId, is86ed }, sets isAvailable = !is86ed; { success, product }. The page sends { name }: with no productId Prisma
    // throws on findUnique({ where:{ id: undefined } }) and wrap answers 400 with Prisma's text (approximated here).
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/toggle-86$/, feed: 'toggle86',
      answer: when(['restaurant.menu.manage'], (m, body) => {
        if (!body.productId) return fail(400, 'Invalid `this.prisma.businessProduct.findUnique()` invocation: Argument `where` of type BusinessProductWhereUniqueInput needs at least one of `id` or `slug` arguments.');
        const product = productById(body.productId);
        if (!product) return fail(400, 'Product not found.');
        product.isAvailable = !body.is86ed;
        return ok({ success: true, product: { ...product } });
      }) },

    // ── Floor plan ──────────────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /api/business-os/restaurant/tables?locationId= — requirePermission('restaurant.tables.manage');
    // { success, tables:[{ id, label, locationId, isActive, metadata, status, dineInTabs, currentTab }] }; status is the open tab's own status or OPEN
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/tables$/, feed: 'floor',
      answer: when(['restaurant.tables.manage'], (m, body, url) => {
        const locationId = params(url).get('locationId');
        return ok({ success: true, tables: tables.filter((t) => t.isActive && (!locationId || t.locationId === locationId))
          .sort((a, b) => byText(a.label, b.label)).map(floorRow) });
      }) },
    // PATCH /api/business-os/restaurant/tables/:id/status { status } — tables.manage; services/tableState.js setTableStatus: OPEN takes the
    // cleaning mark off and calls off an empty bill, 409 BILL_NOT_PAID with amountGhs when there is something to pay; CLEANING only marks;
    // the rest open a walk-in's cedi bill on a table without one, and put an older bill back to OPEN. { success, tableId, status, needsCleaning }
    { verb: 'PATCH', pattern: /^\/api\/business-os\/restaurant\/tables\/([^/]+)\/status$/, feed: 'tablestatus',
      answer: when(['restaurant.tables.manage'], (m, body) => {
        if (!TABLE_STATUSES.includes(body.status)) return fail(400, `Invalid status. Must be one of: ${TABLE_STATUSES.join(', ')}`, { code: 'INVALID_STATUS' });
        const table = tables.find((t) => t.id === m[1]);
        if (!table || !table.isActive) return fail(404, 'Table not found', { code: 'TABLE_NOT_FOUND' });
        const active = activeTabOf(table);
        const said = (status, needsCleaning = false) => ok({ success: true, tableId: table.id, status, needsCleaning });
        if (body.status === 'OPEN') {
          if (active?.items.length) {
            const cedis = active.currency === 'GHS' && active.items.every((i) => i.lineTotalGhs != null);
            const amountGhs = cedis ? active.items.reduce((sum, i) => sum + i.lineTotalGhs, 0).toFixed(2) : null;
            return fail(409, amountGhs === null
              ? 'The bill of this table is not paid yet. Take the payment first, or take the dishes off the bill.'
              : `The bill of this table still has GHS ${amountGhs} to pay. Take the payment first, or take the dishes off the bill.`, { code: 'BILL_NOT_PAID', tabId: active.id, amountGhs });
          }
          if (active) Object.assign(active, { status: 'CANCELLED', closedAt: nowIso() });
          table.needsCleaningAt = null;
          return said('OPEN');
        }
        if (body.status === 'CLEANING') {
          table.needsCleaningAt = table.needsCleaningAt || nowIso();
          return said(active ? active.status : 'CLEANING', true);
        }
        table.needsCleaningAt = null;
        if (!active) openWalkIn(table, table.label);
        else if (!['OPEN', 'FINALIZED'].includes(active.status)) active.status = 'OPEN';
        return said(body.status);
      }) },
    // routes/businessRoutes.js POST /api/business/locations/:locationId/tables { label } — controllers/businessLocationController.js createTable:
    // tables.manage or locations.manage; 201 { success, table }; duplicate label 409; no label 400; foreign location 404
    { verb: 'POST', pattern: /^\/api\/business\/locations\/([^/]+)\/tables$/, feed: 'newtable',
      answer: (m, body) => {
        const refusal = actorFor('restaurant.tables.manage', 'locations.manage');
        if (refusal) return refusal;
        if (m[1] !== LOC) return fail(404, 'Location not found or not owned by this business.');
        const label = String(body.label || '').trim().slice(0, 50);
        if (!label) return fail(400, 'Table label is required.');
        if (tables.some((t) => t.locationId === m[1] && t.label === label)) return fail(409, 'A table with this label already exists at this location.');
        const row = tableRow(nextId('tbl'), label, null);
        row.createdAt = nowIso();
        tables.push(row);
        const { tabs, ...plain } = row;
        return created({ success: true, table: plain });
      } },
    // routes/businessRoutes.js DELETE /api/business/tables/:tableId — businessLocationController.deleteTable: tables.manage or locations.manage;
    // the table is only switched off (isActive false); { success: true }; not this business's 404
    { verb: 'DELETE', pattern: /^\/api\/business\/tables\/([^/]+)$/, feed: 'deltable',
      answer: (m) => {
        const refusal = actorFor('restaurant.tables.manage', 'locations.manage');
        if (refusal) return refusal;
        const table = tables.find((t) => t.id === m[1]);
        if (!table) return fail(404, 'Table not found.');
        table.isActive = false;
        return ok({ success: true });
      } },

    // routes/businessOSRoutes.js PATCH /api/business-os/restaurant/tables/:id/metadata { metadata } — tables.manage; saves the floor-plan layout
    // { positionX, positionY, shape, seats, rotation } on the table; { success, data: BusinessTable row }; 404 'Table not found'
    { verb: 'PATCH', pattern: /^\/api\/business-os\/restaurant\/tables\/([^/]+)\/metadata$/, feed: 'tablelayout',
      answer: when(['restaurant.tables.manage'], (m, body) => {
        const table = tables.find((t) => t.id === m[1]);
        if (!table) return fail(404, 'Table not found');
        table.metadata = body.metadata ?? null;
        const { tabs, ...row } = table;
        return ok({ success: true, data: row });
      }) },
    // GET /api/business-os/restaurant/waitlist?status=&locationId= — tables.manage; everybody still to be seated (WAITING and NOTIFIED) unless one
    // status is asked for; { success, data:[RestaurantWaitlistEntry + table:{ label, id }|null] } oldest first. NOTE the key is `data`.
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/waitlist$/, feed: 'waitlist',
      answer: when(['restaurant.tables.manage'], (m, body, url) => {
        const status = params(url).get('status');
        const branch = params(url).get('locationId');
        return ok({ success: true, data: waitlist.filter((w) => (status ? w.status === status : inQueue(w)) && (!branch || !w.locationId || w.locationId === branch))
          .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).map(waitRow) });
      }) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/waitlist { partyName, phone, partySize, quotedWaitMinutes, locationId } — tables.manage;
    // 201 { success, data }; no name 400 'Party name is required'; a location that is not this business's 404 'Location not found'
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/waitlist$/, feed: 'waitlistadd',
      answer: when(['restaurant.tables.manage'], (m, body) => {
        if (!body.partyName) return fail(400, 'Party name is required');
        if (body.locationId && body.locationId !== LOC) return fail(404, 'Location not found');
        const entry = { id: nextId('wl'), businessProfileId: BIZ, locationId: body.locationId ?? null, partyName: body.partyName, phone: body.phone ?? null,
          partySize: body.partySize || 2, quotedWaitMinutes: body.quotedWaitMinutes ?? null, status: 'WAITING', notifiedAt: null, seatedAt: null,
          tableId: null, createdAt: nowIso(), updatedAt: nowIso() };
        waitlist.push(entry);
        const { table, ...row } = waitRow(entry);
        return created({ success: true, data: row });
      }) },
    // PATCH /api/business-os/restaurant/waitlist/:id { status, tableId } — tables.manage; tableBookingService.moveWaitlist. NOTIFIED tells the guest that
    // their table is ready: { success, guestTold }, false without an Azaman account; called again within two minutes there is no guestTold.
    { verb: 'PATCH', pattern: /^\/api\/business-os\/restaurant\/waitlist\/([^/]+)$/, feed: 'waitlistedit',
      answer: when(['restaurant.tables.manage'], (m, body) => {
        if (body.status && !['WAITING', 'NOTIFIED', 'SEATED', 'LEFT', 'CANCELLED'].includes(body.status)) return fail(400, 'Invalid waitlist status', { code: 'INVALID_STATUS' });
        if (body.tableId && !tables.some((t) => t.id === body.tableId)) return fail(404, 'Table not found', { code: 'TABLE_NOT_FOUND' });
        const entry = waitlist.find((w) => w.id === m[1]);
        if (!entry) return fail(404, 'Entry not found', { code: 'WAITLIST_NOT_FOUND' });
        const calling = body.status === 'NOTIFIED';
        if (calling && !inQueue(entry)) return fail(409, 'This party is no longer waiting.', { code: 'WAITLIST_NOT_OPEN' });
        const again = calling && entry.notifiedAt && Date.now() - new Date(entry.notifiedAt) < 120_000;
        if (again) return ok({ success: true });
        if (body.status) entry.status = body.status;
        if (body.tableId) entry.tableId = body.tableId;
        if (body.status === 'SEATED') entry.seatedAt = nowIso();
        if (calling) entry.notifiedAt = nowIso();
        entry.updatedAt = nowIso();
        return ok({ success: true, ...(calling ? { guestTold: entry.customerId != null } : {}) });
      }) },
    // POST /api/business-os/restaurant/waitlist/:id/seat { tableId } — tables.manage; seatWaiting: opens the table, then they leave the list; { success, tabId }
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/waitlist\/([^/]+)\/seat$/, feed: 'waitlistseat',
      answer: when(['restaurant.tables.manage'], (m, body) => {
        const entry = waitlist.find((w) => w.id === m[1]);
        if (!entry) return fail(404, 'Entry not found', { code: 'WAITLIST_NOT_FOUND' });
        if (!inQueue(entry)) return fail(409, 'This party is no longer waiting.', { code: 'WAITLIST_NOT_OPEN' });
        const table = tables.find((t) => t.id === body.tableId);
        if (!table) return fail(404, 'Table not found.', { code: 'TABLE_NOT_FOUND' });
        if (activeTabOf(table)) return notCleared(table);
        const opened = openWalkIn(table, entry.partyName);
        Object.assign(entry, { status: 'SEATED', seatedAt: nowIso(), tableId: table.id });
        return ok({ success: true, tabId: opened.id });
      }) },
    // routes/dineInRoutes.js GET /api/dine-in/bookings/business?date=&locationId= — any of BOOKINGS_READ; { success, date, bookings, toConfirm }.
    // ?oldserver=1 leaves toConfirm out, as the server did before it had it.
    { verb: 'GET', pattern: /^\/api\/dine-in\/bookings\/business$/, feed: 'bookings',
      answer: when(BOOKINGS_READ, (m, body, url) => {
        const date = params(url).get('date') || dayOf(0);
        const branch = params(url).get('locationId');
        const mine = bookings.filter((b) => !branch || !b.locationId || b.locationId === branch).sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));
        const waits = {};
        mine.filter((b) => b.status === 'BOOKED' && !b.confirmedAt && new Date(b.endsAt) > Date.now()).forEach((b) => { waits[b.startsAt.slice(0, 10)] = (waits[b.startsAt.slice(0, 10)] || 0) + 1; });
        return ok({ success: true, date, bookings: mine.filter((b) => b.startsAt.startsWith(date)),
          ...(q.get('oldserver') === '1' ? {} : { toConfirm: Object.entries(waits).map(([d, count]) => ({ date: d, count })) }) });
      }) },
    // POST same path { startsAt, partySize, guestName, phone, note, locationId } — any of BOOKINGS_WRITE; 201 { booking }, already confirmed
    { verb: 'POST', pattern: /^\/api\/dine-in\/bookings\/business$/, feed: 'bookingtake',
      answer: when(BOOKINGS_WRITE, (m, body) => {
        if (!body.guestName?.trim()) return fail(422, 'Whose booking is it?', { code: 'GUEST_NAME_REQUIRED' });
        if (Number.isNaN(Date.parse(body.startsAt))) return fail(422, 'Choose a time.', { code: 'INVALID_TIME' });
        if (body.partySize > 12) return fail(409, 'No table is free for that many people then. Choose another time.', { code: 'NO_TABLE' });
        const made = booking(nextId('bk'), new Date(body.startsAt), body.partySize, { guestName: body.guestName.trim(), phone: body.phone || null, note: body.note || null, confirmedAt: nowIso(), table: { id: 't9', label: 'Table 9' } });
        bookings.push(made);
        return created({ success: true, booking: made });
      }) },
    // POST …/bookings/business/:id/confirm | cancel | arrive | no-show — BOOKINGS_WRITE; 404 BOOKING_NOT_FOUND, 409 BOOKING_NOT_OPEN when it is settled already
    { verb: 'POST', pattern: /^\/api\/dine-in\/bookings\/business\/([^/]+)\/(confirm|cancel|arrive|no-show)$/, feed: 'bookingstep',
      answer: when(BOOKINGS_WRITE, (m, body) => {
        const row = bookings.find((b) => b.id === m[1]);
        if (!row) return fail(404, 'Booking not found.', { code: 'BOOKING_NOT_FOUND' });
        if (row.status !== 'BOOKED') return fail(409, `This booking is already ${row.status.toLowerCase().replace('_', '-')}.`, { code: 'BOOKING_NOT_OPEN' });
        const guestTold = row.customer != null;
        if (m[2] === 'confirm') { row.confirmedAt = row.confirmedAt || nowIso(); return ok({ success: true, booking: row, guestTold }); }
        if (m[2] === 'cancel') { Object.assign(row, { status: 'CANCELLED', cancelledAt: nowIso(), cancelledBy: 'STAFF' }); return ok({ success: true, booking: row, guestTold }); }
        if (m[2] === 'no-show') { row.status = 'NO_SHOW'; return ok({ success: true, booking: row }); }
        const table = tables.find((t) => t.id === (body.tableId || row.table?.id));
        if (!table) return fail(404, 'Table not found.', { code: 'TABLE_NOT_FOUND' });
        if (activeTabOf(table)) return notCleared(table);
        const opened = openWalkIn(table, row.guestName || row.customer.username);
        Object.assign(row, { status: 'SEATED', seatedAt: nowIso(), dineInTabId: opened.id, table: { id: table.id, label: table.label } });
        return ok({ success: true, booking: row });
      }) },
    // GET /api/dine-in/bookings/slots?bizId&date&partySize&locationId — any signed-in person; readSlots; 409 BOOKINGS_OFF when the business takes none
    { verb: 'GET', pattern: /^\/api\/dine-in\/bookings\/slots$/, feed: 'slots',
      answer: (m, body, url) => {
        const date = params(url).get('date');
        const partySize = Number(params(url).get('partySize'));
        return ok({ success: true, date, partySize, bookingMinutes: 90, largestTable: 12, tooLarge: partySize > 12, defaultHours: false,
          slots: ['12:00', '12:30', '13:00', '18:00', '18:30', '19:00', '19:30'].map((at) => ({
            startsAt: `${date}T${at}:00.000Z`, endsAt: new Date(Date.parse(`${date}T${at}:00.000Z`) + 90 * 60_000).toISOString(), available: partySize <= 12 && at !== '19:00' })) });
      } },
    // routes/businessOSRoutes.js DELETE /api/business-os/restaurant/waitlist/:id — tables.manage; { success: true } even for an id that is not there
    { verb: 'DELETE', pattern: /^\/api\/business-os\/restaurant\/waitlist\/([^/]+)$/, feed: 'waitlistdel',
      answer: when(['restaurant.tables.manage'], (m) => {
        const at = waitlist.findIndex((w) => w.id === m[1]);
        if (at !== -1) waitlist.splice(at, 1);
        return ok({ success: true });
      }) },

    // ── Stock ───────────────────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /api/business-os/restaurant/inventory — requirePermission('restaurant.inventory.view');
    // { success, items:[InventoryItem + recipeIngredients[{…, product}] + isLowStock + isOutOfStock + totalCostGhs] }, numbers throughout
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/inventory$/, feed: 'stock',
      answer: when(['restaurant.inventory.view'], () => ok({ success: true, items: stock.filter((s) => s.isActive).sort(cmpStock).map((s) => ({
        ...stockRow(s),
        recipeIngredients: links.filter((l) => l.inventoryItemId === s.id).map((l) => ({ ...l, product: { name: productById(l.productId)?.name, id: l.productId } })),
        isLowStock: s.currentStock <= s.minimumStock, isOutOfStock: s.currentStock <= 0, totalCostGhs: s.currentStock * s.costPerUnit,
      })) })) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/inventory — requirePermission('restaurant.inventory.manage');
    // 200 { success, item }; the route itself validates nothing (Prisma rejects a missing name/unit or a NaN number: 400, text approximated);
    // the same name twice is 400 'An ingredient with this name already exists'
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/inventory$/, feed: 'stockadd',
      answer: when(['restaurant.inventory.manage'], (m, body) => {
        const cur = parseFloat(body.currentStock);
        const cost = parseFloat(body.costPerUnit);
        if (!body.name || !body.unit || Number.isNaN(cur) || Number.isNaN(cost)) {
          return fail(400, 'Invalid `prisma.inventoryItem.create()` invocation: Argument `name`, `unit`, `currentStock` or `costPerUnit` is missing or not a number.');
        }
        if (stock.some((s) => s.name === body.name)) return fail(400, 'An ingredient with this name already exists');
        const item = stockItem(nextStockNumber(), body.name, body.unit, cur, parseFloat(body.minimumStock || 0), cost, body.category ?? null, body.supplier ?? null);
        item.createdAt = nowIso(); item.updatedAt = nowIso();
        stock.push(item);
        return ok({ success: true, item: stockRow(item) });
      }) },
    // routes/businessOSRoutes.js PATCH /api/business-os/restaurant/inventory/:id — manage; saves ONLY currentStock, minimumStock, costPerUnit,
    // category, supplier (a name or unit sent is dropped without a word) or applies `adjustment` (floor 0); { success, item }; 404 'Item not found'
    { verb: 'PATCH', pattern: /^\/api\/business-os\/restaurant\/inventory\/([^/]+)$/, feed: 'stockedit',
      answer: when(['restaurant.inventory.manage'], (m, body) => {
        const item = stockById(m[1]);
        if (!item) return fail(404, 'Item not found');
        if (body.adjustment !== undefined) {
          const adj = parseFloat(body.adjustment);
          if (!Number.isFinite(adj)) return fail(400, 'adjustment must be a finite number');
          item.currentStock = Math.max(0, item.currentStock + adj);
        } else {
          if (body.currentStock !== undefined) item.currentStock = parseFloat(body.currentStock);
          if (body.minimumStock !== undefined) item.minimumStock = parseFloat(body.minimumStock);
          if (body.costPerUnit !== undefined) item.costPerUnit = parseFloat(body.costPerUnit);
          if (body.category !== undefined) item.category = body.category;
          if (body.supplier !== undefined) item.supplier = body.supplier;
        }
        item.updatedAt = nowIso();
        return ok({ success: true, item: stockRow(item) });
      }) },
    // routes/businessOSInventoryRoutes.js GET /api/business-os/restaurant/inventory/restock-intents — requirePermission('restaurant.inventory.manage')
    // (the view right is not enough); { success, intents:[InventoryRestockIntent] } PENDING and EXECUTED only
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/inventory\/restock-intents$/, feed: 'intents',
      answer: when(['restaurant.inventory.manage'], () => ok({ success: true, intents: intents.filter((i) => ['PENDING', 'EXECUTED'].includes(i.status)) })) },
    // routes/businessOSInventoryRoutes.js POST …/restock-intents { itemId, quantity } — manage; quantity must be a plain decimal STRING; { success, intent }
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/inventory\/restock-intents$/, feed: 'intentnew',
      answer: when(['restaurant.inventory.manage'], (m, body) => {
        if (typeof body.itemId !== 'string' || !body.itemId) return inventoryError(400, 'RESTOCK_INTENT_ITEM_REQUIRED', 'Item is required.');
        if (typeof body.quantity !== 'string' || !/^\d+(?:\.\d+)?$/.test(body.quantity)) {
          return inventoryError(400, 'RESTOCK_INTENT_INVALID_QUANTITY', 'Quantity must be a plain decimal string (e.g. "12.5") — it is stored and resent verbatim.');
        }
        if (Number(body.quantity) < 0.00000001) return inventoryError(400, 'RESTOCK_INTENT_INVALID_QUANTITY', 'Quantity must be at least 0.00000001.');
        if (!stockById(body.itemId)) return inventoryError(404, 'RESTOCK_ITEM_NOT_FOUND', 'Item not found.');
        const intent = { id: nextId('rs'), businessProfileId: BIZ, itemId: body.itemId, quantity: body.quantity, status: 'PENDING', executionResult: null,
          executedAt: null, acknowledgedAt: null, createdBy: viewerId, createdAt: nowIso(), updatedAt: nowIso() };
        intents.push(intent);
        return ok({ success: true, intent });
      }) },
    // routes/businessOSInventoryRoutes.js POST …/restock-intents/:id/ack — manage; only an EXECUTED intent (409 RESTOCK_INTENT_NOT_EXECUTED); { success, intent }
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/inventory\/restock-intents\/([^/]+)\/ack$/, feed: 'intentack',
      answer: when(['restaurant.inventory.manage'], (m) => {
        const intent = intents.find((i) => i.id === m[1]);
        if (!intent) return inventoryError(404, 'RESTOCK_INTENT_NOT_FOUND', 'Restock intent not found.');
        if (intent.status !== 'ACKNOWLEDGED') {
          if (intent.status !== 'EXECUTED') return inventoryError(409, 'RESTOCK_INTENT_NOT_EXECUTED', 'Only an executed intent can be acknowledged.');
          Object.assign(intent, { status: 'ACKNOWLEDGED', acknowledgedAt: nowIso(), updatedAt: nowIso() });
        }
        return ok({ success: true, intent });
      }) },
    // routes/businessOSInventoryRoutes.js POST …/restock-intents/:id/cancel — manage; only while PENDING (409 RESTOCK_INTENT_ALREADY_EXECUTED); { success, intent }
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/inventory\/restock-intents\/([^/]+)\/cancel$/, feed: 'intentcancel',
      answer: when(['restaurant.inventory.manage'], (m) => {
        const intent = intents.find((i) => i.id === m[1]);
        if (!intent) return inventoryError(404, 'RESTOCK_INTENT_NOT_FOUND', 'Restock intent not found.');
        if (intent.status === 'PENDING') Object.assign(intent, { status: 'CANCELLED', updatedAt: nowIso() });
        else if (intent.status !== 'CANCELLED') return inventoryError(409, 'RESTOCK_INTENT_ALREADY_EXECUTED', 'This restock already executed — it can only be acknowledged, not cancelled.');
        return ok({ success: true, intent });
      }) },
    // routes/businessOSInventoryRoutes.js POST /api/business-os/restaurant/inventory/:id/restock { quantity, idempotencyKey } — manage;
    // services/businessOS/inventoryRestockService.js: { success, item, totalCostGhs, ledgerWritten, operationId }; the same key replays the same result.
    // The executed intent's executionResult is that object: it has NO `stockAfter`.
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/inventory\/([^/]+)\/restock$/, feed: 'restock',
      answer: when(['restaurant.inventory.manage'], (m, body) => {
        const key = body.idempotencyKey ?? body.clientRequestId;
        if (typeof m[1] !== 'string' || !m[1]) return inventoryError(400, 'RESTOCK_ITEM_REQUIRED', 'Item is required.');
        if (typeof key !== 'string' || !key.trim() || key.length > 128) return inventoryError(400, 'RESTOCK_IDEMPOTENCY_KEY_REQUIRED', 'Send a nonempty Idempotency-Key (at most 128 characters).');
        if (typeof body.quantity !== 'string' && typeof body.quantity !== 'number') return inventoryError(400, 'RESTOCK_INVALID_QUANTITY', 'QUANTITY must be a number.');
        if (typeof body.quantity === 'string' && !DECIMAL_STRING.test(body.quantity)) return inventoryError(400, 'RESTOCK_INVALID_QUANTITY', 'QUANTITY must be a plain decimal number.');
        const qty = Number(body.quantity);
        if (!(qty >= 0.00000001)) return inventoryError(400, 'RESTOCK_INVALID_QUANTITY', 'QUANTITY is out of range.');
        const fingerprint = `${m[1]}|${qty}`;
        const done = operations.get(key);
        if (done) return done.fingerprint === fingerprint ? ok({ success: true, ...done.result }) : inventoryError(409, 'RESTOCK_IDEMPOTENCY_CONFLICT', 'Idempotency-Key already belongs to a different restock.');
        const intent = intents.find((i) => i.id === key);
        if (intent && intent.itemId !== m[1]) return inventoryError(409, 'RESTOCK_INTENT_PAYLOAD_MISMATCH', 'Idempotency-Key belongs to a restock intent registered for a different item. Send the registered item, or register a new intent.');
        if (intent && Number(intent.quantity) !== qty) return inventoryError(409, 'RESTOCK_INTENT_PAYLOAD_MISMATCH', 'Idempotency-Key belongs to a restock intent registered for a different quantity. Resend the registered exact quantity string.');
        if (intent && intent.status === 'CANCELLED') return inventoryError(409, 'RESTOCK_INTENT_CANCELLED', 'This restock intent was cancelled and never executed. Register a new intent for a new purchase.');
        const item = stockById(m[1]);
        if (!item) return inventoryError(404, 'RESTOCK_ITEM_NOT_FOUND', 'Item not found.');
        item.currentStock = dec8(item.currentStock + qty);
        item.updatedAt = nowIso();
        const result = { item: stockRow(item), totalCostGhs: dec8(item.costPerUnit * qty), ledgerWritten: true, operationId: nextId('op') };
        operations.set(key, { fingerprint, result });
        if (intent && ['PENDING', 'CANCELLED'].includes(intent.status)) Object.assign(intent, { status: 'EXECUTED', executionResult: result, executedAt: nowIso(), updatedAt: nowIso() });
        return ok({ success: true, ...result });
      }) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/inventory/deduct/:orderId — manage; this stand-in holds no business orders, so 404
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/inventory\/deduct\/([^/]+)$/, feed: 'deduct',
      answer: when(['restaurant.inventory.manage'], () => fail(404, 'Order not found')) },
    // routes/businessOSRoutes.js GET /api/business-os/restaurant/recipes — requirePermission('restaurant.inventory.view');
    // { success, products:[{ id, name, priceUsdc, ingredients:[{ id, inventoryItemId, inventoryItemName, unit, quantityRequired, costGhs }], totalCostGhs }] }
    // costGhs and totalCostGhs are cedi; priceUsdc is dollars; there is NO costPerUnit on an ingredient and no `recipeIngredients` key.
    { verb: 'GET', pattern: /^\/api\/business-os\/restaurant\/recipes$/, feed: 'recipes',
      answer: when(['restaurant.inventory.view'], () => ok({ success: true, products: PRODUCTS.map((p) => {
        const mine = links.filter((l) => l.productId === p.id).map((l) => {
          const s = stockById(l.inventoryItemId);
          return { id: l.id, inventoryItemId: l.inventoryItemId, inventoryItemName: s.name, unit: s.unit, quantityRequired: l.quantityRequired, costGhs: dec8(l.quantityRequired * s.costPerUnit) };
        });
        return { id: p.id, name: p.name, priceUsdc: p.priceUsdc, ingredients: mine, totalCostGhs: dec8(mine.reduce((sum, i) => sum + i.costGhs, 0)) };
      }) })) },
    // routes/businessOSRoutes.js POST /api/business-os/restaurant/recipes/:productId/link { inventoryItemId, quantityRequired } — manage; { success, link }
    { verb: 'POST', pattern: /^\/api\/business-os\/restaurant\/recipes\/([^/]+)\/link$/, feed: 'recipelink',
      answer: when(['restaurant.inventory.manage'], (m, body) => {
        if (!body.inventoryItemId || typeof body.inventoryItemId !== 'string') return fail(400, 'inventoryItemId is required');
        const qty = Number(body.quantityRequired);
        if (!Number.isFinite(qty) || qty <= 0 || Math.abs(qty * 1e8 - Math.round(qty * 1e8)) > 1e-6) return fail(400, 'quantityRequired must be a positive number with at most 8 decimal places');
        if (!productById(m[1])) return fail(404, 'Product not found');
        if (!stockById(body.inventoryItemId)) return fail(404, 'Inventory item not found');
        let link = links.find((l) => l.productId === m[1] && l.inventoryItemId === body.inventoryItemId);
        if (link) link.quantityRequired = qty;
        else { link = { id: `rl-${linkSeq++}`, productId: m[1], inventoryItemId: body.inventoryItemId, quantityRequired: qty }; links.push(link); }
        return ok({ success: true, link });
      }) },
    // routes/businessOSRoutes.js DELETE /api/business-os/restaurant/recipes/:productId/link/:itemId — manage; { success: true }; 404 when either is not here
    { verb: 'DELETE', pattern: /^\/api\/business-os\/restaurant\/recipes\/([^/]+)\/link\/([^/]+)$/, feed: 'recipeunlink',
      answer: when(['restaurant.inventory.manage'], (m) => {
        if (!productById(m[1])) return fail(404, 'Product not found');
        if (!stockById(m[2])) return fail(404, 'Inventory item not found');
        const at = links.findIndex((l) => l.productId === m[1] && l.inventoryItemId === m[2]);
        if (at === -1) return fail(404, 'Recipe link not found');
        links.splice(at, 1);
        return ok({ success: true });
      }) },

    // ── Guest book ──────────────────────────────────────────────────────────
    // routes/dineInRoutes.js GET /api/dine-in/guests/search?query= — requirePermission('restaurant.dinein.manage');
    // controllers/dineInController.js searchGuests: people who have had a tab here whose username or AZM-ID contains the text,
    // 10 at most; { success, guests:[{ id, username, azamanId }] }; no text is an empty list. (The plain list is counter.js's.)
    { verb: 'GET', pattern: /^\/api\/dine-in\/guests\/search$/, feed: 'guestsearch',
      answer: when(['restaurant.dinein.manage'], (m, body, url) => {
        const text = (params(url).get('query') || '').toLowerCase();
        if (!text) return ok({ success: true, guests: [] });
        const guests = empty ? [] : GUESTS.filter((g) => g.username.toLowerCase().includes(text) || g.azamanId.toLowerCase().includes(text)).slice(0, 10);
        return ok({ success: true, guests });
      }) },

    // ── Customer messages ───────────────────────────────────────────────────
    { verb: 'GET', pattern: /^\/api\/direct-messages\/cart-questions$/, feed: 'cart-questions',
      answer: () => mayReadChats() ? ok({ success: true, canOffer: false, completedPurchases: null, carts: [] })
        : fail(403, 'Customer messages are not available.') },
    // routes/businessDirectMessageRoutes.js GET /api/direct-messages/business-inbox?businessId= — BusinessDirectMessageService.businessInbox:
    // the owner, an admin looking in, or staff with customers.messages (else 403); a businessId that is not the caller's business is 403;
    // { success, conversations:[{ id, user:{ id, name, avatarUrl }, lastMessagePreview, lastMessageTime, unreadCount }] }.
    // `user` is the customer; chats between colleagues are not listed.
    { verb: 'GET', pattern: /^\/api\/direct-messages\/business-inbox$/, feed: 'inbox',
      answer: (m, body, url) => {
        const advisory = params(url).get('businessId');
        if (advisory && advisory !== BIZ) return fail(403, 'Caller is not authorized for this business.');
        if (!mayReadChats()) return fail(403, 'Reading customer messages needs the "Read and answer customer messages" permission. Ask the owner.');
        return ok({ success: true, conversations: convs.filter((c) => c.channel !== 'INTERNAL').sort((a, b) => (a.lastMessageAt < b.lastMessageAt ? 1 : -1)).map(summary) });
      } },
    // routes/businessDirectMessageRoutes.js GET /api/direct-messages/thread?userId=&businessId= — service.thread:
    // { success, messages:[{ id, text, createdAt, senderId, senderType, by }] } oldest first; senderType is 'business' for whatever the shop
    // wrote, `by` the colleague who did (null for the caller's own); no thread yet is an empty list; 400 for a bad userId or no businessId
    { verb: 'GET', pattern: /^\/api\/direct-messages\/thread$/, feed: 'thread',
      answer: (m, body, url) => {
        const p = params(url);
        const target = Number(String(p.get('userId') ?? '').trim());
        if (!Number.isInteger(target) || target < 1) return fail(400, 'userId must be a valid user id.');
        const businessId = (p.get('businessId') || '').trim();
        if (!businessId) return fail(400, 'businessId required');
        const c = businessId === BIZ ? findConversation(target) : null;
        if (!c) return ok({ success: true, messages: [] });
        const staff = mayReadChats();
        const allowed = c.channel === 'CUSTOMER_SUPPORT' ? (staff || c.participantBId === viewerId) : (staff || c.participantAId === viewerId || c.participantBId === viewerId);
        if (!allowed) return fail(403, 'Not authorized to read this conversation.');
        return ok({ success: true, messages: [...c.messages].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).map(bubble(target)) });
      } },
    // routes/businessDirectMessageRoutes.js POST /api/direct-messages/send { businessId, userId, text, localId } — service.send: staff of that business only;
    // starts the customer's thread when there is none (404 'Recipient not found.' for an unknown user); { success, message:{ id, text, createdAt, senderId, senderType } }
    { verb: 'POST', pattern: /^\/api\/direct-messages\/send$/, feed: 'send',
      answer: (m, body) => {
        const target = Number(String(body.userId ?? '').trim());
        if (!Number.isInteger(target) || target < 1) return fail(400, 'userId must be a valid user id.');
        const businessId = typeof body.businessId === 'string' ? body.businessId.trim() : '';
        if (!businessId) return fail(400, 'businessId required');
        if (!body.text || typeof body.text !== 'string' || !body.text.trim()) return fail(400, 'Message text required');
        const content = body.text.trim().slice(0, 4000);
        if (businessId !== BIZ || !mayReadChats()) return fail(403, 'Not authorized to message this business conversation.');
        let c = findConversation(target);
        if (!c) {
          if (!USERS[target]) return fail(404, 'Recipient not found.');
          c = conv(convs.length + 1, viewerId, target, 'CUSTOMER_SUPPORT', []);
          convs.push(c);
        }
        const first = body.localId && c.messages.find((x) => x.senderId === viewerId && x.localId === body.localId);
        const sent = first || { id: `m-${msgSeq++}`, senderId: viewerId, messageType: 'TEXT', content, createdAt: nowIso(), localId: body.localId };
        if (!first) c.messages.push(sent);
        c.lastMessageAt = sent.createdAt;
        c.lastMessagePreview = content.substring(0, 200);
        return ok({ success: true, message: { id: sent.id, text: sent.content, createdAt: sent.createdAt, senderId: sent.senderId, senderType: 'business' } });
      } },

    // ── Notifications ───────────────────────────────────────────────────────
    // routes/businessRoutes.js GET /api/business/notifications?limit=&cursor=&unreadOnly= — controllers/bizNotificationController.js getNotifications:
    // the OWNER only (anyone else 403 'You do not own a business profile.'); 20 a page (max 50), newest first;
    // { success, notifications, hasMore, nextCursor, unreadCount }. A `type` query is NOT read by the server: every filter chip gets the same list.
    { verb: 'GET', pattern: /^\/api\/business\/notifications$/, feed: 'notifications',
      answer: withNotices((mine, m, body, url) => {
        const p = params(url);
        const take = Math.min(Math.max(parseInt(p.get('limit'), 10) || 20, 1), 50);
        const unreadOnly = p.get('unreadOnly') === 'true';
        let list = [...mine].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).filter((n) => !unreadOnly || !n.isRead);
        if (p.get('cursor')) {
          const at = list.findIndex((n) => n.id === decodeCursor(p.get('cursor')));
          if (at === -1 && !mine.some((n) => n.id === decodeCursor(p.get('cursor')))) return fail(400, 'Notification cursor must reference an existing notification.');
          list = list.slice(at + 1);
        }
        const page = list.slice(0, take);
        const hasMore = list.length > take;
        return ok({ success: true, notifications: page, hasMore, nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1]) : null, unreadCount: mine.filter((n) => !n.isRead).length });
      }) },
    // routes/businessRoutes.js POST /api/business/notifications/read-all — owner only; { success, updated }
    { verb: 'POST', pattern: /^\/api\/business\/notifications\/read-all$/, feed: 'readall',
      answer: withNotices((mine) => {
        const unread = mine.filter((n) => !n.isRead);
        unread.forEach((n) => { n.isRead = true; });
        return ok({ success: true, updated: unread.length });
      }) },
    // routes/businessRoutes.js POST /api/business/notifications/read/:id — owner only; { success, notification }; 404 'Notification not found.'
    { verb: 'POST', pattern: /^\/api\/business\/notifications\/read\/([^/]+)$/, feed: 'readone',
      answer: withNotices((mine, m) => {
        const n = mine.find((x) => x.id === m[1]);
        if (!n) return notFound('Notification not found.');
        n.isRead = true;
        return ok({ success: true, notification: n });
      }) },
  ];

  return { routes };
}
