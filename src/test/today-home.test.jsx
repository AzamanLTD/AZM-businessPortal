// The today page against the server as it really answers (backend main).
// The stand-in server below answers in the real routes' shapes and refusals,
// the same ones the classic home page's test uses. Nothing mocks the portal's
// own API client: the request goes all the way down to fetch.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
// A weak test browser has no WebGL2, which would force every tier to Still.
vi.mock('@/stage/useWebGL2', () => ({ detectWebGL2: () => true, useWebGL2: () => true }));
import TodayHome from '@/pages/TodayHome';

const OWNER_ID = 20;
const BUSINESS = { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };

const day = (n) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - n); return d; };
const revenueByDay = () => Array.from({ length: 30 }, (_, i) => {
  const d = day(29 - i);
  return {
    date: d.toISOString().slice(0, 10),
    label: new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d),
    revenue: 0,
    byCurrency: { GHS: i === 29 ? '95.50' : i === 20 ? '410.00' : null, USDC: null },
  };
});
const ORDERS = [
  { id: 'o1', orderRef: 'ORD-A1', status: 'PAID', title: 'Jollof rice', currency: 'GHS', amountGhs: 95.5, amountUsdc: null,
    createdAt: new Date().toISOString(), customer: { id: 301, username: 'ama.owusu', profilePictureUrl: null }, product: { id: 'p1', name: 'Jollof rice' }, escrow: null },
];

let asked;

function serve({ rights = null, admin = false, failing = [], quiet = false, uncounted = false, payments = { waiting: 0, refundsOwed: 0 } } = {}) {
  const owner = rights === null && !admin;
  const holds = (...keys) => owner || admin || keys.some((k) => (rights || []).includes(k));
  const actsFor = (...keys) => owner || (!admin && keys.some((k) => (rights || []).includes(k)));
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refused = () => json(403, { success: false, message: 'You do not have permission for this.' });
  const need = (key) => json(403, { success: false, message: `Required: ${key}`, requiredPermission: key });
  const n = (busy) => (quiet ? 0 : busy);
  const routes = [
    // The shop's payments made outside Azaman: staff without a right for them get this 404, with its code.
    [/\/external-payments\/bills\/business\/[^/]+\/counts/, 'payments', () => (actsFor('orders.manage', 'invoices.manage', 'reservations.manage')
      ? json(200, { success: true, counts: payments }) : json(404, { success: false, code: 'NOT_FOUND', message: 'This bill does not exist or is not yours.' }))],
    [/\/business-os\/finance\/dashboard/, 'money', () => (holds('finance.view') ? json(200, { data: { revenue: 12450.5, revenuePrevious: 9960 } }) : need('finance.view'))],
    [/\/business-os\/finance\/escrow-held/, 'held', () => (holds('finance.view') ? json(200, { success: true, data: { totalHeld: 45.5, escrowCount: 2 } }) : need('finance.view'))],
    [/\/business-os\/dashboard\/at-risk/, 'alerts', () => (holds('analytics.view') ? json(200, { success: true, items: quiet ? [] : [
      { type: 'KITCHEN_AGING', severity: 'urgent', title: 'Kitchen ticket waiting 24min', subtitle: 'Table 6' },
      { type: 'LOW_STOCK', severity: 'warning', title: 'Low stock: Plantain', subtitle: '4 kg left' },
    ] }) : need('analytics.view'))],
    [/\/business-os\/employees\/me/, 'me', () => json(200, rights === null ? { success: true, employee: null } : { success: true, employee: { id: 'e1', role: 'STAFF', effectivePermissions: rights } })],
    [/\/business-os\/invoices\/stats/, 'invoices', () => (holds('invoices.view') ? json(200, { success: true, stats: { draft: 1, sent: n(2), paid: 11, voided: 0, totalRevenueUsdc: '0' } }) : need('invoices.view'))],
    [/\/business\/orders\/stats/, 'orders', () => (actsFor('orders.view', 'orders.manage') ? json(200, { success: true, stats: {
      totalOrders: 412, completedOrders: 371, pendingOrders: n(6), disputedOrders: n(1), cancelledOrders: 34,
      revenue: { GHS: '15250.50', USDC: null, counts: { GHS: 120, USDC: 0 } }, revenueByDay: revenueByDay(),
    } }) : refused())],
    [/\/business\/orders(\?|$)/, 'orders', () => (actsFor('orders.view', 'orders.manage') ? json(200, { success: true, orders: ORDERS, total: 1 }) : refused())],
    // routes/dineInRoutes.js bookingsRead: a restaurant's bookings are of tables. Today's rows, and the coming days that wait for a yes.
    [/\/dine-in\/bookings\/business(\?|$)/, 'reservations', () => (holds('reservations.view', 'reservations.manage', 'restaurant.tables.manage', 'restaurant.floor.serve') ? json(200, {
      success: true, date: new Date().toISOString().slice(0, 10), toConfirm: n(2) ? [{ date: '2099-01-01', count: n(2) }] : [],
      bookings: ['BOOKED', 'SEATED', 'NO_SHOW'].map((status, i) => ({ id: `tb${i}`, status, partySize: 2, confirmedAt: null, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 5_400_000).toISOString() })),
    }) : refused())],
    [/\/business\/reservations\/stats/, 'reservations', () => (owner || admin || holds('reservations.view') ? json(200, { total: 58, pending: n(2), confirmed: 31, cancelled: 6, checkedIn: 3, completed: 15, noShow: 1 }) : refused())],
    [/\/business\/reviews\/stats/, 'reviews', () => (owner || admin || holds('reviews.view') ? json(200, { total: 58, average: 4.6, distribution: {} }) : refused())],
    [/\/business-os\/restaurant\/kds(\?|$)/, 'kitchen', () => (holds('restaurant.kitchen.view') ? json(200, { success: true, board: { allOrders: [
      { id: 'k1', ticketNumber: 7, status: 'NEW', station: 'HOT', sentAt: new Date(Date.now() - 24 * 60_000).toISOString(), items: [{ id: 'a', station: 'GRILL', status: 'NEW' }] },
      { id: 'k2', ticketNumber: 8, status: 'PREPARING', station: 'HOT', sentAt: new Date(Date.now() - 6 * 60_000).toISOString(), items: [{ id: 'b', station: 'BAR', status: 'NEW' }] },
    ] } }) : need('restaurant.kitchen.view'))],
    [/\/dine-in\/tabs$/, 'tabs', () => (holds('restaurant.dinein.manage') ? json(200, { success: true, tabs: [
      { id: 't1', status: 'OPEN', billRequestedAt: new Date().toISOString(), items: [] },
      ...(quiet ? [] : [{ id: 't3', status: 'FINALIZED', billRequestedAt: null, items: [] }]),
    ] }) : refused())],
    [/\/business-os\/restaurant\/86ed-items/, 'soldout', () => (holds('restaurant.menu.view') ? json(200, { success: true, items: [{ id: 'p6', name: 'Goat light soup' }] }) : need('restaurant.menu.view'))],
    [/\/business-os\/hotel\/front-desk/, 'frontdesk', () => (holds('hotel.front_desk.manage') ? json(200, { success: true, overview: { arrivals: 5, departures: 3, inHouse: 12, availableRooms: 4, arrivalList: ['AVAILABLE', 'CLEANING', 'AVAILABLE', 'MAINTENANCE', null].map(status => ({ room: status ? { status } : null })) } }) : refused())],
    [/\/business-os\/hotel\/housekeeping(\?|$)/, 'housekeeping', () => (holds('hotel.housekeeping.manage') ? json(200, { success: true, board: { pending: [{}, {}], inProgress: [{ status: 'IN_PROGRESS', inspectionPassed: false }], completed: [{}], inspected: [], failed: [] } }) : refused())],
    [/\/marketplace\/business\/trips/, 'trips', (path) => {
      if (!actsFor('transit.trips.view', 'transit.trips.manage')) return json(404, { success: false, message: 'Business profile not found.' });
      const all = [
        { id: 'tr1', origin: 'Accra', destination: 'Kumasi', routeName: 'Accra-Kumasi', departureAt: new Date(Date.now() + 2 * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '12', vehicle: { capacity: 45 }, _count: { bookings: 20, seats: 31 } },
        { id: 'tr2', origin: 'Accra', destination: 'Cape Coast', routeName: 'Accra-Cape Coast', departureAt: new Date(Date.now() + 5 * 3600_000).toISOString(), status: 'SCHEDULED', fareUsdc: '9', vehicle: null, _count: { bookings: 4, seats: 6 } },
      ];
      // uncounted: the server left the seat count off the second trip.
      const sent = uncounted ? all.map((t) => (t.id === 'tr2' ? { ...t, _count: { bookings: 4 } } : t)) : all;
      const status = new URLSearchParams(path.split('?')[1] || '').get('status');
      return json(200, { success: true, trips: status ? sent.filter((t) => t.status === status) : sent });
    }],
    [/\/business-os\/retail\/low-stock/, 'lowstock', () => (holds('retail.view') ? json(200, { success: true, items: [{ id: 'r1', name: 'Shea butter 250g' }, { id: 'r2', name: 'Black soap' }] }) : need('retail.view'))],
  ];
  vi.stubGlobal('fetch', vi.fn(async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    asked.push(path);
    for (const [pattern, feed, answer] of routes) {
      if (!pattern.test(path)) continue;
      if (feed && failing.includes(feed)) return json(500, { success: false, message: 'Internal error' });
      return answer(path);
    }
    return json(404, { success: false, message: 'Not found' });
  }));
}

function open({ as = 'owner', type = 'RESTAURANT', rate = 12.5 } = {}) {
  const admin = as === 'admin';
  const user = { id: as === 'owner' ? OWNER_ID : admin ? 1 : 77, role: admin ? 'ADMIN' : 'USER' };
  const auth = { user, bizProfile: { ...BUSINESS, business_type: type }, isAdmin: admin, isAdminView: admin, isOwner: as === 'owner', authed: true, loading: false };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <CediRateProvider rate={rate}><MemoryRouter><TodayHome /></MemoryRouter></CediRateProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const askedFor = (fragment) => asked.some((p) => p.includes(fragment));
const value = (id) => screen.getByTestId(`td-${id}-value`).textContent;

beforeEach(() => {
  asked = [];
  window.localStorage.clear();
  invalidatePermissionCache();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the owner of an Eat business', () => {
  it('sees what needs them, counted from the server\'s own numbers', async () => {
    serve();
    open();
    await waitFor(() => expect(value('orders-waiting')).toBe('6'));
    expect(screen.getByTestId('td-needs').compareDocumentPosition(screen.getByTestId('money-hero')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(value('orders-disputed')).toBe('1');
    expect(value('invoices-unpaid')).toBe('2');
    expect(value('tabs-to-pay')).toBe('1');
    expect(value('reservations-pending')).toBe('2');
    expect(value('low-stock')).toBe('1');
    expect(screen.getByTestId('td-needs-summary').textContent).toBe('6 things need you');
    // Status is a colour and a word.
    expect(screen.getByTestId('td-orders-disputed').getAttribute('data-tone')).toBe('stop');
    expect(within(screen.getByTestId('td-orders-disputed')).getByText('Urgent')).toBeTruthy();
    expect(screen.getByTestId('td-orders-waiting').getAttribute('data-tone')).toBe('hold');
  });

  it('is given the Eat figures: kitchen, tabs, sold out, and the money in today in cedis', async () => {
    serve();
    open();
    await waitFor(() => expect(value('kitchen')).toBe('2'));
    expect(screen.getByTestId('td-vertical').textContent).toBe('Eat');
    expect(screen.getByTestId('td-kitchen').getAttribute('data-tone')).toBe('stop');
    expect(value('tabs')).toBe('2');
    expect(value('sold-out')).toBe('1');
    await waitFor(() => expect(value('money-today')).toBe('GH₵ 95.50'));
    expect(screen.getByTestId('today-home').textContent).not.toMatch(/\$|USDC/);
    expect(screen.getByTestId('money-hero')).toBeTruthy();
  });

  it('is told how many payments wait for an answer, and led to them', async () => {
    serve({ quiet: true, payments: { waiting: 3, refundsOwed: 1 } });
    open();
    await waitFor(() => expect(value('payments-to-check')).toBe('4'));
    expect(screen.getByTestId('td-payments-to-check').closest('a')?.getAttribute('href') ?? screen.getByTestId('td-payments-to-check').getAttribute('href')).toBe('/payments');
    await waitFor(() => expect(screen.getByTestId('td-needs-summary').textContent).toBe('1 thing needs you'));
  });

  it('is told "nothing needs you" only when every figure arrived and every one is 0', async () => {
    serve({ quiet: true });
    open();
    await waitFor(() => expect(screen.getByTestId('td-needs-summary').textContent).toBe('Nothing needs you right now'));
    expect(value('orders-waiting')).toBe('0');
  });
});

describe('a figure that did not arrive', () => {
  it('is a dash that says so, and the strip never claims all is clear', async () => {
    serve({ failing: ['orders', 'alerts'] });
    open();
    await waitFor(() => expect(screen.getByTestId('td-orders-waiting-failed')).toBeTruthy());
    expect(value('orders-waiting')).toBe('—');
    expect(value('orders-disputed')).toBe('—');
    expect(screen.getByTestId('td-orders-waiting-failed').textContent).toContain('Could not be loaded');
    await waitFor(() => expect(screen.getByTestId('td-needs-summary').textContent).not.toMatch(/nothing needs you/i));
    expect(screen.getByTestId('td-orders-failed')).toBeTruthy();
    expect(value('money-today')).toBe('—');
  });

  it('is shown as refused, with the right it needs, for staff who lack it', async () => {
    serve({ rights: ['orders.view'] });
    open({ as: 'staff' });
    await waitFor(() => expect(value('orders-waiting')).toBe('6'));
    // Not asked: staff without the right are never sent to the money, invoices or alerts.
    expect(askedFor('/finance/dashboard')).toBe(false);
    expect(askedFor('/invoices/stats')).toBe(false);
    expect(askedFor('/at-risk')).toBe(false);
    expect(screen.queryByTestId('td-invoices-unpaid')).toBeNull();
    expect(screen.getByTestId('money-hero-staff')).toBeTruthy();
    expect(screen.queryByTestId('td-revenue')).toBeNull();
  });
});

describe('the other four verticals', () => {
  it.each(['HOTEL','RETAIL','TRANSIT'])('%s puts daily actions before money', async type => {
    serve();
    open({ type });
    await screen.findByTestId('money-hero');
    expect(screen.getByTestId('td-needs').compareDocumentPosition(screen.getByTestId('money-hero')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('Stay: arrivals, departures, in house and rooms to clean', async () => {
    serve();
    open({ type: 'HOTEL' });
    await waitFor(() => expect(value('arrivals')).toBe('5'));
    expect(screen.getByTestId('td-vertical').textContent).toBe('Stay');
    expect(value('departures')).toBe('3');
    expect(value('in-house')).toBe('12');
    expect(value('housekeeping')).toBe('3');
    expect(value('rooms-to-check')).toBe('3');
    expect(value('returned-cleans')).toBe('1');
    expect(value('inspect-cleans')).toBe('1');
    expect(screen.getByTestId('td-returned-cleans').getAttribute('href')).toBe('/hotel-housekeeping');
    expect(screen.getByTestId('td-rooms-to-check').getAttribute('href')).toBe('/hotel-front-desk');
    expect(askedFor('/restaurant/kds')).toBe(false);
  });

  it('Ride: active trips, seats taken and the next departures', async () => {
    serve();
    open({ type: 'TRANSIT' });
    await waitFor(() => expect(value('active-trips')).toBe('2'));
    expect(screen.getByTestId('td-vertical').textContent).toBe('Ride');
    expect(value('seats-taken')).toBe('37');
    expect(screen.getByTestId('td-departure-tr1')).toBeTruthy();
  });

  it('Ride: a trip the server did not count seats for makes seats taken a dash, never a total with a 0 in it', async () => {
    serve({ uncounted: true });
    open({ type: 'TRANSIT' });
    await waitFor(() => expect(value('active-trips')).toBe('2'));
    expect(value('seats-taken')).toBe('—');
  });

  it('Shop: what is running low, from the stock list', async () => {
    serve();
    open({ type: 'RETAIL' });
    await waitFor(() => expect(value('shelf-low')).toBe('2'));
    expect(value('low-stock')).toBe('2');
    expect(screen.getByTestId('td-vertical').textContent).toBe('Shop');
    expect(screen.getByTestId('td-needs').textContent).toContain('Running low');
  });

  it('Fuel: says plainly that pump figures are not in the portal yet, and asks no vertical feed', async () => {
    serve();
    open({ type: 'FUEL' });
    expect(await screen.findByTestId('td-fuel-note')).toBeTruthy();
    expect(screen.getByTestId('td-vertical').textContent).toBe('Fuel');
    await waitFor(() => expect(value('orders-waiting')).toBe('6'));
    for (const piece of ['/restaurant/kds', '/hotel/', '/marketplace/business/trips', '/retail/low-stock']) expect(askedFor(piece)).toBe(false);
  });

  it('Services: no vertical pane at all', async () => {
    serve();
    open({ type: 'SERVICES' });
    await waitFor(() => expect(value('orders-waiting')).toBe('6'));
    expect(screen.queryByTestId('td-vertical')).toBeNull();
  });
});

describe('an admin looking in', () => {
  it('is told the order figures are not answered, never shown zeros', async () => {
    serve({ admin: true });
    open({ as: 'admin' });
    expect(await screen.findByTestId('td-admin-note')).toBeTruthy();
    expect(screen.getByTestId('td-orders-owner-only')).toBeTruthy();
    expect(askedFor('/business/orders')).toBe(false);
    expect(screen.queryByTestId('td-orders-waiting')).toBeNull();
  });
});

describe('Full, Lite and Still', () => {
  it('takes the tier from the person\'s choice, and stills it under reduced motion', async () => {
    serve();
    window.localStorage.setItem('azaman_visual_tier_override', 'lite');
    open();
    expect(screen.getByTestId('today-home').getAttribute('data-tier')).toBe('lite');
    cleanup();
    window.localStorage.setItem('azaman_visual_tier_override', 'still');
    open();
    expect(screen.getByTestId('today-home').getAttribute('data-tier')).toBe('still');
    cleanup();
    vi.stubGlobal('matchMedia', (q) => ({ matches: q.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
    window.localStorage.setItem('azaman_visual_tier_override', 'full');
    open();
    expect(screen.getByTestId('today-home').getAttribute('data-tier')).toBe('still');
  });

  it('a figure on its way says "updating…" in the shared state frame, and a figure that arrived does not', async () => {
    serve();
    open();
    expect(document.querySelector('.az-twin[data-twin-state="pending"]')).not.toBeNull();
    await waitFor(() => expect(value('orders-waiting')).toBe('6'));
    expect(screen.getByTestId('td-orders-waiting').closest('.az-twin').getAttribute('data-twin-state')).toBe('confirmed');
  });
});
