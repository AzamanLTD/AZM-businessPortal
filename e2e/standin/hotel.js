// e2e/standin/hotel.js
// =============================================================================
// A stand-in server for the hotel pages: front desk, check-in, housekeeping,
// rooms and the stay terms. It keeps rooms, stays, housekeeping tasks and the
// hotel's terms in memory and answers AS THE SERVER DOES at commit fa2312d:
// the real routes' envelopes, field names, enum values and refusals, each named
// beside the route. Where the server's answer is odd or broken (a route that
// throws, a field it never fills, a check it does not make) this answers the
// same way, and the page is left to cope. When a route changes, change it here.
// Test infrastructure only.
//
// What the server sends that the pages may not expect, all traced to the code:
//   - Prisma Decimal fields leave the server as JSON NUMBERS, not strings
//     (src/config/baseServices.js:13 patches Decimal.prototype.toJSON to Number),
//     so every USDC amount here is a number.
//   - Dates are ISO strings; @db.Date columns are ISO at 00:00:00.000Z.
//   - Wrapped Business OS errors are 400 { success: false, message } whatever
//     went wrong (routes/businessOSRoutes.js wrap()).
//
// GET .../hotel/front-desk, GET .../hotel/housekeeping and
// GET /api/business/checkin/stats are answered only here (home.js used to keep
// thinner copies of them). They are in `shadowed`, which the harnesses load
// ahead of every other stand-in, as they always have.
// =============================================================================

import { ok, created, invalid, notFound, PEOPLE, PLACES } from './kit.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;

// ── Rights ────────────────────────────────────────────────────────────────────
// reservationController RESERVATION_READ / RESERVATION_WORK / FRONT_DESK, and
// businessRoutes RESERVATION_READ.
const RESERVATION_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
const RESERVATION_WORK = ['reservations.manage', 'hotel.front_desk.manage'];
// Every key in config/permissionTemplates.js PERMISSION_KEYS, plus settings.manage:
// "holds any right at all", which resolveBusinessActor needs of an employee.
const ALL_RIGHTS = [
  'locations.manage', 'audit.view', 'settings.manage',
  'employees.view', 'employees.create', 'employees.update', 'employees.terminate', 'employees.permissions',
  'shifts.view', 'shifts.create', 'shifts.publish', 'shifts.update', 'shifts.delete', 'shifts.approve_swap', 'shifts.approve_timeoff',
  'payroll.view', 'payroll.process', 'payroll.disburse', 'ewa.manage', 'ewa.approve', 'feedback.give', 'feedback.view',
  'hotel.rooms.view', 'hotel.rooms.manage', 'hotel.rates.manage', 'hotel.front_desk.manage',
  'hotel.housekeeping.manage', 'hotel.housekeeping.inspect', 'hotel.guests.view',
  'restaurant.menu.view', 'restaurant.menu.manage', 'restaurant.tables.manage', 'restaurant.kitchen.view',
  'restaurant.kitchen.manage', 'restaurant.inventory.view', 'restaurant.inventory.manage', 'restaurant.dinein.manage',
  'transit.fleet.view', 'transit.fleet.manage', 'transit.trips.view', 'transit.trips.manage', 'transit.drivers.manage',
  'transit.manifests.view', 'transit.manifests.manage', 'transit.cargo.view', 'transit.cargo.manage', 'transit.maintenance.manage',
  'reservations.view', 'reservations.manage', 'reservations.override_price', 'orders.view', 'orders.manage', 'orders.refund',
  'invoices.view', 'invoices.manage', 'invoices.void', 'finance.view', 'finance.export', 'finance.ledger.manage', 'finance.payouts.manage',
  'marketing.view', 'marketing.publish', 'marketing.promotions.manage', 'reviews.view', 'reviews.respond', 'showcase.manage',
  'followers.broadcast', 'customers.messages', 'storefront.manage', 'notifications.view', 'analytics.view', 'retail.view', 'retail.manage',
  'hotel.folio.view', 'hotel.folio.post', 'hotel.folio.settle',
];

// Role templates (config/permissionTemplates.js), as the employees' stored sets.
const P_HOUSEKEEPER = ['shifts.view', 'hotel.rooms.view', 'hotel.housekeeping.manage', 'feedback.give', 'feedback.view'];
const P_SUPERVISOR = ['shifts.view', 'hotel.rooms.view', 'hotel.housekeeping.manage', 'hotel.housekeeping.inspect', 'notifications.view'];
const P_RECEPTIONIST = ['shifts.view', 'reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view', 'customers.messages', 'feedback.give', 'feedback.view'];
const P_CONCIERGE = ['shifts.view', 'hotel.guests.view', 'hotel.front_desk.manage', 'customers.messages', 'feedback.give', 'feedback.view'];
const P_SECURITY = ['shifts.view', 'feedback.give', 'feedback.view'];
const P_MANAGER = [
  'employees.view', 'employees.create', 'employees.update', 'shifts.view', 'shifts.create', 'shifts.publish', 'shifts.update',
  'shifts.approve_swap', 'shifts.approve_timeoff', 'payroll.view', 'feedback.give', 'feedback.view',
  'hotel.rooms.view', 'hotel.rooms.manage', 'hotel.front_desk.manage', 'hotel.housekeeping.manage', 'hotel.guests.view',
  'reservations.view', 'reservations.manage', 'orders.view', 'orders.manage', 'invoices.view', 'invoices.manage', 'finance.view',
  'marketing.view', 'reviews.view', 'reviews.respond', 'storefront.manage', 'customers.messages', 'notifications.view', 'analytics.view',
];

// ── Time: stays are whole UTC days (services/paidStayPolicy.js) ───────────────
const midnight = (n = 0) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d.getTime() + n * DAY; };
const day = (n) => new Date(midnight(n)).toISOString();
const at = (n, h = 0, m = 0) => new Date(midnight(n) + (h * 60 + m) * 60_000).toISOString();
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const uuid = (ns, n) => `${ns}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NS = { room: 'a1b2c3d4', stay: 'b2c3d4e5', task: 'c3d4e5f6', emp: 'd4e5f6a7', rate: 'e5f6a7b8', block: 'f6a7b8c9', escrow: 'a7b8c9d0' };

// utils: transitBoardingService.normalizeAzamanId (AZM- plus nine digits)
const normalizeAzamanId = (value) => {
  if (typeof value !== 'string') return '';
  const v = value.trim().toUpperCase().replace(/\s+/g, '');
  const m = /^(?:AZM-?)?(\d{1,9})$/.exec(v);
  return m ? `AZM-${m[1].padStart(9, '0')}` : v;
};
const b64url = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
const svg = (hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='96' height='96'><rect width='96' height='96' fill='hsl(${hue} 40% 80%)'/><circle cx='48' cy='40' r='18' fill='hsl(${hue} 50% 55%)'/><rect x='20' y='62' width='56' height='24' rx='12' fill='hsl(${hue} 50% 55%)'/></svg>`)}`;

// ── People: platform users who book and stay (kit PEOPLE), and hotel staff ────
const GUESTS = [
  ...PEOPLE.map((name, i) => ({ id: 301 + i, name })),
  { id: 317, name: 'Nana Yaa Asantewaa Boakye-Danquah' }, // a long name
].map((g) => {
  const username = g.name.toLowerCase().replace(/[^a-z]+/g, '.');
  return {
    id: g.id, username, email: `${username}@example.com`, azamanId: `AZM-${String(g.id).padStart(9, '0')}`,
    // Most guests have no photo; the page falls back to an initial.
    profilePictureUrl: g.id % 5 === 0 ? svg((g.id * 37) % 360) : null,
    displayName: g.name, legalName: g.id % 4 === 0 ? null : g.name, verified: g.id % 3 !== 0,
  };
});
const guestById = (id) => GUESTS.find((g) => g.id === id) || null;

export function hotelStandIn(q, who) {
  const empty = Boolean(who.empty);
  const BIZ = (who.bizProfile && who.bizProfile.id) || 'biz-1';
  const holds = (...keys) => who.holds(...keys);

  // 403 of middleware/requirePermission.js for a caller who holds none of `keys`
  const denied = (keys) => ({
    status: 403,
    body: {
      success: false,
      message: `You do not have permission to perform this action. Required: ${keys.join(' or ')}`,
      requiredPermission: keys.length === 1 ? keys[0] : keys,
    },
  });
  const gate = (keys, fn) => (m, body, url, headers) => (holds(...keys) ? fn(m, body, url, headers) : denied(keys));
  // services/businessActor.resolveBusinessActor: the owner, or an ACTIVE employee holding
  // one of `keys` (any right at all when none given). It ignores admin scope, so an admin
  // (who owns nothing and is nobody's employee) is never an actor.
  const actor = (keys = []) => who.isOwner || (!who.isAdmin && holds(...(keys.length ? keys : ALL_RIGHTS)));
  const qs = (url) => new URL(url, 'http://stand.in').searchParams;

  // ── Rooms (prisma HotelRoom) ───────────────────────────────────────────────
  // parseGhsRate (services/hotelPricingService): a positive cedi amount with at most two decimals, or empty.
  const ghsText = (v) => (v === undefined || v === null || v === '' ? null : Number(v).toFixed(2));
  const ghsProblem = (body, keys) => {
    for (const k of keys) {
      const v = body[k];
      if (v === undefined || v === null || v === '') continue;
      const text = typeof v === 'number' ? String(v) : v;
      if (typeof text !== 'string' || !/^\d{1,16}(\.\d{1,2})?$/.test(text.trim())) return `${k} must be a cedi amount with at most two decimals (for example 450.00).`;
      if (!(Number(text) > 0)) return `${k} must be more than zero. Leave it empty if there is no cedi price.`;
    }
    return null;
  };
  // Fixture cedi rates: ten cedis to a fixture dollar (the hotel typed these in cedis; the portal never converts).
  const ghsOf = (usd) => (usd == null || usd === 0 ? null : (Number(usd) * 10).toFixed(2));
  const makeRoom = (n, roomNumber, floor, roomType, status, basePriceUsdc, weekendPriceUsdc, o = {}) => ({
    id: uuid(NS.room, n), businessProfileId: BIZ, locationId: null,
    roomNumber, roomType, floor, capacity: o.capacity ?? 2, bedConfig: o.bedConfig ?? null, status,
    basePriceUsdc, weekendPriceUsdc, amenities: o.amenities ?? [], imageUrls: [],
    // The hotel's own nightly cedi rates (HotelRoom.basePriceGhs / weekendPriceGhs): a Decimal(20,2), sent as text, null when none is set.
    basePriceGhs: o.baseGhs === undefined ? ghsOf(basePriceUsdc) : o.baseGhs, weekendPriceGhs: o.weekendGhs === undefined ? ghsOf(weekendPriceUsdc) : o.weekendGhs,
    // What the room costs for the day, null when it is not sold for the day (HotelRoom.dayPriceGhs).
    dayPriceGhs: o.dayGhs ?? null,
    currentReservationId: null, checkedInAt: null, checkoutDueAt: null,
    lastInspectedAt: o.inspected ?? null, notes: o.notes ?? null, createdAt: day(-120), updatedAt: day(-1),
  });
  const A_STD = ['WiFi', 'AC', 'TV'];
  const A_RICH = ['WiFi', 'AC', 'TV', 'Minibar', 'Coffee Maker', 'Desk', 'Balcony'];
  let rooms = empty ? [] : [
    makeRoom(1, '101', 1, 'STANDARD', 'AVAILABLE', 45, 55, { bedConfig: '1 QUEEN', amenities: A_STD, inspected: ago(20 * HOUR) }),
    makeRoom(2, '102', 1, 'STANDARD', 'OCCUPIED', 45, 55, { bedConfig: '2 QUEEN', capacity: 3, amenities: [...A_STD, 'Desk'] }),
    makeRoom(3, '103', 1, 'STANDARD', 'DIRTY', 45, 55, { bedConfig: '1 QUEEN', amenities: A_STD }),
    makeRoom(4, '104', 1, 'DELUXE', 'OCCUPIED', 65, 80, { bedConfig: '1 KING', amenities: [...A_STD, 'Minibar', 'Balcony'] }),
    makeRoom(5, '105', 1, 'DELUXE', 'MAINTENANCE', 65, 80, {
      bedConfig: '1 KING', amenities: [...A_STD, 'Minibar'],
      notes: 'AC compressor replaced on Monday and the unit still drips into the bathroom. Plumber booked for Thursday morning; keep closed until the ceiling board is repainted.',
    }),
    makeRoom(6, '106', 1, 'STANDARD', 'DIRTY', 45, null, { bedConfig: '2 QUEEN' }),
    makeRoom(7, '201', 2, 'DELUXE', 'OCCUPIED', 65, 80, { bedConfig: '1 KING', amenities: A_RICH }),
    makeRoom(8, '202', 2, 'DELUXE', 'AVAILABLE', 65, 80, { bedConfig: '1 KING', amenities: [...A_STD, 'Minibar'], inspected: ago(3 * HOUR) }),
    makeRoom(9, '203', 2, 'SUITE', 'OCCUPIED', 120, null, { bedConfig: '1 KING', capacity: 4, amenities: [...A_RICH, 'Ocean View', 'Bathtub', 'Room Service'] }),
    makeRoom(10, '204', 2, 'SUITE', 'CLEANING', 120, null, { bedConfig: '1 KING', capacity: 4, amenities: A_RICH }),
    makeRoom(11, '205', 2, 'EXECUTIVE', 'OCCUPIED', 150, 180, { bedConfig: '1 KING', amenities: A_RICH }),
    makeRoom(12, '206', 2, 'EXECUTIVE', 'RESERVED', 150, 180, { bedConfig: '1 KING', amenities: A_RICH }),
    makeRoom(13, '301', 3, 'EXECUTIVE', 'AVAILABLE', 150, 180, { bedConfig: '1 KING', amenities: A_RICH, inspected: ago(1 * HOUR) }),
    makeRoom(14, '302', 3, 'SUITE', 'OCCUPIED', 120, null, { bedConfig: '1 QUEEN + 1 SINGLE', capacity: 3, amenities: [...A_RICH, 'Ocean View'] }),
    // amenities written the way the schema comment spells them
    makeRoom(15, '303', 3, 'PRESIDENTIAL', 'AVAILABLE', 320, null, { bedConfig: '1 KING', capacity: 4, amenities: ['AC', 'WIFI', 'TV', 'MINIBAR', 'BALCONY', 'OCEAN_VIEW'] }),
    makeRoom(16, '304', 3, 'PRESIDENTIAL', 'OCCUPIED', 320, 380, { bedConfig: '1 KING', capacity: 4, amenities: [...A_RICH, 'Ocean View', 'Bathtub', 'Room Service'] }),
    // roomType is free text on the server; the page lists five types
    makeRoom(17, '305', 3, 'FAMILY', 'AVAILABLE', 90, 110, { bedConfig: '2 QUEEN', capacity: 5, amenities: [...A_STD, 'Desk'] }),
    // floor is optional (bulk build without one): an older ground-floor annexe room
    makeRoom(18, 'G01', null, 'STANDARD', 'AVAILABLE', 40, null),
  ];
  const roomOf = (number) => rooms.find((r) => r.roomNumber === number) || null;
  const roomById = (id) => rooms.find((r) => r.id === id) || null;
  const byFloorThenNumber = (a, b) => ((a.floor ?? Infinity) - (b.floor ?? Infinity)) || a.roomNumber.localeCompare(b.roomNumber);

  // ── Stays (prisma Reservation) ─────────────────────────────────────────────
  // serviceItemId holds the HotelRoom id for a hotel stay (createWalkIn, stayPaymentService).
  // customerName is NOT a column of Reservation.
  const escrows = {}; // SmartEscrow.status by id
  const makeStay = (n, o) => ({
    id: uuid(NS.stay, n), reservationRef: o.ref, clientRequestKey: null, requestFingerprint: null,
    businessProfileId: BIZ, locationId: null, customerId: o.cust, serviceItemId: o.room ? roomOf(o.room).id : null,
    status: o.status, startDatetime: o.start, endDatetime: o.end, partySize: o.party ?? 2,
    amountUsdc: o.amount, depositUsdc: o.deposit ?? 0, cancellationPolicy: null,
    // A cedi stay carries its money in amountGhs/depositGhs (currency 'GHS'); an older dollar stay has none (null).
    currency: o.legacy ? null : 'GHS',
    amountGhs: o.legacy || !o.amount ? null : (o.amount * 10).toFixed(2), depositGhs: o.legacy || !o.deposit ? null : (o.deposit * 10).toFixed(2),
    customerNotes: o.notes ?? null, businessNotes: o.bnotes ?? null,
    confirmedAt: o.confirmedAt ?? null, cancelledAt: o.cancelledAt ?? null,
    checkedInAt: o.checkedInAt ?? null, checkedOutAt: o.checkedOutAt ?? null,
    escrowId: o.escrow ?? null, metadata: o.meta ?? null,
    createdAt: o.createdAt ?? day(-9), updatedAt: o.updatedAt ?? day(-1),
    noShowPenaltyPct: null, noShowPenaltyUsdc: null, penaltyAmountUsdc: null, penaltyChargedAt: null,
    ticketId: null, proposedStartDatetime: null, proposedEndDatetime: null, counterProposeMessage: null, counterProposedAt: null,
  });
  const terms = (h, late, noShow) => ({ lateCancelHours: h, lateCancelBps: late, noShowBps: noShow, capturedAt: day(-9) });
  const app = (extra = {}) => ({ paidStay: true, channel: 'APP', stayTerms: terms(48, 1500, 1000), ...extra });
  const desk = (phone) => ({ channel: 'FRONT_DESK', phone });
  let stays = [];
  if (!empty) {
    escrows[uuid(NS.escrow, 4)] = 'FUNDED';   // held: checked in by ID check, released when the guest confirms
    escrows[uuid(NS.escrow, 7)] = 'SETTLED';  // paid out at the QR check-in
    escrows[uuid(NS.escrow, 10)] = 'FUNDED';  // paid in the app, arriving today
    stays = [
      // In house
      makeStay(1, { ref: 'RES-7A10C2E1', cust: 301, room: '102', status: 'CHECKED_IN', start: day(-2), end: day(1), party: 2, amount: 135, deposit: 20, checkedInAt: at(-2, 14, 12), meta: desk('+233201234501') }),
      makeStay(2, { ref: 'RES-31B9D0F4', cust: 302, room: '104', status: 'CHECKED_IN', start: day(-4), end: day(2), party: 2, amount: 390, checkedInAt: at(-4, 15, 40), notes: 'Late arrival. Needs a ground-floor room if one frees up.', meta: { channel: 'APP' } }),
      makeStay(3, { ref: 'RES-9C44E8A2', cust: 303, room: '201', status: 'CHECKED_IN', start: day(-3), end: day(0), party: 1, amount: 195, deposit: 50, checkedInAt: at(-3, 13, 5), meta: desk('+233244778899') }),
      makeStay(4, {
        ref: 'RES-5E02B7D9', cust: 304, room: '203', status: 'CHECKED_IN', start: day(-1), end: day(3), party: 3, amount: 480, escrow: uuid(NS.escrow, 4),
        checkedInAt: at(-1, 11, 20), confirmedAt: at(-8, 10, 0),
        meta: app({ checkIn: { method: 'ID_CHECK', at: at(-1, 11, 20), by: 77, azamanId: 'AZM-000000304', holdUntil: at(0, 11, 20) } }),
      }),
      makeStay(5, { ref: 'RES-B813F6AC', cust: 305, room: '205', status: 'CHECKED_IN', start: day(-1), end: day(4), party: 2, amount: 750, deposit: 100, checkedInAt: at(-1, 16, 0), meta: { channel: 'APP' } }),
      makeStay(6, { ref: 'RES-0D7E5A13', cust: 306, room: '302', status: 'CHECKED_IN', start: ago(4 * HOUR), end: new Date(Date.now() + 44 * HOUR).toISOString(), party: 1, amount: 240, checkedInAt: ago(4 * HOUR), customerNotes: 'Phone: +233244000111. Quiet room request', meta: desk('+233244000111') }),
      makeStay(7, { ref: 'RES-C2A94F70', cust: 317, room: '304', status: 'CHECKED_IN', start: day(-2), end: day(0), party: 2, amount: 640, escrow: uuid(NS.escrow, 7), checkedInAt: at(-2, 13, 45), confirmedAt: at(-12, 9, 0), meta: app() }),
      // A stay with no room recorded, checked in with no arrival time, past its check-out day
      makeStay(8, { ref: 'RES-47F08B3E', cust: 307, room: null, legacy: true, status: 'CHECKED_IN', start: day(-5), end: day(-1), party: 1, amount: 300, createdAt: day(-5) }),
      // Arriving today
      makeStay(9, { ref: 'RES-E5B61C09', cust: 308, room: '202', status: 'CONFIRMED', start: day(0), end: day(2), party: 2, amount: 130, deposit: 20, confirmedAt: at(-3, 10, 0), meta: { channel: 'APP' } }),
      makeStay(10, { ref: 'RES-1A8D3F52', cust: 309, room: '301', status: 'CONFIRMED', start: day(0), end: day(2), party: 2, amount: 300, escrow: uuid(NS.escrow, 10), confirmedAt: at(-2, 8, 30), meta: app() }),
      makeStay(11, { ref: 'RES-8F20A6D4', cust: 310, room: null, status: 'PENDING', start: day(0), end: day(1), party: 1, amount: 0 }),
      makeStay(12, {
        ref: 'RES-62C9E1B8', cust: 311, room: '303', status: 'CONFIRMED', start: day(0), end: day(3), party: 4, amount: 960, deposit: 300, confirmedAt: at(-4, 12, 0),
        notes: `Arriving from ${PLACES[1]} with two children. Please put a cot and extra pillows in the room, a fridge with no alcohol, and a late-evening meal for four if the kitchen can manage it. We expect to reach the hotel around 9pm.`,
        bnotes: 'Cot and fridge arranged. Kitchen told to hold dinner for 9:30pm.',
      }),
      // Later, and finished
      makeStay(13, { ref: 'RES-D4073A9F', cust: 312, room: '206', status: 'CONFIRMED', start: day(1), end: day(3), party: 2, amount: 300, confirmedAt: at(-1, 15, 0) }),
      makeStay(14, { ref: 'RES-9B52E7C1', cust: 313, room: null, status: 'PENDING', start: day(4), end: day(6), party: 2, amount: 90 }),
      makeStay(15, { ref: 'RES-F61A08D2', cust: 314, room: '101', status: 'CONFIRMED', start: day(2), end: day(4), party: 2, amount: 90, confirmedAt: at(-1, 9, 0) }),
      makeStay(16, { ref: 'RES-2E94B5A7', cust: 315, room: '103', status: 'CHECKED_OUT', start: day(-4), end: day(-1), party: 2, amount: 135, checkedInAt: at(-4, 14, 0), checkedOutAt: at(-1, 10, 30) }),
      makeStay(17, { ref: 'RES-A0C73D68', cust: 316, room: '106', status: 'CHECKED_OUT', start: day(-3), end: day(-1), party: 1, amount: 90, checkedInAt: at(-3, 12, 20), checkedOutAt: at(-1, 11, 5) }),
      makeStay(18, { ref: 'RES-73D5F9E0', cust: 301, room: '101', status: 'CANCELLED_CUSTOMER', start: day(3), end: day(5), party: 2, amount: 90, cancelledAt: at(-1, 9, 0) }),
      makeStay(19, { ref: 'RES-C8E21A47', cust: 302, room: '101', status: 'NO_SHOW', start: day(-2), end: day(-1), party: 2, amount: 45, confirmedAt: at(-6, 9, 0) }),
      makeStay(20, { ref: 'RES-40B7D6F3', cust: 303, room: '104', status: 'CANCELLED_BUSINESS', start: day(6), end: day(8), party: 2, amount: 130, cancelledAt: ago(2 * HOUR), bnotes: 'Room out of order for repairs.' }),
      makeStay(21, { ref: 'RES-69F1E0B5', cust: 304, room: '202', status: 'COMPLETED', start: day(-21), end: day(-18), party: 2, amount: 195, checkedInAt: at(-21, 14, 0), checkedOutAt: at(-18, 10, 0) }),
    ];
    if (q && q.has('day-stays')) {
      // One room, a guest for the day and another for that night, both still to come.
      stays.push(
        { ...makeStay(31, { ref: 'RES-DA1D0901', cust: 311, room: '101', status: 'CONFIRMED', start: day(0), end: `${day(0).slice(0, 10)}T13:59:00.000Z`, party: 1, amount: 18 }), dayStay: true },
        makeStay(32, { ref: 'RES-DA1D0902', cust: 312, room: '101', status: 'CONFIRMED', start: day(0), end: day(1), party: 1, amount: 45 }),
      );
    }
    // The occupancy projection the services keep on the room (createWalkIn, moveRoom).
    stays.filter((s) => s.status === 'CHECKED_IN' && s.serviceItemId).forEach((s) => {
      const room = roomById(s.serviceItemId);
      if (room && room.status === 'OCCUPIED') Object.assign(room, { currentReservationId: s.id, checkedInAt: s.checkedInAt, checkoutDueAt: s.endDatetime });
    });
  }
  const stayById = (id) => stays.find((s) => s.id === id) || null;
  const isPaidStay = (s) => Boolean(s && s.metadata && typeof s.metadata === 'object' && s.metadata.paidStay === true);
  const HELD = ['FUNDED', 'IN_PROGRESS', 'PENDING_SETTLEMENT'];
  const heldMoney = (s) => Boolean(s && s.escrowId && HELD.includes(escrows[s.escrowId]));

  // ── Room bills (AzamanLTD/AZM-backend#474, services/stayFolioService) ──────
  // One cedi dine-in tab per checked-in stay (DineInTab.reservationId). The
  // cedi walk-in in room 205 (stay 5, guest 305) has one open: the nights,
  // dinner the guest ordered to the room, and the minibar.
  const folioOn = !(q && q.has('folio-off'));
  const bills = {};
  const roomReceipts = new Map();
  const money = (n) => (Math.round(n * 100) / 100).toFixed(2);
  const billLine = (id, name, total, o = {}) => ({
    id, name, quantity: o.quantity ?? 1, unitPriceGhs: money(total / (o.quantity ?? 1)), lineTotalGhs: money(total),
    addedAt: o.at ?? day(-1), orderedBy: o.by ?? null, postedByHotel: !o.by,
  });
  if (!empty && stays[4]) {
    bills[stays[4].id] = {
      tabId: 'tab-room-205', status: 'OPEN', paymentMethod: null, companions: [],
      items: [
        billLine('rb-1', 'Room 205 · 5 nights', 7500),
        billLine('rb-2', 'Jollof with chicken', 170, { quantity: 2, by: { id: 305, username: guestById(305).username, profilePictureUrl: null } }),
        billLine('rb-3', 'Minibar', 45),
      ],
    };
  }
  // Restaurant tables open in cedis (GET /api/dine-in/tabs), one of which the desk can charge to a room.
  const tableTabs = empty ? [] : [
    { id: 'tab-t3', businessProfileId: BIZ, tableId: 'table-3', guestLabel: 'T3', status: 'OPEN', currency: 'GHS', reservationId: null,
      customer: null, items: [{ id: 't3-1', name: 'Lunch at the Pool Bar', quantity: 1, lineTotalGhs: '96.50' }] },
  ];
  const billView = (s) => {
    const b = bills[s.id];
    const room = s.serviceItemId ? roomById(s.serviceItemId) : null;
    const base = {
      reservationId: s.id, reservationStatus: s.status,
      room: room ? { id: room.id, roomNumber: room.roomNumber, floor: room.floor } : null,
      label: room ? `Room ${room.roomNumber}` : 'Your room', enabled: folioOn,
      businessProfileId: BIZ, reviewedCash: true, reviewedCharges: true,
      canOpenBill: !b && s.status === 'CHECKED_IN' && Boolean(room),
    };
    if (!b) return { ...base, status: 'NONE', tabId: null, items: [], totals: null, settled: false };
    const sub = b.items.reduce((t, i) => t + Number(i.lineTotalGhs), 0);
    return {
      ...base, tabId: b.tabId, status: b.status, settled: !['OPEN', 'FINALIZED'].includes(b.status), paymentMethod: b.paymentMethod,
      host: { id: s.customerId, username: (guestById(s.customerId) || {}).username || null, profilePictureUrl: null }, companions: b.companions,
      items: b.items, totals: { subtotalGhs: money(sub), taxTotalGhs: '0.00', totalGhs: money(sub) },
    };
  };
  const billOpen = (s) => Boolean(bills[s.id] && ['OPEN', 'FINALIZED'].includes(bills[s.id].status) && bills[s.id].items.length);
  const folioOff = { status: 403, body: { success: false, code: 'STAY_FOLIO_DISABLED', message: 'Room bills are not switched on yet.' } };
  // staffStay: another business's stay, or none, is 404 RESERVATION_NOT_FOUND
  const folioStay = (id) => { const s = stayById(id); return s && s.businessProfileId === BIZ ? s : null; };
  const notThisStay = { status: 404, body: { success: false, code: 'RESERVATION_NOT_FOUND', message: 'Stay not found.' } };
  // ensureRoomBill: a stay that is not checked in has no bill (409 STAY_NOT_CHECKED_IN)
  const openBill = (s) => {
    if (bills[s.id]) return bills[s.id];
    if (s.status !== 'CHECKED_IN') return null;
    bills[s.id] = { tabId: `tab-room-${s.id.slice(0, 6)}`, status: 'OPEN', paymentMethod: null, companions: [], items: [] };
    return bills[s.id];
  };
  const notCheckedIn = { status: 409, body: { success: false, code: 'STAY_NOT_CHECKED_IN', message: 'The room bill opens when the guest checks in.' } };
  const billClosed = { status: 409, body: { success: false, code: 'BILL_CLOSED', message: 'This room bill has been brought or settled.' } };
  let lineSeq = 100;
  // businessMeta.stayExtras (services/stayRequestService.hotelExtras): the hotel offers late checkout; early check-in is not set yet.
  // GET/PUT /hotel/settings (services/hotelRates.js getSettings, setSettings). Every hotel starts without day stays;
  // ?day-stays sells them from 00:00 to 23:59, so a test may run at any hour.
  const sellsDay = Boolean(q && q.has('day-stays'));
  let hotelSettings = {
    weekendPriceOn: !empty && !(q && q.has('no-weekend')), weekendNights: [5, 6], checkInTime: empty ? null : '14:00', checkOutTime: empty ? null : '11:00',
    dayStayOn: sellsDay, dayStayFrom: sellsDay ? '00:00' : null, dayStayUntil: sellsDay ? '23:59' : null,
  };
  if (sellsDay) rooms.filter((r) => r.roomType === 'FAMILY' || r.roomType === 'STANDARD').forEach((r) => { r.dayPriceGhs = r.roomType === 'FAMILY' ? '350.00' : '180.00'; });
  let stayExtras = { lateCheckout: { priceGhs: '150.00', until: '14:00' }, earlyCheckIn: null };

  // ── People who work here (prisma BusinessEmployee, listEmployees includes user) ──
  // The server sends every scalar of the row, hashed pin included (null here).
  const makeEmployee = (n, username, o) => ({
    id: uuid(NS.emp, n), businessProfileId: BIZ, userId: 600 + n, role: o.role, status: o.status ?? 'ACTIVE',
    title: o.title ?? null, department: o.department ?? null,
    payrollType: o.payroll ?? 'SALARY', salaryAmount: o.salary ?? null, hourlyRate: o.hourly ?? null,
    paymentPreference: o.pay ?? 'AZAMAN_BALANCE', smartRouteId: null, permissions: o.perms,
    totalShifts: o.shifts ?? 0, totalHours: o.hours ?? 0, lateCount: o.late ?? 0, noShowCount: o.noShow ?? 0,
    rating: o.rating ?? 5, ratingCount: o.ratings ?? 0, accruedWages: o.accrued ?? 0, withdrawnEarly: o.withdrawn ?? 0, ewaEligible: o.ewa ?? true,
    hireDate: day(-o.hired), terminationDate: null,
    emergencyContact: o.emergency ?? null, notes: o.notes ?? null, pinCode: null,
    createdAt: day(-o.hired), updatedAt: day(-3),
    user: { id: 600 + n, username, email: `${username}@chefabby.example` },
  });
  const employees = empty ? [] : [
    makeEmployee(1, 'mavis.tetteh', { role: 'MANAGER', title: 'Front Office Manager', department: 'Front Desk', perms: P_MANAGER, salary: 900, hired: 700, shifts: 210, hours: 1680, rating: 4.8, ratings: 31, emergency: { name: 'Kojo Tetteh', phone: '+233244100200', relationship: 'Brother' } }),
    makeEmployee(2, 'vida.ampofo', { role: 'SUPERVISOR', title: 'Housekeeping Supervisor', department: 'Housekeeping', perms: P_SUPERVISOR, salary: 520, hired: 540, shifts: 180, hours: 1430, rating: 4.6, ratings: 22 }),
    makeEmployee(3, 'gifty.acquah', { role: 'HOUSEKEEPER', title: 'Room Attendant', department: 'Housekeeping', perms: P_HOUSEKEEPER, payroll: 'HOURLY', hourly: 2.5, pay: 'MOMO', hired: 400, shifts: 140, hours: 1120, late: 2, rating: 4.7, ratings: 15, accrued: 36.5 }),
    makeEmployee(4, 'samuel.kyei', { role: 'HOUSEKEEPER', title: 'Room Attendant', department: 'Housekeeping', perms: P_HOUSEKEEPER, payroll: 'HOURLY', hourly: 2.5, pay: 'MOMO', hired: 220, shifts: 90, hours: 700, late: 5, rating: 4.2, ratings: 9 }),
    makeEmployee(7, 'isaac.dwamena', { role: 'RECEPTIONIST', title: 'Receptionist', department: 'Front Desk', perms: P_RECEPTIONIST, salary: 380, hired: 160, shifts: 70, hours: 560, rating: 4.9, ratings: 12 }),
    makeEmployee(8, 'peace.lartey', { role: 'CONCIERGE', title: null, department: 'Front Desk', perms: P_CONCIERGE, salary: 360, hired: 95, shifts: 40, hours: 320 }),
    makeEmployee(9, 'kwabena.osei', { role: 'SECURITY', department: null, perms: P_SECURITY, hourly: 2, payroll: 'HOURLY', hired: 800, shifts: 260, hours: 2080, noShow: 1 }),
    // not ACTIVE: listEmployees returns every status unless asked
    makeEmployee(6, 'richmond.adjei', { role: 'HOUSEKEEPER', status: 'SUSPENDED', title: 'Room Attendant', department: 'Housekeeping', perms: [], payroll: 'HOURLY', hourly: 2.5, hired: 300, shifts: 60, hours: 480, late: 9, noShow: 3, rating: 3.1, ratings: 6, notes: 'Suspended pending the missing-linen inquiry.' }),
    makeEmployee(5, 'comfort.mensima', { role: 'HOUSEKEEPER', status: 'ON_LEAVE', title: 'Room Attendant', department: 'Housekeeping', perms: P_HOUSEKEEPER, payroll: 'HOURLY', hourly: 2.5, hired: 260, shifts: 100, hours: 800, rating: 4.5, ratings: 11 }),
  ];
  const STATUS_ORDER = ['ACTIVE', 'SUSPENDED', 'TERMINATED', 'ON_LEAVE'];
  const ROLE_ORDER = ['OWNER', 'MANAGER', 'SUPERVISOR', 'STAFF', 'DRIVER', 'HOUSEKEEPER', 'WAITER', 'CHEF', 'RECEPTIONIST', 'CONCIERGE', 'SECURITY'];
  const employeeById = (id) => employees.find((e) => e.id === id) || null;

  // ── Housekeeping tasks (prisma HotelHousekeepingTask) ──────────────────────
  // checklistItems is [{ task, done }]. assignedAt is never set by any service.
  // beforePhotoUrl / afterPhotoUrl, description, inspectionNote are the columns.
  const CHECKOUT_ITEMS = ['Strip and remake beds', 'Clean bathroom and restock toiletries', 'Vacuum and mop floor', 'Dust surfaces and furniture', 'Empty bins and replace liners', 'Check minibar and restock', 'Replace towels'];
  const REFRESH_ITEMS = ['Make the bed', 'Replace used towels', 'Empty bins', 'Wipe bathroom surfaces'];
  const DEEP_ITEMS = ['Shampoo carpet', 'Wash AC filter', 'Wipe walls and skirting', 'Clean behind furniture', 'Descale shower and taps', 'Wash windows inside'];
  const items = (list, done = 0) => list.map((t, i) => ({ task: t, done: i < done }));
  const makeTask = (n, o) => ({
    id: uuid(NS.task, n), businessProfileId: BIZ, roomId: roomOf(o.room).id,
    employeeId: o.emp ? employees.find((e) => e.userId === 600 + o.emp).id : null, userId: o.emp ? 600 + o.emp : null,
    status: o.status, taskType: o.type, priority: o.priority ?? 5, description: o.description ?? null,
    checklistItems: o.items ?? [], reservationId: o.res ?? null,
    beforePhotoUrl: o.before ?? null, afterPhotoUrl: o.after ?? null,
    assignedAt: null, startedAt: o.startedAt ?? null, completedAt: o.completedAt ?? null, inspectedAt: o.inspectedAt ?? null,
    inspectionPassed: o.passed ?? null, inspectionNote: o.note ?? null,
    createdAt: o.createdAt, updatedAt: o.updatedAt ?? o.startedAt ?? o.createdAt,
  });
  let tasks = empty ? [] : [
    makeTask(1, { room: '103', status: 'PENDING', type: 'CHECKOUT_CLEAN', priority: 1, items: items(CHECKOUT_ITEMS), res: stayById(uuid(NS.stay, 16)).id, createdAt: ago(3 * HOUR) }),
    makeTask(2, { room: '106', status: 'PENDING', type: 'CHECKOUT_CLEAN', priority: 2, items: items(CHECKOUT_ITEMS), res: stayById(uuid(NS.stay, 17)).id, createdAt: ago(25 * 60_000) }),
    makeTask(3, { room: '101', status: 'PENDING', type: 'DAILY_REFRESH', priority: 5, items: items(REFRESH_ITEMS), createdAt: ago(50 * 60_000) }),
    makeTask(4, { room: '305', status: 'PENDING', type: 'DEEP_CLEAN', priority: 3, items: [], description: 'Carpet shampoo and AC filter wash before the family booking on Friday.', createdAt: ago(5 * HOUR) }),
    makeTask(5, { room: '204', status: 'IN_PROGRESS', type: 'CHECKOUT_CLEAN', priority: 2, emp: 3, items: items(CHECKOUT_ITEMS, 4), createdAt: ago(40 * 60_000), startedAt: ago(25 * 60_000), before: svg(30) }),
    // sent back after a failed inspection: the server reopens a failed task
    makeTask(6, { room: '105', status: 'IN_PROGRESS', type: 'DEEP_CLEAN', priority: 3, emp: q?.has('unclaimedRework') ? null : 4, items: items(DEEP_ITEMS, 4), createdAt: ago(26 * HOUR), startedAt: ago(2 * HOUR), inspectedAt: ago(40 * 60_000), passed: false, note: 'Mould behind the bathroom mirror. Redo.' }),
    makeTask(7, { room: '202', status: 'IN_PROGRESS', type: 'DAILY_REFRESH', priority: 5, emp: 3, items: items(REFRESH_ITEMS, 1), createdAt: ago(30 * 60_000), startedAt: ago(10 * 60_000) }),
    makeTask(8, { room: '301', status: 'COMPLETED', type: 'CHECKOUT_CLEAN', priority: 5, emp: 3, items: items(CHECKOUT_ITEMS, 7), createdAt: ago(3 * HOUR), startedAt: ago(2 * HOUR), completedAt: ago(1 * HOUR), before: svg(200), after: svg(120), description: 'Done. Replaced two towels.' }),
    makeTask(9, { room: '303', status: 'COMPLETED', type: 'DAILY_REFRESH', priority: 5, emp: 4, items: items(REFRESH_ITEMS, 4), createdAt: ago(5 * HOUR), startedAt: ago(4 * HOUR), completedAt: ago(3 * HOUR) }),
    makeTask(10, { room: '101', status: 'COMPLETED', type: 'INSPECTION', priority: 4, emp: 2, items: [], createdAt: ago(8 * HOUR), startedAt: ago(7 * HOUR), completedAt: ago(6 * HOUR) }),
    makeTask(11, { room: '202', status: 'INSPECTED', type: 'CHECKOUT_CLEAN', priority: 5, items: items(CHECKOUT_ITEMS, 7), createdAt: ago(9 * HOUR), startedAt: ago(8 * HOUR), completedAt: ago(7 * HOUR), inspectedAt: ago(2 * HOUR), passed: true, note: 'All good.' }),
    makeTask(12, { room: '305', status: 'INSPECTED', type: 'DAILY_REFRESH', priority: 5, items: items(REFRESH_ITEMS, 4), createdAt: ago(30 * HOUR), completedAt: ago(28 * HOUR), inspectedAt: ago(26 * HOUR), passed: true }),
    // FAILED is in the enum; inspectHousekeeping stores IN_PROGRESS for a failure, so only other writers leave one.
    makeTask(13, { room: '206', status: 'FAILED', type: 'CHECKOUT_CLEAN', priority: 2, items: items(CHECKOUT_ITEMS, 3), createdAt: ago(10 * HOUR), inspectedAt: ago(4 * HOUR), passed: false, note: 'Stained bedding.' }),
  ];
  const taskById = (id) => tasks.find((t) => t.id === id) || null;
  // Templates (prisma HotelHousekeepingTemplate), grouped by taskType as the route does.
  const templateRows = empty ? [] : [
    { taskType: 'CHECKOUT_CLEAN', checklistItems: CHECKOUT_ITEMS },
    { taskType: 'CHECKOUT_CLEAN', checklistItems: ['Check safe is empty', 'Photograph any damage'] },
    { taskType: 'DAILY_REFRESH', checklistItems: REFRESH_ITEMS },
    { taskType: 'DEEP_CLEAN', checklistItems: DEEP_ITEMS },
    { taskType: 'INSPECTION', checklistItems: ['Walk the room against the checklist', 'Test AC, lights and taps', 'Sign off or list faults'] },
  ];

  // ── Rate overrides and blocks (prisma HotelRateOverride, HotelRoomBlock) ────
  let overrides = empty ? [] : [
    { id: uuid(NS.rate, 1), businessProfileId: BIZ, roomType: 'SUITE', roomId: null, date: day(2), priceUsdc: 150, priceGhs: '1500.00', note: 'Event weekend', createdAt: day(-5), updatedAt: day(-5) },
    { id: uuid(NS.rate, 2), businessProfileId: BIZ, roomType: 'STANDARD', roomId: null, date: day(5), priceUsdc: 60, priceGhs: '600.00', note: null, createdAt: day(-4), updatedAt: day(-4) },
    { id: uuid(NS.rate, 3), businessProfileId: BIZ, roomType: 'DELUXE', roomId: null, date: day(6), priceUsdc: 95, priceGhs: '950.00', note: 'Homecoming week', createdAt: day(-4), updatedAt: day(-2) },
    { id: uuid(NS.rate, 4), businessProfileId: BIZ, roomType: null, roomId: null, date: day(9), priceUsdc: 99.5, priceGhs: '995.00', note: 'Applies to every type', createdAt: day(-1), updatedAt: day(-1) },
  ];
  const blocks = [];

  // ── The hotel's terms (businessMeta.stayPenalties / stayCheckIn) ───────────
  const limits = empty ? { maxLateCancelBps: 1000, maxNoShowBps: 1000 } : { maxLateCancelBps: 2000, maxNoShowBps: 1500 }; // defaults until Fee Lab sets them
  let stayTerms = empty ? { lateCancelHours: 0, lateCancelBps: 0, noShowBps: 0 } : { lateCancelHours: 48, lateCancelBps: 1500, noShowBps: 1000 };
  let allowIdCheck = true;

  // ── QR tokens: <base64url(payload)>.<64 hex>. The HMAC cannot be checked here ──
  // so any 64-hex signature passes; everything else qrCheckInService._verifyToken
  // refuses is refused. Ready tokens, for CONFIRMED stays, are on window.__hotelQrTokens
  // (valid 29 minutes from load, as the server's 30-minute ceiling).
  const mintToken = (s) => {
    const g = guestById(s.customerId);
    const payload = { typ: 'RESERVATION_CHECKIN', rid: s.id, ref: s.reservationRef, cid: s.customerId, azm: g.azamanId, jti: `jti-${s.reservationRef}`, iat: Date.now() - 60_000, exp: Date.now() + 29 * 60_000 };
    return `${b64url(JSON.stringify(payload))}.${'0'.repeat(64)}`;
  };
  if (typeof window !== 'undefined') {
    window.__hotelQrTokens = Object.fromEntries(stays.filter((s) => s.status === 'CONFIRMED').map((s) => [s.reservationRef, mintToken(s)]));
  }

  // ── Shared pieces ───────────────────────────────────────────────────────────
  const tokenFail = (code, message) => ({ status: 400, body: { success: false, code, message } });
  const conflict = (code, message) => ({ status: 409, body: { success: false, code, message } });
  const stayFail = (httpStatus, code, message) => ({ status: httpStatus, body: { success: false, code, message } }); // reservationController._stayFail
  const customerCard = (g) => ({ id: g.id, username: g.username, azamanId: g.azamanId, profilePictureUrl: g.profilePictureUrl });

  // services/qrCheckInService.verifyAndCheckIn, after the actor is resolved.
  const verifyAndCheckIn = (token, ownerOk) => {
    if (typeof token !== 'string' || !token.trim()) return tokenFail('QR_TOKEN_REQUIRED', 'Token is required.');
    const parts = token.split('.');
    if (parts.length !== 2) return tokenFail('QR_TOKEN_MALFORMED', 'Invalid token format.');
    if (!/^[0-9a-f]{64}$/.test(parts[1])) return tokenFail('QR_TOKEN_MALFORMED', 'Invalid token signature.');
    let payload;
    try { payload = JSON.parse(unb64url(parts[0])); } catch { return tokenFail('QR_TOKEN_MALFORMED', 'Invalid token payload.'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return tokenFail('QR_TOKEN_MALFORMED', 'Invalid token payload.');
    if (payload.typ !== 'RESERVATION_CHECKIN') return tokenFail('QR_TOKEN_WRONG_TYPE', 'This QR code is not valid for this check-in.');
    if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return tokenFail('QR_TOKEN_MALFORMED', 'Invalid token lifetime.');
    if (payload.exp - payload.iat > 30 * 60_000) return tokenFail('QR_TOKEN_TTL_INVALID', 'QR codes may not be valid for more than 30 minutes.');
    const now = Date.now();
    if (now > payload.exp) return tokenFail('QR_TOKEN_EXPIRED', 'Token has expired. Please ask the customer to regenerate their QR code.');
    if (now < payload.iat) return tokenFail('QR_TOKEN_NOT_YET_VALID', 'Token is not valid yet.');
    if (!payload.rid || !payload.cid) return tokenFail('QR_TOKEN_MALFORMED', 'Invalid token payload.');
    const s = stayById(payload.rid);
    if (!s) return invalid('Reservation not found.');
    if (!ownerOk) return invalid('This reservation does not belong to your business.');
    if (s.customerId !== payload.cid) return invalid('Token customer does not match reservation.');
    if (payload.ref && s.reservationRef !== payload.ref) return invalid('Token does not match this reservation.');
    const closes = new Date(s.endDatetime).getTime() + (isPaidStay(s) ? 12 * HOUR : 0);
    if (now > closes) return invalid('This reservation has already ended — check-in is closed.');
    const opens = isPaidStay(s) ? new Date(s.startDatetime).getTime() - 24 * HOUR : null;
    if (opens !== null && now < opens) {
      return conflict('QR_CHECKIN_NOT_OPEN', `This paid stay starts on ${s.startDatetime.slice(0, 10)}. Check-in opens at ${new Date(opens).toISOString().slice(0, 16).replace('T', ' ')} UTC; nothing was paid out.`);
    }
    if (s.status === 'CHECKED_IN') return conflict('QR_TOKEN_ALREADY_USED', 'This QR code has already been used to check in. Ask the customer to show a new one.');
    if (s.status !== 'CONFIRMED') return invalid(`Reservation is ${s.status}, cannot check in.`);
    if (s.escrowId && HELD.includes(escrows[s.escrowId])) escrows[s.escrowId] = 'SETTLED'; // the QR check-in pays the hotel
    Object.assign(s, { status: 'CHECKED_IN', checkedInAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const g = guestById(s.customerId);
    return ok({ success: true, reservation: { ...s, customer: customerCard(g), businessProfile: { id: BIZ, businessName: (who.bizProfile && who.bizProfile.businessName) || 'Chef Abby Kitchen' } }, customerAzamanId: payload.azm, jti: payload.jti });
  };

  // services/qrCheckInService.searchByAzamanId (+ transitBoardingService.enrichAzamanIdSearch)
  const searchByAzamanId = (azamanId, ownerOk, transit) => {
    const given = normalizeAzamanId(String(azamanId));
    if (!ownerOk) return invalid('Business profile not found.');
    const g = GUESTS.find((u) => u.azamanId === given);
    if (!g) return invalid(`No customer found with AZM-ID: ${given}`);
    const reservations = stays
      .filter((s) => s.customerId === g.id && ['CONFIRMED', 'CHECKED_IN'].includes(s.status))
      .sort((a, b) => new Date(a.startDatetime) - new Date(b.startDatetime))
      .map((s) => ({ ...s, paid: heldMoney(s) }));
    const found = { customer: customerCard(g), reservations, idCheckAllowed: allowIdCheck };
    if (!transit) return ok(found);
    const withDetails = reservations.length > 0; // no transit bookings at a hotel
    return ok({
      ...found,
      customer: { ...found.customer, displayName: withDetails ? g.displayName : null, legalName: withDetails ? g.legalName : null, idVerified: withDetails ? g.verified : false },
      transitBookings: [], boardingPolicy: { allowIdCheck: true },
    });
  };

  // marketplaceController._checkInActor: the owner, or staff holding reservations.manage.
  // Anyone else gets their OWN id as the "owner", which every check then refuses.
  const checkInActor = () => (who.isOwner
    ? { ownerOk: true, transit: true }
    : (!who.isAdmin && holds('reservations.manage')
      ? { ownerOk: true, transit: holds('transit.manifests.view', 'transit.manifests.manage') }
      : { ownerOk: false, transit: true }));

  // services/reservationLifecycleService.checkInReservation (manual path)
  const manualCheckIn = (s) => {
    if (!s) return { status: 404, body: { success: false, message: 'Reservation not found.' } };
    if (s.status === 'CHECKED_IN') return ok({ success: true, reservation: s }); // converges
    if (s.status !== 'CONFIRMED') return { status: 409, body: { success: false, code: 'RESERVATION_NOT_CHECKIN_READY', message: `Reservation is ${s.status}, cannot check in.` } };
    Object.assign(s, { status: 'CHECKED_IN', checkedInAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    return ok({ success: true, reservation: s });
  };
  const QR_REQUIRED = { success: false, code: 'QR_CHECKIN_REQUIRED', message: "This stay is paid in Azaman. Scan the guest's check-in QR to check them in." };

  // ── Room rack (hotelOpsService.getRoomRack) ─────────────────────────────────
  // services/reservationView.js: withGuest names a guest without an account, stayKind says a day from a night.
  const withGuest = (s) => {
    const g = s.customerId == null ? null : guestById(s.customerId);
    return { ...s, customer: g ? { username: g.username, email: g.email } : { id: null, username: s.guestName ?? null }, guest: { name: g ? g.username : s.guestName ?? null, phone: s.guestPhone ?? null, hasAzaman: Boolean(g) } };
  };
  const stayKind = (s) => (s.dayStay ? { kind: 'DAY', from: s.startDatetime.slice(11, 16), until: s.endDatetime.slice(11, 16) } : { kind: 'NIGHT', from: null, until: null });
  const rackFor = (dateText) => {
    const target = new Date(dateText).getTime();
    if (Number.isNaN(target)) return null;
    const next = target + DAY;
    const active = stays.filter((s) => ['CONFIRMED', 'CHECKED_IN', 'PENDING'].includes(s.status)
      && new Date(s.startDatetime).getTime() < next && new Date(s.endDatetime).getTime() > target);
    const rank = { CHECKED_IN: 0, CONFIRMED: 1, PENDING: 2 };
    return [...rooms].sort(byFloorThenNumber).map((room) => {
      const here = active.filter((r) => r.serviceItemId === room.id).map((r) => ({ ...withGuest(r), ...stayKind(r) }));
      // The guest in the room first, then a confirmed one; of two alike the one for the day.
      const reservation = [...here].sort((a, b) => rank[a.status] - rank[b.status] || Number(Boolean(b.dayStay)) - Number(Boolean(a.dayStay)))[0] || null;
      return {
        ...room, reservation, isOccupied: !!reservation && reservation.status !== 'PENDING', guestName: reservation?.guest.name || null, isClosed: false,
        stays: [...here].sort((a, b) => a.startDatetime.localeCompare(b.startDatetime)).map((r) => ({
          id: r.id, reservationRef: r.reservationRef, status: r.status, guestName: r.guest.name, startDatetime: r.startDatetime, endDatetime: r.endDatetime, kind: r.kind, from: r.from, until: r.until,
        })),
      };
    });
  };
  const PRISMA_DATE = 'Invalid value for argument `lte`: Provided Date object is invalid. Expected Date.';

  // ── Rate calendar (hotelOpsService.getRateCalendar) ─────────────────────────
  const rateCalendar = (days) => {
    const start = midnight(0);
    const dates = Array.from({ length: days }, (_, i) => new Date(start + i * DAY).toISOString().split('T')[0]);
    const firstOfType = new Map();
    [...rooms].forEach((r) => { if (r.roomType && !firstOfType.has(r.roomType)) firstOfType.set(r.roomType, r); });
    const roomTypes = [...firstOfType.keys()];
    const calendar = dates.map((date) => {
      const dow = new Date(date).getUTCDay();
      const isWeekend = hotelSettings.weekendPriceOn && hotelSettings.weekendNights.includes(dow);
      const cells = {};
      roomTypes.forEach((rt) => {
        const override = overrides.find((o) => o.date.slice(0, 10) === date && (o.roomType === rt || o.roomType === null));
        const base = firstOfType.get(rt);
        cells[rt] = {
          priceGhs: override ? override.priceGhs ?? null : (isWeekend && base.weekendPriceGhs != null ? base.weekendPriceGhs : base.basePriceGhs),
          price: override ? override.priceUsdc : (isWeekend && base.weekendPriceUsdc ? base.weekendPriceUsdc : base.basePriceUsdc),
          hasOverride: !!override, overrideNote: (override && override.note) || null, overrideId: override ? override.id : null,
        };
      });
      return { date, isWeekend, cells };
    });
    return { roomTypes, calendar };
  };

  // ── Front desk overview and housekeeping board (for `shadowed`) ─────────────
  const withRoom = (s) => {
    const room = s.serviceItemId ? roomById(s.serviceItemId) : null;
    const g = guestById(s.customerId) || { username: s.guestName ?? null, email: null };
    return { ...s, customer: { username: g.username, email: g.email }, room: room ? { id: room.id, roomNumber: room.roomNumber, roomType: room.roomType, floor: room.floor, status: room.status } : null };
  };
  const frontDeskOverview = (dateText) => {
    const target = new Date(dateText).getTime();
    if (Number.isNaN(target)) return null;
    const next = target + DAY;
    const t = (s, k) => new Date(s[k]).getTime();
    const arrivals = stays.filter((s) => ['CONFIRMED', 'PENDING'].includes(s.status) && t(s, 'startDatetime') >= target && t(s, 'startDatetime') < next).sort((a, b) => t(a, 'startDatetime') - t(b, 'startDatetime'));
    const departures = stays.filter((s) => s.status === 'CHECKED_IN' && t(s, 'endDatetime') >= target && t(s, 'endDatetime') < next).sort((a, b) => t(a, 'endDatetime') - t(b, 'endDatetime'));
    const inHouse = stays.filter((s) => s.status === 'CHECKED_IN').sort((a, b) => t(a, 'startDatetime') - t(b, 'startDatetime'));
    const earlier = stays.filter((s) => s.status === 'CONFIRMED' && t(s, 'startDatetime') < target && t(s, 'endDatetime') > target);
    // hotelOpsService.lastMoment: a day guest's own last hour, a night guest's check-out time on the last day.
    const lastMoment = (s) => (s.dayStay ? t(s, 'endDatetime') : Date.parse(`${s.endDatetime.slice(0, 10)}T${hotelSettings.checkOutTime || '23:59'}:00.000Z`));
    const enrich = (s) => ({ ...withRoom(s), ...withGuest(s), ...stayKind(s), lateDeparture: s.status === 'CHECKED_IN' && Date.now() > lastMoment(s), otherDates: null });
    return {
      date: new Date(target).toISOString(), arrivals: arrivals.length, departures: departures.length, inHouse: inHouse.length,
      availableRooms: rooms.filter((r) => r.status === 'AVAILABLE').length,
      expectedEarlier: earlier.length, expectedEarlierList: earlier.map(enrich),
      arrivalList: arrivals.map(enrich), departureList: departures.map(enrich), inHouseList: inHouse.map(enrich),
    };
  };
  const board = () => {
    const withEmployee = (t) => {
      const e = t.employeeId ? employeeById(t.employeeId) : null;
      const { user, ...scalars } = e || {};
      const reviewed = !q.has('legacyChecklist') && t.status === 'IN_PROGRESS' && t.checklistItems?.length &&
        t.checklistItems.every(item => item.task?.trim() && typeof item.done === 'boolean');
      return { ...t, ...(reviewed && { checklistVersion: t.updatedAt }),
        room: roomById(t.roomId), employee: e ? { ...scalars, user: { username: user.username } } : null };
    };
    // [status, ordered by, direction, rows taken, with employee] as getHousekeepingBoard queries them
    const bucket = (status, key, dir, take, withEmp) => tasks.filter((t) => t.status === status)
      .sort((a, b) => dir * (new Date(a[key] || 0).getTime() - new Date(b[key] || 0).getTime()) || a.id.localeCompare(b.id))
      .slice(0, take).map((t) => (withEmp ? withEmployee(t) : { ...t, room: roomById(t.roomId) }));
    return {
      pending: bucket('PENDING', 'createdAt', 1, Infinity, false),
      inProgress: bucket('IN_PROGRESS', 'startedAt', 1, Infinity, true),
      completed: bucket('COMPLETED', 'completedAt', -1, Infinity, true),
      inspected: bucket('INSPECTED', 'inspectedAt', -1, 20, false),
      failed: bucket('FAILED', 'inspectedAt', -1, Infinity, false),
    };
  };

  // ── The routes ──────────────────────────────────────────────────────────────
  const route = (verb, pattern, feed, answer) => ({ verb, pattern, feed, answer });
  const OPS = '/api/business-os/hotel';
  const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const badSetting = (code, message) => ({ status: 400, body: { success: false, code, message } });
  // services/hotelRates.assertDayStayReady
  const dayStayProblem = (s) => {
    if (s.dayStayFrom && s.dayStayUntil && s.dayStayFrom >= s.dayStayUntil) return badSetting('DAY_HOURS_INVALID', 'A day stay must end later than it begins.');
    if (!s.dayStayOn) return null;
    const missing = [[s.dayStayFrom, 'when a day stay begins'], [s.dayStayUntil, 'when a day stay ends'], [s.checkInTime, 'your check-in time'], [s.checkOutTime, 'your check-out time']]
      .filter(([said]) => !said).map(([, words]) => words);
    if (!missing.length) return null;
    const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
    return badSetting('DAY_STAY_NOT_READY', `To sell rooms for the day, first say ${list}.`);
  };
  const taskRefused = (status, code, message) => ({ status, body: { success: false, code, message } });
  const routes = [
    // ── reads ──
    // routes/businessOSRoutes.js:825 GET /api/business-os/hotel/rooms — requirePermission('hotel.rooms.view'); { success, rooms: [HotelRoom] } ordered floor, roomNumber; honours ?status ?roomType ?locationId; ?floor reaches an Int column as text and Prisma refuses it (400)
    route('GET', new RegExp(`^${OPS}/rooms$`), 'hotel-rooms', gate(['hotel.rooms.view'], (m, b, url) => {
      const p = qs(url);
      if (p.has('floor')) return invalid('Invalid `prisma.hotelRoom.findMany()` invocation: Argument `floor`: Invalid value provided. Expected Int, provided String.');
      let list = [...rooms];
      if (p.get('status')) list = list.filter((r) => r.status === p.get('status'));
      if (p.get('roomType')) list = list.filter((r) => r.roomType === p.get('roomType'));
      if (p.get('locationId')) list = list.filter((r) => r.locationId === p.get('locationId'));
      return ok({ success: true, rooms: list.sort(byFloorThenNumber) });
    })),
    // routes/businessOSRoutes.js:846 GET /api/business-os/hotel/room-rack — requirePermission('hotel.rooms.view'); { success, rack: [HotelRoom + reservation|null, isOccupied, guestName] } (the key is `rack`, not `data`); ?date defaults to today (UTC)
    route('GET', new RegExp(`^${OPS}/room-rack$`), 'hotel-rack', gate(['hotel.rooms.view'], (m, b, url) => {
      const date = qs(url).get('date') || new Date().toISOString().split('T')[0];
      const rack = rackFor(date);
      return rack ? ok({ success: true, rack }) : invalid(`Invalid \`prisma.reservation.findMany()\` invocation: ${PRISMA_DATE}`);
    })),
    // routes/businessOSRoutes.js:975 GET /api/business-os/hotel/housekeeping/templates — requirePermission('hotel.housekeeping.manage'); { success, templates: { TASK_TYPE: [string] } } grouped from HotelHousekeepingTemplate
    route('GET', new RegExp(`^${OPS}/housekeeping/templates$`), 'hk-templates', gate(['hotel.housekeeping.manage'], () => {
      const grouped = {};
      [...templateRows].sort((a, b) => a.taskType.localeCompare(b.taskType)).forEach((t) => { (grouped[t.taskType] ||= []).push(...t.checklistItems); });
      return ok({ success: true, templates: grouped });
    })),
    // routes/businessOSRoutes.js:904 GET /api/business-os/hotel/rate-calendar — requirePermission('hotel.rates.manage'); { data: { roomTypes, calendar: [{ date, isWeekend, cells: { TYPE: { price, hasOverride, overrideNote, overrideId } } }] } } (no `success`, no `overrides`); ?days default 14
    route('GET', new RegExp(`^${OPS}/rate-calendar$`), 'hotel-rates', gate(['hotel.rates.manage'], (m, b, url) => ok({ data: rateCalendar(parseInt(qs(url).get('days'), 10) || 14) }))),
    // routes/businessOSRoutes.js GET /api/business-os/hotel/settings — requirePermission(['hotel.rates.manage','settings.manage','hotel.front_desk.manage']); { success, settings }
    route('GET', new RegExp(`^${OPS}/settings$`), 'hotel-settings', gate(['hotel.rates.manage', 'settings.manage', 'hotel.front_desk.manage'], () => ok({ success: true, settings: { ...hotelSettings } }))),
    // PUT the same path — requirePermission(['hotel.rates.manage','settings.manage']); what is not sent stays as it is, null clears a time
    route('PUT', new RegExp(`^${OPS}/settings$`), 'hotel-settings-save', gate(['hotel.rates.manage', 'settings.manage'], (m, body) => {
      for (const k of ['weekendPriceOn', 'dayStayOn']) if (body[k] !== undefined && typeof body[k] !== 'boolean') return badSetting('INVALID_SWITCH', 'Say true or false.');
      if (body.weekendNights !== undefined && !(Array.isArray(body.weekendNights) && body.weekendNights.length && body.weekendNights.every((n) => Number.isInteger(n) && n >= 0 && n <= 6))) return badSetting('INVALID_WEEKEND', 'Choose at least one night of the week.');
      for (const k of ['checkInTime', 'checkOutTime', 'dayStayFrom', 'dayStayUntil']) if (body[k] != null && !HHMM.test(body[k])) return badSetting('INVALID_TIME', 'Send the time as 14:00.');
      const next = { ...hotelSettings };
      Object.keys(next).forEach((k) => { if (body[k] !== undefined) next[k] = body[k]; });
      const problem = dayStayProblem(next);
      if (problem) return problem;
      hotelSettings = next;
      return ok({ success: true, settings: { ...hotelSettings } });
    })),
    // routes/businessOSRoutes.js PUT /api/business-os/hotel/room-price — requirePermission('hotel.rates.manage'); { kind: NIGHT|WEEKEND|DAY, roomId | roomType | allRooms, priceGhs | clear }; { success, data: { kind, count, priceGhs, cleared, roomId, roomType } }
    route('PUT', new RegExp(`^${OPS}/room-price$`), 'hotel-room-price', gate(['hotel.rates.manage'], (m, body) => {
      const field = { NIGHT: 'basePriceGhs', WEEKEND: 'weekendPriceGhs', DAY: 'dayPriceGhs' }[body.kind];
      if (!field) return badSetting('INVALID_KIND', 'Say which price: NIGHT, WEEKEND or DAY.');
      if (body.clear === true && body.kind === 'NIGHT') return badSetting('PRICE_REQUIRED', 'A room always has a price for a night. Change it instead.');
      const badGhs = ghsProblem(body, ['priceGhs']);
      if (badGhs) return invalid(badGhs);
      const priceGhs = body.clear === true ? null : ghsText(body.priceGhs);
      if (body.clear !== true && !priceGhs) return badSetting('PRICE_REQUIRED', 'Set the price in cedis.');
      const list = rooms.filter((r) => (body.allRooms === true ? true : body.roomId ? r.id === body.roomId : r.roomType === body.roomType));
      list.forEach((r) => { r[field] = priceGhs; });
      return ok({ success: true, data: { kind: body.kind, count: list.length, priceGhs, cleared: body.clear === true, roomId: body.roomId || null, roomType: body.roomType || null } });
    })),
    // routes/businessOSRoutes.js:400 GET /api/business-os/employees — requirePermission('employees.view'); { success, employees: [BusinessEmployee + user { id, username, email }] } ordered status, role, hireDate desc; honours ?role ?status
    route('GET', /^\/api\/business-os\/employees$/, 'hotel-employees', gate(['employees.view'], (m, b, url) => {
      const p = qs(url);
      let list = employees.filter((e) => (!p.get('role') || e.role === p.get('role')) && (!p.get('status') || e.status === p.get('status')));
      list = [...list].sort((a, c) => (STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(c.status)) || (ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(c.role)) || (new Date(c.hireDate) - new Date(a.hireDate)));
      return ok({ success: true, employees: list });
    })),
    // routes/businessRoutes.js:236 GET /api/business/checkin/recent — protect, forCheckIns (owner, staff holding a reservations or front-desk right, or a scoped admin; else 403 "You do not have permission to see this business's check-ins."); a BARE ARRAY of CHECKED_IN rows { id, reservationRef, customerId, startDatetime, partySize, amountUsdc, currency, amountGhs, checkedInAt, updatedAt }, latest arrival first, nulls last; ?limit 1-100 (20), ?skip
    route('GET', /^\/api\/business\/checkin\/recent$/, 'checkins', (m, b, url) => {
      if (!holds(...RESERVATION_READ)) return { status: 403, body: { success: false, message: "You do not have permission to see this business's check-ins." } };
      const p = qs(url);
      const limit = Math.min(Math.max(parseInt(p.get('limit'), 10) || 20, 1), 100);
      const skip = Math.max(parseInt(p.get('skip'), 10) || 0, 0);
      const rows = stays.filter((s) => s.status === 'CHECKED_IN')
        .sort((a, c) => ((c.checkedInAt ? new Date(c.checkedInAt).getTime() : -Infinity) - (a.checkedInAt ? new Date(a.checkedInAt).getTime() : -Infinity)) || (new Date(c.updatedAt) - new Date(a.updatedAt)))
        .slice(skip, skip + limit)
        .map((s) => ({ id: s.id, reservationRef: s.reservationRef, customerId: s.customerId, startDatetime: s.startDatetime, partySize: s.partySize, amountUsdc: s.amountUsdc, currency: s.currency, amountGhs: s.amountGhs, checkedInAt: s.checkedInAt, updatedAt: s.updatedAt }));
      return ok(rows);
    }),
    // routes/marketplaceRoutes.js:139 GET /api/marketplace/checkin/search?azamanId= — protect; 400 'azamanId required'; owner or staff with reservations.manage find the business, anyone else is answered 400 'Business profile not found.'; { customer, reservations: [Reservation + paid], idCheckAllowed } (no `success`), plus transitBookings and boardingPolicy for the owner
    route('GET', /^\/api\/marketplace\/checkin\/search$/, 'checkin-search', (m, b, url) => {
      const azamanId = qs(url).get('azamanId');
      if (!azamanId) return invalid('azamanId required');
      const a = checkInActor();
      return searchByAzamanId(azamanId, a.ownerOk, a.transit);
    }),
    // controllers/reservationController.js:446 GET /api/reservations/policy/penalties — protect; anyone acting for the business (owner, or an employee holding any right), else 404 'Business profile not found.' (an admin is never an actor); { success, terms: { lateCancelHours, lateCancelBps, noShowBps }, limits: { maxLateCancelBps, maxNoShowBps }, maxLateCancelHours: 168 }
    route('GET', /^\/api\/reservations\/policy\/penalties$/, 'stay-terms', () => (actor()
      ? ok({ success: true, terms: { ...stayTerms }, limits: { ...limits }, maxLateCancelHours: 168 })
      : notFound('Business profile not found.'))),
    // controllers/reservationController.js:486 GET /api/reservations/policy/checkin — protect; same actor rule, 404 'Business profile not found.'; { success, policy: { allowIdCheck } }
    route('GET', /^\/api\/reservations\/policy\/checkin$/, 'stay-checkin', () => (actor()
      ? ok({ success: true, policy: { allowIdCheck } })
      : notFound('Business profile not found.'))),

    // ── rooms ──
    // routes/businessOSRoutes.js:832 POST /api/business-os/hotel/rooms — requirePermission('hotel.rooms.manage'); 201 { success, room }; createRoom reads { roomNumber, floor, roomType, basePrice, capacity, amenities, description, locationId } and nothing else (bedConfig, weekendPriceUsdc, notes, status are dropped); a body with basePriceUsdc only makes basePriceUsdc NaN and Prisma refuses (400, message text approximated)
    route('POST', new RegExp(`^${OPS}/rooms$`), 'hotel-room-create', gate(['hotel.rooms.manage'], (m, body) => {
      const badGhs = ghsProblem(body, ['basePriceGhs', 'weekendPriceGhs', 'dayPriceGhs']);
      if (badGhs) return invalid(badGhs);
      const basePrice = Number.parseFloat(body.basePrice);
      if (rooms.some((r) => r.roomNumber === body.roomNumber)) return invalid('Invalid `prisma.hotelRoom.create()` invocation: Unique constraint failed on the fields: (`businessProfileId`,`roomNumber`)');
      const room = { ...makeRoom(rooms.length + 100, body.roomNumber, body.floor ?? null, body.roomType, 'AVAILABLE', Number.isFinite(basePrice) && basePrice > 0 ? basePrice : 0, null, { capacity: body.capacity ?? 2, amenities: body.amenities ?? [], baseGhs: ghsText(body.basePriceGhs), weekendGhs: ghsText(body.weekendPriceGhs), dayGhs: ghsText(body.dayPriceGhs) }), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      rooms.push(room);
      return created({ success: true, room });
    })),
    // routes/businessOSRoutes.js:839 PATCH /api/business-os/hotel/rooms/:id/status — requirePermission('hotel.rooms.manage'); { success, room }; 400 'Invalid room status.' / 'Room not found.' / a held room cannot go AVAILABLE / OCCUPIED needs a holding reservation
    route('PATCH', new RegExp(`^${OPS}/rooms/([^/]+)/status$`), 'hotel-room-status', gate(['hotel.rooms.manage'], (m, body) => {
      if (!['AVAILABLE', 'OCCUPIED', 'DIRTY', 'CLEANING', 'MAINTENANCE', 'RESERVED'].includes(body.status)) return invalid('Invalid room status.');
      const room = roomById(m[1]);
      if (!room) return invalid('Room not found.');
      if (room.currentReservationId && body.status === 'AVAILABLE') return invalid('Room is held by a checked-in reservation — release it through checkout or a room move before marking it available.');
      if (!room.currentReservationId && body.status === 'OCCUPIED') return invalid('Room has no checked-in reservation — OCCUPIED is set exclusively by check-in, walk-in, and room moves.');
      Object.assign(room, { status: body.status, ...(body.notes !== undefined ? { notes: body.notes } : {}), updatedAt: new Date().toISOString() });
      return ok({ success: true, room });
    })),
    // routes/businessOSRoutes.js:942 PATCH /api/business-os/hotel/rooms/:id — requirePermission('hotel.rooms.manage'); { data: room }; a body carrying `status` is refused 400 'Room status cannot be set through generic room updates; use the room status authority.'
    route('PATCH', new RegExp(`^${OPS}/rooms/([^/]+)$`), 'hotel-room-update', gate(['hotel.rooms.manage'], (m, body) => {
      if (body.status !== undefined) return invalid('Room status cannot be set through generic room updates; use the room status authority.');
      const room = roomById(m[1]);
      if (!room) return invalid('Room not found.');
      ['roomNumber', 'roomType', 'floor', 'capacity', 'bedConfig', 'basePriceUsdc', 'weekendPriceUsdc', 'amenities', 'notes'].forEach((k) => { if (body[k] !== undefined) room[k] = body[k]; });
      if (body.basePrice) room.basePriceUsdc = parseFloat(body.basePrice);
      if (body.weekendPrice) room.weekendPriceUsdc = parseFloat(body.weekendPrice);
      const badGhs = ghsProblem(body, ['basePriceGhs', 'weekendPriceGhs', 'dayPriceGhs']);
      if (badGhs) return invalid(badGhs);
      if (body.dayPriceGhs !== undefined) room.dayPriceGhs = ghsText(body.dayPriceGhs);
      // Cedi rates: undefined leaves them, null or '' clears them (parseGhsRate).
      if (body.basePriceGhs !== undefined) room.basePriceGhs = ghsText(body.basePriceGhs);
      if (body.weekendPriceGhs !== undefined) room.weekendPriceGhs = ghsText(body.weekendPriceGhs);
      room.updatedAt = new Date().toISOString();
      return ok({ data: room });
    })),
    // routes/businessOSRoutes.js:950 POST /api/business-os/hotel/rooms/bulk — requirePermission('hotel.rooms.manage'); { data: { count } } (createMany, duplicates of roomNumber skipped, so count can be 0); 400 'A valid room number range is required.' / over 500
    route('POST', new RegExp(`^${OPS}/rooms/bulk$`), 'hotel-room-bulk', gate(['hotel.rooms.manage'], (m, body) => {
      const start = Number.parseInt(body.startNumber, 10);
      const end = Number.parseInt(body.endNumber, 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return invalid('A valid room number range is required.');
      if (end - start + 1 > 500) return invalid('Bulk room creation is limited to 500 rooms at a time.');
      let count = 0;
      for (let n = start; n <= end; n += 1) {
        if (rooms.some((r) => r.roomNumber === String(n))) continue;
        rooms.push({ ...makeRoom(rooms.length + 100, String(n), body.floor ? parseInt(body.floor, 10) : null, body.roomType || 'STANDARD', 'AVAILABLE', parseFloat(body.basePrice) || 0, body.weekendPrice ? parseFloat(body.weekendPrice) : null, { capacity: parseInt(body.capacity, 10) || 2, baseGhs: ghsText(body.basePriceGhs), weekendGhs: ghsText(body.weekendPriceGhs) }), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        count += 1;
      }
      return ok({ data: { count } });
    })),
    // routes/businessOSRoutes.js:927 POST /api/business-os/hotel/rooms/:id/block — requirePermission('hotel.rooms.manage'); { data: HotelRoomBlock }; only writes the block row: the room's status does not change
    route('POST', new RegExp(`^${OPS}/rooms/([^/]+)/block$`), 'hotel-room-block', gate(['hotel.rooms.manage'], (m, body) => {
      const room = roomById(m[1]);
      if (!room) return invalid('Room not found.');
      const s = new Date(body.startDate);
      const e = new Date(body.endDate);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return invalid('Invalid `prisma.hotelRoomBlock.create()` invocation: Provided Date object is invalid. Expected Date.');
      const block = { id: uuid(NS.block, blocks.length + 1), roomId: room.id, startDate: `${s.toISOString().slice(0, 10)}T00:00:00.000Z`, endDate: `${e.toISOString().slice(0, 10)}T00:00:00.000Z`, reason: body.reason ?? null, createdBy: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      blocks.push(block);
      return ok({ data: block });
    })),
    // routes/businessOSRoutes.js:912 POST /api/business-os/hotel/rate-calendar — requirePermission('hotel.rates.manage'); { data: HotelRateOverride } upserted on (roomType, date); no validation beyond the date
    route('POST', new RegExp(`^${OPS}/rate-calendar$`), 'hotel-rate-set', gate(['hotel.rates.manage'], (m, body) => {
      const d = new Date(body.date);
      if (Number.isNaN(d.getTime())) return invalid('Invalid `prisma.hotelRateOverride.findFirst()` invocation: Provided Date object is invalid. Expected Date.');
      const dateIso = `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;
      const roomType = body.roomType || null;
      const badGhs = ghsProblem(body, ['priceGhs']);
      if (badGhs) return invalid(badGhs);
      const priceGhs = ghsText(body.priceGhs);
      const usdc = parseFloat(body.priceUsdc);
      if (!priceGhs && !(usdc > 0)) return invalid('Set the price for that night in cedis.');
      let row = overrides.find((o) => o.roomType === roomType && o.roomId === null && o.date === dateIso);
      if (row) Object.assign(row, { priceUsdc: usdc > 0 ? usdc : null, priceGhs, note: body.note ?? row.note, updatedAt: new Date().toISOString() });
      else {
        row = { id: uuid(NS.rate, overrides.length + 1), businessProfileId: BIZ, roomType, roomId: null, date: dateIso, priceUsdc: usdc > 0 ? usdc : null, priceGhs, note: body.note ?? null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        overrides.push(row);
      }
      return ok({ data: row });
    })),

    // ── housekeeping ──
    // routes/businessOSRoutes.js:1012 POST /api/business-os/hotel/housekeeping — requirePermission('hotel.housekeeping.manage'); the handler reads `businessProfileId`, a name that does not exist in it (the variable is bpId, line 1016), so it throws a ReferenceError before anything is written: wrap() answers 400 { success: false, message: 'businessProfileId is not defined' } to every caller
    route('POST', new RegExp(`^${OPS}/housekeeping$`), 'hk-create', gate(['hotel.housekeeping.manage'], () => invalid('businessProfileId is not defined'))),
    // routes/businessOSRoutes.js:862 POST /api/business-os/hotel/housekeeping/:id/assign — requirePermission('hotel.housekeeping.manage'); { success, task } (scalars only); employee must be HOUSEKEEPER, MANAGER or SUPERVISOR; assigning also sets status IN_PROGRESS and startedAt
    route('POST', new RegExp(`^${OPS}/housekeeping/([^/]+)/assign$`), 'hk-assign', gate(['hotel.housekeeping.manage'], (m, body) => {
      const e = employeeById(body.employeeId);
      if (!e) return invalid('Employee not found.');
      if (!['HOUSEKEEPER', 'MANAGER', 'SUPERVISOR'].includes(e.role)) return invalid('Only housekeepers, supervisors, or managers can be assigned.');
      const t = taskById(m[1]);
      if (!t) return invalid('Task not found.');
      Object.assign(t, { employeeId: e.id, userId: e.userId, status: 'IN_PROGRESS', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      return ok({ success: true, task: t });
    })),
    // routes/businessOSHotelStaffRoutes.js POST /api/business-os/hotel/housekeeping/:id/take — requirePermission('hotel.housekeeping.manage'); hotelStaffService.takeTask: a task nobody has goes to the caller (the owner has no employee row) and starts; else 409 TASK_TAKEN; { success, data }
    route('POST', new RegExp(`^${OPS}/housekeeping/([^/]+)/take$`), 'hk-take', gate(['hotel.housekeeping.manage'], (m) => {
      if (who.isAdmin) return taskRefused(403, 'NOT_ON_THE_TEAM', "Only a member of this hotel's team has rooms to look after.");
      const t = taskById(m[1]);
      if (!t) return taskRefused(404, 'TASK_NOT_FOUND', 'Task not found.');
      const needsRework = t.status === 'IN_PROGRESS' && t.inspectionPassed === false;
      if (t.employeeId || t.userId != null || (t.status !== 'PENDING' && !needsRework)) return taskRefused(409, 'TASK_TAKEN', 'Someone else has this one, or it is done already.');
      Object.assign(t, { employeeId: who.employee?.id ?? null, userId: who.user.id, status: 'IN_PROGRESS', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      const { id, roomNumber, floor, status, roomType } = roomById(t.roomId);
      return ok({ success: true, data: {
        id: t.id, taskType: t.taskType, status: t.status, priority: t.priority, description: t.description,
        checklistItems: t.checklistItems, beforePhotoUrl: t.beforePhotoUrl, afterPhotoUrl: t.afterPhotoUrl,
        createdAt: t.createdAt, startedAt: t.startedAt, completedAt: t.completedAt, mine: true,
        forGuest: Boolean(t.reservationId), needsRework, inspectionReason: needsRework ? t.inspectionNote : null,
        room: { id, roomNumber, floor, status, roomType },
      } });
    })),
    // routes/businessOSRoutes.js PATCH /api/business-os/hotel/housekeeping/:id/checklist — requirePermission('hotel.housekeeping.manage'); hotelOpsService.updateChecklist reads ONLY { itemIndex, done }, answers 409 NOT_YOUR_TASK unless the task's userId is the caller's and it is IN_PROGRESS, 400 INVALID_CHECKLIST_ITEM for a bad item or state, and flips the task to COMPLETED when every item is done; { success, task }
    route('PATCH', new RegExp(`^${OPS}/housekeeping/([^/]+)/checklist$`), 'hk-checklist', gate(['hotel.housekeeping.manage'], (m, body) => {
      const t = taskById(m[1]);
      if (!t) return invalid('Task not found.');
      if (t.userId !== who.user.id || t.status !== 'IN_PROGRESS') return taskRefused(409, 'NOT_YOUR_TASK', 'The task changed or is no longer yours. Refresh your rooms.');
      const { itemIndex, done } = body;
      if (!Number.isInteger(itemIndex) || !t.checklistItems[itemIndex] || typeof done !== 'boolean') return taskRefused(400, 'INVALID_CHECKLIST_ITEM', 'Choose a checklist item and its checked state.');
      const list = [...t.checklistItems];
      list[itemIndex] = { ...list[itemIndex], done };
      const allDone = list.every((item) => item.done);
      Object.assign(t, { checklistItems: list, ...(allDone ? { status: 'COMPLETED', completedAt: new Date().toISOString() } : {}), updatedAt: new Date().toISOString() });
      return ok({ success: true, task: t });
    })),
    // routes/businessOSRoutes.js POST /api/business-os/hotel/housekeeping/:id/complete — requirePermission('hotel.housekeeping.manage'); hotelStaffService.completeTask: { success, task }. On a COMPLETED task with nothing to add it only repeats the room step, for anyone on the team; otherwise 409 NOT_YOUR_TASK unless the task is the caller's and IN_PROGRESS. notes are added to the description, photoProofUrl -> afterPhotoUrl; a room in CLEANING with no holding stay becomes AVAILABLE
    route('POST', new RegExp(`^${OPS}/housekeeping/([^/]+)/complete$`), 'hk-complete', gate(['hotel.housekeeping.manage'], (m, body) => {
      if (who.isAdmin) return taskRefused(403, 'NOT_ON_THE_TEAM', "Only a member of this hotel's team has rooms to look after.");
      const t = taskById(m[1]);
      if (!t) return taskRefused(404, 'TASK_NOT_FOUND', 'Task not found.');
      const notes = String(body.notes ?? '').trim();
      if (t.status !== 'COMPLETED' || notes || body.photoProofUrl || body.checklistReview) {
        if (t.userId !== who.user.id || t.status !== 'IN_PROGRESS') return taskRefused(409, 'NOT_YOUR_TASK', 'Only a task you have started can be finished here.');
        if (body.checklistReview !== undefined) {
          const { version, roomId, items } = body.checklistReview;
          if (!Array.isArray(items) || !items.length || !items.every(row => row.done === true && row.task?.trim())) {
            return taskRefused(400, 'INVALID_CHECKLIST_REVIEW', 'Check every item before finishing.');
          }
          if (version !== t.updatedAt || roomId !== t.roomId || items.length !== t.checklistItems.length ||
              t.checklistItems.some((item, i) => item.task.trim() !== items[i].task.trim())) {
            return taskRefused(409, 'HOUSEKEEPING_CHANGED', 'The task changed. Refresh your rooms and review it again.');
          }
          t.checklistItems = t.checklistItems.map(item => ({ ...item, done: true }));
        }
        Object.assign(t, {
          status: 'COMPLETED', completedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          ...(body.photoProofUrl ? { afterPhotoUrl: body.photoProofUrl } : {}), ...(notes ? { description: [t.description, notes].filter(Boolean).join(' · ') } : {}),
        });
      }
      const room = roomById(t.roomId);
      if (room.status === 'CLEANING' && !room.currentReservationId) room.status = 'AVAILABLE';
      return ok({ success: true, task: t });
    })),
    // routes/businessOSRoutes.js POST /api/business-os/hotel/housekeeping/:id/inspect — requirePermission('hotel.housekeeping.inspect') (a housekeeper does not hold it); hotelOpsService.inspectCompletedTask: { success, task }; passed -> INSPECTED, failed -> IN_PROGRESS again and needs a reason (400 REASON_REQUIRED); 409 NOT_READY_TO_INSPECT unless the task is COMPLETED
    route('POST', new RegExp(`^${OPS}/housekeeping/([^/]+)/inspect$`), 'hk-inspect', gate(['hotel.housekeeping.inspect'], (m, body) => {
      const { passed } = body;
      const reason = String(body.notes ?? '').trim();
      if (typeof passed !== 'boolean') return taskRefused(400, 'INSPECTION_RESULT_REQUIRED', 'Say whether the task passed or failed.');
      if (body.notes != null && typeof body.notes !== 'string') return taskRefused(400, 'INVALID_NOTE', 'The inspection note must be text.');
      if (!passed && !reason) return taskRefused(400, 'REASON_REQUIRED', 'Say why it failed, so it can be put right.');
      if (reason.length > 500) return taskRefused(400, 'NOTE_TOO_LONG', 'Keep it under 500 characters.');
      const t = taskById(m[1]);
      if (!t) return taskRefused(404, 'TASK_NOT_FOUND', 'Task not found.');
      if (t.status !== 'COMPLETED' || (body.expectedCompletedAt !== undefined && (!t.completedAt || t.completedAt !== body.expectedCompletedAt))) {
        return taskRefused(409, 'NOT_READY_TO_INSPECT', 'Only a finished task that has not been inspected yet can be inspected.');
      }
      const now = new Date().toISOString();
      Object.assign(t, { status: passed ? 'INSPECTED' : 'IN_PROGRESS', inspectedAt: now, updatedAt: now, inspectionNote: reason || null, inspectionPassed: passed });
      return ok({ success: true, task: t });
    })),

    // ── front desk ──
    // routes/businessOSRoutes.js POST /api/business-os/hotel/front-desk/walk-in — requirePermission('hotel.front_desk.manage'); { data: Reservation + kind, from, until } (status CHECKED_IN); services/hotelWalkIn.createWalkIn reads { customerId (a user id) or guestName and guestPhone, phone, roomId, stay (NIGHT or DAY), nights, depositGhs, depositUsdc, notes }; nights are kept midnight to midnight, a day until the hotel's last hour
    route('POST', new RegExp(`^${OPS}/front-desk/walk-in$`), 'walkin', gate(['hotel.front_desk.manage'], (m, body) => {
      const { customerId, guestName, guestPhone, phone, roomId, nights, depositUsdc, depositGhs, notes } = body;
      const dayStay = body.stay === 'DAY';
      const badGhs = ghsProblem(body, ['depositGhs']);
      if (badGhs) return invalid(badGhs);
      if (!customerId && !String(guestName || '').trim()) return badSetting('GUEST_REQUIRED', 'Say who the guest is: their Azaman account, or their name.');
      const room = roomById(roomId);
      const customer = customerId ? guestById(customerId) : null;
      if (!room) return invalid('Room not found');
      if (customerId && !customer) return invalid('Customer not found.');
      if (room.status !== 'AVAILABLE') return invalid('Room is not available');
      if (dayStay && !hotelSettings.dayStayOn) return conflict('DAY_STAY_OFF', 'This hotel does not sell rooms for the day.');
      if (dayStay && !room.dayPriceGhs) return conflict('NO_PRICE', 'This room is not sold for the day.');
      const n = Math.max(1, parseInt(nights, 10) || 1);
      const arrived = new Date().toISOString();
      const start = dayStay ? arrived : day(0);
      const end = dayStay ? `${arrived.slice(0, 10)}T${hotelSettings.dayStayUntil}:00.000Z` : day(n);
      const cost = dayStay ? Number(room.dayPriceGhs) / 10 : room.basePriceGhs ? Number(room.basePriceGhs) * n / 10 : room.basePriceUsdc * n;
      const stay = {
        ...makeStay(stays.length + 100, { ref: `RES-${(0xA5C3E1 + stays.length * 7919).toString(16).toUpperCase().padStart(16, '0')}`, cust: customerId ?? null, room: room.roomNumber, status: 'CHECKED_IN', start, end, party: 1, amount: cost, legacy: !dayStay && !room.basePriceGhs, deposit: depositGhs ? Number(depositGhs) / 10 : depositUsdc ? Number(depositUsdc) : 0, checkedInAt: arrived, customerNotes: `Phone: ${phone || 'N/A'}. ${notes || ''}`.trim(), meta: { channel: 'FRONT_DESK', phone } }),
        createdAt: arrived, updatedAt: arrived, dayStay, ...(customerId ? {} : { guestName: String(guestName).trim(), guestPhone: guestPhone || null }),
        kind: dayStay ? 'DAY' : 'NIGHT', from: dayStay ? start.slice(11, 16) : null, until: dayStay ? end.slice(11, 16) : null,
      };
      stays.push(stay);
      Object.assign(room, { status: 'OCCUPIED', currentReservationId: stay.id, checkedInAt: arrived, checkoutDueAt: end });
      return ok({ data: stay });
    })),
    // routes/businessOSRoutes.js:966 POST /api/business-os/hotel/front-desk/:reservationId/move-room — requirePermission('hotel.front_desk.manage'); { data: { ok: true, reservation } }; the old room goes DIRTY, the new one OCCUPIED; 400 'Reservation not found' / 'New room not found' / 'New room is not available' / 'Reservation is already assigned to this room.'
    route('POST', new RegExp(`^${OPS}/front-desk/([^/]+)/move-room$`), 'moveroom', gate(['hotel.front_desk.manage'], (m, body) => {
      if (!body.newRoomId || typeof body.newRoomId !== 'string') return invalid('A target room id is required.');
      const s = stayById(m[1]);
      if (!s) return invalid('Reservation not found');
      const origin = s.serviceItemId;
      if (origin === body.newRoomId) return invalid('Reservation is already assigned to this room.');
      const target = roomById(body.newRoomId);
      if (!target) return invalid('New room not found');
      if (target.status !== 'AVAILABLE') return invalid('New room is not available');
      Object.assign(s, { serviceItemId: target.id, metadata: { ...(s.metadata || {}), movedFrom: origin, moveReason: body.reason }, updatedAt: new Date().toISOString() });
      Object.assign(target, { status: 'OCCUPIED', currentReservationId: s.id, checkedInAt: s.checkedInAt || new Date().toISOString(), checkoutDueAt: s.endDatetime });
      const old = origin ? roomById(origin) : null;
      if (old && old.currentReservationId === s.id) Object.assign(old, { status: 'DIRTY', currentReservationId: null });
      return ok({ data: { ok: true, reservation: s } });
    })),

    // ── reservations (the legacy owner-style lifecycle) ──
    // routes/businessOSStayFolioRoutes.js GET /api/business-os/hotel/stay-extras — requirePermission(['hotel.rates.manage','hotel.front_desk.manage']); { success, data: { lateCheckout: { priceGhs, until } | null, earlyCheckIn: { priceGhs, from } | null } }
    route('GET', new RegExp(`^${OPS}/stay-extras$`), 'stay-extras', gate(['hotel.rates.manage', 'hotel.front_desk.manage'], () => ok({ success: true, data: stayExtras }))),
    // PUT .../stay-extras — hotel.rates.manage; services/stayRequestService.setHotelExtras: a price above 0 as an exact cedi string, a time HH:MM, or null
    route('PUT', new RegExp(`^${OPS}/stay-extras$`), 'stay-extras-save', gate(['hotel.rates.manage'], (m, body) => {
      const read = (o, key, what) => {
        if (o == null) return { v: null };
        if (typeof o.priceGhs !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(o.priceGhs.trim()) || !(Number(o.priceGhs) > 0)) {
          return { e: invalid(`The ${what} price is an exact cedi amount above 0, like 150 or 150.50, sent as a string.`, { code: 'INVALID_PRICE' }) };
        }
        if (typeof o[key] !== 'string' || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(o[key])) return { e: invalid(`The ${what} time is a time of day, like 14:00.`, { code: 'INVALID_TIME' }) };
        return { v: { priceGhs: Number(o.priceGhs).toFixed(2), [key]: o[key] } };
      };
      const l = read(body.lateCheckout, 'until', 'late checkout');
      if (l.e) return l.e;
      const e = read(body.earlyCheckIn, 'from', 'early check-in');
      if (e.e) return e.e;
      stayExtras = { lateCheckout: l.v, earlyCheckIn: e.v };
      return ok({ success: true, data: stayExtras });
    })),
    // routes/businessOSStayFolioRoutes.js GET /api/business-os/hotel/stays/:reservationId/bill — requirePermission('hotel.folio.view'); { success, data: bill }
    route('GET', new RegExp(`^${OPS}/stays/([^/]+)/bill$`), 'room-bill', gate(['hotel.folio.view'], (m) => {
      const s = folioStay(m[1]);
      return s ? ok({ success: true, data: billView(s) }) : notThisStay;
    })),
    route('POST', new RegExp(`^${OPS}/stays/([^/]+)/open$`), 'room-bill-open', gate(['hotel.folio.post'], (m, body) => {
      if (!holds('hotel.folio.view')) return denied(['hotel.folio.view']);
      if (!folioOn) return folioOff;
      const s = folioStay(m[1]);
      if (!s) return notThisStay;
      if (body.roomId !== s.serviceItemId || !openBill(s)) return notCheckedIn;
      return ok({ success: true, data: billView(s) });
    })),
    // The reviewed route returns only line identity. The client must read back the bill.
    route('POST', new RegExp(`^${OPS}/stays/([^/]+)/charges/reviewed$`), 'room-bill-charge', gate(['hotel.folio.post'], (m, body, url, headers) => {
      if (!holds('hotel.folio.view')) return denied(['hotel.folio.view']);
      if (!folioOn) return folioOff;
      const s = folioStay(m[1]);
      if (!s) return notThisStay;
      const h = new Headers(headers);
      const key = h.get('Idempotency-Key');
      if (h.get('x-azaman-business') !== BIZ || !key) return invalid('The workplace and request key are required.');
      const fingerprint = JSON.stringify([s.id, body]);
      const prior = roomReceipts.get(key);
      if (prior) return prior.fingerprint === fingerprint ? prior.answer : invalid('The request changed.');
      const b = bills[s.id];
      if (!b || b.status !== 'OPEN' || s.status !== 'CHECKED_IN' || s.serviceItemId !== body.expectedRoomId
          || b.tabId !== body.expectedTabId || body.expectedTotalGhs !== (b.items.length ? billView(s).totals.totalGhs : null)
          || JSON.stringify(body.expectedItemIds) !== JSON.stringify(b.items.map((i) => i.id).sort())) return billClosed;
      if (!body.name || !/^\d{1,9}\.\d{2}$/.test(body.priceGhs) || !Number.isInteger(body.quantity)
          || body.quantity < 1 || body.quantity > 99) return invalid('Check the charge.');
      const itemId = `rb-${++lineSeq}`;
      b.items.push(billLine(itemId, body.name, Number(body.priceGhs) * body.quantity, { quantity: body.quantity }));
      const charge = { reservationId: s.id, roomId: s.serviceItemId, tabId: b.tabId, itemId };
      const answer = { status: 201, body: { success: true, charge } };
      roomReceipts.set(key, { fingerprint, answer });
      return answer;
    })),
    // POST .../charges { name, priceGhs (exact cedis, a string) | productId, quantity 1-99 } — hotel.folio.post; 201 { success, data: bill }
    route('POST', new RegExp(`^${OPS}/stays/([^/]+)/charges$`), 'room-bill-charge', gate(['hotel.folio.post'], (m, body) => {
      if (!folioOn) return folioOff;
      const s = folioStay(m[1]);
      if (!s) return notThisStay;
      const qty = Number(body.quantity ?? 1);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) return invalid('Quantity must be a whole number from 1 to 99.', { code: 'INVALID_INPUT' });
      if (!String(body.name || '').trim()) return invalid('Say what the charge is for.', { code: 'INVALID_INPUT' });
      if (typeof body.priceGhs !== 'string' || !/^\d+(\.\d{1,2})?$/.test(body.priceGhs.trim())) {
        return invalid('priceGhs must be an exact GHS amount with at most 2 decimals, sent as a string.', { code: 'INVALID_INPUT' });
      }
      const b = openBill(s);
      if (!b) return notCheckedIn;
      if (b.status !== 'OPEN') return billClosed;
      lineSeq += 1;
      b.items.push(billLine(`rb-${lineSeq}`, String(body.name).trim(), Number(body.priceGhs) * qty, { quantity: qty, at: new Date().toISOString() }));
      return { status: 201, body: { success: true, data: billView(s) } };
    })),
    // POST .../charge-table { tabId } — hotel.folio.post; the table's lines move onto the room bill, its tab closes (paymentMethod ROOM); { success, moved, data: bill }
    route('POST', new RegExp(`^${OPS}/stays/([^/]+)/charge-table$`), 'room-bill-table', gate(['hotel.folio.post'], (m, body) => {
      if (!folioOn) return folioOff;
      const s = folioStay(m[1]);
      if (!s) return notThisStay;
      const t = tableTabs.find((x) => x.id === body.tabId);
      if (!t) return { status: 404, body: { success: false, code: 'TAB_NOT_FOUND', message: 'Tab not found.' } };
      if (t.status !== 'OPEN') return { status: 409, body: { success: false, code: 'TAB_NOT_OPEN', message: 'Only a table whose bill has not been brought can be charged to a room.' } };
      const b = openBill(s);
      if (!b) return notCheckedIn;
      if (b.status !== 'OPEN') return billClosed;
      t.items.forEach((i) => b.items.push(billLine(`rb-${i.id}`, i.name, Number(i.lineTotalGhs), { quantity: i.quantity })));
      const moved = t.items.length;
      Object.assign(t, { status: 'CLOSED', paymentMethod: 'ROOM', items: [] });
      return ok({ success: true, moved, data: billView(s) });
    })),
    // POST .../finalize — hotel.folio.settle; the bill is brought (FINALIZED); { success, data: bill }
    route('POST', new RegExp(`^${OPS}/stays/([^/]+)/finalize$`), 'room-bill-finalize', gate(['hotel.folio.settle'], (m) => {
      if (!folioOn) return folioOff;
      const s = folioStay(m[1]);
      if (!s) return notThisStay;
      const b = bills[s.id];
      if (!b) return { status: 404, body: { success: false, code: 'ROOM_BILL_NOT_FOUND', message: 'This stay has no room bill.' } };
      if (b.status !== 'OPEN') return { status: 409, body: { success: false, code: 'BILL_CLOSED', message: 'This room bill has already been brought or settled.' } };
      b.status = 'FINALIZED';
      return ok({ success: true, data: billView(s) });
    })),
    // POST .../settle-cash { cashReceived, tipAmount, idempotencyKey } — hotel.folio.settle; DineInCashCloseService: OPEN only (else 409 TAB_ALREADY_CLOSED), 400 INSUFFICIENT_CASH; ends PAID
    route('POST', new RegExp(`^${OPS}/stays/([^/]+)/settle-cash$`), 'room-bill-cash', gate(['hotel.folio.settle'], (m, body) => {
      if (!folioOn) return folioOff;
      const s = folioStay(m[1]);
      if (!s) return notThisStay;
      const b = bills[s.id];
      if (!b) return { status: 404, body: { success: false, code: 'ROOM_BILL_NOT_FOUND', message: 'This stay has no room bill.' } };
      if (b.status !== 'OPEN') return { status: 409, body: { success: false, code: 'TAB_ALREADY_CLOSED', message: `Tab is ${b.status}, not OPEN.` } };
      const total = billView(s).totals.totalGhs;
      if (body.cashReceived != null && Number(body.cashReceived) < Number(total)) return { status: 400, body: { success: false, code: 'INSUFFICIENT_CASH', message: 'Cash received is less than the bill.' } };
      Object.assign(b, { status: 'PAID', paymentMethod: 'CASH' });
      const change = body.cashReceived != null ? money(Number(body.cashReceived) - Number(total)) : '0.00';
      return ok({ success: true, currency: 'GHS', subtotal: total, taxTotal: '0.00', grandTotal: total, change, data: {
        ...billView(s), businessProfileId: BIZ, reviewedCash: true,
        cashRecord: { match: 'MATCHED', currency: 'GHS', receiptId: 'cash-' + b.tabId,
          amountGhs: total, receivedGhs: body.cashReceived, changeGhs: change },
      } });
    })),
    // controllers/reservationController.js:516 PATCH /api/reservations/:reservationId/checkin — protect; owner or staff with reservations.manage / hotel.front_desk.manage (an admin is refused 403 NOT_PERMITTED); a stay paid in the app is refused 409 QR_CHECKIN_REQUIRED; { success, reservation }; the room and housekeeping are not touched
    route('PATCH', /^\/api\/reservations\/([^/]+)\/checkin$/, 'checkin', (m) => {
      if (!actor(RESERVATION_WORK)) return { status: 403, body: { success: false, code: 'NOT_PERMITTED', message: 'You do not have permission to manage reservations for this business.' } };
      const s = stayById(m[1]);
      if (heldMoney(s)) return { status: 409, body: QR_REQUIRED };
      return manualCheckIn(s);
    }),
    // controllers/reservationController.js:564 PATCH /api/reservations/:reservationId/checkout — protect; same actor rule; { success, reservation } status CHECKED_OUT; 409 { success, message } when not CHECKED_IN; services/reservationLifecycleService.js:356 changes the reservation only: the room stays OCCUPIED, no housekeeping task is made
    route('PATCH', /^\/api\/reservations\/([^/]+)\/checkout$/, 'checkout', (m) => {
      if (!actor(RESERVATION_WORK)) return { status: 403, body: { success: false, code: 'NOT_PERMITTED', message: 'You do not have permission to manage reservations for this business.' } };
      const s = stayById(m[1]);
      if (!s) return { status: 404, body: { success: false, message: 'Reservation not found.' } };
      if (s.status === 'CHECKED_OUT') return ok({ success: true, reservation: s });
      if (s.status !== 'CHECKED_IN') return { status: 409, body: { success: false, message: `Reservation is ${s.status}, cannot check out.` } };
      // services/stayFolioService.assertSettledForCheckout: an unpaid room bill holds checkout
      if (billOpen(s)) {
        return { status: 409, body: { success: false, code: 'ROOM_BILL_OPEN', message: 'The room bill is not settled yet. Bring the bill, or settle it at the desk, before checking out.', tabId: bills[s.id].tabId, billStatus: bills[s.id].status } };
      }
      Object.assign(s, { status: 'CHECKED_OUT', checkedOutAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      return ok({ success: true, reservation: s });
    }),
    // controllers/reservationController.js:377 POST /api/reservations/:reservationId/checkin-by-id { azamanId } — protectActive; owner or reservations.manage / hotel.front_desk.manage, else 403 NOT_PERMITTED; services/stayCheckInService.checkInByIdCheck; { success, reservation, paymentHeld, holdUntil }; refusals are { success, code, message } with the service's status
    route('POST', /^\/api\/reservations\/([^/]+)\/checkin-by-id$/, 'checkin-id', (m, body) => {
      if (!actor(RESERVATION_WORK)) return { status: 403, body: { success: false, code: 'NOT_PERMITTED', message: 'You cannot check guests in for this business.' } };
      const given = normalizeAzamanId(body && body.azamanId);
      if (!given) return stayFail(400, 'AZAMAN_ID_REQUIRED', "Enter the guest's AZM-ID.");
      const s = stayById(m[1]);
      if (!s) return stayFail(404, 'NOT_FOUND', 'Reservation not found.');
      if (!allowIdCheck) return stayFail(409, 'ID_CHECK_DISABLED', 'Your business checks guests in by QR only. You can change this in check-in settings.');
      const g = guestById(s.customerId);
      if (!g || normalizeAzamanId(g.azamanId) !== given) return stayFail(409, 'AZAMAN_ID_MISMATCH', 'That AZM-ID is not the guest on this reservation.');
      if (s.status === 'CHECKED_IN') return stayFail(409, 'ALREADY_CHECKED_IN', 'This guest is already checked in.');
      if (s.status !== 'CONFIRMED') return stayFail(409, 'NOT_CHECKIN_READY', `Reservation is ${s.status}, cannot check in.`);
      const now = Date.now();
      const opens = isPaidStay(s) ? new Date(s.startDatetime).getTime() - 24 * HOUR : null;
      const closes = new Date(s.endDatetime).getTime() + (isPaidStay(s) ? 12 * HOUR : 0);
      if (opens !== null && now < opens) return stayFail(409, 'CHECKIN_NOT_OPEN', 'Check-in for this stay opens 24 hours before arrival.');
      if (now > closes) return stayFail(409, 'CHECKIN_CLOSED', 'The check-in window for this stay has closed.');
      const paid = heldMoney(s);
      const holdUntil = paid ? new Date(now + 24 * HOUR).toISOString() : null;
      const checkedAt = new Date(now).toISOString();
      Object.assign(s, {
        status: 'CHECKED_IN', checkedInAt: checkedAt, updatedAt: checkedAt,
        metadata: { ...(s.metadata || {}), checkIn: { method: 'ID_CHECK', at: checkedAt, by: who.user ? who.user.id : null, azamanId: given, ...(holdUntil ? { holdUntil } : {}) } },
      });
      return ok({ success: true, reservation: s, paymentHeld: paid, holdUntil });
    }),
    // routes/marketplaceRoutes.js:119 POST /api/marketplace/checkin/verify { token } — protect; 400 'Token required'; qrCheckInService.verifyAndCheckIn then utils/checkInErrors (400 { success, code?, message }, 409 for used / not open); { success, reservation (+customer, businessProfile), customerAzamanId, jti }
    route('POST', /^\/api\/marketplace\/checkin\/verify$/, 'checkin-verify', (m, body) => {
      if (!body.token) return invalid('Token required');
      return verifyAndCheckIn(body.token, checkInActor().ownerOk);
    }),
    // routes/marketplaceRoutes.js:165 POST /api/marketplace/checkin/direct — protect; controllers/marketplaceController.js:70 businessCheckIn: a token, an azamanId or a reservationId; a stay paid in the app is refused 409 QR_CHECKIN_REQUIRED before anything else; { success, reservation }; nobody else's reservation: 400 { success, code: 'RESERVATION_NOT_FOUND', message }
    route('POST', /^\/api\/marketplace\/checkin\/direct$/, 'checkin-direct', (m, body) => {
      if (body.token) return verifyAndCheckIn(body.token, checkInActor().ownerOk);
      if (body.azamanId) {
        const a = checkInActor();
        const r = searchByAzamanId(body.azamanId, a.ownerOk, a.transit);
        return r.status === 200 ? ok({ success: true, ...r.body }) : r;
      }
      if (body.reservationId) {
        const s = stayById(body.reservationId);
        if (heldMoney(s)) return { status: 409, body: QR_REQUIRED };
        if (!checkInActor().ownerOk || !s) return { status: 400, body: { success: false, code: 'RESERVATION_NOT_FOUND', message: 'Reservation not found.' } };
        if (s.status !== 'CONFIRMED' && s.status !== 'CHECKED_IN') return { status: 400, body: { success: false, code: 'RESERVATION_NOT_CHECKIN_READY', message: `Reservation is ${s.status}, cannot check in.` } };
        return manualCheckIn(s);
      }
      return invalid('Provide token, azamanId, or reservationId.');
    }),

    // ── the hotel's terms ──
    // controllers/reservationController.js:464 PUT /api/reservations/policy/penalties { lateCancelHours, lateCancelBps, noShowBps } — protectActive; owner or settings.manage, else 403 NOT_PERMITTED 'Only the owner or a manager with settings rights can change this.'; services/stayPenaltyTerms.setHotelTerms; { success, terms, limits }; 400 INVALID_WINDOW / INVALID_SHARE, 422 ABOVE_LIMIT as { success, code, message }
    route('PUT', /^\/api\/reservations\/policy\/penalties$/, 'stay-terms-save', (m, body) => {
      if (!actor(['settings.manage'])) return { status: 403, body: { success: false, code: 'NOT_PERMITTED', message: 'Only the owner or a manager with settings rights can change this.' } };
      const asInt = (v) => (Number.isInteger(v) ? v : (typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null));
      const hours = asInt(body.lateCancelHours);
      const late = asInt(body.lateCancelBps);
      const noShow = asInt(body.noShowBps);
      if (hours == null || hours < 0 || hours > 168) return stayFail(400, 'INVALID_WINDOW', 'The late-cancellation window is 0 to 168 hours before check-in.');
      if (late == null || late < 0 || noShow == null || noShow < 0) return stayFail(400, 'INVALID_SHARE', 'Shares are whole basis points (100 = 1%).');
      if (late > limits.maxLateCancelBps) return stayFail(422, 'ABOVE_LIMIT', `A hotel can keep at most ${limits.maxLateCancelBps / 100}% on a late cancellation.`);
      if (noShow > limits.maxNoShowBps) return stayFail(422, 'ABOVE_LIMIT', `A hotel can keep at most ${limits.maxNoShowBps / 100}% on a no-show.`);
      stayTerms = { lateCancelHours: hours, lateCancelBps: late, noShowBps: noShow };
      return ok({ success: true, terms: { ...stayTerms }, limits: { ...limits } });
    }),
    // controllers/reservationController.js:499 PUT /api/reservations/policy/checkin { allowIdCheck } — protectActive; owner or settings.manage, else 403 NOT_PERMITTED; { success, policy: { allowIdCheck } }; a non-boolean is 400 BAD_REQUEST 'allowIdCheck must be true or false.'
    route('PUT', /^\/api\/reservations\/policy\/checkin$/, 'stay-checkin-save', (m, body) => {
      if (!actor(['settings.manage'])) return { status: 403, body: { success: false, code: 'NOT_PERMITTED', message: 'Only the owner or a manager with settings rights can change this.' } };
      if (typeof body.allowIdCheck !== 'boolean') return stayFail(400, 'BAD_REQUEST', 'allowIdCheck must be true or false.');
      allowIdCheck = body.allowIdCheck;
      return ok({ success: true, policy: { allowIdCheck } });
    }),
  ];

  // The front desk, the housekeeping board and the check-in count, from the same state.
  // The harnesses load these ahead of every other stand-in.
  const signedInAs = () => employees.find((e) => e.userId === who.user?.id && e.status === 'ACTIVE');
  const shadowed = [
    // GET /api/business-os/employees/me for a hotel employee signed in with `emp=`; everyone else is home.js's.
    ...(signedInAs() ? [route('GET', /^\/api\/business-os\/employees\/me$/, null, () => ok({
      success: true, employee: signedInAs() && { ...signedInAs(), permissions: ALL_RIGHTS.filter((k) => holds(k)), effectivePermissions: ALL_RIGHTS.filter((k) => holds(k)) },
    }))] : []),
    // routes/businessOSRoutes.js:891 GET /api/business-os/hotel/front-desk?date= — requirePermission(['hotel.front_desk.manage','hotel.guests.view']); { success, overview: { date, arrivals, departures, inHouse, availableRooms, arrivalList, departureList, inHouseList } }; a missing or bad ?date makes Prisma refuse (400 { success, message }, not 500)
    route('GET', new RegExp(`^${OPS}/front-desk$`), 'frontdesk', gate(['hotel.front_desk.manage', 'hotel.guests.view'], (m, b, url) => {
      const overview = frontDeskOverview(qs(url).get('date'));
      return overview ? ok({ success: true, overview }) : invalid('Invalid `prisma.reservation.findMany()` invocation: Invalid value for argument `gte`: Provided Date object is invalid. Expected Date.');
    })),
    // GET /api/business-os/hotel/housekeeping includes every pending inspection and only the 20 most recent inspections.
    route('GET', new RegExp(`^${OPS}/housekeeping$`), 'housekeeping', gate(['hotel.housekeeping.manage'], () => ok({ success: true, board: board() }))),
    // routes/businessRoutes.js:217 GET /api/business/checkin/stats — protect, forCheckIns (owner, staff holding a reservations or front-desk right, or a scoped admin; else 403 "You do not have permission to see this business's check-ins."); bare { today, week, month }: stays that are or were checked in since local midnight, 7 and 30 days ago (a row with no checkedInAt counts from its createdAt)
    route('GET', /^\/api\/business\/checkin\/stats$/, 'checkins', () => {
      if (!holds(...RESERVATION_READ)) return { status: 403, body: { success: false, message: "You do not have permission to see this business's check-ins." } };
      const midnightLocal = new Date(); midnightLocal.setHours(0, 0, 0, 0);
      const arrivedSince = (since) => stays.filter((s) => (s.checkedInAt
        ? new Date(s.checkedInAt).getTime() >= since
        : ['CHECKED_IN', 'CHECKED_OUT', 'COMPLETED'].includes(s.status) && new Date(s.createdAt).getTime() >= since)).length;
      return ok({ today: arrivedSince(midnightLocal.getTime()), week: arrivedSince(Date.now() - 7 * DAY), month: arrivedSince(Date.now() - 30 * DAY) });
    }),
  ];

  // The restaurant's open tables as the room bill reads them, with every scalar the
  // server sends (currency, tableId, reservationId). home.js keeps a thinner copy for
  // the dashboard; a harness that charges tables to rooms loads this one ahead of it.
  const tables = [
    // routes/dineInRoutes.js GET /api/dine-in/tabs — restaurant.dinein.manage; { success, tabs } OPEN and FINALIZED, every scalar (currency, tableId, reservationId)
    route('GET', /^\/api\/dine-in\/tabs$/, 'dine-in-tabs', gate(['restaurant.dinein.manage'], () => ok({ success: true, tabs: tableTabs.filter((t) => t.status !== 'CLOSED') }))),
  ];

  return { routes, shadowed, tables };
}
