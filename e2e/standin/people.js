// e2e/standin/people.js
// =============================================================================
// A stand-in server for the people and money pages: Finance (/finance,
// /finance/pnl, /expenses, /payouts, /disputes), Employees, Scheduling,
// Payroll and Time Off.
//
// It answers AS THE SERVER DOES, not as a page would like: every answer is the
// real route's envelope, field names and refusals, each named beside it. When
// a route changes, change it here. Test infrastructure only.
//
// Things the real server does that are easy to get wrong, and are copied here:
//   * Prisma Decimal columns reach the client as JSON NUMBERS, not strings:
//     src/config/baseServices.js:13 patches Decimal.prototype.toJSON to
//     Number(). Only values the code itself `.toFixed()`s are strings.
//   * a refused permission is { success:false, message:'You do not have
//     permission to perform this action. Required: <keys joined by " or ">',
//     requiredPermission } (middleware/requirePermission.js:267).
//   * wrap() in routes/businessOSRoutes.js turns EVERY thrown error into
//     400 { success:false, message } (or err.statusCode); the typed EWA
//     conflict codes are 409 with a `code`.
//   * some handlers query fields, models and enum values the schema does not
//     have. Each such route answers what the server answers (a 400 carrying
//     the engine's message); the line above it says so.
//
// home.js and counter.js are consulted first, so these four are theirs and
// are NOT answered here: GET /finance/dashboard, GET /finance/escrow-held,
// GET /dashboard/employee-stats and GET /employees/me (see the report).
// =============================================================================

import { ok, created, refused, invalid, daysAgo, hoursAgo, pick, PEOPLE } from './kit.js';

const B = '/api/business-os';
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

// ── Catalogue: config/permissionTemplates.js ────────────────────────────────
const grp = (module, pairs) => pairs.map(([key, label]) => ({ key, label, module }));
const PERMISSION_KEYS = {
  governance: grp('Governance', [['settings.manage', 'Manage business settings'], ['locations.manage', 'Manage locations'], ['audit.view', 'View activity log']]),
  employees: grp('Workforce', [['employees.view', 'View employees'], ['employees.create', 'Add employees'], ['employees.update', 'Edit employees'], ['employees.terminate', 'Terminate employees'], ['employees.permissions', 'Change permissions']]),
  shifts: grp('Workforce', [['shifts.view', 'View schedules'], ['shifts.create', 'Create shifts'], ['shifts.publish', 'Publish schedules'], ['shifts.update', 'Edit shifts'], ['shifts.delete', 'Delete shifts'], ['shifts.approve_swap', 'Approve shift swaps'], ['shifts.approve_timeoff', 'Approve time-off']]),
  payroll: grp('Workforce', [['payroll.view', 'View payroll'], ['payroll.process', 'Process payroll'], ['payroll.disburse', 'Disburse payroll'], ['ewa.manage', 'Manage EWA'], ['ewa.approve', 'Approve EWA requests']]),
  feedback: grp('Workforce', [['feedback.give', 'Give feedback'], ['feedback.view', 'View feedback']]),
  hotels: grp('Hotels', [['hotel.rooms.view', 'View rooms'], ['hotel.rooms.manage', 'Manage rooms'], ['hotel.rates.manage', 'Manage rate calendar'], ['hotel.front_desk.manage', 'Front desk operations'], ['hotel.housekeeping.manage', 'Manage housekeeping'], ['hotel.housekeeping.inspect', 'Inspect housekeeping'], ['hotel.guests.view', 'View guests']]),
  restaurants: grp('Restaurants', [['restaurant.menu.view', 'View menu'], ['restaurant.menu.manage', 'Manage menu'], ['restaurant.tables.manage', 'Manage tables/floor plan'], ['restaurant.kitchen.view', 'View KDS'], ['restaurant.kitchen.manage', 'Manage kitchen orders'], ['restaurant.inventory.view', 'View inventory'], ['restaurant.inventory.manage', 'Manage inventory'], ['restaurant.dinein.manage', 'Manage dine-in tabs']]),
  transit: grp('Transit', [['transit.counter.sell', 'Sell tickets at the counter'], ['transit.fleet.view', 'View fleet'], ['transit.fleet.manage', 'Manage fleet'], ['transit.trips.view', 'View trips'], ['transit.trips.manage', 'Manage trips'], ['transit.drivers.manage', 'Manage drivers'], ['transit.manifests.view', 'View manifests'], ['transit.manifests.manage', 'Manage boarding'], ['transit.cargo.view', 'View cargo'], ['transit.cargo.manage', 'Manage cargo'], ['transit.maintenance.manage', 'Manage maintenance']]),
  bookings: grp('Bookings', [['reservations.view', 'View reservations'], ['reservations.manage', 'Manage reservations'], ['reservations.override_price', 'Override prices'], ['orders.view', 'View orders'], ['orders.manage', 'Manage orders'], ['orders.refund', 'Issue refunds'], ['invoices.view', 'View invoices'], ['invoices.manage', 'Manage invoices'], ['invoices.void', 'Void invoices']]),
  finance: grp('Finance', [['finance.view', 'View finance'], ['finance.export', 'Export financial reports'], ['finance.ledger.manage', 'Manage ledger entries'], ['finance.payouts.manage', 'Manage payout destinations']]),
  marketing: grp('Marketing', [['marketing.view', 'View marketing'], ['marketing.publish', 'Publish ads/posts'], ['marketing.promotions.manage', 'Manage promotions'], ['reviews.view', 'View reviews'], ['reviews.respond', 'Respond to reviews'], ['showcase.manage', 'Manage showcase'], ['followers.broadcast', 'Broadcast to followers'], ['customers.messages', 'Read and answer customer messages'], ['storefront.manage', 'Manage storefront']]),
  notifications: grp('System', [['notifications.view', 'View notifications'], ['analytics.view', 'View analytics']]),
  retail: grp('Retail', [['retail.view', 'View retail (suppliers, POs, stock)'], ['retail.manage', 'Manage retail (suppliers, POs, stock)']]),
  presence: grp('Presence', [['presence.view', 'See who is here'], ['presence.beacons.manage', 'Manage beacons']]),
};
const ALL_KEYS = Object.values(PERMISSION_KEYS).flat().map((k) => k.key);

const GM_PERMS = [
  'locations.manage', 'audit.view',
  'employees.view', 'employees.create', 'employees.update', 'employees.terminate', 'employees.permissions',
  'shifts.view', 'shifts.create', 'shifts.publish', 'shifts.update', 'shifts.delete', 'shifts.approve_swap', 'shifts.approve_timeoff',
  'payroll.view', 'payroll.process', 'ewa.manage', 'ewa.approve', 'feedback.give', 'feedback.view',
  'hotel.rooms.view', 'hotel.rooms.manage', 'hotel.rates.manage', 'hotel.front_desk.manage', 'hotel.housekeeping.manage', 'hotel.housekeeping.inspect', 'hotel.guests.view',
  'restaurant.menu.view', 'restaurant.menu.manage', 'restaurant.tables.manage', 'restaurant.kitchen.view', 'restaurant.kitchen.manage',
  'restaurant.inventory.view', 'restaurant.inventory.manage', 'restaurant.dinein.manage',
  'transit.fleet.view', 'transit.fleet.manage', 'transit.trips.view', 'transit.trips.manage', 'transit.drivers.manage',
  'transit.manifests.view', 'transit.manifests.manage', 'transit.cargo.view', 'transit.cargo.manage', 'transit.maintenance.manage',
  'reservations.view', 'reservations.manage', 'reservations.override_price', 'orders.view', 'orders.manage', 'orders.refund',
  'invoices.view', 'invoices.manage', 'invoices.void', 'finance.view', 'finance.export', 'finance.ledger.manage',
  'marketing.view', 'marketing.publish', 'marketing.promotions.manage', 'reviews.view', 'reviews.respond', 'showcase.manage',
  'followers.broadcast', 'storefront.manage', 'customers.messages', 'notifications.view', 'analytics.view', 'retail.view', 'retail.manage',
  'presence.view', 'presence.beacons.manage',
];
const BM_PERMS = [
  'employees.view', 'employees.create', 'employees.update',
  'shifts.view', 'shifts.create', 'shifts.publish', 'shifts.update', 'shifts.approve_swap', 'shifts.approve_timeoff',
  'payroll.view', 'feedback.give', 'feedback.view',
  'hotel.rooms.view', 'hotel.rooms.manage', 'hotel.front_desk.manage', 'hotel.housekeeping.manage', 'hotel.guests.view',
  'restaurant.menu.view', 'restaurant.tables.manage', 'restaurant.kitchen.view', 'restaurant.inventory.view',
  'transit.fleet.view', 'transit.trips.view', 'transit.manifests.view', 'transit.cargo.view',
  'reservations.view', 'reservations.manage', 'orders.view', 'orders.manage', 'invoices.view', 'invoices.manage',
  'finance.view', 'marketing.view', 'reviews.view', 'reviews.respond', 'storefront.manage', 'customers.messages',
  'notifications.view', 'analytics.view', 'presence.view', 'presence.beacons.manage',
];
const tpl = (label, description, permissions) => ({ label, description, permissions, system: true });
const ROLE_TEMPLATES = {
  OWNER: tpl('Owner', 'Full access to everything. Cannot be assigned to non-owners.', ['*']),
  GENERAL_MANAGER: tpl('General Manager', 'Full operational access across all locations, except business deletion and billing changes.', GM_PERMS),
  BRANCH_MANAGER: tpl('Branch Manager', 'Operational management scoped to their assigned location.', BM_PERMS),
  FRONT_DESK: tpl('Front Desk', 'Reception staff — check-ins, reservations, guest management.', ['shifts.view', 'reservations.view', 'reservations.manage', 'hotel.rooms.view', 'hotel.front_desk.manage', 'hotel.guests.view', 'orders.view', 'orders.manage', 'invoices.view', 'customers.messages', 'notifications.view', 'presence.view']),
  HOUSEKEEPING_LEAD: tpl('Housekeeping Lead', 'Manages housekeeping tasks and inspections.', ['shifts.view', 'hotel.rooms.view', 'hotel.housekeeping.manage', 'hotel.housekeeping.inspect', 'notifications.view']),
  KITCHEN_LEAD: tpl('Kitchen Lead', 'Manages kitchen orders and menu items.', ['shifts.view', 'restaurant.menu.view', 'restaurant.kitchen.view', 'restaurant.kitchen.manage', 'restaurant.inventory.view', 'notifications.view']),
  SERVER: tpl('Server', 'Takes orders, manages dine-in tabs.', ['shifts.view', 'restaurant.menu.view', 'restaurant.dinein.manage', 'orders.view', 'notifications.view', 'presence.view']),
  DRIVER: tpl('Driver', 'Views trip assignments and manages manifests.', ['shifts.view', 'transit.trips.view', 'transit.manifests.view', 'transit.manifests.manage', 'transit.cargo.view', 'notifications.view']),
  ACCOUNTANT: tpl('Accountant', 'Finance and payroll management. No operational access.', ['finance.view', 'finance.export', 'finance.ledger.manage', 'payroll.view', 'payroll.process', 'invoices.view', 'invoices.manage', 'orders.view', 'notifications.view', 'audit.view']),
  MARKETER: tpl('Marketer', 'Marketing, promotions, reviews, and showcase.', ['marketing.view', 'marketing.publish', 'marketing.promotions.manage', 'reviews.view', 'reviews.respond', 'showcase.manage', 'followers.broadcast', 'storefront.manage', 'customers.messages', 'notifications.view']),
};
const EMPLOYEE_ROLE_TEMPLATES = {
  MANAGER: ROLE_TEMPLATES.GENERAL_MANAGER,
  SUPERVISOR: ROLE_TEMPLATES.BRANCH_MANAGER,
  STAFF: tpl('Staff', 'Self-service worker surfaces.', ['shifts.view', 'feedback.give', 'feedback.view', 'notifications.view']),
  DRIVER: tpl('Driver', 'Transit crew: view trips and manifests, scan boarding.', ['shifts.view', 'transit.trips.view', 'transit.manifests.view', 'transit.manifests.manage', 'feedback.give', 'feedback.view']),
  HOUSEKEEPER: tpl('Housekeeper', 'Hotel housekeeping execution surface.', ['shifts.view', 'hotel.rooms.view', 'hotel.housekeeping.manage', 'feedback.give', 'feedback.view']),
  CASHIER: tpl('Cashier', 'Restaurant till', ['shifts.view', 'restaurant.menu.view', 'restaurant.dinein.manage', 'restaurant.kitchen.view', 'orders.view', 'orders.manage', 'invoices.view', 'notifications.view', 'feedback.give', 'feedback.view', 'hotel.folio.post']),
  WAITER: tpl('Waiter', 'Restaurant floor: tables, menu, order entry.', ['shifts.view', 'restaurant.menu.view', 'orders.view', 'orders.manage', 'restaurant.dinein.manage', 'restaurant.tables.manage', 'feedback.give', 'feedback.view', 'presence.view']),
  CHEF: tpl('Chef', 'Kitchen display and kitchen order management.', ['shifts.view', 'restaurant.kitchen.view', 'restaurant.kitchen.manage', 'restaurant.inventory.view', 'feedback.give', 'feedback.view']),
  RECEPTIONIST: tpl('Receptionist', 'Front desk: reservations, check-in, guest view.', ['shifts.view', 'reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view', 'customers.messages', 'feedback.give', 'feedback.view', 'presence.view']),
  CONCIERGE: tpl('Concierge', 'Guest assistance surface.', ['shifts.view', 'hotel.guests.view', 'hotel.front_desk.manage', 'customers.messages', 'feedback.give', 'feedback.view']),
  SECURITY: tpl('Security', 'Self-service worker surfaces.', ['shifts.view', 'feedback.give', 'feedback.view']),
};
const ASSIGNABLE_ROLES = Object.keys(EMPLOYEE_ROLE_TEMPLATES);
const LEGACY_ALIASES = {
  '*': ['*'], 'team_access.manage': [],
  manage_employees: ['employees.view', 'employees.create', 'employees.update', 'employees.terminate'],
  view_finance: ['finance.view'], process_payroll: ['payroll.process'],
  manage_shifts: ['shifts.view', 'shifts.create', 'shifts.update'], manage_operations: ['storefront.manage'],
  approve_swaps: ['shifts.approve_swap'], approve_timeoff: ['shifts.approve_timeoff'],
  view_ledger: ['finance.view'], create_ledger_entry: ['finance.ledger.manage'], view_own_shifts: ['shifts.view'],
  scan_boarding: ['transit.manifests.manage'], update_housekeeping: ['hotel.housekeeping.manage'],
  take_orders: ['orders.manage'], send_kitchen_order: ['orders.manage'], update_kitchen_order: ['restaurant.kitchen.manage'],
  manage_reservations: ['reservations.manage'], check_in_guest: ['hotel.front_desk.manage'], assist_guest: ['hotel.guests.view'],
};
const normalizePermissions = (perms) => {
  if (!Array.isArray(perms)) return [];
  const out = new Set();
  for (const p of perms) for (const k of (LEGACY_ALIASES[String(p)] ? LEGACY_ALIASES[String(p)] : [String(p)])) out.add(k);
  return out.has('*') ? ['*'] : [...out];
};

// Enum order is the order Postgres sorts by (prisma/schema.prisma 5055-5081).
const ROLE_ORDER = ['OWNER', 'MANAGER', 'SUPERVISOR', 'STAFF', 'DRIVER', 'HOUSEKEEPER', 'WAITER', 'CHEF', 'RECEPTIONIST', 'CONCIERGE', 'SECURITY'];
const STATUS_ORDER = ['ACTIVE', 'SUSPENDED', 'TERMINATED', 'ON_LEAVE'];
const TIME_OFF_TYPES = ['SICK', 'VACATION', 'PERSONAL', 'EMERGENCY', 'UNPAID'];
const FEEDBACK_TAGS = ['PUNCTUAL', 'TEAM_PLAYER', 'HARD_WORKING', 'RELIABLE', 'LEADERSHIP', 'NEEDS_IMPROVEMENT', 'LATE', 'UNRELIABLE'];
const LEDGER_TYPES = ['INCOME', 'EXPENSE', 'PAYROLL', 'TAX', 'REFUND', 'PENALTY', 'AD_SPEND', 'MAINTENANCE', 'SUPPLIES', 'UTILITIES', 'RENT', 'OTHER'];

const uid = (ns, n) => `${ns.toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const r8 = (n) => Number(Number(n).toFixed(8));
const money2 = (n) => Number(Number(n).toFixed(2));
const ms = (iso) => new Date(iso).getTime();
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const qsOf = (url) => new URL(url, 'http://localhost').searchParams;
// The engine's validation text is long; these carry its first line and the argument.
const prismaInvalid = (call, detail) => invalid(`Invalid \`${call}\` invocation:\n\n${detail}`);

// services/payoutDestinationClassification.js resolvePayoutDestination, ported.
const DEST_TYPES = ['MOMO', 'BINANCE_PAY_ID', 'TRC20', 'ERC20', 'BEP20'];
const isNumeric = (s) => /^\d+$/.test(s);
const momoNumber = (s) => { const t = s.startsWith('+') ? s.slice(1) : s; return isNumeric(t) && t.length >= 9 && t.length <= 15 ? t : null; };
function resolveDestination(destination, destinationType, networkPref) {
  const clean = String(destination ?? '').trim();
  const t = destinationType ? String(destinationType).trim().toUpperCase() : null;
  const R = (status, destType) => ({ status, destinationType: destType });
  if (t !== null && !DEST_TYPES.includes(t)) return R('INVALID_TYPE', t);
  if (clean.startsWith('T') && clean.length === 34) return (t === 'BINANCE_PAY_ID' || t === 'MOMO') ? R('MISMATCH', t) : R('RESOLVED', t || 'TRC20');
  if (clean.startsWith('0x') && clean.length === 42) {
    if (t === 'BINANCE_PAY_ID' || t === 'MOMO' || t === 'TRC20') return R('MISMATCH', t);
    return R('RESOLVED', t || (networkPref === 'ERC20' ? 'ERC20' : 'BEP20'));
  }
  const binanceWindow = isNumeric(clean) && clean.length >= 8 && clean.length <= 12;
  if (t === 'MOMO') return momoNumber(clean) !== null ? R('RESOLVED', 'MOMO') : R('MISMATCH', t);
  if (t === 'BINANCE_PAY_ID') return binanceWindow ? R('RESOLVED', 'BINANCE_PAY_ID') : R('MISMATCH', t);
  if (t === 'TRC20' || t === 'ERC20' || t === 'BEP20') return R('MISMATCH', t);
  if (momoNumber(clean) !== null || binanceWindow || isNumeric(clean)) return R('AMBIGUOUS', null);
  return R('UNRECOGNIZED', null);
}
function destinationRefusal(r) {
  switch (r.status) {
    case 'AMBIGUOUS': return { code: 'DESTINATION_TYPE_REQUIRED', message: 'Numeric payout destinations are ambiguous between mobile money and Binance Pay IDs. Provide destinationType: MOMO or BINANCE_PAY_ID.' };
    case 'UNRECOGNIZED': return { code: 'DESTINATION_FORMAT_UNRECOGNIZED', message: 'Unrecognized payout destination format.' };
    case 'INVALID_TYPE': return { code: 'DESTINATION_TYPE_INVALID', message: `destinationType must be one of: ${DEST_TYPES.join(', ')}.` };
    case 'MISMATCH': return { code: 'DESTINATION_TYPE_MISMATCH', message: `destinationType ${r.destinationType} does not match the destination format.` };
    default: return { code: 'DESTINATION_UNRESOLVED', message: 'Payout destination could not be resolved.' };
  }
}

export function peopleStandIn(q, who) {
  const { holds, isOwner, isAdmin, empty, type, user, bizProfile } = who;
  const bizId = (bizProfile && bizProfile.id) || 'biz-1';
  const NOW = Date.now(); // "today" is the moment the page opened, so the on-duty rows and the week always line up
  const unlimited = Boolean(holds('*'));
  const ownerOrAdmin = Boolean(isOwner || isAdmin);
  const actorId = user && user.id;
  // ?fixed=employee-pay: employee rows as the server sends them once the
  // security release is out (services/businessOS/employeeFields.js on
  // fix/portal-server-faults): pay only to holders of a payroll right.
  const payFixed = (q.get('fixed') || '').split(',').includes('employee-pay');
  // services/cediEntry.js: cedis typed into a field kept in USDC. ?rate=none answers as with no usable rate;
  // ?cedis=ignored as an older server, which does not know the fields.
  // Pay is also kept in cedis exactly as typed (KEEP), so saving it needs no rate.
  const CEDI_FIELDS = { salaryGhs: 'salaryAmount', hourlyRateGhs: 'hourlyRate', amountGhs: 'amount' };
  const KEEP = { salaryGhs: 'salaryAmountGhs', hourlyRateGhs: 'hourlyRateGhs' };
  const takeCedis = (source) => {
    const body = { ...source };
    const entered = {};
    for (const [from, to] of Object.entries(CEDI_FIELDS)) {
      if (body[from] === undefined) continue;
      const cedis = String(body[from]);
      delete body[from];
      if (q.get('cedis') === 'ignored') continue;
      if (!/^\d+(\.\d{1,2})?$/.test(cedis)) return { bad: invalid(`${from} must be an amount in cedis with at most 2 decimals, e.g. 120 or 120.50.`) };
      if (KEEP[from]) { body[KEEP[from]] = Number(cedis).toFixed(2); entered[from] = Number(cedis).toFixed(2); body[to] = q.get('rate') === 'none' ? null : (Number(cedis) / 12.5).toFixed(8); continue; }
      if (q.get('rate') === 'none') return { bad: fail('Amounts in cedis cannot be saved right now. Nothing was saved. Try again later.', 503, { code: 'RATE_UNAVAILABLE' }) };
      body[to] = (Number(cedis) / 12.5).toFixed(8);
      entered[from] = Number(cedis).toFixed(2);
    }
    return { body, ...(q.get('cedis') === 'ignored' ? {} : { answer: { entered } }) };
  };

  const PAY_FIELDS = ['payrollType', 'salaryAmount', 'hourlyRate', 'salaryAmountGhs', 'hourlyRateGhs', 'paymentPreference', 'accruedWages', 'withdrawnEarly', 'ewaEligible'];
  const seesPay = unlimited || ownerOrAdmin || holds('payroll.view') || holds('payroll.process');
  const payView = (row) => (!payFixed || seesPay ? row : Object.fromEntries(Object.entries(row).filter(([k]) => !PAY_FIELDS.includes(k))));

  // ── Answers shared by every route ─────────────────────────────────────────
  // middleware/requirePermission.js:267 — a refusal names the key(s) and carries requiredPermission.
  const denied = (keys) => {
    const r = refused(`You do not have permission to perform this action. Required: ${keys.join(' or ')}`);
    return { status: r.status, body: { ...r.body, requiredPermission: keys.length === 1 ? keys[0] : keys } };
  };
  const need = (keys, fn) => (m, b, u) => (holds(...keys) ? fn(m, b, u) : denied(keys));
  const fail = (message, status = 400, extra = {}) => ({ status, body: { success: false, message, ...extra } });
  const dayAt = (offset, hour, minute = 0) => { const d = new Date(NOW); d.setDate(d.getDate() + offset); d.setHours(hour, minute, 0, 0); return d.getTime(); };
  const R = (verb, pattern, feed, answer) => ({ verb, pattern, feed, answer });
  const at = (template) => new RegExp('^' + escapeRe(template).replace(/:\w+/g, '([^/]+)') + '$');

  // ── The people (BusinessEmployee + the user each one is) ───────────────────
  // User has no fullName or avatarUrl (prisma/schema.prisma User): the services
  // select { username, displayName, azamanId } and nothing else.
  const directory = PEOPLE.map((name, i) => ({
    id: 101 + i, name,
    username: name.toLowerCase().replace(/ /g, '.'),
    email: `${name.toLowerCase().replace(/ /g, '.')}@chefabby.example`,
  }));
  directory[1] = { id: 77, name: 'Kofi Boateng', username: 'kofi', email: 'kofi@chefabby.example' }; // the harness's staff sign-in
  directory[11] = { id: 112, name: 'Nana Agyeman', username: 'nana.agyeman.of.the.osu.branch', email: 'nana.agyeman.of.the.osu.branch@chefabby.example' };
  const elsewhere = { id: 130, name: 'Maame Serwaa', username: 'maame.serwaa', email: 'maame.serwaa@otherbiz.example' };
  const userById = (id) => [...directory, elsewhere].find((d) => d.id === id) || null;

  const TYPE_ROLES = {
    RESTAURANT: ['MANAGER', 'WAITER', 'CHEF', 'CHEF', 'WAITER', 'WAITER', 'SUPERVISOR', 'STAFF', 'STAFF', 'SECURITY', 'WAITER', 'STAFF', 'CHEF', 'DRIVER'],
    HOTEL: ['MANAGER', 'RECEPTIONIST', 'HOUSEKEEPER', 'HOUSEKEEPER', 'CONCIERGE', 'RECEPTIONIST', 'SUPERVISOR', 'HOUSEKEEPER', 'STAFF', 'SECURITY', 'RECEPTIONIST', 'STAFF', 'CHEF', 'DRIVER'],
    TRANSIT: ['MANAGER', 'DRIVER', 'DRIVER', 'DRIVER', 'STAFF', 'DRIVER', 'SUPERVISOR', 'STAFF', 'RECEPTIONIST', 'SECURITY', 'DRIVER', 'STAFF', 'STAFF', 'DRIVER'],
    RETAIL: ['MANAGER', 'STAFF', 'STAFF', 'STAFF', 'STAFF', 'STAFF', 'SUPERVISOR', 'STAFF', 'STAFF', 'SECURITY', 'STAFF', 'STAFF', 'STAFF', 'DRIVER'],
    SERVICES: ['MANAGER', 'STAFF', 'STAFF', 'STAFF', 'RECEPTIONIST', 'STAFF', 'SUPERVISOR', 'STAFF', 'STAFF', 'SECURITY', 'STAFF', 'STAFF', 'STAFF', 'DRIVER'],
  };
  const TITLES = { MANAGER: 'General Manager', SUPERVISOR: 'Shift Supervisor', CHEF: 'Line Cook', WAITER: 'Server', STAFF: 'Floor Assistant', DRIVER: 'Driver', HOUSEKEEPER: 'Room Attendant', RECEPTIONIST: 'Front Desk Agent', CONCIERGE: 'Guest Concierge', SECURITY: 'Security Officer' };
  const DEPTS = { MANAGER: 'Management', SUPERVISOR: 'Operations', CHEF: 'Kitchen', WAITER: 'Front of House', STAFF: 'Operations', DRIVER: 'Logistics', HOUSEKEEPER: 'Housekeeping', RECEPTIONIST: 'Front Desk', CONCIERGE: 'Front Desk', SECURITY: 'Security' };
  // [payrollType, rate, status, hired days ago, accruedWages, withdrawnEarly]
  const SLOTS = [
    ['SALARY', 850, 'ACTIVE', 640, 310.5, 60], ['HOURLY', 3.5, 'ACTIVE', 410, 118.75, 30],
    ['SALARY', 620, 'ACTIVE', 520, 240.4, 0], ['HOURLY', 4.2, 'ACTIVE', 300, 163.8, 45],
    ['HOURLY', 2.8, 'ACTIVE', 210, 96.2, 28.86], ['HOURLY', 2.8, 'ON_LEAVE', 180, 40, 0],
    ['SALARY', 480, 'ACTIVE', 700, 190, 0], ['HOURLY', 2.2, 'SUSPENDED', 95, 12, 0],
    ['HOURLY', 2.6, 'ACTIVE', 60, 71.3, 10], ['HOURLY', 2.5, 'ACTIVE', 330, 134, 20],
    ['HOURLY', 2.6, 'TERMINATED', 260, 0, 0], ['HOURLY', 3.0, 'ACTIVE', 25, 22.5, 0],
    ['HOURLY', 3.8, 'ACTIVE', 150, 88.4, 15], ['HOURLY', 2.4, 'ACTIVE', 15, 16.8, 0],
  ];
  const roles = TYPE_ROLES[type] || TYPE_ROLES.RESTAURANT;

  const buildEmployee = (slot) => {
    const [payrollType, rate, status, hiredDaysAgo, accruedWages, withdrawnEarly] = SLOTS[slot];
    const role = roles[slot];
    const dir = directory[slot];
    const permissions = slot === 13 ? ['manage_shifts', 'view_own_shifts', 'request_swap'] : [...EMPLOYEE_ROLE_TEMPLATES[role].permissions];
    return {
      id: uid(1, slot + 1), businessProfileId: bizId, userId: dir.id, role, status,
      title: slot === 8 ? null : slot === 11 ? 'Assistant Front-of-House Operations and Guest Experience Coordinator' : (slot === 2 && role === 'CHEF' ? 'Head Chef' : TITLES[role]),
      department: slot === 8 ? null : DEPTS[role],
      payrollType, salaryAmount: payrollType === 'SALARY' ? rate : null, hourlyRate: payrollType === 'HOURLY' ? rate : null,
      paymentPreference: slot === 6 ? 'MOMO' : 'AZAMAN_BALANCE', smartRouteId: null, permissions,
      totalShifts: 0, totalHours: 0, lateCount: 0, noShowCount: 0, rating: 5, ratingCount: 0,
      accruedWages, withdrawnEarly, ewaEligible: slot !== 7,
      hireDate: daysAgo(hiredDaysAgo, 9), terminationDate: status === 'TERMINATED' ? daysAgo(40, 17) : null,
      emergencyContact: slot === 3 || slot === 11 ? null : { name: pick(PEOPLE, slot + 5), phone: `+233 24 ${String(555 + slot).padStart(3, '0')} ${String(1000 + slot * 37).slice(0, 4)}`, relationship: pick(['Spouse', 'Sibling', 'Parent', 'Friend'], slot) },
      notes: slot === 7 ? 'Suspended pending the stock-count review.' : slot === 10 ? 'Terminated: left for a role in Kumasi.' : null,
      pinCode: null, createdAt: daysAgo(hiredDaysAgo, 9), updatedAt: daysAgo(Math.min(hiredDaysAgo, 3), 10),
    };
  };
  const employees = empty ? [] : SLOTS.map((_, slot) => buildEmployee(slot));
  const empBySlot = (slot) => employees.find((e) => e.id === uid(1, slot + 1));
  const empById = (id) => employees.find((e) => e.id === id) || null;
  // include: { user: { select: { id, username, displayName, azamanId } } }  (employeeService.js listEmployees)
  const full = (e) => { const u = userById(e.userId); return { ...e, user: { id: u.id, username: u.username, displayName: u.name, azamanId: `AZM-${String(u.id).padStart(9, '0')}` } }; };
  // include: { user: { select: { username } } }  (timeOffService.js, shiftService.js swaps, payrollService names)
  const nameOnly = (e) => { const u = userById(e.userId); return { ...e, user: { username: u.username, displayName: u.name } }; };
  const nameEmail = (e) => { const u = userById(e.userId); return { ...e, user: { username: u.username, displayName: u.name } }; };

  // ── Team chat (services/businessOS/teamChatService.js) ────────────────────
  const teamPrivate = () => ({ status: 403, body: { success: false, code: 'TEAM_CHAT_PRIVATE', message: 'Team messages are private to the people in them.' } });
  let teamOffDuty = !isOwner && q.get('duty') === 'off';
  const notOnDuty = () => ({ status: 403, body: { success: false, code: 'NOT_ON_DUTY', message: 'Clock in at this business to use team chat.' } });
  const teamSent = new Map(); // requestId → message
  const teamRead = new Set(); // ids of incoming messages said to be read
  const teamWaiting = (id) => (teamThreads.get(id) || []).filter((m) => !m.mine && !teamRead.has(m.id)).length;
  const teamPeople = () => [
    ...(isOwner ? [] : [{ id: 'owner', name: 'Abena Owusu', username: 'abena.owusu', azamanId: 'AZM-100000001', avatarUrl: null, role: 'Owner', onDuty: false }]),
    ...employees.filter((e) => e.status === 'ACTIVE' && e.userId !== user.id).map((e, i) => ({
      id: e.id, name: userById(e.userId).username, username: userById(e.userId).username, azamanId: `AZM-2${String(i).padStart(8, '0')}`, avatarUrl: null, role: e.title || e.role.charAt(0) + e.role.slice(1).toLowerCase(), onDuty: i % 3 === 0,
    })),
  ];
  const teamThreads = new Map(teamPeople().slice(0, 1).map((p) => [p.id, [
    { id: 'team-msg-a', text: 'Can you open tomorrow?', mine: false, createdAt: hoursAgo(3) },
    { id: 'team-msg-b', text: 'Yes, I will be in at seven.', mine: true, createdAt: hoursAgo(2) },
  ]]));

  // ── Shifts ────────────────────────────────────────────────────────────────
  let shiftSeq = 0;
  const shifts = [];
  const pushShift = (e, startMs, endMs, extra = {}) => {
    shiftSeq += 1;
    const base = {
      id: uid(2, shiftSeq), businessProfileId: bizId, employeeId: e.id, userId: e.userId,
      locationId: shiftSeq % 9 === 0 ? null : 'loc-1', shiftDate: new Date(startMs).toISOString(),
      startTime: new Date(startMs).toISOString(), endTime: new Date(endMs).toISOString(), breakMinutes: 30,
      status: 'SCHEDULED', clockInTime: null, clockOutTime: null, actualMinutes: null, isLate: false, lateMinutes: 0,
      rotationId: null, shiftLabel: null, notes: null, createdAt: new Date(startMs - 5 * DAY).toISOString(), updatedAt: new Date(startMs - 5 * DAY).toISOString(),
    };
    shifts.push({ ...base, ...extra });
  };
  const WINDOWS = [[8, 16, 'Morning A'], [14, 22, 'Evening B'], [11, 19, 'Mid shift']];
  if (!empty) {
    const working = [0, 1, 2, 3, 4, 6, 8, 9, 11, 12, 13];
    for (let d = -20; d <= 13; d += 1) {
      for (const slot of working) {
        if (d === 0) continue; // today is built by hand below, from the clock
        if ((d + slot) % 7 === 0 || (d + slot) % 7 === 3) continue;
        const e = empBySlot(slot);
        const night = slot === 9;
        const [h1, h2, label] = night ? [20, 6, 'Night watch'] : WINDOWS[slot % 3];
        const start = dayAt(d, h1);
        const end = night ? dayAt(d + 1, h2) : dayAt(d, h2);
        let extra = { shiftLabel: label };
        if (d < 0) {
          const h = Math.abs(d * 31 + slot * 17) % 23;
          if (h === 0) extra = { ...extra, status: 'NO_SHOW', notes: 'Did not show; no call.' };
          else if (h === 1 && d < -1) { /* missed and never marked: stays SCHEDULED */ }
          else {
            const late = h % 5 === 2;
            const lateMinutes = late ? 10 + (h * 3) % 25 : 0;
            const clockIn = start + lateMinutes * MIN - (late ? 0 : 3 * MIN);
            const clockOut = end + ((h % 4) - 1) * 5 * MIN;
            extra = { ...extra, status: 'CLOCKED_OUT', clockInTime: new Date(clockIn).toISOString(), clockOutTime: new Date(clockOut).toISOString(), actualMinutes: Math.round((clockOut - clockIn) / MIN), isLate: late, lateMinutes };
          }
        } else if (d === 2 && slot === 3) extra = { ...extra, notes: 'Cover the private party in the VIP room.' };
        pushShift(e, start, end, extra);
      }
    }
    // Today, from the clock: three on duty, one late and still on duty, three still to come.
    const onDuty = (slot, startedAgoMin, label, lateMin = 0) => {
      const start = NOW - startedAgoMin * MIN;
      const inAt = start + lateMin * MIN;
      pushShift(empBySlot(slot), start, start + 8 * HOUR, {
        shiftLabel: label, status: lateMin ? 'LATE' : 'CLOCKED_IN', clockInTime: new Date(inAt).toISOString(), isLate: lateMin > 0, lateMinutes: lateMin,
      });
    };
    onDuty(1, 180, 'Morning A'); onDuty(3, 120, 'Mid shift'); onDuty(9, 60, 'Night watch'); onDuty(4, 120, 'Mid shift', 25);
    pushShift(empBySlot(2), NOW + 2 * HOUR, NOW + 10 * HOUR, { shiftLabel: 'Evening B' });
    pushShift(empBySlot(12), NOW + 4 * HOUR, NOW + 12 * HOUR, { shiftLabel: 'Evening B', notes: 'Pastry for the 8pm booking.' });
    pushShift(empBySlot(0), NOW + 1 * HOUR, NOW + 9 * HOUR, { shiftLabel: 'Manager on call', locationId: null });
    // Two people who have left still have old, closed shifts.
    for (const [slot, from, to] of [[7, -20, -12], [10, -20, -15]]) {
      for (let d = from; d <= to; d += 2) {
        const start = dayAt(d, 14);
        pushShift(empBySlot(slot), start, start + 8 * HOUR, { shiftLabel: 'Evening B', status: 'CLOCKED_OUT', clockInTime: new Date(start).toISOString(), clockOutTime: new Date(start + 8 * HOUR).toISOString(), actualMinutes: 480 });
      }
    }
    // The denormalised stats on each person follow the closed shifts.
    for (const e of employees) {
      const mine = shifts.filter((s) => s.employeeId === e.id);
      const closed = mine.filter((s) => s.status === 'CLOCKED_OUT');
      e.totalShifts = 40 + closed.length;
      e.totalHours = money2(300 + closed.reduce((a, s) => a + Math.max(0, s.actualMinutes - s.breakMinutes) / 60, 0));
      e.lateCount = mine.filter((s) => s.isLate).length;
      e.noShowCount = mine.filter((s) => s.status === 'NO_SHOW').length;
    }
  }
  const shiftById = (id) => shifts.find((s) => s.id === id) || null;
  // include: { employee: { include: { user: { select: { username, email } } } } }  (shiftService.js getShifts)
  const shiftWithEmployee = (s) => ({ ...s, employee: nameEmail(empById(s.employeeId)) });

  // ── Shift swaps ───────────────────────────────────────────────────────────
  const swaps = [];
  if (!empty) {
    const mineAhead = (slot, nth = 0) => shifts.filter((s) => s.employeeId === empBySlot(slot).id && s.status === 'SCHEDULED' && ms(s.startTime) > NOW).sort((a, b) => ms(a.startTime) - ms(b.startTime))[nth];
    const mkSwap = (n, slot, nth, status, extra = {}) => {
      const shift = mineAhead(slot, nth);
      if (!shift) return;
      const e = empBySlot(slot);
      swaps.push({
        id: uid(3, n), businessProfileId: bizId, requestingShiftId: shift.id, claimingShiftId: null, requestingEmployeeId: e.id, claimingEmployeeId: null,
        requestingUserId: e.userId, claimingUserId: null, status, reason: null, managerNote: null, requestedAt: hoursAgo(n * 9), respondedAt: null,
        createdAt: hoursAgo(n * 9), updatedAt: hoursAgo(n * 9), ...extra,
      });
    };
    const claimBy = (slot, nth) => { const s = mineAhead(slot, nth); const e = empBySlot(slot); return s ? { claimingEmployeeId: e.id, claimingUserId: e.userId, claimingShiftId: s.id } : {}; };
    mkSwap(1, 4, 1, 'PENDING', { reason: 'Hospital appointment for my mother on the Thursday morning.', ...claimBy(8, 2) });
    mkSwap(2, 1, 2, 'PENDING', { reason: 'Wedding in Kumasi, travelling the night before.' });
    mkSwap(3, 12, 0, 'PENDING');
    mkSwap(4, 3, 3, 'PENDING', { reason: 'Exam day. I can give back the Saturday evening shift instead.', ...claimBy(2, 4) });
    mkSwap(5, 6, 1, 'APPROVED', { reason: 'Child collection clash.', ...claimBy(0, 1), managerNote: 'Fine, both covered.', respondedAt: hoursAgo(30) });
    mkSwap(6, 8, 2, 'REJECTED', { reason: 'Prefer weekends off.', managerNote: 'Short-staffed that weekend; please keep the shift.', respondedAt: hoursAgo(60) });
    mkSwap(7, 11, 1, 'CANCELLED', { reason: 'Sorted it out myself.' });
    mkSwap(8, 13, 2, 'EXPIRED', { reason: 'Need a day off.' });
  }
  // include: requestingShift, claimingShift (plain Shift rows), requestingEmployee/claimingEmployee { include user { username } }
  const swapWithJoins = (s) => ({
    ...s, requestingShift: shiftById(s.requestingShiftId), claimingShift: s.claimingShiftId ? shiftById(s.claimingShiftId) : null,
    requestingEmployee: nameOnly(empById(s.requestingEmployeeId)), claimingEmployee: s.claimingEmployeeId ? nameOnly(empById(s.claimingEmployeeId)) : null,
  });

  // ── Time off ──────────────────────────────────────────────────────────────
  let timeOffSeq = 0;
  const timeOff = [];
  const dayStamp = (offset) => { const d = new Date(NOW); d.setUTCDate(d.getUTCDate() + offset); d.setUTCHours(0, 0, 0, 0); return d.toISOString(); };
  const addTimeOff = (slot, status, kind, from, to, reason, extra = {}) => {
    timeOffSeq += 1;
    const e = empBySlot(slot);
    timeOff.push({
      id: uid(4, timeOffSeq), businessProfileId: bizId, employeeId: e.id, userId: e.userId, type: kind, status, startDate: dayStamp(from), endDate: dayStamp(to),
      reason, managerNote: null, isEmergency: false, createdAt: hoursAgo(timeOffSeq * 14), updatedAt: hoursAgo(timeOffSeq * 14), ...extra,
    });
  };
  if (!empty) {
    addTimeOff(4, 'PENDING', 'VACATION', 9, 16, 'Annual leave: visiting family in Tamale for the festival.');
    addTimeOff(1, 'PENDING', 'SICK', 1, 2, 'Malaria, doctor gave two days.', { isEmergency: true });
    addTimeOff(8, 'PENDING', 'PERSONAL', 5, 5, null);
    addTimeOff(12, 'PENDING', 'UNPAID', 20, 34, 'Two weeks away for a course in Takoradi. Happy to be unpaid for the period; I will hand over the pastry orders to Yaw and Efua before I go and keep my phone on for questions.');
    addTimeOff(13, 'PENDING', 'EMERGENCY', 0, 1, 'Family funeral in Cape Coast.', { isEmergency: true });
    addTimeOff(2, 'APPROVED', 'VACATION', -3, 2, 'Rest week.', { managerNote: 'Approved. Enjoy.' });
    addTimeOff(3, 'APPROVED', 'SICK', -9, -8, 'Flu.', { managerNote: 'Get well soon.' });
    addTimeOff(6, 'APPROVED', 'PERSONAL', 6, 6, 'Registering my daughter at school.', { managerNote: 'OK.' });
    addTimeOff(9, 'APPROVED', 'VACATION', -40, -33, 'Annual leave.', { managerNote: 'Approved.' });
    addTimeOff(11, 'APPROVED', 'UNPAID', 30, 32, 'Exams.', { managerNote: 'Approved, unpaid.' });
    addTimeOff(4, 'REJECTED', 'VACATION', 3, 7, 'Beach trip.', { managerNote: 'Sorry, the wedding party is booked that week.' });
    addTimeOff(8, 'REJECTED', 'PERSONAL', -12, -12, 'Errand.', { managerNote: 'Please ask at least a week ahead.' });
    addTimeOff(1, 'REJECTED', 'UNPAID', 10, 24, 'Extended trip.', { managerNote: 'Too long; speak to me.' });
    addTimeOff(12, 'CANCELLED', 'VACATION', 40, 44, 'Plans changed.');
    addTimeOff(3, 'CANCELLED', 'PERSONAL', -20, -20, null);
  }
  const timeOffWithEmployee = (t) => ({ ...t, employee: nameOnly(empById(t.employeeId)) });

  // ── Feedback ──────────────────────────────────────────────────────────────
  const feedback = [];
  // employeeFeedbackService withoutHiddenGiver: only isAnonymous false names the giver
  const withoutHiddenGiver = (f) => {
    if (f.isAnonymous === false) return f;
    const { giverEmployeeId: _e, givenByUserId: _u, ...rest } = f;
    return { ...rest, giverEmployee: null };
  };
  if (!empty) {
    const fb = (giver, receiver, rating, tags, comment, daysBack, isAnonymous = false) => feedback.push({
      id: uid(8, feedback.length + 1), businessProfileId: bizId, giverEmployeeId: empBySlot(giver).id, receiverEmployeeId: empBySlot(receiver).id,
      givenByUserId: empBySlot(giver).userId, receivedByUserId: empBySlot(receiver).userId, rating, tags, comment, isAnonymous,
      periodStart: daysAgo(daysBack + 30, 0), periodEnd: daysAgo(daysBack, 0), createdAt: daysAgo(daysBack, 11), businessResponse: null, businessResponseAt: null,
    });
    fb(0, 1, 5, ['PUNCTUAL', 'TEAM_PLAYER'], 'Always early, and the regulars ask for him by name.', 4);
    fb(0, 1, 4, ['HARD_WORKING'], 'Carried the Saturday lunch rush on his own.', 36, null); // given before the choice was stored
    fb(0, 2, 5, ['LEADERSHIP', 'RELIABLE'], 'Runs the kitchen calmly even on a full house.', 8);
    fb(6, 3, 4, ['HARD_WORKING', 'RELIABLE'], 'Great on the grill; needs to label stock better.', 12, true);
    fb(0, 4, 3, ['LATE', 'NEEDS_IMPROVEMENT'], 'Three late arrivals this month. We spoke about it.', 15);
    fb(6, 4, 4, ['TEAM_PLAYER'], 'Better since our chat; helped train the new starter.', 3);
    fb(0, 9, 5, ['RELIABLE'], 'Never missed a night watch.', 20);
    fb(0, 8, 2, ['UNRELIABLE', 'NEEDS_IMPROVEMENT'], 'Cash-up was short twice; retraining booked.', 9);
    fb(6, 12, 5, ['HARD_WORKING', 'LEADERSHIP'], 'The pastry counter now sells out by 3pm.', 6);
    fb(0, 6, 4, ['LEADERSHIP'], 'Good with new staff. Keep it up.', 25);
    for (const e of employees) {
      const mine = feedback.filter((f) => f.receiverEmployeeId === e.id);
      if (mine.length) { e.rating = money2(mine.reduce((a, f) => a + f.rating, 0) / mine.length); e.ratingCount = mine.length; }
    }
  }

  // ── Payroll ───────────────────────────────────────────────────────────────
  const periodOf = (back) => { const d = new Date(NOW); const m = new Date(d.getFullYear(), d.getMonth() - back, 1); return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`; };
  const periodRange = (period) => { const [y, m] = period.split('-').map(Number); return [new Date(y, m - 1, 1).getTime(), new Date(y, m, 0, 23, 59, 59).getTime()]; };
  const closedIn = (empId, period) => { const [a, b] = periodRange(period); return shifts.filter((s) => s.employeeId === empId && s.status === 'CLOCKED_OUT' && ms(s.shiftDate) >= a && ms(s.shiftDate) <= b); };
  // utils/payrollMath.js calculatePayroll: minutes-based, overtime past 8h a shift, EWA comes off the net.
  const calcPayroll = (e, list) => {
    const worked = (s) => Math.max(0, (s.actualMinutes || 0) - (s.breakMinutes || 0));
    const total = list.reduce((a, s) => a + worked(s), 0);
    const over = list.reduce((a, s) => a + Math.max(0, worked(s) - 480), 0);
    const ewaDeduction = e.withdrawnEarly || 0;
    const baseAmount = e.payrollType === 'SALARY' ? (e.salaryAmount || 0) : e.payrollType === 'HOURLY' ? r8((e.hourlyRate || 0) * total / 60) : 0;
    const overtimeAmount = e.payrollType === 'HOURLY' ? r8((e.hourlyRate || 0) * over / 120) : 0;
    const grossAmount = r8(baseAmount + overtimeAmount);
    return {
      baseAmount, overtimeAmount, grossAmount, ewaDeduction, taxAmount: 0, deductionAmount: 0, netAmount: r8(grossAmount - ewaDeduction),
      totalHours: money2(total / 60), overtimeHours: money2(over / 60), shiftCount: list.length,
    };
  };
  let payrollSeq = 0;
  const payroll = [];
  const mkPayroll = (e, period, calc, status, extra = {}) => {
    payrollSeq += 1;
    const id = uid(5, payrollSeq);
    payroll.push({
      id, businessProfileId: bizId, employeeId: e.id, userId: e.userId, period, payrollType: e.payrollType,
      grossAmount: calc.grossAmount, netAmount: calc.netAmount, baseAmount: calc.baseAmount, overtimeAmount: calc.overtimeAmount, bonusAmount: 0, tipsAmount: 0,
      deductionAmount: calc.deductionAmount, ewaDeduction: calc.ewaDeduction, taxAmount: calc.taxAmount, totalHours: calc.totalHours, overtimeHours: calc.overtimeHours,
      status, smartRouteId: null, transactionHash: status === 'PROCESSED' ? `PAYROLL_${id}` : null, paidAt: null, failureReason: null,
      breakdown: { shifts: calc.shiftCount, regularHours: money2(calc.totalHours - calc.overtimeHours), overtimeHours: calc.overtimeHours, ewaWithdrawn: Number(calc.ewaDeduction).toFixed(8) },
      createdAt: daysAgo(2, 9), updatedAt: daysAgo(1, 9), ...extra,
    });
  };
  if (!empty) {
    for (let back = 3; back >= 1; back -= 1) {
      const period = periodOf(back);
      const [, periodEnd] = periodRange(period);
      SLOTS.forEach((s, slot) => {
        const e = empBySlot(slot);
        if (ms(e.hireDate) > periodEnd || (e.status === 'TERMINATED' && slot === 10 && back < 2)) return;
        const hours = 118 + ((slot * 13 + back * 29) % 44);
        const ot = (slot * 5 + back * 3) % 9;
        const hourly = e.payrollType === 'HOURLY';
        const calc = {
          baseAmount: hourly ? r8(e.hourlyRate * hours) : e.salaryAmount, overtimeAmount: hourly ? r8(e.hourlyRate * ot / 2) : 0, deductionAmount: 0, taxAmount: 0,
          ewaDeduction: (slot + back) % 4 === 0 ? 20 : 0, totalHours: money2(hours + ot), overtimeHours: ot, shiftCount: 18 + ((slot + back) % 6),
        };
        calc.grossAmount = r8(calc.baseAmount + calc.overtimeAmount);
        calc.netAmount = r8(calc.grossAmount - calc.ewaDeduction);
        mkPayroll(e, period, calc, 'PROCESSED', { paidAt: new Date(periodEnd + DAY).toISOString() });
      });
    }
    const current = periodOf(0);
    for (const slot of [0, 1, 2, 3, 4, 6, 8, 9, 11, 12, 13]) {
      const e = empBySlot(slot);
      const calc = calcPayroll(e, closedIn(e.id, current));
      const status = slot === 0 ? 'PROCESSED' : slot === 9 ? 'FAILED' : slot === 12 ? 'PARTIAL' : 'PENDING';
      mkPayroll(e, current, calc, status, slot === 0 ? { paidAt: hoursAgo(20) } : slot === 9 ? { failureReason: 'Business treasury has insufficient spendable balance for this payroll; it was not settled.' } : {});
    }
  }
  const ewaKeys = new Map();
  let treasury = 5200; // the owner's spendable USDC: what payroll and EWA draw from
  // include: { employee: { include: { user: { select: { username, email } } } } }  (payrollService.js getPayrollRecords)
  const payrollWithEmployee = (p) => ({ ...p, employee: nameEmail(empById(p.employeeId)) });

  // ── The ledger (BusinessLedgerEntry) ──────────────────────────────────────
  // INCOME is stored positive, everything else negative; a native-cedi row has amount null.
  const ledger = [];
  const papers = new Set(); // ids of the entries whose paper is kept
  const addLedger = (daysBack, hour, row) => ledger.push({
    id: uid(6, ledger.length + 1), businessProfileId: bizId, currency: null, amount: null, amountGhs: null, sourceType: null, sourceId: null,
    metadata: {}, reversalOfId: null, createdAt: daysAgo(daysBack, hour), ...row,
  });
  if (!empty) {
    const items = ['Tomatoes (x20 kg)', 'Chicken (x30 kg)', 'Cooking oil (x12 L)', 'Rice (x25 kg)', 'Plantain (x40 kg)'];
    for (let d = 0; d <= 74; d += 1) {
      const sale = money2((28 + ((d * 37) % 90) + ((d * 13) % 7) / 10) * 1.8);
      addLedger(d, 13, { type: 'INCOME', category: 'SALES', description: `POS Sale (ORD-${4100 + d} - CASH)`, amount: sale, sourceType: 'POS_SALE', sourceId: uid(10, 100 + d), metadata: { orderRef: `ORD-${4100 + d}`, paymentMethod: 'CASH' } });
      if (d % 2 === 0) addLedger(d, 19, { type: 'INCOME', category: 'SALES', description: `POS Sale (ORD-${4300 + d} - MOMO)`, amount: money2(sale * 0.8 + 6), sourceType: 'POS_SALE', sourceId: uid(10, 300 + d), metadata: { orderRef: `ORD-${4300 + d}`, paymentMethod: 'MOMO' } });
      if (d % 3 === 1) addLedger(d, 21, { type: 'INCOME', category: 'DINE_IN', description: `Dine-in cash close (${uid(11, d).slice(0, 8)})`, currency: 'GHS', amountGhs: money2(150 + ((d * 13) % 420)), sourceType: 'DINE_IN_CASH', sourceId: uid(11, d), metadata: { paymentMethod: 'CASH' } });
      if (d % 7 === 3) { const cost = money2(85 + ((d * 29) % 160)); addLedger(d, 9, { type: 'EXPENSE', category: 'SUPPLIES', description: `Restock: ${pick(items, d)}`, amount: -cost, amountGhs: -cost, sourceType: 'INVENTORY_RESTOCK', sourceId: uid(12, d) }); }
    }
    const manual = (daysBack, kind, category, description, amount, extra = {}) => addLedger(daysBack, 10, { type: kind, category, description, amount: -amount, sourceType: 'MANUAL', ...extra });
    [5, 35, 65].forEach((d) => manual(d, 'RENT', 'Shop rent', 'Monthly rent: Osu premises', 420));
    [8, 38, 68].forEach((d) => manual(d, 'UTILITIES', 'Electricity (ECG)', 'ECG prepaid meter top-up', 96.4));
    [9, 39, 69].forEach((d) => manual(d, 'UTILITIES', 'Water (GWCL)', 'Water bill', 24));
    [10, 40].forEach((d) => manual(d, 'AD_SPEND', 'Instagram ads', 'Weekend lunch promotion', 35));
    [14, 50].forEach((d) => manual(d, 'MAINTENANCE', 'Generator service', 'Generator service and oil change', 60));
    manual(17, 'TAX', 'GRA levies', 'Quarterly levies', 48);
    manual(6, 'REFUND', 'Order refund', 'Refund: cold jollof, order ORD-4121', 12.5);
    manual(22, 'PENALTY', 'Supplier penalty', 'Late-delivery penalty from the poultry supplier', 15);
    manual(27, 'OTHER', 'Miscellaneous', 'Staff party', 40);
    const original = ledger.length + 1;
    manual(19, 'SUPPLIES', 'Packaging', 'Takeaway boxes (wrong size)', 75);
    addLedger(18, 10, { type: 'SUPPLIES', category: 'Packaging', description: 'Reversal: Takeaway boxes (wrong size)', amount: 75, sourceType: 'MANUAL', reversalOfId: uid(6, original), metadata: { reversalOf: uid(6, original), reversal: true, reversedAmount: '-75.00000000', reversalReason: 'Wrong size ordered, supplier took them back' } });
    [1, 31, 61].forEach((d, i) => { for (const slot of [1, 2, 3]) { const p = payroll.find((x) => x.employeeId === empBySlot(slot).id && x.period === periodOf(i + 1)); if (p) addLedger(d, 15, { type: 'PAYROLL', category: 'Salary Payment', description: `Payroll for ${p.period}`, amount: -p.netAmount, sourceType: 'PAYROLL', sourceId: p.id, metadata: { employeeId: p.employeeId, period: p.period, netUsdc: Number(p.netAmount).toFixed(8) } }); } });
    [[4, 1, 30], [12, 3, 45], [20, 4, 28.86], [26, 9, 20], [33, 12, 15]].forEach(([d, slot, amt]) => {
      const e = empBySlot(slot);
      addLedger(d, 16, { type: 'PAYROLL', category: 'EWA Withdrawal', description: `EWA withdrawal by employee ${e.id}`, amount: -amt, sourceType: 'EWA', sourceId: e.id, metadata: { employeeId: e.id, grossAmount: Number(amt).toFixed(8), fee: (amt * 0.01).toFixed(8), netToEmployee: (amt * 0.99).toFixed(8), destination: 'AZAMAN_BALANCE' } });
    });
    ledger.sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
  }
  const inWindow = (rows, startDate, endDate) => (startDate && endDate ? rows.filter((e) => ms(e.createdAt) >= ms(startDate) && ms(e.createdAt) <= ms(endDate)) : rows);
  const sumAmount = (rows) => rows.reduce((s, e) => (e.amount == null ? s : s + e.amount), 0);
  // services/businessOS/businessLedgerService.js getProfitLoss
  const profitLoss = ({ startDate, endDate } = {}) => {
    const rows = inWindow(ledger, startDate, endDate);
    const income = r8(sumAmount(rows.filter((e) => e.type === 'INCOME')));
    const expenses = r8(-sumAmount(rows.filter((e) => e.type !== 'INCOME')));
    const byType = {}; const incomeBy = {}; const expenseBy = {};
    for (const e of rows) {
      if (e.amount == null) continue;
      const key = e.category || 'Uncategorized';
      if (e.type === 'INCOME') { byType[e.type] = (byType[e.type] || 0) + e.amount; incomeBy[key] = (incomeBy[key] || 0) + e.amount; }
      else { byType[e.type] = (byType[e.type] || 0) - e.amount; expenseBy[key] = (expenseBy[key] || 0) - e.amount; }
    }
    const rounded = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r8(v)]));
    // Cedi rows: income is the signed sum, spending the negated signed net (an expense row is negative), as for USDC.
    const ghsRows = rows.filter((e) => e.currency === 'GHS' && e.amountGhs != null);
    const ghs = (isIncome) => (isIncome ? 1 : -1) * ghsRows.filter((e) => (isIncome ? e.type === 'INCOME' : e.type !== 'INCOME')).reduce((a, e) => a + e.amountGhs, 0);
    const ghsBy = (isIncome) => {
      const out = {};
      for (const e of ghsRows.filter((x) => (isIncome ? x.type === 'INCOME' : x.type !== 'INCOME'))) out[e.category || 'Uncategorized'] = (out[e.category || 'Uncategorized'] || 0) + (isIncome ? 1 : -1) * e.amountGhs;
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.toFixed(2)]));
    };
    return {
      totalIncome: income, totalExpenses: expenses, netProfit: r8(income - expenses), margin: income > 0 ? ((income - expenses) / income) * 100 : 0,
      byType: rounded(byType), byCategory: { ...rounded(incomeBy), ...rounded(expenseBy) }, incomeByCategory: rounded(incomeBy), expenseByCategory: rounded(expenseBy),
      entryCount: rows.length,
      nativeGhs: {
        currency: 'GHS', totalIncome: ghs(true).toFixed(2), totalExpenses: ghs(false).toFixed(2), netProfit: (ghs(true) - ghs(false)).toFixed(2),
        incomeByCategory: ghsBy(true), expenseByCategory: ghsBy(false),
      },
    };
  };
  const linesOf = (cats) => Object.entries(cats || {}).map(([category, amount]) => ({ category, label: category, amount: Number(amount) }));
  // routes/businessOSFinanceRoutes.js mapPnl
  const mapPnl = (current, prior) => ({
    totalRevenue: Number(current.totalIncome || 0), priorRevenue: Number(prior?.totalIncome || 0), totalCogs: 0, priorCogs: 0, grossProfit: Number(current.totalIncome || 0),
    totalOpex: Number(current.totalExpenses || 0), priorOpex: Number(prior?.totalExpenses || 0), netProfit: Number(current.netProfit || 0), priorNetProfit: Number(prior?.netProfit || 0),
    revenueLines: linesOf(current.incomeByCategory), cogsLines: [], opexLines: linesOf(current.expenseByCategory), operatingExpenses: linesOf(current.expenseByCategory),
    period: current.period || null, source: 'BusinessLedgerService', raw: { current, prior },
  });
  const cashFlow = ({ startDate, endDate } = {}) => {
    const rows = inWindow(ledger, startDate, endDate).slice().sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
    let running = 0; const daily = {};
    const flow = rows.map((e) => {
      const amount = e.amount == null ? 0 : e.amount;
      running += amount;
      const key = e.createdAt.split('T')[0];
      daily[key] = daily[key] || { date: key, inflow: 0, outflow: 0, net: 0 };
      if (amount >= 0) daily[key].inflow += amount; else daily[key].outflow += Math.abs(amount);
      daily[key].net += amount;
      return {
        id: e.id, date: e.createdAt, type: e.type, category: e.category, description: e.description, amount: r8(amount), runningBalance: r8(running),
        currency: e.currency ?? null, amountGhs: e.amountGhs == null ? null : e.amountGhs.toFixed(2),
      };
    });
    const usdc = rows.filter((e) => e.amount != null);
    const cedi = rows.filter((e) => e.currency === 'GHS' && e.amountGhs != null);
    const cediDaily = {};
    for (const e of cedi) {
      const key = e.createdAt.split('T')[0];
      cediDaily[key] = cediDaily[key] || { date: key, inflow: 0, outflow: 0, net: 0 };
      if (e.amountGhs >= 0) cediDaily[key].inflow += e.amountGhs; else cediDaily[key].outflow += Math.abs(e.amountGhs);
      cediDaily[key].net += e.amountGhs;
    }
    const cediIn = cedi.filter((e) => e.amountGhs > 0).reduce((a, e) => a + e.amountGhs, 0);
    const cediOut = Math.abs(cedi.filter((e) => e.amountGhs < 0).reduce((a, e) => a + e.amountGhs, 0));
    return {
      nativeGhs: {
        currency: 'GHS', totalInflow: cediIn.toFixed(2), totalOutflow: cediOut.toFixed(2), netFlow: (cediIn - cediOut).toFixed(2),
        dailyFlow: Object.values(cediDaily).map((d) => ({ date: d.date, inflow: d.inflow.toFixed(2), outflow: d.outflow.toFixed(2), net: d.net.toFixed(2) })),
      },
      entries: flow, dailyFlow: Object.values(daily).map((d) => ({ date: d.date, inflow: r8(d.inflow), outflow: r8(d.outflow), net: r8(d.net) })),
      totalInflow: r8(usdc.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0)), totalOutflow: r8(Math.abs(usdc.filter((e) => e.amount < 0).reduce((a, e) => a + e.amount, 0))),
      netFlow: r8(running), startingBalance: 0, endingBalance: r8(running),
    };
  };
  const expenseBreakdown = ({ startDate, endDate } = {}) => {
    const rows = inWindow(ledger.filter((e) => e.type !== 'INCOME'), startDate, endDate);
    const by = {};
    for (const e of rows) { if (e.amount == null) continue; const k = e.category || 'Uncategorized'; by[k] = by[k] || { category: k, sum: 0, count: 0 }; by[k].sum -= e.amount; by[k].count += 1; }
    const list = Object.values(by).map(({ category, sum, count }) => ({ category, amount: r8(sum), count })).sort((a, b) => b.amount - a.amount);
    const total = list.reduce((s, e) => s + e.amount, 0);
    const cediBy = {};
    for (const e of rows) { if (e.currency !== 'GHS' || e.amountGhs == null) continue; const k = e.category || 'Uncategorized'; cediBy[k] = cediBy[k] || { category: k, sum: 0, count: 0 }; cediBy[k].sum -= e.amountGhs; cediBy[k].count += 1; }
    const cediList = Object.values(cediBy).sort((a, b) => b.sum - a.sum);
    return {
      totalExpenses: total, categories: list.map((e) => ({ ...e, percentage: total > 0 ? (e.amount / total) * 100 : 0 })),
      nativeGhs: { currency: 'GHS', totalExpenses: cediList.reduce((s, e) => s + e.sum, 0).toFixed(2), categories: cediList.map((e) => ({ category: e.category, amount: e.sum.toFixed(2), count: e.count })) },
    };
  };

  // ── Recurring expense templates ───────────────────────────────────────────
  const recurring = [];
  let recurringSeq = 100;
  if (!empty) {
    const addTemplate = (n, name, category, amount, frequency, dayOfMonth, dayOfWeek, isActive, description, nextDays) => recurring.push({
      id: uid(7, n), businessProfileId: bizId, name, category, amount, description, frequency, dayOfMonth, dayOfWeek, isActive,
      lastPostedAt: isActive ? daysAgo(30 - nextDays, 6) : null, nextDueAt: isActive ? new Date(NOW + nextDays * DAY).toISOString() : null, createdAt: daysAgo(200, 9), updatedAt: daysAgo(10, 9),
    });
    addTemplate(1, 'Monthly Rent', 'Rent', 420, 'MONTHLY', 5, null, true, 'Osu premises, paid to the landlord by MoMo.', 6);
    addTemplate(2, 'Electricity (ECG)', 'Utilities', 96.4, 'MONTHLY', 8, null, true, null, 9);
    addTemplate(3, 'Staff meals', 'Supplies', 28, 'WEEKLY', null, 1, true, 'Monday market run for the staff kitchen.', 4);
    addTemplate(4, 'POS and storefront subscription', 'Software', 15, 'MONTHLY', 1, null, false, 'Paused while the trial month runs.', 0);
    addTemplate(5, 'Business insurance', 'Insurance', 210, 'QUARTERLY', 1, null, true, 'Fire and contents cover. A long description that wraps onto a second line so the card shows how it handles one.', 51);
  }

  // ── Payout destinations: per USER, not per business ───────────────────────
  const hex40 = '0x' + 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'.slice(0, 40);
  const payouts = new Map();
  let payoutSeq = 100;
  if (!empty && isOwner) {
    const row = (n, nickname, destinationType, destinationAddress, isExternalCrypto, isDefault, daysBack) => ({
      id: uid(9, n), userId: actorId, nickname, destinationType, destinationAddress, isExternalCrypto, isDefault, createdAt: daysAgo(daysBack, 10), updatedAt: daysAgo(daysBack, 10),
    });
    payouts.set(actorId, [
      row(1, 'Chef Abby MoMo (MTN)', 'MOMO', '0244123456', false, true, 120),
      row(2, 'Binance Pay, treasury', 'BINANCE_PAY_ID', '482910376', true, false, 90),
      row(3, 'USDT cold wallet (TRC20)', 'TRC20', 'T' + 'Qk9R3tqJ9mVfZ7bA2cNd8Ls4YpHw6uE1gX7aBcD'.slice(0, 33), true, false, 60),
      row(4, 'GCB Osu (old, typed before the type contract)', 'BANK', '1441000123456', false, false, 400),
      row(5, 'Ledger wallet', 'ERC20', hex40, true, false, 30),
    ]);
  }
  const payoutsOf = () => { if (!payouts.has(actorId)) payouts.set(actorId, []); return payouts.get(actorId); };
  const classifySaved = (d) => {
    if (resolveDestination(d.destinationAddress, d.destinationType, null).status === 'RESOLVED') return { typeStatus: 'VALID', suggestedDestinationType: null };
    const untyped = resolveDestination(d.destinationAddress, null, null);
    return { typeStatus: 'NEEDS_CONFIRMATION', suggestedDestinationType: untyped.status === 'RESOLVED' ? untyped.destinationType : null };
  };

  // ── Rules the employee service applies to the person acting ───────────────
  const beyondCeiling = (granted) => (unlimited ? [] : granted.filter((p) => !holds(p)));
  const mayManage = (target, label) => {
    if (unlimited) return null;
    if (target.userId != null && target.userId === actorId) return fail(`${label}: you can't do this to yourself. Ask the owner.`, 403, { code: 'SELF_ACTION_FORBIDDEN' });
    const above = target.permissions.includes('*') ? ['*'] : normalizePermissions(target.permissions).filter((p) => !holds(p));
    return above.length ? fail(`${label}: this person holds rights you don't (${above.join(', ')}). Ask the owner.`, 403, { code: 'ABOVE_YOUR_AUTHORITY' }) : null;
  };
  const exactPay = (value, field) => (/^\d+(\.\d{1,8})?$/.test(String(value).trim()) ? null : fail(`${field} must be a non-negative exact decimal (<= 8 decimals).`));

  // ===========================================================================
  // ROUTES
  // ===========================================================================
  const routes = [
    // ── Finance ───────────────────────────────────────────────────────────────
    // routes/businessOSFinanceRoutes.js GET /finance/pl — requirePermission('finance.view'); { data: mapPnl } (days 1-366, default 30; prior = the same span before)
    R('GET', at(`${B}/finance/pl`), 'finance-pl', need(['finance.view'], (m, b, url) => {
      const p = qsOf(url);
      const startDate = p.get('startDate') || undefined; const endDate = p.get('endDate') || undefined;
      let args;
      if (startDate || endDate) args = { startDate, endDate };
      else {
        const end = new Date(NOW); const start = new Date(end);
        start.setDate(start.getDate() - Math.max(1, Math.min(366, Number(p.get('days')) || 30)));
        args = { startDate: start.toISOString(), endDate: end.toISOString() };
      }
      const current = profitLoss(args);
      let prior = null;
      if (args.startDate && args.endDate) {
        const span = Math.max(1, ms(args.endDate) - ms(args.startDate));
        const priorEnd = ms(args.startDate) - 1;
        prior = profitLoss({ startDate: new Date(priorEnd - span).toISOString(), endDate: new Date(priorEnd).toISOString() });
      }
      return ok({ data: mapPnl(current, prior) });
    })),
    // routes/businessOSFinanceRoutes.js GET /finance/cashflow — finance.view; { data, cashflow, cashFlowSeries } (the page never asks for it)
    R('GET', at(`${B}/finance/cashflow`), 'finance-cashflow', need(['finance.view'], (m, b, url) => {
      const p = qsOf(url); const cf = cashFlow({ startDate: p.get('startDate') || undefined, endDate: p.get('endDate') || undefined });
      return ok({ data: cf, cashflow: cf.dailyFlow, cashFlowSeries: cf.dailyFlow });
    })),
    // routes/businessOSFinanceRoutes.js GET /finance/expenses — finance.view; { data: {totalExpenses, categories}, categories, totalExpenses }. `days` is NOT read; only startDate+endDate. There are no `entries`.
    R('GET', at(`${B}/finance/expenses`), 'finance-expenses', need(['finance.view'], (m, b, url) => {
      const p = qsOf(url); const exp = expenseBreakdown({ startDate: p.get('startDate') || undefined, endDate: p.get('endDate') || undefined });
      return ok({ data: exp, categories: exp.categories, totalExpenses: exp.totalExpenses });
    })),
    // routes/businessOSRoutes.js GET /finance/recurring — finance.view; { data: [templates] } ordered by name
    R('GET', at(`${B}/finance/recurring`), 'finance-recurring', need(['finance.view'], () => ok({ data: [...recurring].sort((a, c) => a.name.localeCompare(c.name)) }))),
    // routes/businessOSRoutes.js POST /finance/recurring — finance.ledger.manage; no validation in the route: the table needs name, category, amount, frequency; answers 200 { data } (not 201)
    R('POST', at(`${B}/finance/recurring`), 'finance-write', need(['finance.ledger.manage'], (m, sent) => {
      const { body, bad, answer } = takeCedis(sent); if (bad) return bad;
      const { name, category, amount, description, frequency, dayOfMonth, dayOfWeek } = body;
      const missing = ['name', 'category', 'frequency'].filter((k) => !body[k]).concat(amount == null ? ['amount'] : []);
      if (missing.length) return prismaInvalid('svc.prisma.recurringExpenseTemplate.create()', `Argument \`${missing[0]}\` is missing.`);
      const now = new Date(NOW); const next = new Date(now);
      if (frequency === 'MONTHLY') { next.setDate(dayOfMonth || 1); if (next <= now) next.setMonth(next.getMonth() + 1); }
      else if (frequency === 'WEEKLY') { const dow = dayOfWeek || 1; next.setDate(now.getDate() + ((dow + 7 - now.getDay()) % 7 || 7)); }
      const row = {
        id: uid(7, ++recurringSeq), businessProfileId: bizId, name, category, amount: Number(amount), description: description === undefined ? null : description, frequency,
        dayOfMonth: dayOfMonth ?? null, dayOfWeek: dayOfWeek ?? null, isActive: true, lastPostedAt: null, nextDueAt: next.toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      recurring.push(row);
      return ok({ data: row, ...answer });
    })),
    // routes/businessOSRoutes.js PATCH /finance/recurring/:id — finance.ledger.manage; 404 { message } with NO success field when not this business's
    R('PATCH', at(`${B}/finance/recurring/:id`), 'finance-write', need(['finance.ledger.manage'], (m, body) => {
      const row = recurring.find((r) => r.id === m[1]);
      if (!row) return { status: 404, body: { message: 'Recurring expense template not found' } };
      for (const k of ['name', 'category', 'description', 'frequency', 'dayOfMonth', 'dayOfWeek', 'isActive']) if (body[k] !== undefined) row[k] = body[k];
      if (body.amount != null) row.amount = Number(body.amount);
      row.updatedAt = new Date().toISOString();
      return ok({ data: row });
    })),
    // routes/businessOSRoutes.js DELETE /finance/recurring/:id — finance.ledger.manage; { ok: true }
    R('DELETE', at(`${B}/finance/recurring/:id`), 'finance-write', need(['finance.ledger.manage'], (m) => {
      const i = recurring.findIndex((r) => r.id === m[1]);
      if (i < 0) return { status: 404, body: { message: 'Recurring expense template not found' } };
      recurring.splice(i, 1);
      return ok({ ok: true });
    })),
    // routes/businessOSRoutes.js GET /finance/payroll-position — finance.view. { data: { pendingPayroll, approvedPayroll,
    // ewaFloat, totalLiability } }, Decimals (numbers in JSON): the net of PENDING (prepared, unpaid) payroll; approvedPayroll
    // is always 0 (there is no approval step); ewaFloat what employees drew early since the last payroll (already paid, not
    // owed); totalLiability = pending + approved. It used to read a model the schema lacks and answer 400; checked 30 Nov.
    R('GET', at(`${B}/finance/payroll-position`), 'finance-payroll', need(['finance.view'], () => {
      const pendingPayroll = r8(payroll.filter((p) => p.status === 'PENDING').reduce((s, p) => s + Number(p.netAmount || 0), 0));
      const ewaFloat = r8(employees.reduce((s, e) => s + (Number(e.withdrawnEarly) > 0 ? Number(e.withdrawnEarly) : 0), 0));
      return ok({ data: { pendingPayroll, approvedPayroll: 0, ewaFloat, totalLiability: pendingPayroll } });
    })),
    // routes/businessOSRoutes.js GET /ledger — finance.view; { success, result: { entries, total, hasMore } }. limit/offset arrive as strings from the query and the service passes them to take/skip, which want Int (the page never asks)
    R('GET', at(`${B}/ledger`), 'finance-ledger', need(['finance.view'], (m, b, url) => {
      const p = qsOf(url);
      if (p.has('limit') || p.has('offset')) return prismaInvalid('this.prisma.businessLedgerEntry.findMany()', `Argument \`${p.has('limit') ? 'take' : 'skip'}\`: Invalid value provided. Expected Int, provided String.`);
      let rows = inWindow(ledger, p.get('startDate'), p.get('endDate')).filter((e) => (!p.get('type') || e.type === p.get('type')) && (!p.get('category') || e.category === p.get('category')));
      rows = rows.slice().sort((a, c) => ms(c.createdAt) - ms(a.createdAt));
      // Each row also says who wrote it down (null when Azaman did) and whether its paper is kept.
      return ok({ success: true, result: { entries: rows.slice(0, 100).map((e) => ({ ...e, hasPhoto: papers.has(e.id), by: e.by ?? null })), total: rows.length, hasMore: rows.length > 100 } });
    })),
    // routes/businessOSSpendingRoutes.js GET (finance.view) and POST (finance.ledger.manage, multipart `photo`) /finance/spending/:id/photo —
    // GET { success, id, mime, image } in base64, 404 NO_PHOTO; POST { success, id, hasPhoto: true }, 409 NOT_BY_HAND for what Azaman wrote. The server decodes the picture; here it is only marked.
    R('GET', at(`${B}/finance/spending/:id/photo`), 'finance-paper', need(['finance.view'], (m) => (papers.has(m[1])
      ? ok({ success: true, id: m[1], mime: 'image/png', image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==' })
      : fail('There is no photo of this expense.', 404)))),
    R('POST', at(`${B}/finance/spending/:id/photo`), 'finance-paper', need(['finance.ledger.manage'], (m) => {
      const e = ledger.find((x) => x.id === m[1]);
      if (!e || e.type === 'INCOME') return fail('This expense is not here.', 404);
      if (e.sourceType !== 'MANUAL') return fail('Azaman wrote this one. It is put right where it happened.', 409);
      papers.add(e.id);
      return ok({ success: true, id: e.id, hasPhoto: true });
    })),
    // routes/businessOSRoutes.js POST /ledger — finance.ledger.manage; services/businessOS/businessLedgerService.js createEntry. Sign comes from the TYPE; `date` is NOT read (entryDate is), so the entry is stamped now; description is required though the page calls it optional. 201 { success, entry }; every refusal 400 { success:false, message }
    R('POST', at(`${B}/ledger`), 'finance-write', need(['finance.ledger.manage'], (m, body) => {
      const { type: kind, category, description, amount, sourceType, sourceId, metadata, entryDate } = body;
      if (!LEDGER_TYPES.includes(kind)) return invalid(`Invalid ledger entry type '${kind}'.`);
      if (!category || !String(category).trim()) return invalid('Category required.');
      if (!description || !String(description).trim()) return invalid('Description required.');
      // A cedi entry (currency 'GHS'): amountGhs at <= 2 places, amount NULL (ck_businessledgerentry_currency_shape).
      if (body.currency === 'GHS') {
        const g = String(body.amountGhs ?? '').trim();
        if (!/^\d+(\.\d{1,2})?$/.test(g) || Number(g) === 0) return invalid('A cedi amount must be a positive amount with at most 2 decimals.');
        const entry = {
          id: uid(6, 500 + ledger.length), businessProfileId: bizId, type: kind, category: String(category).trim().slice(0, 100), description: String(description).trim().slice(0, 500),
          currency: 'GHS', amount: null, amountGhs: kind === 'INCOME' ? Number(g) : -Number(g), sourceType: sourceType || 'MANUAL', sourceId: sourceId || null, metadata: metadata || {}, reversalOfId: null,
          createdAt: entryDate ? new Date(entryDate).toISOString() : new Date().toISOString(),
        };
        ledger.push(entry);
        return created({ success: true, entry });
      }
      const n = typeof amount === 'string' ? (/^\d+(\.\d{1,8})?$/.test(amount.trim()) ? Number(amount) : NaN) : amount;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || (!Number.isSafeInteger(n) && !/^\d+(\.\d{1,8})?$/.test(String(n)))) return invalid('Ledger amount must be a non-negative exact decimal (<= 8 decimals, no exponent).');
      if (n === 0) return invalid('Ledger amount cannot be zero.');
      if (n > 1e9) return invalid('Ledger amount is unreasonably large.');
      if (entryDate && Number.isNaN(new Date(entryDate).getTime())) return prismaInvalid('this.prisma.businessLedgerEntry.create()', 'Invalid value for argument `createdAt`: Provided Date object is invalid.');
      const entry = {
        id: uid(6, 500 + ledger.length), businessProfileId: bizId, type: kind, category: String(category).trim().slice(0, 100), description: String(description).trim().slice(0, 500),
        currency: null, amount: kind === 'INCOME' ? n : -n, amountGhs: null, sourceType: sourceType || 'MANUAL', sourceId: sourceId || null, metadata: metadata || {}, reversalOfId: null,
        createdAt: entryDate ? new Date(entryDate).toISOString() : new Date().toISOString(),
      };
      ledger.push(entry);
      return created({ success: true, entry });
    })),
    // routes/businessOSRoutes.js DELETE /ledger/:id — finance.ledger.manage; append-only: writes a negating reversal row. 200 { success:true }; 404/409 { success:false, message }
    R('DELETE', at(`${B}/ledger/:id`), 'finance-write', need(['finance.ledger.manage'], (m, body) => {
      const original = ledger.find((e) => e.id === m[1]);
      if (!original) return fail('Ledger entry not found.', 404);
      if (original.reversalOfId != null || original.metadata?.reversal === true) return fail('Reversal entries cannot be reversed.', 409);
      const isGhs = original.currency === 'GHS';
      const source = isGhs ? original.amountGhs : original.amount;
      if (source == null || source === 0) return fail('Entry cannot be reversed.', 409);
      if (ledger.some((e) => e.reversalOfId === original.id)) return fail('Ledger entry has already been reversed.', 409);
      ledger.push({
        ...original, id: uid(6, 500 + ledger.length), description: `Reversal: ${original.description}`.slice(0, 500), reversalOfId: original.id,
        ...(isGhs ? { amount: null, amountGhs: -source } : { amount: -source }),
        metadata: { reversalOf: original.id, reversal: true, reversedAmount: Number(source).toFixed(8), ...(isGhs ? { reversedCurrency: 'GHS' } : {}), ...(body?.reason ? { reversalReason: String(body.reason).slice(0, 500) } : {}) },
        createdAt: new Date().toISOString(),
      });
      return ok({ success: true });
    })),

    // controllers/payoutDestinationController.js GET — protect only (no business permission): the caller's OWN saved destinations, not the business's; each row carries typeStatus
    R('GET', /^\/api\/payout-destinations$/, 'payouts', () => ok({
      success: true,
      destinations: [...payoutsOf()].sort((a, c) => (Number(c.isDefault) - Number(a.isDefault)) || (ms(c.createdAt) - ms(a.createdAt))).map((d) => ({ ...d, ...classifySaved(d) })),
    })),
    // controllers/payoutDestinationController.js POST — protect only; destinationType must be one of MOMO, BINANCE_PAY_ID, TRC20, ERC20, BEP20 and match the address; 201 { success, message, destination }
    R('POST', /^\/api\/payout-destinations$/, 'payouts-write', (m, body) => {
      const { nickname, destinationType, destinationAddress, isExternalCrypto } = body;
      if (!nickname || !destinationType || !destinationAddress) return invalid('nickname, destinationType, and destinationAddress are required.');
      const res = resolveDestination(destinationAddress, destinationType, body.networkPref);
      if (res.status !== 'RESOLVED') { const r = destinationRefusal(res); return invalid(r.message, { code: r.code }); }
      const mine = payoutsOf();
      const row = { id: uid(9, ++payoutSeq), userId: actorId, nickname, destinationType: res.destinationType, destinationAddress, isExternalCrypto: isExternalCrypto || false, isDefault: mine.length === 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      mine.push(row);
      return created({ success: true, message: 'Payout destination saved.', destination: row });
    }),
    // controllers/payoutDestinationController.js DELETE /:id — protect only; 404 unless it is the caller's; the newest remaining one becomes the default
    R('DELETE', /^\/api\/payout-destinations\/([^/]+)$/, 'payouts-write', (m) => {
      const mine = payoutsOf(); const i = mine.findIndex((d) => d.id === m[1]);
      if (i < 0) return fail('Destination not found.', 404);
      const [gone] = mine.splice(i, 1);
      if (gone.isDefault && mine.length) { const next = [...mine].sort((a, c) => ms(c.createdAt) - ms(a.createdAt))[0]; next.isDefault = true; }
      return ok({ success: true, message: 'Destination removed.' });
    }),
    // controllers/payoutDestinationController.js PATCH /:id/default — protect only
    R('PATCH', /^\/api\/payout-destinations\/([^/]+)\/default$/, 'payouts-write', (m) => {
      const mine = payoutsOf(); const row = mine.find((d) => d.id === m[1]);
      if (!row) return fail('Destination not found.', 404);
      mine.forEach((d) => { d.isDefault = false; }); row.isDefault = true;
      return ok({ success: true, message: 'Default destination updated.' });
    }),

    // ── Employees ─────────────────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /permission-templates — authenticated only (no permission); { success, templates, employeeTemplates (assignable roles -> permission list), permissionKeys, allKeys }
    R('GET', at(`${B}/permission-templates`), 'templates', () => ok({
      success: true, templates: ROLE_TEMPLATES,
      employeeTemplates: Object.fromEntries(ASSIGNABLE_ROLES.map((r) => [r, EMPLOYEE_ROLE_TEMPLATES[r].permissions])),
      permissionKeys: PERMISSION_KEYS, allKeys: ALL_KEYS,
    })),
    // routes/businessOSTeamChatRoutes.js GET /employees/team — any active staff or the owner, no permission key; an admin looking in is refused; { success, canChat, members: [{ id, name, username, azamanId, avatarUrl, role, onDuty, lastMessageAt, unreadCount }] } without the caller (the owner's id is 'owner'); canChat is false for staff who are not clocked in; ?duty=off shows that
    R('GET', at(`${B}/employees/team`), 'team-chat', () => (who.isAdmin ? teamPrivate() : ok({
      success: true,
      canChat: !teamOffDuty,
      members: teamPeople().map((p) => ({ ...p, lastMessageAt: teamThreads.get(p.id)?.at(-1)?.createdAt ?? null, unreadCount: teamOffDuty ? null : teamWaiting(p.id) }))
        .sort((a, c) => (c.lastMessageAt || '').localeCompare(a.lastMessageAt || '') || a.name.localeCompare(c.name)),
    }))),
    // GET /employees/team/unread — { success, canChat, unreadCount, businesses: [{ businessId, unreadCount }] } where the caller may write now; off duty: false, null and none
    R('GET', at(`${B}/employees/team/unread`), 'team-chat', () => {
      if (who.isAdmin) return teamPrivate();
      if (teamOffDuty) return ok({ success: true, canChat: false, unreadCount: null, businesses: [] });
      const unreadCount = teamPeople().reduce((n, p) => n + teamWaiting(p.id), 0);
      return ok({ success: true, canChat: true, unreadCount, businesses: [{ businessId: bizId, unreadCount }] });
    }),
    // POST /employees/team/:memberId/read — { messageId }, an incoming one; { success, unreadCount } still waiting in this conversation
    R('POST', at(`${B}/employees/team/:id/read`), 'team-chat-write', (m, body) => {
      if (who.isAdmin) return teamPrivate();
      if (teamOffDuty) return notOnDuty();
      if (!teamPeople().some((p) => p.id === m[1])) return fail('That team member is not available.', 404);
      const incoming = (teamThreads.get(m[1]) || []).filter((x) => !x.mine);
      const upTo = incoming.findIndex((x) => x.id === body.messageId);
      if (upTo < 0) return fail('That message is not in this conversation.', 404);
      incoming.slice(0, upTo + 1).forEach((x) => teamRead.add(x.id));
      return ok({ success: true, unreadCount: teamWaiting(m[1]) });
    }),
    // GET /employees/team/:memberId/messages — { success, messages: [{ id, text, mine, createdAt }] }, the newest 50, oldest first
    R('GET', at(`${B}/employees/team/:id/messages`), 'team-chat', (m) => {
      if (who.isAdmin) return teamPrivate();
      if (teamOffDuty) return notOnDuty();
      if (!teamPeople().some((p) => p.id === m[1])) return fail('That team member is not available.', 404);
      return ok({ success: true, messages: (teamThreads.get(m[1]) || []).slice(-50) });
    }),
    // POST /employees/team/:memberId/messages — { text, requestId }; { success, message }; the same requestId answers the message already stored
    R('POST', at(`${B}/employees/team/:id/messages`), 'team-chat-write', (m, body) => {
      if (who.isAdmin) return teamPrivate();
      if (teamOffDuty) return notOnDuty();
      if (!teamPeople().some((p) => p.id === m[1])) return fail('That team member is not available.', 404);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text || text.length > 1000) return invalid('Write a message of 1 to 1000 characters.');
      if (!body.requestId) return invalid('requestId must be 1 to 100 characters.');
      if (!teamSent.has(body.requestId)) {
        const message = { id: `team-msg-${teamSent.size + 1}`, text, mine: true, createdAt: new Date().toISOString() };
        teamSent.set(body.requestId, message);
        teamThreads.set(m[1], [...(teamThreads.get(m[1]) || []), message]);
      }
      return ok({ success: true, message: teamSent.get(body.requestId) });
    }),
    // routes/businessOSRoutes.js GET /employees — requirePermission('employees.view'); { success, employees } each with user { id, username, email } (no fullName, no avatarUrl); ?role= ?status= filter; ACTIVE first, then role, newest hire
    R('GET', at(`${B}/employees`), 'employees', need(['employees.view'], (m, b, url) => {
      const p = qsOf(url);
      const list = employees.filter((e) => (!p.get('role') || e.role === p.get('role')) && (!p.get('status') || e.status === p.get('status')))
        .sort((a, c) => (STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(c.status)) || (ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(c.role)) || (ms(c.hireDate) - ms(a.hireDate)));
      return ok({ success: true, employees: list.map(full).map(payView) });
    })),
    // routes/businessOSRoutes.js POST /employees — requirePermission('employees.create'); employeeService.addEmployee: finds the person by azmId (username or email), refuses OWNER, unknown roles, grants above the actor; 201 { success, employee }
    R('POST', at(`${B}/employees`), 'employees-write', need(['employees.create'], (m, sent) => {
      const { body, bad, answer } = takeCedis(sent); if (bad) return bad;
      const role = body.role === undefined ? 'STAFF' : body.role;
      if (role === 'OWNER') return invalid('OWNER is not an assignable employee role — owner authority derives from business ownership. Refusing.');
      if (!ASSIGNABLE_ROLES.includes(role)) return invalid(`Unknown employee role "${role}". Allowed: ${ASSIGNABLE_ROLES.join(', ')}`);
      const granted = normalizePermissions(body.permissions || EMPLOYEE_ROLE_TEMPLATES[role].permissions);
      if (granted.includes('*')) return invalid("Wildcard ('*') is reserved for business owners and admins — it cannot be granted to an employee. Refusing.");
      const unknown = granted.filter((p) => !ALL_KEYS.includes(p));
      if (unknown.length) return invalid(`Unknown permission key(s): ${unknown.join(', ')}. Grants must use the canonical catalog.`);
      const beyond = beyondCeiling(granted);
      if (beyond.length) return invalid(`Employee creation: delegation ceiling exceeded — you cannot grant permission(s) you do not hold (${beyond.join(', ')}).`);
      const handle = String(body.azmId ?? body.userId ?? '').trim().replace(/^@/, '');
      if (!handle) return invalid("User not found. Provide the employee's Azaman username, email, or user ID.");
      const found = [...directory, elsewhere].find((d) => d.username === handle) || (handle.includes('@') ? [...directory, elsewhere].find((d) => d.email === handle) : null);
      if (!found) return invalid(`No Azaman account found for "${handle}".`);
      if (employees.some((e) => e.userId === found.id)) return invalid('User is already an employee of this business.');
      if (found.id === elsewhere.id) return invalid('User is already employed at another business.');
      for (const [f, v] of [['salaryAmount', body.salaryAmount], ['hourlyRate', body.hourlyRate]]) { if (v) { const bad = exactPay(v, f); if (bad) return bad; } }
      const row = {
        id: uid(1, 100 + employees.length), businessProfileId: bizId, userId: found.id, role, status: 'ACTIVE', title: body.title ?? null, department: body.department ?? null,
        payrollType: body.payrollType || 'SALARY', salaryAmount: body.salaryAmount ? Number(body.salaryAmount) : null, hourlyRate: body.hourlyRate ? Number(body.hourlyRate) : null,
        salaryAmountGhs: body.salaryAmountGhs ?? null, hourlyRateGhs: body.hourlyRateGhs ?? null,
        paymentPreference: body.paymentPreference || 'AZAMAN_BALANCE', smartRouteId: null, permissions: granted, totalShifts: 0, totalHours: 0, lateCount: 0, noShowCount: 0, rating: 5, ratingCount: 0,
        accruedWages: 0, withdrawnEarly: 0, ewaEligible: true, hireDate: new Date().toISOString(), terminationDate: null, emergencyContact: body.emergencyContact ?? null, notes: body.notes ?? null,
        pinCode: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      employees.push(row);
      return created({ success: true, employee: full(row), ...answer });
    })),
    // routes/businessOSRoutes.js GET /employees/:id — employees.view; { success, employee } with user, last 10 shifts, last 5 payroll records; employee is null (200) when not this business's
    R('GET', /^\/api\/business-os\/employees\/((?!me$|my-|shifts\/)[^/]+)$/, 'employees', need(['employees.view'], (m) => {
      const e = empById(m[1]);
      if (!e) return ok({ success: true, employee: null });
      return ok({ success: true, employee: {
        ...payView(full(e)),
        shifts: shifts.filter((s) => s.employeeId === e.id).sort((a, c) => ms(c.shiftDate) - ms(a.shiftDate)).slice(0, 10),
        payrollRecords: payroll.filter((p) => p.employeeId === e.id).sort((a, c) => c.period.localeCompare(a.period)).slice(0, 5),
      } });
    })),
    // routes/businessOSRoutes.js PATCH /employees/:id — requirePermission('employees.update'); employeeService.updateEmployee: role/permissions/status/terminationDate are REFUSED here; payrollType/salaryAmount/hourlyRate/ewaEligible need payroll.process and never on yourself; you may only edit people whose rights you hold
    R('PATCH', /^\/api\/business-os\/employees\/((?!me$|my-|shifts\/)[^/]+)$/, 'employees-write', need(['employees.update'], (m, sent) => {
      const { body, bad, answer } = takeCedis(sent); if (bad) return bad;
      for (const f of ['role', 'permissions', 'status', 'terminationDate']) {
        if (f in body && body[f] !== undefined) {
          if (f === 'role') return invalid('Role changes are authority-bearing (they reseed the permission set). Use the dedicated role authority (employees.permissions — PATCH /employees/:id/role).');
          if (f === 'permissions') return invalid('Permission changes require the dedicated permission authority (employees.permissions).');
          return invalid(`Employee status/termination changes require the termination authority (employees.terminate). Refusing field "${f}".`);
        }
      }
      const data = {};
      for (const k of ['title', 'department', 'payrollType', 'salaryAmount', 'hourlyRate', 'salaryAmountGhs', 'hourlyRateGhs', 'paymentPreference', 'emergencyContact', 'notes', 'ewaEligible']) {
        if (k in body) {
          if ((k === 'salaryAmount' || k === 'hourlyRate') && body[k] !== null) { const bad = exactPay(body[k], k); if (bad) return bad; data[k] = Number(body[k]); } else data[k] = body[k];
        }
      }
      const e = empById(m[1]);
      if (!e) return invalid('Employee not found.');
      if (!(e.userId != null && e.userId === actorId)) { const blocked = mayManage(e, 'Editing this employee'); if (blocked) return blocked; }
      if (['payrollType', 'salaryAmount', 'hourlyRate', 'ewaEligible'].some((k) => k in data) && !unlimited) {
        if (e.userId != null && e.userId === actorId) return fail('You cannot change your own pay or early-wage access. Ask the owner.', 403, { code: 'OWN_PAY_LOCKED' });
        if (!holds('payroll.process')) return fail('Changing pay needs the payroll permission (Process payroll).', 403, { code: 'PAY_AUTHORITY_REQUIRED' });
      }
      Object.assign(e, data, { updatedAt: new Date().toISOString() });
      return ok({ success: true, employee: full(e), ...answer });
    })),
    // routes/businessOSRoutes.js DELETE /employees/:id — requirePermission('employees.terminate'); sets TERMINATED; answers { success:true } and nothing else
    R('DELETE', /^\/api\/business-os\/employees\/((?!me$|my-|shifts\/)[^/]+)$/, 'employees-write', need(['employees.terminate'], (m) => {
      const e = empById(m[1]);
      if (!e) return invalid('Employee not found.');
      const blocked = mayManage(e, 'Terminating this employee'); if (blocked) return blocked;
      Object.assign(e, { status: 'TERMINATED', terminationDate: new Date().toISOString(), updatedAt: new Date().toISOString() });
      return ok({ success: true });
    })),
    // routes/businessOSRoutes.js PATCH /employees/:id/status — requirePermission('employees.terminate'); only ACTIVE or SUSPENDED (a TERMINATED person can be set ACTIVE again here); { success, employee }
    R('PATCH', at(`${B}/employees/:id/status`), 'employees-write', need(['employees.terminate'], (m, body) => {
      if (body.status !== 'ACTIVE' && body.status !== 'SUSPENDED') return invalid('Status must be ACTIVE or SUSPENDED (termination uses the dedicated terminate authority).');
      const e = empById(m[1]);
      if (!e) return invalid('Employee not found.');
      const blocked = mayManage(e, body.status === 'SUSPENDED' ? 'Suspending this employee' : 'Reactivating this employee'); if (blocked) return blocked;
      Object.assign(e, { status: body.status, updatedAt: new Date().toISOString() });
      return ok({ success: true, employee: full(e) });
    })),
    // routes/businessOSRoutes.js PATCH /employees/:id/role — requirePermission('employees.permissions'); employeeService.updateRole reseeds the permission set from the role's template, inside the actor's ceiling; { success, employee }
    R('PATCH', at(`${B}/employees/:id/role`), 'employees-write', need(['employees.permissions'], (m, body) => {
      const role = body.role;
      if (!role || typeof role !== 'string') return invalid('A target role is required.');
      if (role === 'OWNER') return invalid('OWNER is not an assignable employee role — owner authority derives from business ownership. Refusing.');
      if (!ASSIGNABLE_ROLES.includes(role)) return invalid(`Unknown employee role "${role}". Allowed: ${ASSIGNABLE_ROLES.join(', ')}`);
      const resulting = normalizePermissions(EMPLOYEE_ROLE_TEMPLATES[role].permissions);
      const beyond = beyondCeiling(resulting);
      if (beyond.length) return invalid(`Role change: delegation ceiling exceeded — you cannot grant permission(s) you do not hold (${beyond.join(', ')}).`);
      const e = empById(m[1]);
      if (!e) return invalid('Employee not found.');
      Object.assign(e, { role, permissions: resulting, updatedAt: new Date().toISOString() });
      return ok({ success: true, employee: full(e) });
    })),
    // routes/businessOSRoutes.js POST /employees/:id/permissions — requirePermission('employees.permissions'); employeeService.updatePermissions: canonical keys only, never '*', additions must be held by the actor, never your own; { success, employee }
    R('POST', at(`${B}/employees/:id/permissions`), 'employees-write', need(['employees.permissions'], (m, body) => {
      if (!Array.isArray(body.permissions)) return invalid('Permissions must be an array.');
      const e = empById(m[1]);
      if (!e) return invalid('Employee not found.');
      const current = new Set(normalizePermissions(e.permissions));
      const next = normalizePermissions(body.permissions);
      if (next.includes('*')) return invalid("Wildcard ('*') is reserved for business owners and admins — it cannot be granted to an employee. Refusing.");
      const unknown = next.filter((p) => !ALL_KEYS.includes(p));
      if (unknown.length) return invalid(`Unknown permission key(s): ${unknown.join(', ')}. Grants must use the canonical catalog.`);
      if (!unlimited) {
        const additions = next.filter((p) => !current.has(p));
        const beyond = additions.filter((p) => !holds(p));
        if (beyond.length) return invalid(`Delegation ceiling exceeded: you cannot grant permission(s) you do not hold (${beyond.join(', ')}).`);
        if (e.userId === actorId && additions.length) return invalid('You cannot add permissions to your own employee record. Refusing self-elevation.');
      }
      Object.assign(e, { permissions: next, updatedAt: new Date().toISOString() });
      return ok({ success: true, employee: full(e) });
    })),

    // ── My shift (the caller's own, no permission) ────────────────────────────
    // routes/businessOSRoutes.js GET /employees/my-shifts — { success, shifts } of the caller, narrowed to x-azaman-business when it is sent, earliest start first (shiftService.js getUserSchedule)
    R('GET', at(`${B}/employees/my-shifts`), 'my-shifts', (m, b, url, headers) => {
      const asked = new Headers(headers).get('x-azaman-business');
      return ok({ success: true, shifts: shifts.filter((s) => s.userId === actorId && (!asked || s.businessProfileId === asked)).sort((a, c) => ms(a.startTime) - ms(c.startTime)) });
    }),
    // The people fixture owns the schedule and cover requests. It cannot
    // speak for the duty queues of other fixtures.
    R('GET', at(`${B}/employees/work/brief`), 'my-brief', (m, b, url, headers) => {
      const businessProfileId = new Headers(headers).get('x-azaman-business');
      const shiftId = qsOf(url).get('shiftId');
      const shift = shiftById(shiftId);
      if (businessProfileId !== bizId || !shift || shift.userId !== actorId || shift.businessProfileId !== bizId ||
          !['CLOCKED_IN', 'LATE'].includes(shift.status) || shift.clockOutTime) {
        return { status: 404, body: { success: false, message: 'This shift is not open here.' } };
      }
      const tomorrow = new Date(NOW).setUTCHours(24, 0, 0, 0);
      const future = shifts.filter(s => s.businessProfileId === bizId && s.userId === actorId &&
        s.employeeId === shift.employeeId && s.status === 'SCHEDULED' && ms(s.startTime) > NOW);
      const cover = swaps.filter(s => s.status === 'PENDING' && s.requestingUserId === actorId &&
        future.some(t => t.id === s.requestingShiftId)).length;
      return ok({
        success: true, businessProfileId, shiftId,
        metrics: [
          { label: 'Later today', value: future.filter(s => ms(s.startTime) < tomorrow).length, source: 'LATER_TODAY' },
          { label: 'Cover requests', value: cover, source: 'COVER_REQUESTS' },
        ],
        checked: ['Pending cover requests'], items: cover ? [{ text: 'Pending cover requests: ' + cover }] : [],
      });
    }),
    // routes/businessOSRoutes.js POST /employees/shifts/:shiftId/clock-in — { success, shift }; LATE when it is past the start time (shiftService.js clockIn)
    R('POST', at(`${B}/employees/shifts/:id/clock-in`), 'my-shifts-write', (m) => {
      const s = shiftById(m[1]);
      if (!s) return invalid('Shift not found.');
      if (s.userId !== actorId) return invalid('This shift does not belong to you.');
      if (s.status === 'CLOCKED_IN' || s.status === 'LATE') return invalid('Already clocked in.');
      if (s.status === 'CLOCKED_OUT') return invalid('Shift already completed.');
      if (s.status === 'NO_SHOW') return invalid('Shift marked as no-show.');
      const late = Math.max(0, Date.now() - ms(s.startTime));
      teamOffDuty = false;
      Object.assign(s, { status: late ? 'LATE' : 'CLOCKED_IN', clockInTime: new Date().toISOString(), isLate: late > 0, lateMinutes: Math.round(late / MIN) });
      return ok({ success: true, shift: s });
    }),
    // routes/businessOSRoutes.js POST /employees/shifts/:shiftId/clock-out — { success, shift: { shift, workedHours, accruedThisShift } }: the shift is wrapped once more (shiftService.js clockOut)
    R('POST', at(`${B}/employees/shifts/:id/clock-out`), 'my-shifts-write', (m) => {
      const s = shiftById(m[1]);
      if (!s) return invalid('Shift not found.');
      if (s.userId !== actorId) return invalid('This shift does not belong to you.');
      if (s.status !== 'CLOCKED_IN' && s.status !== 'LATE') return invalid('Must be clocked in to clock out.');
      const actualMinutes = Math.round((Date.now() - ms(s.clockInTime)) / MIN);
      teamOffDuty = !isOwner;
      Object.assign(s, { status: 'CLOCKED_OUT', clockOutTime: new Date().toISOString(), actualMinutes });
      const workedHours = Math.max(0, (actualMinutes - s.breakMinutes) / 60);
      const e = empById(s.employeeId);
      return ok({ success: true, shift: { shift: s, workedHours, accruedThisShift: e?.payrollType === 'HOURLY' ? workedHours * e.hourlyRate : workedHours * ((e?.salaryAmount || 0) / 160) } });
    }),

    // ── Scheduling ────────────────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /shifts/team/on-duty — requirePermission('shifts.view'); { success, team } (CLOCKED_IN and LATE, earliest clock-in first), each with employee { user { username, email } }. NOT { shifts } / { onDuty }.
    R('GET', at(`${B}/shifts/team/on-duty`), 'onduty', need(['shifts.view'], () => ok({
      success: true, team: shifts.filter((s) => s.status === 'CLOCKED_IN' || s.status === 'LATE').sort((a, c) => ms(a.clockInTime) - ms(c.clockInTime)).map(shiftWithEmployee),
    }))),
    // routes/businessOSRoutes.js GET /shifts/swaps — authenticated, NO permission; { success, swaps } with requestingShift (a bare Shift, no employee), claimingShift, requestingEmployee/claimingEmployee { user { username } }; newest first; ?status=
    R('GET', at(`${B}/shifts/swaps`), 'swaps', (m, b, url) => {
      const status = qsOf(url).get('status');
      return ok({ success: true, swaps: swaps.filter((s) => !status || s.status === status).sort((a, c) => ms(c.createdAt) - ms(a.createdAt)).map(swapWithJoins) });
    }),
    // routes/businessOSRoutes.js POST /shifts/swaps/:id/approve — requirePermission('shifts.approve_swap'); shiftService.approveShiftSwap. Its final updateMany filters status in ['PENDING','OPEN'] and ShiftSwapStatus has no OPEN, so the engine refuses it: 400 for every swap that gets that far (the engine's own text is longer than the one here). Stops earlier, with the service's message, for an unclaimed or settled swap.
    R('POST', at(`${B}/shifts/swaps/:id/approve`), 'swaps-write', need(['shifts.approve_swap'], (m) => {
      const s = swaps.find((x) => x.id === m[1]);
      if (!s) return invalid('Swap not found.');
      if (s.status !== 'PENDING') return invalid('Swap is no longer pending.');
      if (!s.claimingEmployeeId) return invalid('No employee has claimed this swap yet.');
      const a = empById(s.requestingEmployeeId); const c = empById(s.claimingEmployeeId);
      if (!a || !c || a.status !== 'ACTIVE' || c.status !== 'ACTIVE') return invalid('Both employees must be active to approve a swap.');
      return prismaInvalid('tx.shiftSwap.updateMany()', 'Invalid value for argument `in`: Expected ShiftSwapStatus (PENDING, APPROVED, REJECTED, CANCELLED, EXPIRED), provided OPEN.');
    })),
    // routes/businessOSRoutes.js POST /shifts/swaps/:id/reject — requirePermission('shifts.approve_swap'); shiftService.rejectShiftSwap runs updateMany with status in ['PENDING','OPEN'] straight away, so it is refused by the engine for every swap (same fault as approve)
    R('POST', at(`${B}/shifts/swaps/:id/reject`), 'swaps-write', need(['shifts.approve_swap'], () => prismaInvalid('this.prisma.shiftSwap.updateMany()', 'Invalid value for argument `in`: Expected ShiftSwapStatus (PENDING, APPROVED, REJECTED, CANCELLED, EXPIRED), provided OPEN.'))),
    // routes/businessOSRoutes.js POST /shifts/rotation — requirePermission(['shifts.create','shifts.publish']); shiftService.createShiftRotation reads { rotationPattern: [{employeeId,date,startTime,endTime,label,rotationId}], skipRefused?, ... } and answers { shifts, skipped: [{ index, code, message }] }; without skipRefused one refusal refuses all, NOT the page's { employeeId, daysOfWeek, startTime, endTime, weeks }, so the page's call throws "rotationPattern is not iterable"
    R('POST', at(`${B}/shifts/rotation`), 'shifts-write', need(['shifts.create', 'shifts.publish'], (m, body) => {
      if (!Array.isArray(body.rotationPattern)) return invalid('rotationPattern is not iterable');
      const made = [];
      const skipped = [];
      for (const [index, pat] of body.rotationPattern.entries()) {
        const e = empById(pat.employeeId);
        if (!e || e.businessProfileId !== bizId) return invalid('Employee not found in this business.');
        if (e.status !== 'ACTIVE') return invalid('Cannot schedule an inactive employee.');
        const clash = shifts.some((s) => s.employeeId === e.id && ['SCHEDULED', 'CLOCKED_IN', 'LATE'].includes(s.status) && ms(s.startTime) < ms(pat.endTime) && ms(s.endTime) > ms(pat.startTime));
        if (clash) {
          const message = 'Employee already has a conflicting shift at this time.';
          if (body.skipRefused !== true) return invalid(message);
          skipped.push({ index, code: 'SHIFT_OVERLAP', message });
          continue;
        }
        pushShift(e, ms(pat.startTime), ms(pat.endTime), { shiftDate: new Date(pat.date).toISOString(), shiftLabel: pat.label || body.shiftLabel || null, rotationId: pat.rotationId ?? null, locationId: body.locationId ?? null, breakMinutes: body.breakMinutes ?? 30 });
        made.push(shiftWithEmployee(shifts[shifts.length - 1]));
      }
      return created({ success: true, shifts: made, skipped });
    })),
    // routes/businessOSRoutes.js GET /shifts — requirePermission('shifts.view'); { success, shifts } with employee { user { username, email } }; the date window applies only when BOTH startDate and endDate are sent (on shiftDate); ?employeeId ?status ?locationId
    R('GET', at(`${B}/shifts`), 'shifts', need(['shifts.view'], (m, b, url) => {
      const p = qsOf(url);
      const from = p.get('startDate') && p.get('endDate') ? new Date(p.get('startDate')).getTime() : null;
      const to = from != null ? new Date(p.get('endDate')).getTime() : null;
      const list = shifts.filter((s) => (from == null || (ms(s.shiftDate) >= from && ms(s.shiftDate) <= to))
        && (!p.get('employeeId') || s.employeeId === p.get('employeeId')) && (!p.get('status') || s.status === p.get('status')) && (!p.get('locationId') || s.locationId === p.get('locationId')))
        .sort((a, c) => ms(a.startTime) - ms(c.startTime));
      return ok({ success: true, shifts: list.map(shiftWithEmployee) });
    })),
    // routes/businessOSRoutes.js POST /shifts — requirePermission('shifts.create'); shiftService.createShift: the person must be ACTIVE in this business, no overlap on the same shiftDate; 201 { success, shift }
    R('POST', at(`${B}/shifts`), 'shifts-write', need(['shifts.create'], (m, body) => {
      const e = empById(body.employeeId);
      if (!e || e.businessProfileId !== bizId) return invalid('Employee not found in this business.');
      if (e.status !== 'ACTIVE') return invalid('Cannot schedule an inactive employee.');
      const start = new Date(body.startTime).getTime(); const end = new Date(body.endTime).getTime();
      if (!Number.isFinite(start) || !Number.isFinite(end) || !body.shiftDate) return prismaInvalid('tx.shift.create()', 'Argument `shiftDate` is missing or invalid.');
      const clash = shifts.some((s) => s.employeeId === e.id && ms(s.shiftDate) === new Date(body.shiftDate).getTime() && ['SCHEDULED', 'CLOCKED_IN', 'LATE'].includes(s.status) && ms(s.startTime) < end && ms(s.endTime) > start);
      if (clash) return invalid('Employee already has a conflicting shift at this time.');
      pushShift(e, start, end, { shiftDate: new Date(body.shiftDate).toISOString(), breakMinutes: body.breakMinutes ?? 30, locationId: body.locationId ?? null, shiftLabel: body.shiftLabel ?? null, notes: body.notes ?? null, rotationId: body.rotationId ?? null });
      return created({ success: true, shift: shiftWithEmployee(shifts[shifts.length - 1]) });
    })),
    // routes/businessOSRoutes.js POST /shifts/:id/no-show — requirePermission('shifts.update'); shiftService.markNoShow: owner or admin only (400 for staff), SCHEDULED only, and only after the shift has ended; { success, result }
    R('POST', at(`${B}/shifts/:id/no-show`), 'shifts-write', need(['shifts.update'], (m) => {
      if (!ownerOrAdmin) return invalid('Only a business owner or administrator can mark a no-show.');
      const s = shiftById(m[1]);
      if (!s) return invalid('Shift not found.');
      if (s.status !== 'SCHEDULED') return invalid('Can only mark SCHEDULED shifts as no-show.');
      if (NOW < ms(s.endTime)) return invalid('Cannot mark no-show before shift ends.');
      s.status = 'NO_SHOW'; s.updatedAt = new Date().toISOString();
      const e = empById(s.employeeId); if (e) e.noShowCount += 1;
      return ok({ success: true, result: s });
    })),
    // routes/businessOSRoutes.js PATCH /shifts/:id — requirePermission('shifts.update'); shiftService.updateShift writes ONLY startTime, endTime, breakMinutes, shiftLabel, locationId, notes, rotationId (employeeId and shiftDate are ignored; status is refused); { success, shift } (the bare row, no employee)
    R('PATCH', at(`${B}/shifts/:id`), 'shifts-write', need(['shifts.update'], (m, body) => {
      if (Object.prototype.hasOwnProperty.call(body, 'status')) return invalid('Shift status must be changed through the clock-in, clock-out, or no-show actions.');
      const s = shiftById(m[1]);
      if (!s) return invalid('Shift not found.');
      const data = {};
      for (const k of ['startTime', 'endTime', 'breakMinutes', 'shiftLabel', 'locationId', 'notes', 'rotationId']) if (k in body) data[k] = (k === 'startTime' || k === 'endTime') ? new Date(body[k]).toISOString() : body[k];
      if ('startTime' in data || 'endTime' in data) {
        const a = ms(data.startTime || s.startTime); const z = ms(data.endTime || s.endTime);
        if (shifts.some((x) => x.id !== s.id && x.employeeId === s.employeeId && ['SCHEDULED', 'CLOCKED_IN', 'LATE'].includes(x.status) && ms(x.startTime) < z && ms(x.endTime) > a)) return invalid('Employee already has a conflicting shift at this time.');
      }
      Object.assign(s, data, { updatedAt: new Date().toISOString() });
      return ok({ success: true, shift: s });
    })),
    // routes/businessOSRoutes.js DELETE /shifts/:id — requirePermission('shifts.delete'); a shift clocked in or late cannot be deleted; { success:true }
    R('DELETE', at(`${B}/shifts/:id`), 'shifts-write', need(['shifts.delete'], (m) => {
      const i = shifts.findIndex((s) => s.id === m[1]);
      if (i < 0) return invalid('Shift not found.');
      if (['CLOCKED_IN', 'LATE'].includes(shifts[i].status)) return invalid('Cannot delete an active shift.');
      const [gone] = shifts.splice(i, 1);
      for (let k = swaps.length - 1; k >= 0; k -= 1) if (swaps[k].requestingShiftId === gone.id) swaps.splice(k, 1);
      return ok({ success: true });
    })),

    // ── Time off and feedback ─────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /time-off — requirePermission('shifts.view'); { success, requests } newest first, each with employee { user { username } }; ?employeeId ?status ?type
    R('GET', at(`${B}/time-off`), 'timeoff', need(['shifts.view'], (m, b, url) => {
      const p = qsOf(url);
      return ok({ success: true, requests: timeOff.filter((t) => (!p.get('employeeId') || t.employeeId === p.get('employeeId')) && (!p.get('status') || t.status === p.get('status')) && (!p.get('type') || t.type === p.get('type'))).sort((a, c) => ms(c.createdAt) - ms(a.createdAt)).map(timeOffWithEmployee) });
    })),
    // routes/businessOSRoutes.js POST /time-off — timeOffFor (fix/portal-integration-faults): the caller's own ACTIVE staff record here when
    // no employeeId (or their own) is named; naming someone else needs shifts.approve_timeoff (requirePermission, so the owner and a
    // full-access admin may); no staff record and no employeeId is 403 TIME_OFF_NOT_STAFF. timeOffService.requestTimeOff: the employee must
    // belong to this business; isEmergency is NOT read (always false); 201 { success, request } (the bare row)
    R('POST', at(`${B}/time-off`), 'timeoff-write', (m, body) => {
      const own = employees.find((x) => x.userId === actorId && x.status === 'ACTIVE') || null;
      const named = body.employeeId ? String(body.employeeId) : null;
      let e;
      if (own && (!named || named === own.id)) e = own;
      else if (!named) return fail('You can request time off only as a member of staff of this business.', 403, { code: 'TIME_OFF_NOT_STAFF' });
      else if (!holds('shifts.approve_timeoff')) return denied(['shifts.approve_timeoff']);
      else e = empById(named);
      if (!e) return invalid('Employee not found.');
      if (!TIME_OFF_TYPES.includes(body.type)) return prismaInvalid('this.prisma.timeOffRequest.create()', `Invalid value for argument \`type\`. Expected TimeOffType (${TIME_OFF_TYPES.join(', ')}).`);
      const from = new Date(body.startDate); const to = new Date(body.endDate);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return prismaInvalid('this.prisma.timeOffRequest.create()', 'Invalid value for argument `startDate`: Provided Date object is invalid.');
      timeOffSeq += 1;
      const row = { id: uid(4, timeOffSeq), businessProfileId: bizId, employeeId: e.id, userId: e.userId, type: body.type, status: 'PENDING', startDate: from.toISOString(), endDate: to.toISOString(), reason: body.reason ?? null, managerNote: null, isEmergency: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      timeOff.push(row);
      return created({ success: true, request: row });
    }),
    // routes/businessOSRoutes.js POST /employees/time-off — worker self-service, no permission: the employee is whoever is asking (ACTIVE only), else 400 'You are not an active employee.'; 201 { success, request }
    R('POST', at(`${B}/employees/time-off`), 'timeoff-write', (m, body) => {
      const e = employees.find((x) => x.userId === actorId && x.status === 'ACTIVE');
      if (!e) return invalid('You are not an active employee.');
      if (!TIME_OFF_TYPES.includes(body.type)) return prismaInvalid('this.prisma.timeOffRequest.create()', `Invalid value for argument \`type\`. Expected TimeOffType (${TIME_OFF_TYPES.join(', ')}).`);
      const from = new Date(body.startDate); const to = new Date(body.endDate);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return prismaInvalid('this.prisma.timeOffRequest.create()', 'Invalid value for argument `startDate`: Provided Date object is invalid.');
      timeOffSeq += 1;
      const row = { id: uid(4, timeOffSeq), businessProfileId: bizId, employeeId: e.id, userId: e.userId, type: body.type, status: 'PENDING', startDate: from.toISOString(), endDate: to.toISOString(), reason: body.reason ?? null, managerNote: null, isEmergency: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      timeOff.push(row);
      return created({ success: true, request: row });
    }),
    // routes/businessOSRoutes.js POST /time-off/:id/approve — requirePermission('shifts.approve_timeoff'); timeOffService.approveTimeOff: PENDING only; { success, request }
    R('POST', at(`${B}/time-off/:id/approve`), 'timeoff-write', need(['shifts.approve_timeoff'], (m, body) => {
      const t = timeOff.find((x) => x.id === m[1]);
      if (!t) return invalid('Time-off request not found.');
      if (t.status !== 'PENDING') return invalid('Request is no longer pending.');
      if (!ownerOrAdmin && t.userId === actorId) return invalid('Employees cannot approve their own time-off request.');
      Object.assign(t, { status: 'APPROVED', managerNote: body.managerNote ?? null, updatedAt: new Date().toISOString() });
      return ok({ success: true, request: t });
    })),
    // routes/businessOSRoutes.js POST /time-off/:id/reject — requirePermission('shifts.approve_timeoff'); { success, request }
    R('POST', at(`${B}/time-off/:id/reject`), 'timeoff-write', need(['shifts.approve_timeoff'], (m, body) => {
      const t = timeOff.find((x) => x.id === m[1]);
      if (!t) return invalid('Time-off request not found.');
      if (t.status !== 'PENDING') return invalid('Request is no longer pending.');
      if (!ownerOrAdmin && t.userId === actorId) return invalid('Employees cannot reject their own time-off request.');
      Object.assign(t, { status: 'REJECTED', managerNote: body.managerNote ?? null, updatedAt: new Date().toISOString() });
      return ok({ success: true, request: t });
    })),
    // routes/businessOSRoutes.js GET /feedback — requirePermission('feedback.view'); { success, summary: { totalEmployees, totalFeedback, avgRating, employees: [{ id, role, rating, ratingCount, user { username } }] } } — a SUMMARY, not a list of feedback
    R('GET', at(`${B}/feedback`), 'feedback', need(['feedback.view'], () => {
      const rated = employees.filter((e) => e.rating > 0);
      const avg = employees.length ? rated.reduce((s, e) => s + Number(e.rating), 0) / (rated.length || 1) : 0;
      return ok({ success: true, summary: {
        totalEmployees: employees.length, totalFeedback: feedback.length, avgRating: Math.round(avg * 100) / 100,
        employees: employees.filter((e) => e.ratingCount > 0).sort((a, c) => Number(c.rating) - Number(a.rating)).map((e) => ({ id: e.id, role: e.role, rating: e.rating, ratingCount: e.ratingCount, user: { username: userById(e.userId).username, displayName: userById(e.userId).name } })),
      } });
    })),
    // routes/businessOSRoutes.js GET /feedback/for/:employeeId — feedback.view; { success, feedback } about that person, each with giverEmployee { user { username } } when isAnonymous is false, else giverEmployee null and no giver ids
    R('GET', at(`${B}/feedback/for/:id`), 'feedback', need(['feedback.view'], (m) => {
      if (!empById(m[1])) return invalid('Employee not found.');
      return ok({ success: true, feedback: feedback.filter((f) => f.receiverEmployeeId === m[1]).sort((a, c) => ms(c.createdAt) - ms(a.createdAt)).map((f) => withoutHiddenGiver({ ...f, giverEmployee: nameOnly(empById(f.giverEmployeeId)) })) });
    })),
    // routes/businessOSRoutes.js GET /feedback/by/:employeeId — feedback.view; { success, feedback } given by that person, each with receiverEmployee { user { username } }; anyone but the giver gets only isAnonymous false
    R('GET', at(`${B}/feedback/by/:id`), 'feedback', need(['feedback.view'], (m) => {
      if (!empById(m[1])) return invalid('Employee not found.');
      return ok({ success: true, feedback: feedback.filter((f) => f.giverEmployeeId === m[1] && (f.isAnonymous === false || f.givenByUserId === actorId)).sort((a, c) => ms(c.createdAt) - ms(a.createdAt)).map((f) => ({ ...f, receiverEmployee: nameOnly(empById(f.receiverEmployeeId)) })) });
    })),
    // routes/businessOSRoutes.js POST /feedback (fix/portal-integration-faults) — requirePermission('feedback.give'); the giver is the
    // caller's own ACTIVE staff record in this business (none: 403 FEEDBACK_GIVER_NOT_STAFF); a body naming another giver in
    // fromEmployeeId is 403 FEEDBACK_GIVER_NOT_YOU. employeeFeedbackService.createFeedback then reads { toEmployeeId, rating, tags, comment, isAnonymous }
    // with fromEmployeeId set to that record: 400 'Cannot give feedback to yourself.' when it is also the receiver,
    // 400 when isAnonymous is neither true nor false (left out is false).
    R('POST', at(`${B}/feedback`), 'feedback-write', need(['feedback.give'], (m, body) => {
      const { toEmployeeId, rating, comment } = body; const tags = body.tags || [];
      const own = employees.find((e) => e.userId === actorId && e.status === 'ACTIVE');
      if (!own) return fail('Feedback is given in your own name as a member of staff, and you have no active staff record in this business.', 403, { code: 'FEEDBACK_GIVER_NOT_STAFF' });
      if (body.fromEmployeeId && String(body.fromEmployeeId) !== own.id) return fail('You can only give feedback as yourself.', 403, { code: 'FEEDBACK_GIVER_NOT_YOU' });
      const { isAnonymous = false } = body;
      if (typeof isAnonymous !== 'boolean') return invalid('isAnonymous must be true or false.');
      if (own.id === toEmployeeId) return invalid('Cannot give feedback to yourself.');
      const from = own; const to = empById(toEmployeeId);
      if (!to) return invalid('Employee not found.');
      const badTag = tags.find((t) => !FEEDBACK_TAGS.includes(t));
      if (badTag) return prismaInvalid('tx.employeeFeedback.create()', `Invalid value for argument \`tags\`. Expected FeedbackTag (${FEEDBACK_TAGS.join(', ')}), provided ${badTag}.`);
      const row = { id: uid(8, 100 + feedback.length), businessProfileId: bizId, giverEmployeeId: from.id, receiverEmployeeId: to.id, givenByUserId: from.userId, receivedByUserId: to.userId, rating, tags, comment, isAnonymous, periodStart: daysAgo(30, 0), periodEnd: new Date().toISOString(), createdAt: new Date().toISOString(), businessResponse: null, businessResponseAt: null };
      feedback.push(row);
      const mine = feedback.filter((f) => f.receiverEmployeeId === to.id);
      to.rating = Math.round((mine.reduce((a, f) => a + f.rating, 0) / mine.length) * 100) / 100; to.ratingCount = mine.length;
      return created({ success: true, feedback: withoutHiddenGiver(row) });
    })),

    // ── Payroll and EWA ───────────────────────────────────────────────────────
    // routes/businessOSRoutes.js GET /payroll/summary — requirePermission('payroll.view'); { success, summary: { period, totalEmployees, totalGross, totalNet, totalEwa, totalOvertime, pending, processed, failed } } for ?period=
    R('GET', at(`${B}/payroll/summary`), 'payroll-summary', need(['payroll.view'], (m, b, url) => {
      const period = qsOf(url).get('period') || undefined;
      const rows = payroll.filter((p) => !period || p.period === period);
      const sum = (k) => r8(rows.reduce((a, p) => a + p[k], 0));
      return ok({ success: true, summary: {
        period, totalEmployees: rows.length, totalGross: sum('grossAmount'), totalNet: sum('netAmount'), totalEwa: sum('ewaDeduction'), totalOvertime: sum('overtimeAmount'),
        pending: rows.filter((p) => p.status === 'PENDING').length, processed: rows.filter((p) => p.status === 'PROCESSED').length, failed: rows.filter((p) => p.status === 'FAILED').length,
      } });
    })),
    // routes/businessOSRoutes.js GET /payroll — requirePermission('payroll.view'); { success, records } each with employee { user { username, email } }; ?period ?employeeId ?status; newest period first. Status is PENDING, PROCESSED, FAILED or PARTIAL (never READY or PAID).
    R('GET', at(`${B}/payroll`), 'payroll', need(['payroll.view'], (m, b, url) => {
      const p = qsOf(url);
      return ok({ success: true, records: payroll.filter((r) => (!p.get('period') || r.period === p.get('period')) && (!p.get('employeeId') || r.employeeId === p.get('employeeId')) && (!p.get('status') || r.status === p.get('status'))).sort((a, c) => c.period.localeCompare(a.period)).map(payrollWithEmployee) });
    })),
    // routes/businessOSRoutes.js POST /payroll/process — requirePermission('payroll.process'); payrollService.processAllPayroll: one entry per ACTIVE or ON_LEAVE person, { employeeId, status:'success', payroll } or { employeeId, status:'error', error }; the HTTP answer is 200 even when every entry is an error
    R('POST', at(`${B}/payroll/process`), 'payroll-write', need(['payroll.process'], (m, body) => {
      const period = body.period;
      const results = employees.filter((e) => e.status === 'ACTIVE' || e.status === 'ON_LEAVE').map((e) => {
        if (!period || !/^\d{4}-\d{2}$/.test(period)) return { employeeId: e.id, status: 'error', error: 'Invalid `this.prisma.payrollRecord.findUnique()` invocation: Argument `period` is missing or invalid.' };
        const existing = payroll.find((p) => p.employeeId === e.id && p.period === period);
        if (existing && existing.status === 'PROCESSED') return { employeeId: e.id, status: 'error', error: `Payroll for period ${period} already processed.` };
        const calc = calcPayroll(e, closedIn(e.id, period));
        if (existing) { Object.assign(existing, calc, { updatedAt: new Date().toISOString(), breakdown: { shifts: calc.shiftCount, regularHours: money2(calc.totalHours - calc.overtimeHours), overtimeHours: calc.overtimeHours, ewaWithdrawn: Number(calc.ewaDeduction).toFixed(8) } }); return { employeeId: e.id, status: 'success', payroll: existing }; }
        mkPayroll(e, period, calc, 'PENDING');
        return { employeeId: e.id, status: 'success', payroll: payroll[payroll.length - 1] };
      });
      return ok({ success: true, results });
    })),
    // routes/businessOSRoutes.js POST /payroll/disburse — requirePermission('payroll.disburse') (no role template holds it: owner and admin only); { payrollId } -> { success, result } or { period } -> { success, results:[{payrollId,status,error?}] }; neither -> 400
    R('POST', at(`${B}/payroll/disburse`), 'payroll-write', need(['payroll.disburse'], (m, body) => {
      const disburse = (id) => {
        const rec = payroll.find((p) => p.id === id);
        if (!rec) return { error: 'Payroll record not found.' };
        if (rec.status === 'PROCESSED') return { error: 'Payroll already disbursed.' };
        const e = empById(rec.employeeId);
        const now = calcPayroll(e, closedIn(e.id, rec.period));
        if (['baseAmount', 'overtimeAmount', 'grossAmount', 'ewaDeduction', 'netAmount'].some((k) => r8(rec[k]) !== r8(now[k])) || rec.totalHours !== now.totalHours) return { error: `Payroll for period ${rec.period} is stale; regenerate it before disbursement.` };
        if (e.smartRouteId) return { error: 'Payroll with Smart Route requires the payroll settlement worker; it was not marked as paid.' };
        if ((e.paymentPreference || 'AZAMAN_BALANCE') !== 'AZAMAN_BALANCE') return { error: `Payroll payment preference ${e.paymentPreference} has no authoritative settlement path; it was not settled.` };
        if (rec.netAmount < 0) return { error: `Payroll net for period ${rec.period} is negative after deductions — regenerate the payroll record; it was not settled.` };
        if (rec.status !== 'PENDING') return { error: 'Payroll already disbursed or not pending.' };
        if (rec.netAmount > treasury) return { error: 'Business treasury has insufficient spendable balance for this payroll; it was not settled.' };
        treasury = r8(treasury - rec.netAmount);
        Object.assign(rec, { status: 'PROCESSED', paidAt: new Date().toISOString(), failureReason: null, transactionHash: `PAYROLL_${rec.id}`, updatedAt: new Date().toISOString() });
        Object.assign(e, { accruedWages: 0, withdrawnEarly: 0 });
        if (rec.netAmount > 0) addLedger(0, new Date().getHours(), { type: 'PAYROLL', category: 'Salary Payment', description: `Payroll for ${rec.period}`, amount: -rec.netAmount, sourceType: 'PAYROLL', sourceId: rec.id, metadata: { employeeId: rec.employeeId, period: rec.period, netUsdc: Number(rec.netAmount).toFixed(8) }, createdAt: new Date().toISOString() });
        return { record: rec };
      };
      if (body.payrollId) {
        const r = disburse(body.payrollId);
        return r.error ? invalid(r.error) : ok({ success: true, result: { ...r.record, employee: empById(r.record.employeeId) } });
      }
      if (body.period) {
        const results = payroll.filter((p) => p.period === body.period && p.status === 'PENDING').map((p) => { const r = disburse(p.id); return r.error ? { payrollId: p.id, status: 'error', error: r.error } : { payrollId: p.id, status: 'success' }; });
        return ok({ success: true, results });
      }
      return invalid('Either payrollId or period is required.');
    })),
    // routes/businessOSRoutes.js GET /ewa/summary — requirePermission('ewa.manage'); { success, summary: { totalEmployees, totalAccrued, totalWithdrawn, totalOutstanding, employees: [{ id, username, accrued, withdrawn, available }] } }. No pendingRequests.
    R('GET', at(`${B}/ewa/summary`), 'ewa', need(['ewa.manage'], () => {
      const active = employees.filter((e) => e.status === 'ACTIVE');
      const accrued = active.reduce((a, e) => a + e.accruedWages, 0); const withdrawn = active.reduce((a, e) => a + e.withdrawnEarly, 0);
      return ok({ success: true, summary: {
        totalEmployees: active.length, totalAccrued: r8(accrued), totalWithdrawn: r8(withdrawn), totalOutstanding: r8(accrued - withdrawn),
        employees: active.map((e) => ({ id: e.id, username: userById(e.userId).username, accrued: r8(e.accruedWages), withdrawn: r8(e.withdrawnEarly), available: r8(Math.max(0, e.accruedWages * 0.3 - e.withdrawnEarly)) })),
      } });
    })),
    // routes/businessOSRoutes.js GET /ewa/eligibility/:employeeId — requirePermission('ewa.manage'); { success, eligibility } = { eligible, accruedWages, alreadyWithdrawn, maxWithdrawable, remainingWithdrawable, limitPercent:30 } or { eligible:false, reason } for anyone not ACTIVE
    R('GET', at(`${B}/ewa/eligibility/:id`), 'ewa-detail', need(['ewa.manage'], (m) => {
      const e = empById(m[1]);
      if (!e) return invalid('Employee not found.');
      if (e.status !== 'ACTIVE') return ok({ success: true, eligibility: { eligible: false, reason: 'Employee is not active.' } });
      const max = e.accruedWages * 0.3; const remaining = Math.max(0, max - e.withdrawnEarly);
      return ok({ success: true, eligibility: { eligible: remaining >= 1, accruedWages: r8(e.accruedWages), alreadyWithdrawn: r8(e.withdrawnEarly), maxWithdrawable: r8(max), remainingWithdrawable: r8(remaining), limitPercent: 30 } });
    })),
    // routes/businessOSRoutes.js GET /ewa/history/:employeeId — requirePermission('ewa.manage'); { success, history } = that person's ledger rows with sourceType EWA, newest first (amount is NEGATIVE; the date is createdAt). The key is `history`, not `withdrawals`.
    R('GET', at(`${B}/ewa/history/:id`), 'ewa-detail', need(['ewa.manage'], (m) => ok({
      success: true, history: ledger.filter((e) => e.sourceType === 'EWA' && e.sourceId === m[1]).sort((a, c) => ms(c.createdAt) - ms(a.createdAt)),
    }))),
    // routes/businessOSRoutes.js POST /ewa/withdraw — requirePermission('ewa.manage'); ewaService.requestWithdrawal: 1% fee, 30% cap, the same idempotencyKey replays; { success, result: { success, replayed?, grossAmount, fee, netToEmployee, remainingWithdrawable, employee } }; refusals 400 { success:false, message}, key conflicts 409 { code }
    R('POST', at(`${B}/ewa/withdraw`), 'ewa-write', need(['ewa.manage'], (m, body) => {
      const destination = body.destination === undefined || body.destination === null ? 'AZAMAN_BALANCE' : String(body.destination);
      if (!['AZAMAN_BALANCE', 'AZM_BALANCE'].includes(destination)) return invalid(`EWA destination ${destination} has no authoritative payout path; the withdrawal was not executed.`);
      const text = String(body.amount ?? '').trim();
      if (!/^-?\d+(\.\d+)?$/.test(text) || Number(text) <= 0) return invalid('Amount must be a valid number.');
      if ((text.split('.')[1] || '').length > 8) return invalid('Amount supports at most 8 decimal places.');
      const gross = Number(text);
      if (gross < 1) return invalid('Minimum withdrawal is 1 AZM.');
      const key = body.idempotencyKey || body.clientRequestId || null;
      if (key !== null && (typeof key !== 'string' || key.length === 0 || key.length > 140)) return invalid('idempotencyKey must be a string of 1-140 characters.');
      const e = empById(body.employeeId);
      if (!e) return invalid('Employee not found.');
      // The committed identity is employeeId + key (the transaction hash is EWA_<employeeId>_<key>): same amount replays, another amount conflicts.
      const prior = key ? ewaKeys.get(`${e.id}:${key}`) : null;
      if (prior) {
        if (prior.gross === gross) return ok({ success: true, result: { success: true, replayed: true, idempotencyKey: key, grossAmount: prior.gross, fee: prior.fee, netToEmployee: prior.net, remainingWithdrawable: r8(Math.max(0, e.accruedWages * 0.3 - e.withdrawnEarly)), employee: e } });
        return { status: 409, body: { success: false, code: 'EWA_IDEMPOTENCY_CONFLICT', message: 'Idempotency key was already used with different parameters (differing: amount); the withdrawal was not executed.' } };
      }
      if (!e.ewaEligible) return invalid('EWA is not available for this employee.');
      if (e.status !== 'ACTIVE') return invalid('Only active employees can request EWA.');
      const remaining = e.accruedWages * 0.3 - e.withdrawnEarly;
      if (gross > remaining) return invalid(`Amount exceeds available EWA balance. Max: ${Math.max(0, remaining).toFixed(2)} AZM`);
      if (gross > treasury) return invalid('Business treasury has insufficient spendable balance for this EWA withdrawal; it was not executed.');
      const fee = r8(Math.round(gross * 0.01 * 1e8) / 1e8); const net = r8(gross - fee);
      treasury = r8(treasury - gross); e.withdrawnEarly = r8(e.withdrawnEarly + gross);
      addLedger(0, new Date().getHours(), { type: 'PAYROLL', category: 'EWA Withdrawal', description: `EWA withdrawal by employee ${e.id}`, amount: -gross, sourceType: 'EWA', sourceId: e.id, createdAt: new Date().toISOString(), metadata: { employeeId: e.id, grossAmount: gross.toFixed(8), fee: fee.toFixed(8), netToEmployee: net.toFixed(8), destination: 'AZAMAN_BALANCE' } });
      if (key) ewaKeys.set(`${e.id}:${key}`, { gross, fee, net });
      return ok({ success: true, result: { success: true, grossAmount: gross, fee, netToEmployee: net, remainingWithdrawable: r8(Math.max(0, remaining - gross)), employee: e } });
    })),
  ];

  return { routes };
}
