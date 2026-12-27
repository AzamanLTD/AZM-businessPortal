// The home page against the server as it really answers (backend main).
//
// The stand-in server below answers in the real routes' shapes and with the
// real routes' refusals (each is named beside it). The page used to read
// fields the server never sends, and a business with 58 reservations and two
// unpaid invoices was shown 0 and 0; staff were asked-for and shown feeds
// the server refuses them. Nothing here mocks the portal's own API client:
// the request goes all the way down to fetch.

import { payCedis } from '@/lib/cedi';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import Dashboard from '@/pages/Dashboard';
import { takenToday, teamFigures } from '@/components/home/homeFigures';

const OWNER_ID = 20;
const ADMIN_ID = 1;
const BUSINESS = { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };

// routes/businessRoutes.js:58-60 — the rights the reservation, check-in and review counts answer.
const RESERVATION_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
const REVIEW_READ = ['marketing.view', 'reviews.view', 'reviews.respond'];

const day = (n) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - n); return d; };
/** services/businessOrderService.js _getRevenueByDay: 30 UTC days, each currency null on a day with none. */
const revenueByDay = () => Array.from({ length: 30 }, (_, i) => {
  const d = day(29 - i);
  const ghs = i === 27 ? '95.50' : i === 20 ? '410.00' : null;
  const usdc = i === 25 ? '12.50000000' : null;
  return {
    date: d.toISOString().slice(0, 10),
    label: new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d),
    revenue: usdc ? Number(usdc) : 0,
    byCurrency: { GHS: ghs, USDC: usdc },
  };
});

// A BusinessOrder row with ORDER_INCLUDE (services/businessOrderService.js:30-35): no lines, no `items`.
const ORDERS = [
  { id: 'o1', orderRef: 'ORD-261130-A1B2', status: 'COMPLETED', title: 'Jollof rice with grilled chicken', currency: 'GHS', amountGhs: 95.5, amountUsdc: null,
    createdAt: new Date().toISOString(), customer: { id: 301, username: 'ama.owusu', profilePictureUrl: null, azamanId: 'AZM-AMA-301' },
    product: { id: 'p1', name: 'Jollof rice with grilled chicken', slug: 'x', imageUrls: [] }, escrow: null, ticket: null },
  { id: 'o2', orderRef: 'ORD-261129-C3D4', status: 'PAID', title: 'Banku and tilapia', currency: 'USDC', amountGhs: null, amountUsdc: 12.5,
    createdAt: new Date(Date.now() - 3600_000).toISOString(), customer: { id: 302, username: 'kofi.boateng', profilePictureUrl: null, azamanId: 'AZM-KOFI-302' },
    product: { id: 'p3', name: 'Banku and tilapia', slug: 'y', imageUrls: [] }, escrow: { id: 'e2', status: 'FUNDED' }, ticket: null },
  // From before the currency was kept: null is USDC by history.
  { id: 'o3', orderRef: 'ORD-261128-E5F6', status: 'DELIVERED', title: null, currency: null, amountGhs: null, amountUsdc: 18,
    createdAt: new Date(Date.now() - 7200_000).toISOString(), customer: null,
    product: { id: 'p4', name: 'Kelewele', slug: 'z', imageUrls: [] }, escrow: null, ticket: null },
];

let asked;

/**
 * A server for one person. `rights` null is the owner; `admin` an Azaman admin
 * scoped to the business. `failing` feeds answer 500; `odd` feeds answer 200 in
 * a shape the route never sends.
 */
function serve({ till = false, rights = null, admin = false, failing = [], odd = [], manyTrips = false, unverified = [], uncounted = false, payments = { waiting: 0, refundsOwed: 0 } } = {}) {
  const owner = rights === null && !admin;
  const holds = (...keys) => owner || admin || keys.some((k) => (rights || []).includes(k));
  // resolveBusinessActor: the owner or staff with the right; an admin is not an actor.
  const actsFor = (...keys) => owner || (!admin && keys.some((k) => (rights || []).includes(k)));
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refused = (message = 'You do not have permission for this.') => json(403, { success: false, message });
  const need = (key) => json(403, { success: false, message: `You do not have permission to perform this action. Required: ${key}`, requiredPermission: key });
  const routes = [
    [/\/business-os\/pos\/settlement/, 'settlement', () => json(200, {success: true, available: till, methods: till ? ['CASH'] : [], currency: till ? 'GHS' : null})],
    // routes/outsidePaymentRoutes.js: the owner, or staff with a right for some kind of bill
    [/\/external-payments\/bills\/business\/[^/]+\/counts/, 'payments', () => (actsFor('orders.manage', 'invoices.manage', 'reservations.manage')
      ? json(200, { success: true, counts: payments }) : json(404, { success: false, code: 'NOT_FOUND', message: 'This bill does not exist or is not yours.' }))],
    // requirePermission('finance.view') (a scoped admin passes)
    [/\/business-os\/finance\/dashboard/, 'money', () => (holds('finance.view') ? json(200, { data: { revenue: 12450.5, revenuePrevious: 9960 } }) : need('finance.view'))],
    // routes/businessOSRoutes.js GET /finance/escrow-held — finance.view; the business's SmartEscrows still held,
    // USDC, summed exactly: { data: { totalHeld, escrowCount, escrows } } (checked against the server, 30 Nov)
    [/\/business-os\/finance\/escrow-held/, 'held', () => (holds('finance.view') ? json(200, { success: true, data: { totalHeld: 45.5, escrowCount: 2, escrows: [
      { id: 'e1', amountUsdc: 30, status: 'FUNDED' }, { id: 'e2', amountUsdc: 15.5, status: 'DISPUTED' },
    ] } }) : need('finance.view'))],
    // requirePermission('analytics.view'); the links are the server's own
    [/\/business-os\/dashboard\/at-risk/, 'alerts', () => (holds('analytics.view') ? json(200, { success: true, items: [
      { type: 'KITCHEN_AGING', severity: 'urgent', title: 'Kitchen ticket waiting 24min', subtitle: 'Table 6', link: '/restaurant/kitchen' },
      { type: 'LOW_STOCK', severity: 'warning', title: 'Low stock: Plantain', subtitle: '4 kg left', link: '/restaurant/inventory' },
      { type: 'SOMETHING_NEW', severity: 'warning', title: 'A kind this portal does not know', subtitle: '', link: '/nowhere/here' },
    ] }) : need('analytics.view'))],
    // analytics.view; ACTIVE employees, shifts clocked into now (CLOCKED_IN or LATE), time off waiting, and this
    // month's PROCESSED net payroll as a toFixed(2) string (checked against the server, 30 Nov)
    [/\/business-os\/dashboard\/employee-stats/, 'team', () => (holds('analytics.view') ? json(200, { success: true, stats: { totalEmployees: 9, activeShifts: 4, pendingTimeOff: 1, monthlyPayroll: '2310.50' } }) : need('analytics.view'))],
    // the caller's own employment and effective rights
    [/\/business-os\/employees\/me/, 'me', () => json(200, rights === null ? { success: true, employee: null } : { success: true, employee: { id: 'e1', role: 'STAFF', effectivePermissions: rights } })],
    // requirePermission('invoices.view'); the counts are inside `stats`, the revenue a string the server builds
    [/\/business-os\/invoices\/stats/, 'invoices', () => (holds('invoices.view') ? json(200, { success: true, stats: { draft: 1, sent: 2, paid: 11, voided: 0, totalRevenueUsdc: '1840' } }) : need('invoices.view'))],
    // businessOrderController.js: orders.view or orders.manage, else 403 (an admin is not an actor there)
    [/\/business\/orders\/stats/, 'orders', () => (actsFor('orders.view', 'orders.manage') ? json(200, { success: true, stats: {
      totalOrders: 412, completedOrders: 371, pendingOrders: 6, disputedOrders: 1, cancelledOrders: 34,
      // USDC ONLY, kept for old clients; the page must not read it as the business's revenue
      totalRevenue: 38210,
      revenue: { GHS: '15250.50', USDC: '38210.00000000', counts: { GHS: 120, USDC: 251 } },
      headline: { currency: 'GHS', amount: '15250.50' }, revenueBasis: 'PER_CURRENCY',
      avgOrderValueByCurrency: { GHS: '127.09', USDC: '152.23107570' }, avgOrderValue: 102.99,
      recentOrders: ORDERS, revenueByDay: revenueByDay(), revenueByDayBasis: 'PER_CURRENCY',
      invoiceStats: { sent: 2, paid: 11, paidRevenue: 1840 },
    } }) : refused("You do not have permission for this business's orders."))],
    [/\/business\/orders(\?|$)/, 'orders', (path) => {
      if (!actsFor('orders.view', 'orders.manage')) return refused("You do not have permission for this business's orders.");
      const limit = Math.min(Number(new URLSearchParams(path.split('?')[1] || '').get('limit')) || 20, 50);
      return json(200, { success: true, orders: ORDERS.slice(0, limit), hasMore: true, nextCursor: 'o3', total: 412 });
    }],
    // routes/dineInRoutes.js bookingsRead: a restaurant's bookings are of tables. Today's rows, and the coming days that wait for a yes.
    [/\/dine-in\/bookings\/business(\?|$)/, 'reservations', () => (holds('reservations.view', 'reservations.manage', 'restaurant.tables.manage', 'restaurant.floor.serve') ? json(200, {
      success: true, date: new Date().toISOString().slice(0, 10), toConfirm: [{ date: '2099-01-01', count: 7 }],
      bookings: ['BOOKED', 'SEATED', 'NO_SHOW'].map((status, i) => ({ id: `tb${i}`, status, partySize: 2, confirmedAt: null, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 5_400_000).toISOString() })),
    }) : need('reservations.view'))],
    // businessRoutes.js: the owner, staff with a reservation right, or a scoped admin; anyone else 403. Bare.
    [/\/business\/reservations\/stats/, 'reservations', () => (owner || admin || holds(...RESERVATION_READ)
      ? json(200, { total: 58, pending: 2, confirmed: 31, cancelled: 6, checkedIn: 3, completed: 15, noShow: 1 })
      : refused("You do not have permission to see this business's reservations."))],
    [/\/business\/checkin\/stats/, 'checkins', () => (owner || admin || holds(...RESERVATION_READ)
      ? json(200, { today: 14, week: 61, month: 212 })
      : refused("You do not have permission to see this business's check-ins."))],
    [/\/business\/reviews\/stats/, 'reviews', () => (owner || admin || holds(...REVIEW_READ)
      ? json(200, { total: 58, average: 4.6, distribution: { 5: 40, 4: 12, 3: 4, 2: 1, 1: 1 } })
      : refused("You do not have permission to see this business's reviews."))],
    // ── "today" feeds ──
    // requirePermission('restaurant.kitchen.view') only; with no status, the tickets being cooked
    [/\/business-os\/restaurant\/kds(\?|$)/, 'kitchen', () => (holds('restaurant.kitchen.view') ? json(200, { success: true, board: { allOrders: [
      { id: 'k1', ticketNumber: 7, status: 'NEW', station: 'HOT', sentAt: new Date(Date.now() - 24 * 60_000).toISOString(), items: [{ id: 'a', station: 'GRILL', status: 'NEW' }] },
      { id: 'k2', ticketNumber: 8, status: 'PREPARING', station: 'HOT', sentAt: new Date(Date.now() - 6 * 60_000).toISOString(), items: [{ id: 'b', station: 'BAR', status: 'NEW' }] },
    ], byStation: {}, totalActive: 2, rushCount: 0 } }) : need('restaurant.kitchen.view'))],
    // restaurant.dinein.manage; OPEN and FINALIZED tabs
    [/\/dine-in\/tabs$/, 'tabs', () => (holds('restaurant.dinein.manage') ? json(200, { success: true, tabs: [
      { id: 't1', status: 'OPEN', billRequestedAt: new Date().toISOString(), items: [] },
      { id: 't2', status: 'OPEN', billRequestedAt: null, items: [] },
      { id: 't3', status: 'FINALIZED', billRequestedAt: null, items: [] },
    ] }) : refused())],
    // requirePermission('restaurant.menu.view') only
    [/\/business-os\/restaurant\/86ed-items/, 'soldout', () => (holds('restaurant.menu.view') ? json(200, { success: true, items: [{ id: 'p6', name: 'Goat light soup' }] }) : need('restaurant.menu.view'))],
    // hotel.front_desk.manage or hotel.guests.view; the service builds a Date from `date`, so without one Prisma refuses
    [/\/business-os\/hotel\/front-desk/, 'frontdesk', (path) => {
      if (!holds('hotel.front_desk.manage', 'hotel.guests.view')) return refused();
      if (!/[?&]date=\d{4}-\d{2}-\d{2}(&|$)/.test(path)) return json(400, { success: false, message: 'Invalid Date' });
      return json(200, { success: true, overview: { date: new Date().toISOString(), arrivals: 5, departures: 3, inHouse: 12, availableRooms: 4, arrivalList: [], departureList: [] } });
    }],
    // hotel.housekeeping.manage; each state is a list of tasks
    [/\/business-os\/hotel\/housekeeping(\?|$)/, 'housekeeping', () => (holds('hotel.housekeeping.manage') ? json(200, { success: true, board: { pending: [{}, {}], inProgress: [{}], completed: [{}], inspected: [], failed: [] } }) : refused())],
    // transit.trips.view or .manage, else 404. controllers/marketplaceController.js
    // listMyTransitTrips: ?status= filters, departureAt ascending, take 100.
    [/\/marketplace\/business\/trips/, 'trips', (path) => {
      if (!actsFor('transit.trips.view', 'transit.trips.manage')) return json(404, { success: false, message: 'Business profile not found.' });
      const all = manyTrips
        ? Array.from({ length: 130 }, (_, i) => ({ id: `m${i}`, origin: 'Accra', destination: 'Kumasi', routeName: 'Accra-Kumasi', departureAt: new Date(Date.now() + (i + 1) * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '12', vehicle: { capacity: 45 }, _count: { bookings: 1, seats: 1 } }))
        : [
          { id: 'tr1', origin: 'Accra', destination: 'Kumasi', routeName: 'Accra-Kumasi', departureAt: new Date(Date.now() + 2 * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '12', vehicle: { capacity: 45 }, _count: { bookings: 20, seats: 31 } },
          { id: 'tr2', origin: 'Accra', destination: 'Cape Coast', routeName: 'Accra-Cape Coast', departureAt: new Date(Date.now() + 5 * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '9', vehicle: null, _count: { bookings: 4, seats: 6 } },
          { id: 'tr0', origin: 'Accra', destination: 'Tema', routeName: 'Accra-Tema', departureAt: new Date(Date.now() - 26 * 3600_000).toISOString(), status: 'COMPLETED', fareUsdc: '3', vehicle: { capacity: 30 }, _count: { bookings: 30, seats: 30 } },
        ];
      const status = new URLSearchParams(path.split('?')[1] || '').get('status');
      const counted = uncounted ? all.map((t) => (t.id === 'tr2' ? { ...t, _count: { bookings: 4 } } : t)) : all;
      const trips = (status ? counted.filter((t) => t.status === status) : counted).sort((a, b) => a.departureAt.localeCompare(b.departureAt)).slice(0, 100);
      return json(200, { success: true, trips });
    }],
    // requirePermission('retail.view') only
    [/\/business-os\/retail\/low-stock/, 'lowstock', () => (holds('retail.view') ? json(200, { success: true, items: [
      { id: 'r1', name: 'Shea butter 250g', stockQty: 2, lowStockThreshold: 5 }, { id: 'r2', name: 'Black soap', stockQty: 0, lowStockThreshold: 5 },
    ] }) : need('retail.view'))],
  ];
  vi.stubGlobal('fetch', vi.fn(async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    asked.push(path);
    for (const [pattern, feed, answer] of routes) {
      if (!pattern.test(path)) continue;
      if (feed && failing.includes(feed)) return json(500, { success: false, message: 'Internal error' });
      // middleware/kybGateMiddleware.js: a business not yet verified
      if (feed && unverified.includes(feed)) return json(403, { success: false, code: 'KYB_REQUIRED', message: 'Business verification required to access this feature.' });
      if (feed && odd.includes(feed)) return json(200, { success: true });
      return answer(path);
    }
    return json(404, { success: false, message: 'Not found' });
  }));
}

function open({ as = 'owner', type = 'RESTAURANT', rate = 12.5 } = {}) {
  const admin = as === 'admin';
  const user = { id: as === 'owner' ? OWNER_ID : admin ? ADMIN_ID : 77, role: admin ? 'ADMIN' : 'USER' };
  const auth = { user, bizProfile: { ...BUSINESS, business_type: type }, isAdmin: admin, isAdminView: admin, isOwner: as === 'owner', authed: true, loading: false };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <CediRateProvider rate={rate}><MemoryRouter><Dashboard /></MemoryRouter></CediRateProvider>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const askedFor = (fragment) => asked.some((p) => p.includes(fragment));
/** No figure in this element is a bare 0 or a money zero. */
const noZeros = (el) => {
  expect(el.textContent).not.toMatch(/(^|[^\d.,])0(?![\d.,])/);
  expect(el.textContent).not.toMatch(/\$0\.00|GH₵ 0\.00/);
};

beforeEach(() => {
  asked = [];
  invalidatePermissionCache();
  // recharts measures its container; jsdom has no ResizeObserver.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the owner', () => {
  it('is shown the counts the server sent, not zeros', async () => {
    serve();
    open();

    // Reservations: the server's bare { total, pending, noShow }.
    const reservations = await screen.findByTestId('home-reservation-kpis');
    await waitFor(() => expect(reservations.textContent).toMatch(/Tables booked3Today/));
    expect(reservations.textContent).toMatch(/No-shows\s*1/);

    // Invoices: inside `stats`, as sent/paid/totalRevenueUsdc.
    const invoices = screen.getByTestId('home-invoice-kpis');
    await waitFor(() => expect(invoices.textContent).toMatch(/Invoices sent\s*2/));
    expect(invoices.textContent).toMatch(/Invoices paid\s*11/);
    // The server sums billTotalUsdc (1,840): shown converted to cedis at 12.5, marked ≈, never as dollars.
    expect(screen.getByTestId('home-invoice-paid').textContent).toContain('≈ GH₵ 23,000.00');
    expect(screen.getByTestId('home-invoice-paid').textContent).not.toMatch(/\$|USDC/);

    // …and the first card says two are unpaid, not "All paid, or none sent."
    await waitFor(() => expect(screen.getByTestId('money-hero-invoices').textContent).toContain('2'));
    expect(screen.queryByText('All paid, or none sent.')).toBeNull();
    // The money held for open orders, as the server sums it, with how many.
    await waitFor(() => expect(screen.getByTestId('money-hero-held').textContent).toContain('≈ GH₵ 568.75'));
    expect(screen.getByTestId('money-hero-held').textContent).toContain('2 orders');

    // The rating: the server's `average`.
    const rating = screen.getByTestId('home-rating');
    await waitFor(() => expect(rating.textContent).toContain('4.6'));
    expect(rating.textContent).toContain('58 reviews');
  });

  it('is shown revenue as one cedi figure: the cedi orders as they are plus the rest converted, marked ≈', async () => {
    serve();
    open();
    // GH₵ 15,250.50 + 38,210.00 at 12.5 = ≈ GH₵ 492,875.50, from 120 + 251 orders.
    const revenue = await screen.findByTestId('home-revenue-revenue');
    expect(revenue.textContent).toContain('≈ GH₵ 492,875.50');
    expect(revenue.textContent).toContain('371 completed orders');
    const kpis = screen.getByTestId('home-order-kpis');
    expect(kpis.textContent).not.toMatch(/\$|USDC/);
    // Never the dollar figures added to the cedis as if they were cedis.
    expect(kpis.textContent).not.toMatch(/53,460/);
    expect(screen.queryByTestId('home-revenue-failed')).toBeNull();

    // The chart is one cedi series: GH₵ 505.50 + 12.50 at 12.5 = ≈ GH₵ 661.75.
    const chart = await screen.findByTestId('home-revenue-by-day');
    expect(within(chart).getByTestId('home-revenue-by-day-GHS').textContent).toContain('≈ GH₵ 661.75');
    expect(chart.textContent).not.toMatch(/\$|USDC/);
  });

  it('with no rate, the figures that need converting are a dash with "Rate unavailable", never 0 and never USDC', async () => {
    serve();
    open({ rate: null });
    const revenue = await screen.findByTestId('home-revenue-revenue');
    expect(revenue.textContent).toContain('—');
    expect(revenue.textContent).toContain('Rate unavailable');
    expect(await screen.findByTestId('home-revenue-by-day-no-rate')).toBeTruthy();
    // A cedi order is still shown in cedis; a dollar order is a dash.
    expect((await screen.findByTestId('recent-order-o1-money')).textContent).toBe('GH₵ 95.50');
    expect(screen.getByTestId('recent-order-o2-money').textContent).toBe('—');
    expect(document.body.textContent).not.toMatch(/USDC|\$\s?\d/);
  });

  it('is shown each recent order as the server sends it: reference, buyer, what, and money in its own currency', async () => {
    serve();
    open();
    const cedi = await screen.findByTestId('recent-order-o1');
    expect(cedi.textContent).toContain('Jollof rice with grilled chicken');
    expect(cedi.textContent).toContain('ORD-261130-A1B2');
    expect(cedi.textContent).toContain('@ama.owusu');
    expect(screen.getByTestId('recent-order-o1-money').textContent).toBe('GH₵ 95.50');
    expect(cedi.textContent).toContain('Completed');
    expect(screen.getByTestId('recent-order-o2-money').textContent).toBe('≈ GH₵ 156.25');
    // An order from before the currency was kept is USDC, converted; with no title, the product names it.
    expect(screen.getByTestId('recent-order-o3-money').textContent).toBe('≈ GH₵ 225.00');
    expect(screen.getByTestId('recent-order-o3').textContent).toContain('Kelewele');
    // The server sends no lines: nothing is counted from `items`.
    expect(screen.getByTestId('home-recent-orders').textContent).not.toMatch(/\d+ items?/);
  });

  it('is told the funnel is the latest orders, not the whole business', async () => {
    serve();
    open();
    expect((await screen.findByTestId('home-funnel-scope')).textContent).toBe('The latest 3 of 412 orders');
  });

  it('is shown the team as the server counts it: who works here, who is on duty, time off waiting, payroll paid', async () => {
    serve();
    open();
    const team = await screen.findByTestId('home-team-kpis');
    await waitFor(() => expect(team.textContent).toMatch(/Working here\s*9/));
    // activeShifts is the shifts clocked into now: on duty, not "not clocked in"
    expect(team.textContent).toMatch(/On duty now\s*4/);
    expect(team.textContent).not.toMatch(/Not clocked in/);
    expect(team.textContent).toMatch(/Time off requests\s*1/);
    expect(team.textContent).toMatch(/Payroll paid this month\s*≈ GH₵ 28,881\.25/);
  });

  it('reads a team answer without one of its figures as a failure, not as zeros', async () => {
    expect(teamFigures({ success: true, stats: { activeShifts: 4, pendingTimeOff: 1, monthlyPayroll: '0.00' } })).toBeNull();
    expect(teamFigures({ success: true, stats: { totalEmployees: 3, activeShifts: 0, pendingTimeOff: 0, monthlyPayroll: '0.00' } }))
      .toEqual({ employees: 3, onDuty: 0, timeOffWaiting: 0, paidThisMonth: 0 });
    // wages in cedis, when the server sends them, are what the page shows
    expect(payCedis({ net: '2000.50', approximate: false }, 'net')).toBe('GH₵ 2,000.50');
    expect(payCedis({ net: '2000.50', approximate: true }, 'net')).toBe('≈ GH₵ 2,000.50');
    expect(payCedis({ net: null, approximate: false }, 'net')).toBe('—');
    expect(payCedis(undefined, 'net')).toBeNull();
  });

  it('is shown the money in today from the server’s own day, in cedis, and "None yet" only for a real nothing', async () => {
    serve();
    open();
    // The fixture's last day (today, UTC) has no completed sale in either currency.
    const cell = await screen.findByTestId('home-money-today');
    await waitFor(() => expect(cell.textContent).toMatch(/Money in today\s*None yet/));
    expect(cell.textContent).toContain('No order completed today');
    // The orders waiting are the server's pendingOrders.
    await waitFor(() => expect(screen.getByTestId('home-orders-waiting').textContent).toMatch(/Orders waiting\s*6/));

    const now = new Date();
    const key = now.toISOString().slice(0, 10);
    const row = (ghs, usdc) => ({ date: key, label: 'x', revenue: 0, byCurrency: { GHS: ghs, USDC: usdc } });
    expect(takenToday({ revenueByDay: [row('95.50', '12.50000000')] }, now)).toEqual({ GHS: 95.5, USDC: 12.5 });
    // A series without today (or unreadable) is no figure, never 0.
    expect(takenToday({ revenueByDay: [{ ...row('1.00', null), date: '2020-01-01' }] }, now)).toBeNull();
    expect(takenToday({ revenueByDay: [row('not money', null)] }, now)).toBeNull();
    expect(takenToday({}, now)).toBeNull();
  });

  it('is told of disputed orders at the top of what needs attention, sent to the disputed orders', async () => {
    serve();
    open();
    const disputed = await screen.findByTestId('attention-DISPUTED_ORDERS');
    expect(disputed.textContent).toContain('1 order disputed');
    expect(disputed.textContent).toContain('Urgent');
    expect(disputed).toHaveAttribute('href', '/orders?status=DISPUTED');
    // The server's own list follows it, in the same card.
    await waitFor(() => expect(within(screen.getByTestId('home-attention')).getByTestId('at-risk-KITCHEN_AGING')).toBeInTheDocument());
  });

  it('is told of payments that wait for an answer, and led to them', async () => {
    serve({ payments: { waiting: 1, refundsOwed: 0 } });
    open();
    const waiting = await screen.findByTestId('attention-PAYMENTS_TO_CHECK');
    expect(waiting.textContent).toContain('1 payment to check');
    expect(waiting).toHaveAttribute('href', '/payments');
  });

  it('is not told "All clear" when the alerts did not load', async () => {
    serve({ failing: ['alerts'] });
    open();
    expect(await screen.findByTestId('at-risk-failed')).toBeInTheDocument();
    expect(screen.queryByText('All clear')).toBeNull();
  });

  it('is led to the counter, not to a till the server cannot complete a sale on', async () => {
    serve();
    open();
    const hero = await screen.findByTestId('money-hero');
    await waitFor(() => expect(within(hero).getByRole('link', { name: /Open the counter/ })).toHaveAttribute('href', '/dine-in'));
    expect(document.querySelector('a[href="/pos"]')).toBeNull();
    expect(screen.queryByText('Take a payment')).toBeNull();
  });

  it('is sent from each alert to a page this portal has', async () => {
    serve();
    open();
    // The server said /restaurant/kitchen and /restaurant/inventory.
    expect(await screen.findByTestId('at-risk-KITCHEN_AGING')).toHaveAttribute('href', '/restaurant-kitchen');
    expect(screen.getByTestId('at-risk-LOW_STOCK')).toHaveAttribute('href', '/restaurant-inventory');
    // A kind with nowhere to go is shown, and is not a link to anywhere.
    const unknown = screen.getByTestId('at-risk-SOMETHING_NEW');
    expect(unknown.tagName).toBe('DIV');
    expect(unknown).not.toHaveAttribute('href');
  });

  it('is told a feed failed, never shown zeros in its place', async () => {
    serve({ failing: ['invoices', 'orders', 'reservations', 'reviews', 'team', 'held'] });
    open();
    expect(await screen.findByTestId('feed-failed-invoice-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-order-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-reservation-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-review-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-team-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-recent-orders')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-order-funnel')).toBeInTheDocument();
    for (const id of ['home-invoice-kpis', 'home-order-kpis', 'home-reservation-kpis', 'home-team-kpis', 'home-revenue-by-day']) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    expect(screen.queryByText('No reviews yet')).toBeNull();
    expect(screen.queryByText('No orders yet')).toBeNull();
    // The first card still shows what it does know, and nothing it does not.
    await waitFor(() => expect(screen.getByTestId('money-hero-earned').textContent).toContain('≈ GH₵ 155,631.25'));
    expect(screen.queryByTestId('money-hero-invoices')).toBeNull();
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
  });

  it('reads an answer in a shape the route never sends as a failure, not as zeros', async () => {
    serve({ odd: ['invoices', 'orders', 'reservations', 'reviews', 'team', 'money'] });
    open();
    expect(await screen.findByTestId('feed-failed-invoice-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-order-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-reservation-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-review-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-team-figures')).toBeInTheDocument();
    // { success: true } from the ledger is not "$0.00 earned".
    expect(await screen.findByTestId('money-hero-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('money-hero-earned')).toBeNull();
    expect(screen.queryByTestId('money-hero-invoices')).toBeNull();
  });

  it('a hotel is shown the guests checked in today beside its reservations', async () => {
    serve();
    open({ type: 'HOTEL' });
    const checkIns = await screen.findByTestId('home-check-ins');
    await waitFor(() => expect(checkIns.textContent).toMatch(/Checked in\s*14/));
    expect(checkIns.textContent).toContain('61 in 7 days');
    // A hotel's bookings are stays: the server's own count of them.
    expect(screen.getByTestId('home-reservation-kpis').textContent).toMatch(/Reservations58/);
    expect(askedFor('/dine-in/bookings')).toBe(false);
  });

  it('a transit business is not shown reservation check-ins as passengers', async () => {
    serve();
    open({ type: 'TRANSIT' });
    await screen.findByTestId('home-trip-kpis');
    expect(screen.queryByText(/Check-Ins Today/)).toBeNull();
    expect(askedFor('/checkin/stats')).toBe(false);
  });
});

describe('someone on the team', () => {
  it('with kitchen and reservation rights sees orders, the real reservation counts and their own places, and no money', async () => {
    serve({ rights: ['orders.view', 'restaurant.kitchen.view', 'reservations.manage'] });
    open({ as: 'staff' });

    const orders = await screen.findByTestId('home-order-kpis');
    await waitFor(() => expect(orders.textContent).toContain('412'));
    // The order feed carries the business's revenue; it is not drawn for them.
    expect(orders.textContent).not.toContain('Revenue');
    expect(screen.queryByText('$38,210.00')).toBeNull();
    expect(screen.queryByText(/USDC/)).toBeNull();
    expect(screen.getByTestId('money-hero-staff')).toBeInTheDocument();

    const tiles = within(screen.getByTestId('home-tiles')).getAllByRole('link').map((a) => a.getAttribute('href'));
    const daily = within(screen.getByRole('navigation', { name: 'Daily tools' })).getAllByRole('link');
    expect(daily.map(a => a.getAttribute('href'))).toEqual(['/restaurant-kitchen', '/table-bookings', '/orders']);
    expect(tiles).toEqual(['/table-bookings?new=true']);

    // The server answers staff holding a reservation right with the real counts (main), so they are shown.
    const reservations = await screen.findByTestId('home-reservation-kpis');
    await waitFor(() => expect(reservations.textContent).toMatch(/Tables booked3Today/));
    expect(reservations.textContent).toMatch(/Pending7/);      // on every day to come
    expect(reservations.textContent).toMatch(/No-shows1/);
    // A restaurant's bookings are of tables: the count of stays and appointments would say none.
    expect(askedFor('/dine-in/bookings/business')).toBe(true);
    expect(askedFor('/reservations/stats')).toBe(false);

    // Nothing the server would refuse them was asked for…
    for (const refused of ['/finance/', '/invoices/stats', '/dashboard/at-risk', '/dashboard/employee-stats', '/reviews/stats']) {
      expect(askedFor(refused), `asked for ${refused}`).toBe(false);
    }
    // …and a restaurant has no check-in count to ask for.
    expect(askedFor('/checkin/stats')).toBe(false);
    expect(screen.queryByTestId('home-rating')).toBeNull();
    expect(screen.queryByTestId('home-team-kpis')).toBeNull();
    expect(screen.queryByText('All clear')).toBeNull();
  });

  it('with a review right sees the rating the server sends them', async () => {
    serve({ rights: ['reviews.view'] });
    open({ as: 'staff' });
    const rating = await screen.findByTestId('home-rating');
    await waitFor(() => expect(rating.textContent).toContain('4.6'));
    expect(askedFor('/reservations/stats')).toBe(false);
  });

  it('with the finance and analytics rights sees the money and the team', async () => {
    serve({ rights: ['finance.view', 'analytics.view', 'invoices.view', 'orders.manage'] });
    open({ as: 'staff' });
    await waitFor(() => expect(screen.getByTestId('money-hero-earned').textContent).toContain('≈ GH₵ 155,631.25'));
    const team = await screen.findByTestId('home-team-kpis');
    await waitFor(() => expect(team.textContent).toMatch(/Time off requests\s*1/));
    expect(team.textContent).not.toContain('$0.00');
    expect(await screen.findByTestId('at-risk-KITCHEN_AGING')).toBeInTheDocument();
    // No reservation or review right: those counts are not asked for.
    expect(askedFor('/reservations/stats')).toBe(false);
    expect(askedFor('/reviews/stats')).toBe(false);
  });

  it('whose rights could not be found out is asked, and a refusal names the right instead of showing 0', async () => {
    // GET /employees/me fails: the rights are unknown, so the page asks and lets the server decide.
    serve({ rights: ['restaurant.kitchen.view'], failing: ['me'] });
    open({ as: 'staff' });
    const reservations = await screen.findByTestId('feed-refused-reservation-figures');
    expect(reservations.textContent).toContain('reservations.view or reservations.manage or restaurant.tables.manage or restaurant.floor.serve');
    const invoices = await screen.findByTestId('feed-refused-invoice-figures');
    expect(invoices.textContent).toContain('invoices.view');
    expect((await screen.findByTestId('feed-refused-order-figures')).textContent).toContain('orders.view or orders.manage');
    expect((await screen.findByTestId('feed-refused-review-figures')).textContent).toContain('reviews.view');
    expect(await screen.findByTestId('at-risk-refused')).toBeInTheDocument();
    for (const id of ['home-invoice-kpis', 'home-order-kpis', 'home-reservation-kpis', 'home-team-kpis']) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    noZeros(reservations);
    noZeros(invoices);
    // The today strip says the same about the feeds it was refused.
    expect(await screen.findByTestId('today-tabs-refused')).toBeInTheDocument();
    expect(screen.getByTestId('today-tabs').textContent).not.toMatch(/Open tabs\s*0/);
  });

  it('with no rights at all is told so, not promised "your work for today"', async () => {
    serve({ rights: [] });
    open({ as: 'staff' });
    expect(await screen.findByTestId('money-hero-nothing-open')).toBeInTheDocument();
    expect(screen.queryByText('Here is your work for today.')).toBeNull();
    expect(asked.filter((p) => !p.includes('/employees/me'))).toEqual([]);
  });

  it('signing in after the owner on the same till does not inherit the owner\'s view', async () => {
    serve();
    const first = open();
    await screen.findByTestId('money-hero-earned');
    first.unmount();

    asked = [];
    serve({ rights: ['restaurant.kitchen.view'] });
    open({ as: 'staff' });
    expect(await screen.findByTestId('money-hero-staff')).toBeInTheDocument();
    await waitFor(() => expect(askedFor('/employees/me')).toBe(true));
    const tools = await screen.findByRole('navigation', { name: 'Daily tools' });
    expect(within(tools).getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(['/restaurant-kitchen']);
    expect(screen.queryByTestId('home-tiles')).toBeNull();
    expect(askedFor('/finance/')).toBe(false);
    expect(screen.queryByTestId('money-hero-earned')).toBeNull();
  });
});

describe('an Azaman admin looking in', () => {
  it('is shown every figure the server answers an admin, and told which feeds are refused', async () => {
    serve({ admin: true });
    open({ as: 'admin' });
    // requirePermission answers a scoped admin: the ledger, invoices, team, alerts…
    await waitFor(() => expect(screen.getByTestId('money-hero-earned').textContent).toContain('≈ GH₵ 155,631.25'));
    await waitFor(() => expect(screen.getByTestId('home-invoice-kpis').textContent).toMatch(/Invoices sent\s*2/));
    // …and businessRoutes.js answers a scoped admin the reservation and review counts.
    await waitFor(() => expect(screen.getByTestId('home-reservation-kpis').textContent).toMatch(/Tables booked3Today/));
    await waitFor(() => expect(screen.getByTestId('home-rating').textContent).toContain('4.6'));
    // The orders are found from the caller: refused to an admin, said so, never asked.
    expect(screen.getByTestId('admin-owner-only-order-kpis')).toBeInTheDocument();
    expect(askedFor('/business/orders')).toBe(false);
    expect(screen.queryByTestId('home-order-kpis')).toBeNull();
  });
});

describe('today, by the kind of business', () => {
  it('a restaurant sees its kitchen queue, its open tabs and what is sold out', async () => {
    serve();
    open();
    const kitchen = await screen.findByTestId('today-kitchen');
    await waitFor(() => expect(kitchen.textContent).toContain('Longest wait 24 min'));
    expect(kitchen.textContent).toMatch(/In the kitchen\s*2/);
    expect(kitchen).toHaveAttribute('href', '/restaurant-kitchen');

    const tabs = screen.getByTestId('today-tabs');
    await waitFor(() => expect(tabs.textContent).toMatch(/Open tabs\s*3/));
    expect(tabs.textContent).toContain('1 asked for the bill.');
    expect(tabs).toHaveAttribute('href', '/dine-in');

    await waitFor(() => expect(screen.getByTestId('today-sold-out').textContent).toContain('Goat light soup.'));
  });

  it('a hotel sees who is arriving, leaving and in house, and the rooms to clean', async () => {
    serve();
    open({ type: 'HOTEL' });
    await waitFor(() => expect(screen.getByTestId('today-arrivals').textContent).toMatch(/Arriving today\s*5/));
    expect(screen.getByTestId('today-departures').textContent).toMatch(/Leaving today\s*3/);
    expect(screen.getByTestId('today-in-house').textContent).toMatch(/In house\s*12/);
    expect(screen.getByTestId('today-in-house').textContent).toContain('4 rooms free.');
    // 2 waiting and 1 being cleaned; 1 cleaned and waiting to be inspected.
    await waitFor(() => expect(screen.getByTestId('today-housekeeping').textContent).toMatch(/Rooms to clean\s*3/));
    expect(screen.getByTestId('today-housekeeping').textContent).toContain('1 cleaned, waiting to be inspected.');
    // The front desk is asked for a day, which the server needs.
    expect(asked.some((p) => /\/hotel\/front-desk\?date=\d{4}-\d{2}-\d{2}$/.test(p))).toBe(true);
  });

  it('a transit business sees its next departures and how full each is, and no revenue guessed from fares', async () => {
    serve();
    open({ type: 'TRANSIT' });
    const first = await screen.findByTestId('departure-tr1');
    expect(first.textContent).toContain('Accra → Kumasi');
    expect(first.textContent).toContain('31 of 45 seats taken');
    expect(within(first).getByRole('img', { name: '31 of 45 seats taken' })).toBeInTheDocument();
    // No vehicle, so no capacity: the count is shown and no bar is drawn from a guess.
    const second = screen.getByTestId('departure-tr2');
    expect(second.textContent).toContain('6 seats taken');
    expect(within(second).queryByRole('img')).toBeNull();
    // A trip that has run is not a next departure.
    expect(screen.queryByTestId('departure-tr0')).toBeNull();
    expect(screen.queryByText('Transit Revenue')).toBeNull();
    // The trips are asked for by status, once each, for the figures and the departures together.
    const tripAsks = asked.filter((p) => p.includes('/marketplace/business/trips'));
    expect(tripAsks.filter((p) => p.endsWith('?status=SCHEDULED'))).toHaveLength(1);
    expect(tripAsks.filter((p) => p.endsWith('?status=BOARDING'))).toHaveLength(1);
    expect(tripAsks).toHaveLength(2);
    expect(screen.getByTestId('home-active-trips').textContent).toMatch(/Active trips\s*2Scheduled \+ boarding/);
  });

  it('a trip the server did not count seats for shows seats taken as a dash, on the figure and on its own row', async () => {
    serve({ uncounted: true });
    open({ type: 'TRANSIT' });
    const second = await screen.findByTestId('departure-tr2');
    expect(second.textContent).toContain('Seats taken: —');
    expect(second.textContent).not.toMatch(/0 seats? taken/);
    await waitFor(() => expect(screen.getByTestId('home-seats-taken').textContent).toContain('—'));
    expect(screen.getByTestId('home-seats-taken').textContent).not.toMatch(/\b37\b|\b31\b/);
  });

  it('a full answer from the server (100 trips) is "100+" and "at least", never an exact count', async () => {
    serve({ manyTrips: true });
    open({ type: 'TRANSIT' });
    await waitFor(() => expect(screen.getByTestId('home-active-trips').textContent).toContain('100+'));
    expect(screen.getByTestId('home-active-trips').textContent).toContain('at least');
    expect(screen.getByTestId('home-seats-taken').textContent).toContain('At least 100');
    expect(await screen.findByTestId('today-departures-capped')).toBeTruthy();
  });

  it('a shop sees what is running low', async () => {
    serve();
    open({ type: 'RETAIL' });
    const low = await screen.findByTestId('today-low-stock');
    await waitFor(() => expect(low.textContent).toMatch(/Running low\s*2/));
    expect(low.textContent).toContain('Shea butter 250g, Black soap.');
    expect(low).toHaveAttribute('href', '/retail-inventory');
  });

  it('shows staff only the feeds they may read, and asks for no other', async () => {
    serve({ rights: ['restaurant.kitchen.view'] });
    open({ as: 'staff' });
    expect(await screen.findByTestId('today-kitchen')).toBeInTheDocument();
    expect(screen.queryByTestId('today-tabs')).toBeNull();
    expect(screen.queryByTestId('today-sold-out')).toBeNull();
    expect(askedFor('/dine-in/tabs')).toBe(false);
    expect(askedFor('/86ed-items')).toBe(false);
  });

  it('asks a manage right alone for nothing the server reads only with the view right', async () => {
    serve({ rights: ['restaurant.kitchen.manage', 'restaurant.menu.manage', 'retail.manage'] });
    open({ as: 'staff' });
    await waitFor(() => expect(askedFor('/employees/me')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('today-kitchen')).toBeNull();
    expect(screen.queryByTestId('today-sold-out')).toBeNull();
    expect(askedFor('/restaurant/kds')).toBe(false);
    expect(askedFor('/86ed-items')).toBe(false);
  });

  it('a shop\'s staff with retail.manage only are not asked for low stock', async () => {
    serve({ rights: ['retail.manage'] });
    open({ as: 'staff', type: 'RETAIL' });
    await waitFor(() => expect(askedFor('/employees/me')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('today-low-stock')).toBeNull();
    expect(askedFor('/retail/low-stock')).toBe(false);
  });

  it('a feed refused because the business is not verified says so and points to verification, not to a right', async () => {
    serve({ unverified: ['kitchen'] });
    open();
    const unverified = await screen.findByTestId('today-kitchen-unverified', {}, { timeout: 6000 });
    expect(unverified.textContent).toMatch(/verified/);
    expect(screen.queryByTestId('today-kitchen-refused')).toBeNull();
    expect(screen.getByTestId('today-kitchen').getAttribute('href')).toBe('/kyb');
    expect(screen.getByTestId('today-kitchen').textContent).not.toMatch(/needs restaurant.kitchen.view/);
  }, 10_000);

  it('a home section refused because the business is not verified says so and points to verification, not to a right', async () => {
    serve({ unverified: ['invoices', 'reviews', 'alerts'] });
    open();
    const invoices = await screen.findByTestId('feed-unverified-invoice-figures', {}, { timeout: 6000 });
    expect(invoices.textContent).toMatch(/not verified yet/);
    expect(invoices.textContent).not.toMatch(/invoices\.view|Team Access/);
    expect(invoices.querySelector('a').getAttribute('href')).toBe('/kyb');
    expect(screen.queryByTestId('feed-refused-invoice-figures')).toBeNull();
    noZeros(invoices);
    const reviews = await screen.findByTestId('feed-unverified-review-figures');
    expect(reviews.textContent).not.toMatch(/reviews\.view/);
    const alerts = await screen.findByTestId('at-risk-unverified');
    expect(alerts.textContent).toMatch(/not verified yet/);
    expect(alerts.textContent).not.toMatch(/analytics\.view/);
    expect(screen.queryByTestId('at-risk-refused')).toBeNull();
  }, 10_000);

  it('says a feed could not be loaded, and does not show 0 in its place', async () => {
    serve({ failing: ['kitchen'] });
    open();
    expect(await screen.findByTestId('today-kitchen-failed', {}, { timeout: 6000 })).toBeInTheDocument();
    expect(screen.getByTestId('today-kitchen').textContent).not.toMatch(/No tickets waiting/);
    // The others are unaffected.
    await waitFor(() => expect(screen.getByTestId('today-tabs').textContent).toMatch(/Open tabs\s*3/));
  }, 10_000);
});

describe('Daily tools on Today', () => {
  it.each([['RETAIL','Open point of sale'],['RESTAURANT','Takeaway till']])('opens the confirmed %s cash till', async (type, name) => {
    serve({ till: true });
    open({ type });
    expect(await screen.findByRole('link', { name })).toHaveAttribute('href', '/pos');
    expect(screen.getByRole('link', { name: 'Business setup' })).toHaveAttribute('href', '/onboarding');
  });
  it.each([['HOTEL','Open front desk','/hotel-front-desk'],['TRANSIT','Open trips','/transit'],['FUEL','Station details and hours','/locations']])('uses %s operations without requesting shop settlement', async (type, name, to) => {
    serve({ till: true });
    open({ type });
    expect(await screen.findByRole('link', { name })).toHaveAttribute('href', to);
    expect(askedFor('pos/settlement')).toBe(false);
  });
  it('keeps owner setup and the till out of the stock clerk view', async () => {
    serve({rights: ['retail.view'], till: true});
    open({type:'RETAIL', as:'staff'});
    expect(await screen.findByRole('link', {name:'Products and stock'})).toHaveAttribute('href','/products');
    expect(screen.queryByText('Business setup')).toBeNull();
    expect(askedFor('pos/settlement')).toBe(false);
  });
});
