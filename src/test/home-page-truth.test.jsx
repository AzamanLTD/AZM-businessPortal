// The home page against the server as it really answers.
//
// The stand-in server below answers in the real routes' shapes and with the
// real routes' refusals (each is named beside it). The page used to read
// fields the server never sends, and a business with 58 reservations and two
// unpaid invoices was shown 0 and 0; staff were asked-for and shown feeds
// the server refuses them. Nothing here mocks the portal's own API client:
// the request goes all the way down to fetch.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import Dashboard from '@/pages/Dashboard';

const OWNER_ID = 20;
const BUSINESS = { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };

let asked;

/** A server for one person. `rights` null is the owner. `failing` feeds answer 500. */
function serve({ rights = null, failing = [] } = {}) {
  const owner = rights === null;
  const holds = (...keys) => owner || keys.some((k) => rights.includes(k));
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refused = () => json(403, { success: false, message: 'You do not have permission for this.' });
  const routes = [
    // requirePermission('finance.view')
    [/\/business-os\/finance\/dashboard/, 'money', () => (holds('finance.view') ? json(200, { data: { revenue: 12450.5, revenuePrevious: 9960 } }) : refused())],
    [/\/business-os\/finance\/escrow-held/, 'held', () => (holds('finance.view') ? json(200, { data: { totalHeld: '318.75', escrowCount: 4, escrows: [] } }) : refused())],
    // requirePermission('analytics.view'); the links are the server's own
    [/\/business-os\/dashboard\/at-risk/, 'alerts', () => (holds('analytics.view') ? json(200, { success: true, items: [
      { type: 'KITCHEN_AGING', severity: 'urgent', title: 'Kitchen ticket waiting 24min', subtitle: 'Table 6', link: '/restaurant/kitchen' },
      { type: 'LOW_STOCK', severity: 'warning', title: 'Low stock: Plantain', subtitle: '4 kg left', link: '/restaurant/inventory' },
      { type: 'SOMETHING_NEW', severity: 'warning', title: 'A kind this portal does not know', subtitle: '', link: '/nowhere/here' },
    ] }) : refused())],
    [/\/business-os\/dashboard\/employee-stats/, 'team', () => (holds('analytics.view') ? json(200, { success: true, stats: { totalEmployees: 9, activeShifts: 4, pendingTimeOff: 1, monthlyPayroll: '2150.00' } }) : refused())],
    // the caller's own employment and effective rights
    [/\/business-os\/employees\/me/, null, () => json(200, owner ? { success: true, employee: null } : { success: true, employee: { id: 'e1', role: 'STAFF', effectivePermissions: rights } })],
    // requirePermission('invoices.view'); the counts are inside `stats`
    [/\/business-os\/invoices\/stats/, 'invoices', () => (holds('invoices.view') ? json(200, { success: true, stats: { draft: 1, sent: 2, paid: 11, voided: 0, totalRevenueUsdc: '1840' } }) : refused())],
    // orders.view or orders.manage, else 403
    [/\/business\/orders\/stats/, 'orders', () => (holds('orders.view', 'orders.manage') ? json(200, { success: true, stats: { totalOrders: 412, completedOrders: 371, pendingOrders: 6, totalRevenue: 38210 } }) : refused())],
    [/\/business\/orders(\?|$)/, 'orders', () => (holds('orders.view', 'orders.manage') ? json(200, { success: true, orders: [{ id: 'o1', status: 'PAID', amountUsdc: 18, createdAt: new Date().toISOString(), items: [{}] }] }) : refused())],
    // these three find the business by who owns it: bare, and zeros for anyone else
    [/\/business\/reservations\/stats/, 'reservations', () => json(200, owner
      ? { total: 58, pending: 2, confirmed: 31, cancelled: 6, checkedIn: 3, completed: 15, noShow: 1 }
      : { total: 0, pending: 0, confirmed: 0, cancelled: 0, checkedIn: 0, completed: 0, noShow: 0 })],
    [/\/business\/checkin\/stats/, 'checkins', () => json(200, owner ? { today: 14, week: 61, month: 212 } : { today: 0, week: 0, month: 0 })],
    [/\/business\/reviews\/stats/, 'reviews', () => json(200, owner ? { total: 58, average: 4.6, distribution: { 5: 40, 4: 12, 3: 4, 2: 1, 1: 1 } } : { total: 0, average: 0, distribution: {} })],
    // ── "today" feeds ──
    // restaurant.kitchen.view or .manage; with no status, the tickets being cooked
    [/\/business-os\/restaurant\/kds(\?|$)/, 'kitchen', () => (holds('restaurant.kitchen.view', 'restaurant.kitchen.manage') ? json(200, { success: true, board: { allOrders: [
      { id: 'k1', ticketNumber: 7, status: 'NEW', station: 'HOT', sentAt: new Date(Date.now() - 24 * 60_000).toISOString(), items: [{ id: 'a', station: 'GRILL', status: 'NEW' }] },
      { id: 'k2', ticketNumber: 8, status: 'PREPARING', station: 'HOT', sentAt: new Date(Date.now() - 6 * 60_000).toISOString(), items: [{ id: 'b', station: 'BAR', status: 'NEW' }] },
    ], byStation: {}, totalActive: 2, rushCount: 0 } }) : refused())],
    // restaurant.dinein.manage; OPEN and FINALIZED tabs
    [/\/dine-in\/tabs$/, 'tabs', () => (holds('restaurant.dinein.manage') ? json(200, { success: true, tabs: [
      { id: 't1', status: 'OPEN', billRequestedAt: new Date().toISOString(), items: [] },
      { id: 't2', status: 'OPEN', billRequestedAt: null, items: [] },
      { id: 't3', status: 'FINALIZED', billRequestedAt: null, items: [] },
    ] }) : refused())],
    // restaurant.menu.view or .manage
    [/\/business-os\/restaurant\/86ed-items/, 'soldout', () => (holds('restaurant.menu.view', 'restaurant.menu.manage') ? json(200, { success: true, items: [{ id: 'p6', name: 'Goat light soup' }] }) : refused())],
    // hotel.front_desk.manage or hotel.guests.view; the service builds a Date from `date`, so without one it fails
    [/\/business-os\/hotel\/front-desk/, 'frontdesk', (path) => {
      if (!holds('hotel.front_desk.manage', 'hotel.guests.view')) return refused();
      if (!/[?&]date=\d{4}-\d{2}-\d{2}(&|$)/.test(path)) return json(500, { success: false, message: 'Invalid Date' });
      return json(200, { success: true, overview: { date: new Date().toISOString(), arrivals: 5, departures: 3, inHouse: 12, availableRooms: 4, arrivalList: [], departureList: [] } });
    }],
    // hotel.housekeeping.manage; each state is a list of tasks
    [/\/business-os\/hotel\/housekeeping(\?|$)/, 'housekeeping', () => (holds('hotel.housekeeping.manage') ? json(200, { success: true, board: { pending: [{}, {}], inProgress: [{}], completed: [{}], inspected: [], failed: [] } }) : refused())],
    // transit.trips.view or .manage, else 404
    [/\/marketplace\/business\/trips/, 'trips', () => (holds('transit.trips.view', 'transit.trips.manage') ? json(200, { success: true, trips: [
      { id: 'tr1', origin: 'Accra', destination: 'Kumasi', routeName: 'Accra-Kumasi', departureAt: new Date(Date.now() + 2 * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '12', vehicle: { capacity: 45 }, _count: { bookings: 20, seats: 31 } },
      { id: 'tr2', origin: 'Accra', destination: 'Cape Coast', routeName: 'Accra-Cape Coast', departureAt: new Date(Date.now() + 5 * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '9', vehicle: null, _count: { bookings: 4, seats: 6 } },
      { id: 'tr0', origin: 'Accra', destination: 'Tema', routeName: 'Accra-Tema', departureAt: new Date(Date.now() - 26 * 3600_000).toISOString(), status: 'COMPLETED', fareUsdc: '3', vehicle: { capacity: 30 }, _count: { bookings: 30, seats: 30 } },
    ] }) : json(404, { success: false, message: 'Business profile not found.' }))],
    // retail.view
    [/\/business-os\/retail\/low-stock/, 'lowstock', () => (holds('retail.view', 'retail.manage') ? json(200, { success: true, items: [
      { id: 'r1', name: 'Shea butter 250g', stockQty: 2, lowStockThreshold: 5 }, { id: 'r2', name: 'Black soap', stockQty: 0, lowStockThreshold: 5 },
    ] }) : refused())],
  ];
  vi.stubGlobal('fetch', vi.fn(async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    asked.push(path);
    for (const [pattern, feed, answer] of routes) {
      if (!pattern.test(path)) continue;
      return feed && failing.includes(feed) ? json(500, { success: false, message: 'Internal error' }) : answer(path);
    }
    return json(404, { success: false, message: 'Not found' });
  }));
}

function open({ as = 'owner', type = 'RESTAURANT' } = {}) {
  const user = { id: as === 'owner' ? OWNER_ID : 77, role: 'USER' };
  const auth = { user, bizProfile: { ...BUSINESS, business_type: type }, isAdmin: false, isAdminView: false, isOwner: as === 'owner', authed: true, loading: false };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><Dashboard /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const askedFor = (fragment) => asked.some((p) => p.includes(fragment));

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
    await waitFor(() => expect(reservations.textContent).toContain('58'));
    expect(reservations.textContent).toMatch(/No-Shows\s*1/);

    // Invoices: inside `stats`, as sent/paid/totalRevenueUsdc.
    const invoices = screen.getByTestId('home-invoice-kpis');
    await waitFor(() => expect(invoices.textContent).toMatch(/Invoices Sent\s*2/));
    expect(invoices.textContent).toMatch(/Invoices Paid\s*11/);
    expect(invoices.textContent).toContain('$1,840.00');

    // …and the first card says two are unpaid, not "All paid, or none sent."
    await waitFor(() => expect(screen.getByTestId('money-hero-invoices').textContent).toContain('2'));
    expect(screen.queryByText('All paid, or none sent.')).toBeNull();
    expect(screen.getByTestId('money-hero-held').textContent).toContain('318.75');

    // The rating: the server's `average`.
    const rating = screen.getByTestId('home-rating');
    await waitFor(() => expect(rating.textContent).toContain('4.6'));
    expect(rating.textContent).toContain('58 reviews');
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

  it('is not told "All clear" when the alerts did not load', async () => {
    serve({ failing: ['alerts'] });
    open();
    expect(await screen.findByTestId('at-risk-failed')).toBeInTheDocument();
    expect(screen.queryByText('All clear')).toBeNull();
  });

  it('is told a feed failed, never shown zeros in its place', async () => {
    serve({ failing: ['invoices', 'orders', 'reservations', 'held'] });
    open();
    expect(await screen.findByTestId('feed-failed-invoice-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-order-figures')).toBeInTheDocument();
    expect(await screen.findByTestId('feed-failed-reservation-figures')).toBeInTheDocument();
    expect(screen.queryByTestId('home-invoice-kpis')).toBeNull();
    expect(screen.queryByTestId('home-order-kpis')).toBeNull();
    // The first card still shows what it does know, and nothing it does not.
    await waitFor(() => expect(screen.getByTestId('money-hero-earned').textContent).toContain('12,450.5'));
    expect(screen.queryByTestId('money-hero-invoices')).toBeNull();
    expect(screen.queryByTestId('money-hero-held')).toBeNull();
  });
});

describe('someone on the team', () => {
  it('with kitchen rights sees orders and their own places, and no money', async () => {
    serve({ rights: ['orders.view', 'restaurant.kitchen.view', 'reservations.manage'] });
    open({ as: 'staff' });

    const orders = await screen.findByTestId('home-order-kpis');
    await waitFor(() => expect(orders.textContent).toContain('412'));
    // The order feed carries the business's revenue; it is not drawn for them.
    expect(orders.textContent).not.toContain('Revenue');
    expect(screen.queryByText('$38,210.00')).toBeNull();
    expect(screen.getByTestId('money-hero-staff')).toBeInTheDocument();

    const tiles = within(screen.getByTestId('home-tiles')).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(tiles).toEqual(['/restaurant-kitchen', '/reservations?new=true']);

    // Nothing the server would refuse them was asked for…
    for (const refused of ['/finance/', '/invoices/stats', '/dashboard/at-risk', '/dashboard/employee-stats']) {
      expect(askedFor(refused), `asked for ${refused}`).toBe(false);
    }
    // …nor the owner-only counts, which the server answers staff with zeros.
    for (const zeros of ['/reservations/stats', '/checkin/stats', '/reviews/stats']) {
      expect(askedFor(zeros), `asked for ${zeros}`).toBe(false);
    }
    expect(screen.queryByTestId('home-reservation-kpis')).toBeNull();
    expect(screen.queryByTestId('home-rating')).toBeNull();
    expect(screen.queryByTestId('home-team-kpis')).toBeNull();
    expect(screen.queryByText('All clear')).toBeNull();
  });

  it('with the finance and analytics rights sees the money and the team', async () => {
    serve({ rights: ['finance.view', 'analytics.view', 'invoices.view', 'orders.manage'] });
    open({ as: 'staff' });
    await waitFor(() => expect(screen.getByTestId('money-hero-earned').textContent).toContain('12,450.5'));
    const team = await screen.findByTestId('home-team-kpis');
    await waitFor(() => expect(team.textContent).toContain('$2,150.00'));
    expect(await screen.findByTestId('at-risk-KITCHEN_AGING')).toBeInTheDocument();
    // Still not the owner: the owner-only counts are not asked for.
    expect(askedFor('/reservations/stats')).toBe(false);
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
    await waitFor(() => expect(within(screen.getByTestId('home-tiles')).getAllByRole('link')).toHaveLength(1));
    expect(askedFor('/finance/')).toBe(false);
    expect(screen.queryByTestId('money-hero-earned')).toBeNull();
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
    // The trips are asked for once, for the figures and the departures together.
    expect(asked.filter((p) => p.includes('/marketplace/business/trips'))).toHaveLength(1);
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

  it('says a feed could not be loaded, and does not show 0 in its place', async () => {
    serve({ failing: ['kitchen'] });
    open();
    expect(await screen.findByTestId('today-kitchen-failed', {}, { timeout: 6000 })).toBeInTheDocument();
    expect(screen.getByTestId('today-kitchen').textContent).not.toMatch(/No tickets waiting/);
    // The others are unaffected.
    await waitFor(() => expect(screen.getByTestId('today-tabs').textContent).toMatch(/Open tabs\s*3/));
  }, 10_000);
});
