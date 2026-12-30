// The five transit pages against the stand-in server (e2e/standin/transit.js and home.js), which
// answers in the real routes' shapes and with their refusals. Nothing here mocks the portal's own
// API client: every request goes down to fetch.
//
// What this guards: the pages read the fields the server really sends (a parcel list is `parcels`,
// a roster `roster`, a cost `cost`); a failed request is shown as a failure and never as 0 or
// "nothing here"; staff are not asked for what they cannot read; and the one step that cannot be
// taken back (cancelling a trip, which refunds) is asked first.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { transitStandIn } from '../../e2e/standin/transit';
import { serve } from '../../e2e/standin/serve';
import { formatDateTime } from '@/lib/utils';
import TransitTrips from '@/pages/TransitTrips';
import TransitFleet from '@/pages/TransitFleet';
import TransitDrivers from '@/pages/TransitDrivers';
import TransitCargo from '@/pages/TransitCargo';
import TransitManifests from '@/pages/TransitManifests';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));
import { toast } from '@/lib/toast';
import { CediRateProvider } from '@/lib/CediRate';
import { everyMenu, pressInMenu } from './rowMenu';

const realFetch = globalThis.fetch;
let asked;       // every request: { method, path, body }
let transit;     // the stand-in for this test, to read its own store

/** Put the stand-in servers behind fetch, as one person: '' is the owner, 'as=staff&rights=...' staff. */
function install(search = '', extraRoutes = []) {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  transit = transitStandIn(q, home.who);
  serve([...extraRoutes(transit), ...home.routes, ...transit.routes], { failing: home.failing });
  const inner = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    asked.push({ method: (init.method || 'GET').toUpperCase(), path: url.replace(/^https?:\/\/[^/]+/, ''), body: init.body instanceof FormData ? init.body : init.body ? JSON.parse(init.body) : null });
    return inner(input, init);
  });
  return home;
}

/** What the stand-in itself answers for a path (to read ids and amounts the page was given). */
function standInSays(verb, path, body = {}) {
  const route = transit.routes.find((r) => r.verb === verb && r.pattern.test(path));
  return route.answer(route.pattern.exec(path), body, `http://localhost:3000${path}`).body;
}

/**
 * GET /api/marketplace/business/trips as listMyTransitTrips sends it ({ success, trips } with each
 * trip's vehicle and _count), made from the stand-in's own trips so the ids agree with every other route.
 */
const tripList = (stand) => ({
  verb: 'GET',
  pattern: /^\/api\/marketplace\/business\/trips$/,
  feed: 'trips',
  answer: () => {
    const call = (path) => {
      const r = stand.routes.find((x) => x.verb === 'GET' && x.pattern.test(path));
      return r.answer(r.pattern.exec(path), {}, `http://localhost:3000${path}`).body;
    };
    const fleet = call('/api/business-os/transit/fleet').fleet || []; // refused to crew without fleet rights
    const list = call('/api/business-os/transit/trips');
    return { status: 200, body: { success: true, trips: [...list].reverse().map((t) => ({ ...t, vehicle: fleet.find((v) => v.id === t.vehicleId) || null, _count: { bookings: 2, seats: 3 } })) } };
  },
});

function open(Page, search = '', { route = '/', extraRoutes = () => [], queries = {} } = {}) {
  const home = install(search, extraRoutes);
  const auth = {
    user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner, authed: true, loading: false,
  };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, ...queries }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={[route]}><CediRateProvider rate={10}><Page /></CediRateProvider></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const askedFor = (fragment, method) => asked.some((r) => r.path.includes(fragment) && (!method || r.method === method));
const figure = (label) => screen.getByText(label, { selector: '.i-stat__label' }).closest('.i-stat');

beforeEach(() => {
  asked = [];
  invalidatePermissionCache();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

const T = 20_000;

// ═════════════════════════════════════════════════════════════════════════════
describe('Trips', () => {

  it('shows the trips the server sent, with fares in cedis and the figures counted from them', async () => {
    open(TransitTrips, '', { route: '/transit' });
    expect(await screen.findByText('Accra - Cape Coast')).toBeTruthy();
    // home.js sends four trips, three of them open; each carries its cedi fare (fareGhs), shown as sent.
    expect(screen.getByText('GH₵ 90.00')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/≈|USDC|\$\d/);
    await waitFor(() => expect(within(figure('Trips')).getByText('4')).toBeTruthy());
    expect(within(figure('Open')).getByText('3')).toBeTruthy();
    expect(within(figure('Seats taken')).getByText('67')).toBeTruthy();
  }, T);

  it('a full list (the server sends 100 at most) is "100+", and the open trips are asked for by status', async () => {
    // 130 trips: 90 completed long ago, 40 scheduled. Oldest first, as the server sends them, 100 at most.
    const many = () => [{
      verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
      answer: (m, b, url) => {
        const status = new URL(url, 'http://localhost').searchParams.get('status');
        const all = Array.from({ length: 130 }, (_, i) => ({
          id: `m${i}`, routeName: `Route ${i}`, origin: 'Accra', destination: 'Kumasi',
          departureAt: new Date(Date.now() + (i - 90) * 3600_000).toISOString(),
          status: i < 90 ? 'COMPLETED' : 'SCHEDULED', fareUsdc: '5', vehicle: null, availableSeats: 10, _count: { bookings: 1, seats: 2 },
        }));
        return { status: 200, body: { success: true, trips: (status ? all.filter((t) => t.status === status) : all).slice(0, 100) } };
      },
    }];
    open(TransitTrips, '', { route: '/transit', extraRoutes: many });
    await waitFor(() => expect(within(figure('Trips')).getByText('100+')).toBeTruthy());
    expect(screen.getByTestId('trips-list-capped')).toBeTruthy();
    // Counted from the 100 rows that came back, only 10 would be open; asked by status, all 40 are.
    await waitFor(() => expect(within(figure('Open')).getByText('40')).toBeTruthy());
    expect(within(figure('Seats taken')).getByText('80')).toBeTruthy();
    expect(askedFor('/marketplace/business/trips?status=SCHEDULED')).toBe(true);
    expect(askedFor('/marketplace/business/trips?status=BOARDING')).toBe(true);
  }, T);

  it('a figure the server left off is a dash, never a 0: no availableSeats is "Seats left —", a trip with no seat count is "Seats taken —"', async () => {
    const trip = (id, extra) => ({
      id, routeName: `Route ${id}`, origin: 'Accra', destination: 'Kumasi', departureAt: new Date(Date.now() + 3600_000).toISOString(),
      status: 'SCHEDULED', fareGhs: '50.00', vehicle: null, ...extra,
    });
    // t1 is counted in full; t2 sends no availableSeats; t3 sends no _count.
    const sent = [
      trip('t1', { availableSeats: 10, _count: { bookings: 1, seats: 2 } }),
      trip('t2', { _count: { bookings: 1, seats: 3 } }),
      trip('t3', { availableSeats: 4 }),
    ];
    const list = () => [{
      verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
      answer: () => ({ status: 200, body: { success: true, trips: sent } }),
    }];
    open(TransitTrips, '', { route: '/transit', extraRoutes: list });
    await waitFor(() => expect(within(figure('Open')).getByText('3')).toBeTruthy());
    expect(within(figure('Seats left')).getByText('—')).toBeTruthy();
    expect(within(figure('Seats left')).queryByText('0')).toBeNull();
    expect(within(figure('Seats taken')).getByText('—')).toBeTruthy();
    expect(within(figure('Seats taken')).queryByText('0')).toBeNull();
  }, T);

  it('when every open trip sends its seats the two figures are the sums, and no trips is a true 0', async () => {
    const trip = (id, seats, left) => ({
      id, routeName: `Route ${id}`, origin: 'Accra', destination: 'Kumasi', departureAt: new Date(Date.now() + 3600_000).toISOString(),
      status: 'SCHEDULED', fareGhs: '50.00', vehicle: null, availableSeats: left, _count: { bookings: 1, seats },
    });
    const list = () => [{
      verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
      answer: () => ({ status: 200, body: { success: true, trips: [trip('a', 2, 10), trip('b', 3, 5)] } }),
    }];
    open(TransitTrips, '', { route: '/transit', extraRoutes: list });
    await waitFor(() => expect(within(figure('Seats left')).getByText('15')).toBeTruthy());
    expect(within(figure('Seats taken')).getByText('5')).toBeTruthy();
  }, T);

  it('a trip report with no seat counts shows dashes for sold, boarded and not boarded', async () => {
    const bare = () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/trips\/([^/]+)\/report$/, feed: 'trips-report',
      answer: (m) => ({ status: 200, body: { success: true, report: { trip: { id: m[1], status: 'DEPARTED' }, seats: {}, money: {} } } }),
    }];
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [...bare(), tripList(t)] });
    await pressInMenu('Accra - Tema Commuter', 'Trip report');
    const report = await screen.findByTestId('trip-report');
    await waitFor(() => expect(within(report).getByTestId('report-seats').getAttribute('data-state')).toBe('ready'));
    for (const id of ['report-seats', 'report-boarded', 'report-not-boarded']) {
      expect(within(report).getByTestId(id).textContent).toContain('—');
      expect(within(report).getByTestId(id).textContent).not.toMatch(/\b0\b/);
    }
  }, T);

  it('shows a dash for a trip the server priced only in dollars, never a conversion or 0', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    const row = (await screen.findByText('Accra - Takoradi Daily')).closest('tr');
    expect(row.textContent).toContain('—');
    expect(row.textContent).not.toMatch(/GH₵|≈|USDC|\$/);
    const priced = screen.getByText('Accra - Cape Coast Shuttle').closest('tr');
    expect(priced.textContent).toContain('GH₵ 90.00');
  }, T);

  it('edits a fare in cedis and sends it as fareGhs, never as a dollar fare', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    await pressInMenu('Accra - Cape Coast Shuttle', 'Edit');
    const fare = await screen.findByLabelText('Fare (GH₵)');
    expect(fare.value).toBe('90.00');
    fireEvent.change(fare, { target: { value: '95.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(asked.some((r) => r.method === 'PATCH' && r.path.includes('/marketplace/business/trips/'))).toBe(true));
    const sent = asked.find((r) => r.method === 'PATCH' && r.path.includes('/marketplace/business/trips/')).body;
    expect(sent).toEqual({ fareGhs: '95.50' });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Trip updated'));
  }, T);

  it('refuses a fare of nothing, and sends nothing', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    await pressInMenu('Accra - Cape Coast Shuttle', 'Edit');
    fireEvent.change(await screen.findByLabelText('Fare (GH₵)'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/amount in cedis, more than 0, with at most two decimals/)).toBeTruthy();
    expect(asked.some((r) => r.method === 'PATCH')).toBe(false);
  }, T);

  it('says the list failed, and shows no 0 and no "No trips scheduled"', async () => {
    open(TransitTrips, 'fail=trips', { route: '/transit' });
    expect(await screen.findByText('The trip list could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('No trips scheduled')).toBeNull();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
  }, T);

  it('says "not available yet" when the server has no such list (it is shadowed there today)', async () => {
    const shadowed = () => [{
      verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: null,
      answer: () => ({ status: 404, body: { success: false, message: 'Business not found.' } }),
    }];
    open(TransitTrips, '', { route: '/transit', extraRoutes: shadowed });
    expect(await screen.findByText('The trip list is not available yet.')).toBeTruthy();
    expect(screen.getByText(/Business not found/)).toBeTruthy();
    expect(screen.queryByText('No trips scheduled')).toBeNull();
  }, T);

  it('does not ask staff without a trips right for trips, and tells them why', async () => {
    open(TransitTrips, 'as=staff&rights=transit.cargo.view', { route: '/transit' });
    expect(await screen.findByText('You do not have the right to see trips.')).toBeTruthy();
    expect(askedFor('/marketplace/business/trips')).toBe(false);
    expect(askedFor('/transit/fleet')).toBe(false);
    expect(screen.queryByRole('button', { name: /Add a trip/ })).toBeNull();
  }, T);

  it('asks before cancelling a trip, and cancels only when told to', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    const at = (await everyMenu()).findIndex(([, items]) => items.includes('Cancel the trip'));
    fireEvent.click(screen.getAllByRole('button', { name: /^More for / })[at]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel the trip' }));
    expect(await screen.findByText('Cancel this trip?')).toBeTruthy();
    // Asking is not cancelling: nothing was sent to the cancel route.
    expect(askedFor('/cancel', 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the trip' }));
    await waitFor(() => expect(askedFor('/cancel', 'POST')).toBe(true));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/^Trip cancelled\. 2 booking\(s\) refunded/)));
    expect(asked.filter((r) => r.path.endsWith('/report'))).toHaveLength(2);
  }, T);

  it.each([
    ['unchanged', 'a'.repeat(64), true],
    ['changed with identical totals', 'b'.repeat(64), false],
    ['lost', undefined, false],
    ['malformed', 'bad', false],
  ])('handles a %s trip review at confirmation', async (_, fresh, allowed) => {
    let reports = 0;
    open(TransitTrips, '', { route: '/transit', extraRoutes: (stand) => [tripList(stand), {
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/trips\/([^/]+)\/report$/,
      answer: (match) => {
        const body = standInSays('GET', match[0]);
        body.report.cancellationReview = ++reports === 1 ? 'a'.repeat(64) : fresh;
        return { status: 200, body };
      },
    }] });
    const at = (await everyMenu()).findIndex(([, items]) => items.includes('Cancel the trip'));
    await pressInMenu(/^More for /, 'Cancel the trip', at);
    await screen.findByText('Cancel this trip?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the trip' }));
    if (allowed) {
      await waitFor(() => expect(askedFor('/cancel', 'POST')).toBe(true));
      expect(asked.find(row => row.path.endsWith('/cancel')).body).toEqual({ cancellationReview: fresh });
    } else {
      await screen.findByText(/The trip or its figures changed/);
      expect(askedFor('/cancel', 'POST')).toBe(false);
    }
    expect(reports).toBe(2);
  }, T);

  it('checks the report again before sending a cancellation and stops on a changed fare', async () => {
    let reports = 0;
    open(TransitTrips, '', { route: '/transit', extraRoutes: (stand) => [tripList(stand), {
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/trips\/([^/]+)\/report$/,
      answer: (match) => {
        const body = standInSays('GET', match[0]);
        body.report.money.held = ++reports === 1 ? '0.00' : '35.00';
        return { status: 200, body };
      },
    }] });
    const at = (await everyMenu()).findIndex(([, items]) => items.includes('Cancel the trip'));
    await pressInMenu(/^More for /, 'Cancel the trip', at);
    await screen.findByText('Cancel this trip?');
    expect(screen.getByText(/Held by Azaman/).textContent).toContain('GH₵ 0.00');
    expect(screen.getByText(/Cash at the counter/).textContent).toContain('Cash at the counter —');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the trip' }));
    await screen.findByText(/The trip or its figures changed/);
    expect(reports).toBe(2);
    expect(askedFor('/cancel', 'POST')).toBe(false);
  }, T);

  it('cannot cancel using a report with missing held fares', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (stand) => [tripList(stand), {
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/trips\/([^/]+)\/report$/,
      answer: (match) => {
        const body = standInSays('GET', match[0]);
        delete body.report.money.held;
        return { status: 200, body };
      },
    }] });
    const at = (await everyMenu()).findIndex(([, items]) => items.includes('Cancel the trip'));
    await pressInMenu(/^More for /, 'Cancel the trip', at);
    await screen.findByText(/The trip or its figures changed/);
    expect(screen.getByRole('button', { name: 'Cancel the trip' })).toBeDisabled();
    expect(askedFor('/cancel', 'POST')).toBe(false);
  }, T);

  it('allows deletion only when the seat count is explicitly zero', async () => {
    const trips = [null, 0].map((seats, i) => ({
      id: String(i), routeName: 'Route ' + i, status: 'SCHEDULED', departureAt: '2026-12-30T10:00:00Z',
      _count: { bookings: 0, seats },
    }));
    open(TransitTrips, '', { route: '/transit', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/,
      answer: () => ({ status: 200, body: { success: true, trips } }),
    }] });
    fireEvent.click(await screen.findByRole('button', { name: 'More for Route 0' }));
    expect(screen.getByText('Seat count unknown').closest('button').disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await pressInMenu('Route 1', 'Delete');
    expect(await screen.findByText('Delete this trip?')).toBeTruthy();
    expect(askedFor('/business/trips/', 'DELETE')).toBe(false);
  }, T);

  it('keeping the trip sends nothing', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    const at = (await everyMenu()).findIndex(([, items]) => items.includes('Cancel the trip'));
    fireEvent.click(screen.getAllByRole('button', { name: /^More for / })[at]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel the trip' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep the trip' }));
    await waitFor(() => expect(screen.queryByText('Cancel this trip?')).toBeNull());
    expect(askedFor('/cancel', 'POST')).toBe(false);
  }, T);

  it('marks a coach departed only after asking, then says how many passengers were told', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    // Two trips share this route name; the boarding one leaves first and comes first.
    const [departed] = await screen.findAllByRole('button', { name: 'Mark departed: Accra - Kumasi Express' });
    fireEvent.click(departed);
    expect(await screen.findByText('Mark the coach as departed?')).toBeTruthy();
    expect(askedFor('/status', 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Mark departed' }));
    await waitFor(() => expect(askedFor('/status', 'POST')).toBe(true));
    const sent = asked.find((r) => r.method === 'POST' && r.path.endsWith('/status'));
    expect(sent.body).toEqual({ status: 'DEPARTED', eventId: expect.stringMatching(/^portal-/) });
    // The boarding coach has ten live bookings (confirmed, boarded and one unpaid).
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Marked departed · 10 passengers told'));
  }, T);

  it('"not yet" sends nothing', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    fireEvent.click(await screen.findByRole('button', { name: 'Start boarding: Accra - Cape Coast Shuttle' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Not yet' }));
    await waitFor(() => expect(screen.queryByText('Start boarding?')).toBeNull());
    expect(askedFor('/status', 'POST')).toBe(false);
  }, T);

  it('a delay is minutes late and a reason, both asked for before anything is sent', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    await pressInMenu('Accra - Cape Coast Shuttle', 'Say it is late');
    expect(await screen.findByText(/Every passenger with a booking is told at once/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tell passengers' }));
    expect(await screen.findByText('Say how many minutes late, from 1 to 720.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '20 min' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tell passengers' }));
    expect(await screen.findByText('Say why: every passenger reads it.')).toBeTruthy();
    expect(askedFor('/status', 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Tyre change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tell passengers' }));
    await waitFor(() => expect(askedFor('/status', 'POST')).toBe(true));
    const sent = asked.find((r) => r.method === 'POST' && r.path.endsWith('/status'));
    expect(sent.body).toEqual({ status: 'DELAYED', minutes: 20, reason: 'Tyre change', eventId: expect.stringMatching(/^portal-/) });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Delay sent · 6 passengers told'));
  }, T);

  it('each trip offers only the next step: arrived for a coach on the road, never boarding', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    expect(await screen.findByRole('button', { name: 'Mark arrived: Accra - Tema Commuter' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start boarding: Accra - Tema Commuter' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark departed: Accra - Tema Commuter' })).toBeNull();
    // A coach on the road can still be late (its arrival).
    const menus = await everyMenu();
    const onTheRoad = menus.find(([of]) => of === 'Accra - Tema Commuter')[1];
    expect(onTheRoad).toContain('Say it is late');
    expect(onTheRoad).not.toContain('Mark departed');
    // One not yet boarding may leave at once: that step is behind the dots.
    expect(menus.find(([of]) => of === 'Accra - Cape Coast Shuttle')[1]).toContain('Mark departed');
    // The edit form no longer sets a status by hand.
    await pressInMenu('Accra - Cape Coast Shuttle', 'Edit');
    expect(await screen.findByText(/are set from the trip list, and every passenger is told/)).toBeTruthy();
    expect(screen.queryByLabelText('Status')).toBeNull();
  }, T);

  it('a trip report: seats, app and counter, boarded, cedis; Settle again only once it has arrived', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    await pressInMenu('Accra - Tema Commuter', 'Trip report');
    const report = await screen.findByTestId('trip-report');
    await waitFor(() => expect(askedFor('/report', 'GET')).toBe(true));
    await waitFor(() => expect(within(report).getByTestId('report-seats').getAttribute('data-state')).toBe('ready'));
    expect(within(report).getByText('Sold')).toBeTruthy();
    expect(within(report).getByTestId('report-sold').textContent).toMatch(/GH₵ [0-9]/);
    // On the road: nothing to settle yet.
    expect(within(report).queryByRole('button', { name: 'Settle again' })).toBeNull();
    expect(within(report).getByRole('button', { name: 'Passenger list (CSV)' })).toBeTruthy();
  }, T);

  it('after arrival, Settle again pays the boarded bookings and says how many', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark arrived: Accra - Tema Commuter' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark arrived' }));
    await waitFor(() => expect(askedFor('/status', 'POST')).toBe(true));
    await pressInMenu('Accra - Tema Commuter', 'Trip report');
    const settle = await screen.findByRole('button', { name: 'Settle again' });
    fireEvent.click(settle);
    await waitFor(() => expect(askedFor('/settle', 'POST')).toBe(true));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/^Settled · \d+ booking/)));
  }, T);

  it('offers neither cancelling nor settling while the server does not run them', async () => {
    open(TransitTrips, 'money=closed', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark arrived: Accra - Tema Commuter' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark arrived' }));
    await waitFor(() => expect(askedFor('/status', 'POST')).toBe(true));
    expect(askedFor('/api/config/money-actions')).toBe(true);
    expect((await everyMenu()).flatMap(([, items]) => items)).not.toContain('Cancel the trip');
    await pressInMenu('Accra - Tema Commuter', 'Trip report');
    const report = await screen.findByTestId('trip-report');
    expect(within(report).queryByRole('button', { name: /^Settle/ })).toBeNull();
  }, T);

  it('a conductor marks arrived: nobody is paid yet, and the report says when the trip settles', async () => {
    open(TransitTrips, 'as=staff&rights=transit.trips.view,transit.manifests.manage', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark arrived: Accra - Tema Commuter' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark arrived' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/the trip settles/)));
    await pressInMenu('Accra - Tema Commuter', 'Trip report');
    const report = await screen.findByTestId('trip-report');
    expect(await within(report).findByTestId('report-settle-after')).toBeTruthy();
    // Counter sales are not recorded yet: "—", never 0. Settling is for whoever manages trips.
    await waitFor(() => expect(within(report).getByTestId('report-channels').textContent).toMatch(/· —/));
    expect(within(report).queryByRole('button', { name: /^Settle/ })).toBeNull();
  }, T);

  it('the passenger list downloads as a CSV file', async () => {
    const made = [];
    const createObjectURL = vi.fn((blob) => { made.push(blob); return 'blob:list'; });
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    await pressInMenu('Accra - Tema Commuter', 'Trip report');
    fireEvent.click(await screen.findByRole('button', { name: 'Passenger list (CSV)' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(askedFor('/export', 'GET')).toBe(true);
    const text = await made[0].text();
    expect(text.split('\r\n')[0]).toBe('Seat,Passenger,Booked by,AZM-ID,Booking,Status,Paid,Boarded at');
    click.mockRestore();
  }, T);

  it('the crew (Manage boarding) can tap, but cannot edit or cancel trips', async () => {
    open(TransitTrips, 'as=staff&rights=transit.trips.view,transit.manifests.manage', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    expect(await screen.findByRole('button', { name: 'Start boarding: Accra - Cape Coast Shuttle' })).toBeTruthy();
    const offered = (await everyMenu()).flatMap(([, items]) => items);
    expect(offered).toContain('Say it is late');
    for (const no of ['Edit', 'Cancel the trip', 'Delete', 'Drivers']) expect(offered).not.toContain(no);
  }, T);

  it('reads route templates by the names the server uses: minutes, times, fare and vehicle', async () => {
    open(TransitTrips, '', { route: '/transit' });
    fireEvent.click(await screen.findByRole('button', { name: 'Show route templates' }));
    expect(await screen.findByText('Accra - Kumasi Daily')).toBeTruthy();
    expect(screen.getByText('About 270 min')).toBeTruthy();
    expect(screen.getByText('Leaves at 06:00, 13:00, 19:30')).toBeTruthy();
    // a template with no vehicle cannot make trips, and says so
    expect(screen.getByText('No vehicle: it cannot make trips')).toBeTruthy();
  }, T);

  it('shows the seats of a trip, with walkways as space and never as seats', async () => {
    open(TransitTrips, '', { route: '/transit', extraRoutes: (t) => [tripList(t)] });
    const buttons = await screen.findAllByRole('button', { name: /^Seats of / });
    // the 45-seat bus runs the oldest trip in the list; its 1C and 1D are the door
    fireEvent.click(buttons[0]);
    // 1A, 1B and 2A are booked on it: shown, and not to be clicked
    expect(await screen.findByRole('button', { name: '4A' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '1A' })).toBeNull();
    expect(screen.getAllByTitle(/^Booked/).length).toBe(3);
    expect(screen.queryByText('1C')).toBeNull();
  }, T);

  it('an admin looking in is refused the trip list honestly and it is never asked for', async () => {
    open(TransitTrips, 'as=admin', { route: '/transit' });
    expect(await screen.findByTestId('transit-trips-owner-only')).toBeTruthy();
    expect(screen.getByTestId('transit-kpis-owner-only')).toBeTruthy();
    expect(askedFor('/marketplace/business/trips')).toBe(false);
  }, T);
});

// ═════════════════════════════════════════════════════════════════════════════
describe('Fleet', () => {

  it('keeps the manager’s stale drawing visible until they choose the newer grid, then saves against that version', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    const buttons = await screen.findAllByRole('button', { name: 'Edit the seat grid' });
    const { fleet } = standInSays('GET', '/api/business-os/transit/fleet');
    const index = fleet.findIndex(v => v.seatMap && v.make === 'Yutong');
    const vehicle = fleet[index];
    const path = '/api/business-os/transit/vehicles/' + vehicle.id + '/seat-map';
    fireEvent.click(buttons[index]);
    const rows = await screen.findByLabelText('Rows');
    fireEvent.change(rows, { target: { value: '14' } });
    const { seatMap: original } = vehicle;
    const newer = standInSays('PUT', path, { ...original, rows: 13, expectedUpdatedAt: original.updatedAt });
    expect(newer.success).toBe(true);
    const save = () => screen.getByRole('button', { name: 'Save seat map' });
    fireEvent.click(save());
    await screen.findByText(/seat grid changed elsewhere/i);
    const puts = () => asked.filter(r => r.method === 'PUT' && r.path === path);
    expect(puts()[0].body).toMatchObject({ rows: 14, expectedUpdatedAt: original.updatedAt });
    expect(rows.value).toBe('14');
    expect(save().disabled).toBe(true);
    expect(toast.go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Discard edits and load latest grid/ }));
    await waitFor(() => expect(screen.getByLabelText('Rows').value).toBe('13'));
    expect(puts()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: '15' } });
    fireEvent.click(save());
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Seat map saved'));
    expect(puts()[1].body).toMatchObject({ rows: 15, expectedUpdatedAt: newer.seatMap.updatedAt });
  }, T);

  it('does not replace a first seat grid created while the manager was drawing from capacity', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    const buttons = await screen.findAllByRole('button', { name: 'Edit the seat grid' });
    const { fleet } = standInSays('GET', '/api/business-os/transit/fleet');
    const index = fleet.findIndex(v => v.seatMap === null);
    fireEvent.click(buttons[index]);
    const save = await screen.findByRole('button', { name: 'Save seat map' });
    const path = '/api/business-os/transit/vehicles/' + fleet[index].id + '/seat-map';
    const competitor = standInSays('PUT', path, { ...fleet.find(v => v.seatMap).seatMap, expectedUpdatedAt: null });
    expect(competitor.success).toBe(true);
    fireEvent.click(save);
    await screen.findByText(/seat grid changed elsewhere/i);
    expect(asked.find(r => r.method === 'PUT' && r.path === path).body.expectedUpdatedAt).toBeNull();
    expect(save.disabled).toBe(true);
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('shows the vehicles the server sent, and what is overdue, from the fleet answer alone', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    expect(await screen.findByText('Yutong ZK6122H9')).toBeTruthy();
    expect(screen.getAllByText('GR-4471-22').length).toBeGreaterThan(0);
    // a vehicle with no plate, colour, year or driver is still drawn
    expect(screen.getByText(/MAN Lion/)).toBeTruthy();
    expect(screen.getByText('No licence plate')).toBeTruthy();
    // two active vehicles have a SCHEDULED record dated in the past
    const overdue = await screen.findByTestId('fleet-overdue');
    expect(within(overdue).getByText('GT-2208-21')).toBeTruthy();
    // the Coaster and the HiAce (SCHEDULED, dated in the past) and the Isuzu (a record already marked OVERDUE)
    expect(within(figure('Service overdue')).getByText('3')).toBeTruthy();
    expect(within(overdue).getByText('ER-5560-17')).toBeTruthy();
    // the cost in cedis is the server's `costGhs`, shown as sent; a record with only a dollar cost shows a dash, never a conversion
    expect(screen.getByText('GH₵ 6,400.00')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/≈|USDC|\$\d/);
  }, T);

  it('a vehicle that sends no seat count shows a dash for its seats, never 0', async () => {
    const bare = () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/fleet$/, feed: 'fleet',
      answer: () => ({ status: 200, body: { success: true, fleet: [{ id: 'v-bare', make: 'Toyota', model: 'Hiace', licensePlate: 'GR-1-26', isActive: true, status: 'ACTIVE', maintenance: [] }] } }),
    }];
    open(TransitFleet, '', { route: '/transit-fleet', extraRoutes: bare });
    expect(await screen.findByText(/Hiace/)).toBeTruthy();
    const seats = screen.getByText('Seats').closest('dl');
    expect(seats.textContent).toContain('—, no seat grid yet');
    expect(seats.textContent).not.toMatch(/\b0, no seat grid/);
  }, T);

  it('marks the overdue record done by the RECORD id, not the vehicle id', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    const overdue = await screen.findByTestId('fleet-overdue');
    fireEvent.click(within(overdue).getAllByRole('button', { name: 'Mark done' })[0]);
    await waitFor(() => expect(askedFor('/fleet/maintenance/', 'PATCH')).toBe(true));
    const sent = asked.find((r) => r.method === 'PATCH' && r.path.includes('/fleet/maintenance/'));
    const vehicleIds = standInSays('GET', '/api/business-os/transit/fleet').fleet.map((v) => v.id);
    expect(vehicleIds).not.toContain(sent.path.split('/').pop());
    expect(sent.body).toEqual({ status: 'COMPLETED' });
  }, T);

  it('schedules service with the kinds the server knows and an exact cedi cost', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    await screen.findByText('Yutong ZK6122H9');
    fireEvent.click(await screen.findByRole('button', { name: /Schedule a service/ }));
    const dialog = await screen.findByRole('button', { name: 'Schedule' });
    const vehicleId = standInSays('GET', '/api/business-os/transit/fleet').fleet[0].id;
    fireEvent.change(screen.getByLabelText('Vehicle'), { target: { value: vehicleId } });
    fireEvent.change(screen.getByLabelText('When'), { target: { value: '2030-01-15T09:00' } });
    fireEvent.change(screen.getByLabelText('What is to be done'), { target: { value: 'Brake pads' } });
    fireEvent.change(screen.getByLabelText('Cost (GHS, optional)'), { target: { value: '150.20' } });
    fireEvent.click(dialog);
    await waitFor(() => expect(askedFor('/fleet/maintenance', 'POST')).toBe(true));
    const sent = asked.find((r) => r.method === 'POST' && r.path.endsWith('/fleet/maintenance'));
    expect(sent.body).toMatchObject({ vehicleId, type: 'SCHEDULED', description: 'Brake pads', costGhs: '150.20' });
    expect(sent.body.cost).toBeUndefined();
    expect(document.body.textContent).not.toMatch(/USDC/);
    expect(sent.body.costUsdc).toBeUndefined();
    expect(sent.body.status).toBeUndefined();
  }, T);

  it('says the fleet failed, never "No vehicles yet" or a count of 0', async () => {
    open(TransitFleet, 'fail=fleet', { route: '/transit-fleet' });
    expect(await screen.findAllByText('The fleet could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('No vehicles yet')).toBeNull();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
  }, T);

  it('staff who may only see the fleet see it whole and are never asked for maintenance', async () => {
    open(TransitFleet, 'as=staff&rights=transit.fleet.view', { route: '/transit-fleet' });
    expect(await screen.findByText('Yutong ZK6122H9')).toBeTruthy();
    expect(askedFor('/fleet/maintenance')).toBe(false);
    expect(askedFor('/maintenance/overdue')).toBe(false);
    expect(screen.queryByRole('button', { name: /Schedule a service/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add a vehicle/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Journal for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show closed services' })).toBeNull();
    // the page still shows what is due, because the fleet answer carries it
    expect(await screen.findByTestId('fleet-overdue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark done' })).toBeNull();
  }, T);

  it('takes a vehicle out of service through its own route', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Take out of service' }))[0]);
    await waitFor(() => expect(askedFor('/vehicles/', 'PATCH')).toBe(true));
    expect(asked.find((r) => r.method === 'PATCH' && r.path.endsWith('/status')).body).toEqual({ status: 'INACTIVE' });
  }, T);

  // ── the service journal ───────────────────────────────────────────────────
  const JOURNAL = /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)\/journal$/;
  const openJournal = async (name = /^Journal for GT-2208-21/) => {
    fireEvent.click(await screen.findByRole('button', { name }));
    return screen.findByRole('dialog', { name: 'Service journal' });
  };
  const fill = (dialog, label, value) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
  // The steps wait for the journal to be read, so wait for the button to be live.
  const press = async (dialog, name) => {
    await waitFor(() => expect(within(dialog).getByRole('button', { name }).disabled).toBe(false));
    fireEvent.click(within(dialog).getByRole('button', { name }));
  };
  const steps = () => asked.filter((r) => r.method === 'POST' && r.path.endsWith('/journal')).map((r) => r.body);
  /** A journal as another moment of the server would send it. */
  const journalAs = (over) => () => [{
    verb: 'GET', pattern: JOURNAL, feed: 'journal',
    answer: (m) => ({ status: 200, body: { success: true, journal: { recordId: m[1], version: 3, owner: true, status: 'OPEN', events: [], actualGhs: null, ...over } } }),
  }];

  it('the owner takes a service from quote to approval to its actual cost, each step on the version shown', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    const dialog = await openJournal();
    expect(await within(dialog).findByText('Nothing is written in this journal.')).toBeTruthy();
    // No quote and no cost yet: dashes, never 0, and nothing borrowed from the record's own cost.
    expect(dialog.textContent).not.toMatch(/GH₵/);
    await press(dialog, 'Record a quote');
    fill(dialog, 'Quote (GH₵)', '1250.50');
    fill(dialog, 'Workshop', ' Anamon Auto Works ');
    fill(dialog, 'Note (optional)', 'Parts included');
    await press(dialog, 'Save quote');
    expect(await within(dialog).findByText('Waiting for approval')).toBeTruthy();
    await waitFor(() => {
      const row = screen.getByRole('button', { name: /^Journal for GT-2208-21/, hidden: true }).closest('.i-row');
      expect(within(row).queryByText('Mark done')).toBeNull();
    });
    await press(dialog, 'Approve quote');
    expect(steps()).toHaveLength(1);
    await press(dialog, 'Confirm approval');
    // The actual cost is asked for, never filled in from the quote.
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Complete service' })).toBeTruthy());
    await press(dialog, 'Complete service');
    expect(within(dialog).getByLabelText('Actual cost (GH₵)').value).toBe('');
    fill(dialog, 'Actual cost (GH₵)', '0');
    await press(dialog, 'Save and complete');
    await waitFor(() => expect(within(dialog).getAllByText('GH₵ 0.00').length).toBe(2));
    expect(within(dialog).queryByRole('button', { name: 'Record a quote' })).toBeNull();
    expect(steps()).toEqual([
      { version: 0, action: 'QUOTE', amountGhs: '1250.50', workshop: 'Anamon Auto Works', note: 'Parts included' },
      { version: 1, action: 'APPROVE' },
      { version: 2, action: 'COMPLETE', amountGhs: '0' },
    ]);
    // Completed: it leaves the schedule.
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Journal for GT-2208-21/ })).toBeNull());
  }, T);

  it('a declined quote can be replaced, but not completed or approved', async () => {
    open(TransitFleet, '', { route: '/transit-fleet', extraRoutes: journalAs({ status: 'DECLINED' }) });
    const dialog = await openJournal();
    expect(await within(dialog).findByRole('button', { name: 'Record a quote' })).toBeTruthy();
    for (const name of ['Approve quote', 'Decline quote', 'Complete service']) expect(within(dialog).queryByRole('button', { name })).toBeNull();
  }, T);

  it('staff who manage service can quote but never approve or decline', async () => {
    open(TransitFleet, 'as=staff&rights=transit.fleet.view,transit.maintenance.manage', { route: '/transit-fleet' });
    const dialog = await openJournal();
    await within(dialog).findByRole('button', { name: 'Record a quote' });
    await press(dialog, 'Record a quote');
    fill(dialog, 'Quote (GH₵)', '300');
    fill(dialog, 'Workshop', 'Madina Garage');
    await press(dialog, 'Save quote');
    expect(await within(dialog).findByText('Only the owner can approve or decline this quote.')).toBeTruthy();
    expect(await within(dialog).findByRole('button', { name: 'Record a quote' })).toBeTruthy();
    for (const name of ['Approve quote', 'Decline quote', 'Complete service']) expect(within(dialog).queryByRole('button', { name })).toBeNull();
  }, T);

  it('refuses a quote of 0, a quote with no workshop and an empty actual cost, and sends nothing', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    const dialog = await openJournal();
    await press(dialog, 'Record a quote');
    fill(dialog, 'Quote (GH₵)', '0');
    await press(dialog, 'Save quote');
    expect(await within(dialog).findByText(/more than 0, with at most two decimals/)).toBeTruthy();
    fill(dialog, 'Quote (GH₵)', '10');
    fill(dialog, 'Workshop', '   ');
    await press(dialog, 'Save quote');
    expect(await within(dialog).findByText('Name the workshop that gave the quote.')).toBeTruthy();
    expect(within(dialog).getByLabelText('Workshop').maxLength).toBe(120);
    expect(within(dialog).getByLabelText('Note (optional)').maxLength).toBe(300);
    await press(dialog, 'Back');
    await press(dialog, 'Complete service');
    await press(dialog, 'Save and complete');
    expect(await within(dialog).findByText(/^The actual cost is an amount in cedis/)).toBeTruthy();
    expect(steps()).toEqual([]);
  }, T);

  it('when someone else moved first it says so, reads the journal again and claims nothing', async () => {
    let status = 'QUOTED';
    const moved = () => [{
      verb: 'POST', pattern: JOURNAL, feed: 'journal-write',
      answer: () => { status = 'DECLINED'; return { status: 409, body: { success: false, message: 'The journal changed. Read it again.' } }; },
    }, {
      verb: 'GET', pattern: JOURNAL, feed: 'journal',
      answer: (m) => ({ status: 200, body: { success: true, journal: { recordId: m[1], version: 1, owner: true, status, events: [], actualGhs: null } } }),
    }];
    open(TransitFleet, '', { route: '/transit-fleet', extraRoutes: moved });
    const dialog = await openJournal();
    await press(dialog, 'Approve quote');
    await press(dialog, 'Confirm approval');
    expect(await within(dialog).findByText('The journal changed. Read it again.')).toBeTruthy();
    expect(await within(dialog).findByText('Quote declined')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Confirm approval' })).toBeNull();
    expect(steps()).toHaveLength(1);
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('a journal that failed is said as a failure and offers no step', async () => {
    open(TransitFleet, 'fail=maintenance-journal', { route: '/transit-fleet' });
    const dialog = await openJournal();
    expect(await within(dialog).findByText('The journal could not be loaded just now.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Record a quote' })).toBeNull();
  }, T);

  it('closed services are read only when asked for, and their journal can only be read', async () => {
    open(TransitFleet, '', { route: '/transit-fleet' });
    const show = await screen.findByRole('button', { name: 'Show closed services' });
    expect(askedFor('/fleet/maintenance')).toBe(false);
    fireEvent.click(show);
    const dialog = await openJournal(/^Journal for .*Tyre rotation and alignment/);
    expect(asked.find((r) => r.path.includes('/fleet/maintenance')).path).toBe('/api/business-os/transit/fleet/maintenance?status=COMPLETED');
    expect(await within(dialog).findByText('Completed')).toBeTruthy();
    for (const name of ['Record a quote', 'Approve quote', 'Decline quote', 'Complete service']) expect(within(dialog).queryByRole('button', { name })).toBeNull();
  }, T);

  // ── the receipt of one entry ──────────────────────────────────────────────
  const RECEIPT = /\/journal\/([^/]+)\/receipt$/;
  const PNG64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const png = () => new File([Uint8Array.from(atob(PNG64), (c) => c.charCodeAt(0))], 'IMG 0412 Madina.png', { type: 'image/png' });
  const quoted = (over) => journalAs({ status: 'QUOTED', events: [{ revision: 3, hasReceipt: false, action: 'QUOTE', actor: 'Owner', at: '2026-12-01T10:00:00.000Z', amountGhs: '300.00', workshop: 'Madina Garage', note: null, ...over }] });
  const receiptCalls = (method) => asked.filter((r) => RECEIPT.test(r.path) && r.method === method);
  const journalReads = () => asked.filter((r) => r.method === 'GET' && r.path.endsWith('/journal')).length;
  const choosePicture = async (dialog, file) => {
    await within(dialog).findByRole('button', { name: /^Attach receipt/ });
    await press(dialog, /^Attach receipt/);
    fireEvent.change(within(dialog).getByLabelText('Receipt picture'), { target: { files: [file] } });
  };
  const withPreview = () => {
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:chosen'), revokeObjectURL });
    return revokeObjectURL;
  };

  it('a receipt is attached to a written quote after a check, then opened, and is kept nowhere', async () => {
    const revoked = withPreview();
    const built = vi.spyOn(QueryClient.prototype, 'mount');
    open(TransitFleet, 'as=staff&rights=transit.fleet.view,transit.maintenance.manage', { route: '/transit-fleet' });
    const client = built.mock.contexts[0];
    built.mockRestore();
    const cached = [];
    client.getQueryCache().subscribe(() => cached.push(JSON.stringify(client.getQueryCache().getAll().map((x) => x.state.data))));
    const dialog = await openJournal();
    await within(dialog).findByRole('button', { name: 'Record a quote' });
    await press(dialog, 'Record a quote');
    fill(dialog, 'Quote (GH₵)', '300');
    fill(dialog, 'Workshop', 'Madina Garage');
    await press(dialog, 'Save quote');
    await choosePicture(dialog, png());
    // Chosen is not sent: it is shown first, with the warning, and no other step can be taken.
    expect((await within(dialog).findByAltText('The receipt you chose')).getAttribute('src')).toBe('blob:chosen');
    expect(within(dialog).getByText(/cannot be replaced or removed/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Record a quote' })).toBeNull();
    expect(receiptCalls('POST')).toHaveLength(0);
    const before = journalReads();
    await press(dialog, 'Attach this receipt');
    await within(dialog).findByRole('button', { name: /^View receipt/ });
    expect(toast.go).toHaveBeenCalledWith('Receipt attached');
    expect(journalReads()).toBe(before + 1);
    expect(revoked).toHaveBeenCalledWith('blob:chosen');
    const [sent] = receiptCalls('POST');
    expect(sent.path).toMatch(/\/fleet\/maintenance\/[^/]+\/journal\/1\/receipt$/);
    expect([...sent.body.keys()]).toEqual(['receipt']);
    expect(sent.body.get('receipt').name).toBe('receipt'); // not the name it has on the device
    expect(within(dialog).queryByRole('button', { name: /^Attach receipt/ })).toBeNull();

    await press(dialog, /^View receipt/);
    const picture = await within(dialog).findByAltText(/^Receipt: quote recorded/);
    expect(picture.getAttribute('src')).toBe(`data:image/png;base64,${PNG64}`);
    // The cache was watched all along, and never held the picture; storage does not either.
    expect(cached.some((c) => c.includes('Madina Garage'))).toBe(true);
    expect(cached.join()).not.toContain('iVBORw0KGgo');
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain('iVBORw0KGgo');
    await press(dialog, /^Hide receipt/);
    expect(within(dialog).queryByAltText(/^Receipt:/)).toBeNull();
    // Opened again, it is asked for again.
    await press(dialog, /^View receipt/);
    await within(dialog).findByAltText(/^Receipt: quote recorded/);
    expect(receiptCalls('GET')).toHaveLength(2);
  }, T);

  it('only a quote or a completion can carry a receipt, and only when the server speaks of receipts', async () => {
    const base = { actor: 'Owner', at: '2026-12-01T10:00:00.000Z', amountGhs: null, workshop: null, note: null };
    open(TransitFleet, '', {
      route: '/transit-fleet',
      extraRoutes: journalAs({
        status: 'COMPLETED',
        events: [
          { ...base, action: 'QUOTE', amountGhs: '10.00' }, // an older server: no revision, no hasReceipt
          { ...base, revision: 2, hasReceipt: false, action: 'APPROVE' },
          { ...base, revision: 3, hasReceipt: false, action: 'COMPLETE', amountGhs: '10.00' },
        ],
      }),
    });
    const dialog = await openJournal();
    const offers = await within(dialog).findAllByRole('button', { name: /^Attach receipt/ });
    expect(offers.map((b) => b.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Attach receipt: completed/)]);
  }, T);

  it('a file of the wrong kind, an empty one or one over 3 MB is refused here and never sent', async () => {
    withPreview();
    open(TransitFleet, '', { route: '/transit-fleet', extraRoutes: quoted() });
    const dialog = await openJournal();
    await choosePicture(dialog, new File(['%PDF'], 'r.pdf', { type: 'application/pdf' }));
    expect(await within(dialog).findByText('Choose a JPEG or PNG picture of the receipt.')).toBeTruthy();
    await choosePicture(dialog, new File([], 'r.png', { type: 'image/png' }));
    expect(await within(dialog).findByText('This file is empty.')).toBeTruthy();
    await choosePicture(dialog, new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'r.jpg', { type: 'image/jpeg' }));
    expect(await within(dialog).findByText(/larger than 3 MB/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Attach this receipt' })).toBeNull();
    // Exactly 3 MB is within the limit, and what was chosen can still be discarded.
    await choosePicture(dialog, new File([new Uint8Array(3 * 1024 * 1024)], 'r.jpg', { type: 'image/jpeg' }));
    await press(dialog, 'Discard');
    expect(await within(dialog).findByRole('button', { name: /^Attach receipt/ })).toBeTruthy();
    expect(receiptCalls('POST')).toHaveLength(0);
  }, T);

  /** Sends one receipt to a server where `post` decides what happens to it. */
  const sendOne = async (post) => {
    withPreview();
    const state = { hasReceipt: false, journalDown: false };
    open(TransitFleet, '', {
      route: '/transit-fleet',
      extraRoutes: () => [
        { verb: 'POST', pattern: RECEIPT, feed: null, answer: () => post(state) },
        {
          verb: 'GET', pattern: JOURNAL, feed: null,
          answer: (m) => (state.journalDown
            ? { status: 500, body: { success: false, message: 'Internal error' } }
            : quoted({ hasReceipt: state.hasReceipt })()[0].answer(m)),
        },
      ],
    });
    const dialog = await openJournal();
    await choosePicture(dialog, png());
    const before = journalReads();
    await press(dialog, 'Attach this receipt');
    await waitFor(() => expect(journalReads()).toBe(before + 1));
    return dialog;
  };

  it('when someone else attached one first the refusal is shown and theirs can be viewed', async () => {
    const dialog = await sendOne((s) => {
      s.hasReceipt = true;
      return { status: 409, body: { success: false, code: 'RECEIPT_EXISTS', message: 'This entry already has a receipt. Refresh the journal.' } };
    });
    expect(await within(dialog).findByText('This entry already has a receipt. Refresh the journal.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /^View receipt/ })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Attach this receipt' })).toBeNull();
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('a lost answer claims nothing: the journal is read again and says what it holds', async () => {
    const dialog = await sendOne((s) => { s.hasReceipt = true; throw new TypeError('Failed to fetch'); });
    expect(await within(dialog).findByText(/The answer was lost, but this entry has a receipt now/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /^View receipt/ })).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it.each([
    ['a server failure', { status: 500, body: { success: false, message: 'Internal error' } }],
    ['an OK answer about another entry', { status: 200, body: { success: true, revision: 9, hasReceipt: true } }],
  ])('%s that left no receipt is not taken as attached, and the picture is kept for another try', async (_, answer) => {
    const dialog = await sendOne(() => answer);
    expect(await within(dialog).findByText(/the journal does not show one here/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Attach this receipt' }).disabled).toBe(false);
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('when neither the receipt nor the journal answers, it says the outcome is not known', async () => {
    const dialog = await sendOne((s) => { s.journalDown = true; return { status: 500, body: { success: false, message: 'Internal error' } }; });
    expect(await within(dialog).findByText(/It is not known whether the receipt was attached/)).toBeTruthy();
    expect(within(dialog).getByText('The journal could not be loaded just now.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Attach this receipt' })).toBeNull();
  }, T);

  it.each([
    ['a receipt that is not there', { status: 404, body: { success: false, message: 'This receipt is unavailable.' } }, 'This receipt is unavailable.'],
    ['the receipt of another entry', { status: 200, body: { success: true, revision: 4, mime: 'image/png', image: PNG64 } }, 'The receipt could not be opened just now.'],
    ['a kind of file that is not allowed', { status: 200, body: { success: true, revision: 3, mime: 'image/svg+xml', image: 'PHN2Zz4=' } }, 'The receipt could not be opened just now.'],
  ])('%s is said as a failure and shows no picture', async (_, answer, said) => {
    open(TransitFleet, '', {
      route: '/transit-fleet',
      extraRoutes: () => [{ verb: 'GET', pattern: RECEIPT, feed: null, answer: () => answer }, ...quoted({ hasReceipt: true })()],
    });
    const dialog = await openJournal();
    await within(dialog).findByRole('button', { name: /^View receipt/ });
    await press(dialog, /^View receipt/);
    expect(await within(dialog).findByText(said)).toBeTruthy();
    expect(within(dialog).queryByAltText(/^Receipt:/)).toBeNull();
  }, T);

  it('an admin looking in is offered no receipt: the server keeps them to workplace accounts', async () => {
    open(TransitFleet, 'as=admin', { route: '/transit-fleet', extraRoutes: quoted({ hasReceipt: true }) });
    const dialog = await openJournal();
    expect(await within(dialog).findByText('Quote recorded')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /receipt/i })).toBeNull();
  }, T);

  // ── a receipt attached to the wrong entry ─────────────────────────────────
  const CORRECTION = /\/journal\/([^/]+)\/receipt\/correction$/;
  const corrections = () => asked.filter((r) => CORRECTION.test(r.path));
  const chooseRight = async (dialog) => {
    await press(dialog, /^View receipt/);
    await within(dialog).findByAltText(/^Receipt: quote recorded/);
    await press(dialog, /^Correct receipt/);
    fireEvent.change(within(dialog).getByLabelText('Receipt picture'), { target: { files: [png()] } });
    await within(dialog).findByAltText('The receipt you chose');
  };

  it('the owner corrects the receipt that is open, with a reason, and the first one can still be opened', async () => {
    withPreview();
    open(TransitFleet, '', { route: '/transit-fleet' });
    const dialog = await openJournal();
    await press(dialog, 'Record a quote');
    fill(dialog, 'Quote (GH₵)', '300');
    fill(dialog, 'Workshop', 'Madina Garage');
    await press(dialog, 'Save quote');
    await choosePicture(dialog, png());
    await press(dialog, 'Attach this receipt');
    await press(dialog, 'Approve quote');
    await press(dialog, 'Confirm approval');
    expect(await within(dialog).findAllByText('Quote approved')).toHaveLength(2);
    // Not offered until the receipt itself has been opened.
    await within(dialog).findByRole('button', { name: /^View receipt/ });
    expect(within(dialog).queryByRole('button', { name: /^Correct receipt/ })).toBeNull();

    await chooseRight(dialog);
    expect(within(dialog).getByText(/The amount and any approval do not change/)).toBeTruthy();
    await press(dialog, 'Save correction');
    expect(await within(dialog).findByText('Say why this receipt is being corrected.')).toBeTruthy();
    expect(corrections()).toHaveLength(0);
    expect(within(dialog).getByLabelText('Reason for the correction').maxLength).toBe(300);
    fill(dialog, 'Reason for the correction', ' Belongs to the other bus ');
    await press(dialog, 'Save correction');

    // The textarea also contains the reason while the journal is refreshing.
    // Wait for the saved entry before checking the reason on it.
    expect(await within(dialog).findByText(/^Receipt corrected by Owner/)).toBeTruthy();
    expect(within(dialog).getByText('Belongs to the other bus')).toBeTruthy();
    expect(toast.go).toHaveBeenCalledWith('Receipt corrected');
    const [sent] = corrections();
    expect(sent.path).toMatch(/\/journal\/1\/receipt\/correction$/);
    expect(sent.body.get('expectedVersion')).toBe('1');
    expect(sent.body.get('reason')).toBe('Belongs to the other bus');
    expect(sent.body.get('receipt').name).toBe('receipt');
    // The decision and the amount are as they were.
    expect(within(dialog).getAllByText('Quote approved')).toHaveLength(2);
    expect(within(dialog).getByText('GH₵ 300.00, Madina Garage')).toBeTruthy();

    await press(dialog, /^View earlier receipt 1/);
    expect(await within(dialog).findByAltText(/^Earlier receipt 1:/)).toBeTruthy();
    expect(asked.at(-1).path).toMatch(/\/receipt\?version=1$/);
    // An earlier picture is evidence: it is never what gets corrected.
    expect(within(dialog).queryByRole('button', { name: /^Correct receipt/ })).toBeNull();
  }, T);

  const corrected = { hasReceipt: true, receiptVersion: 2, receiptCorrections: [{ version: 2, actor: 'Owner', at: '2026-12-02T10:00:00.000Z', reason: 'Wrong bus' }] };
  const picture = (version) => () => ({ status: 200, body: { success: true, revision: 3, version, mime: 'image/png', image: PNG64 } });

  it('staff read that a receipt was corrected, but cannot correct it or open the earlier one', async () => {
    open(TransitFleet, 'as=staff&rights=transit.fleet.view,transit.maintenance.manage', {
      route: '/transit-fleet',
      extraRoutes: () => [
        { verb: 'GET', pattern: RECEIPT, feed: null, answer: picture(2) },
        { ...quoted(corrected)()[0], answer: (m) => { const a = quoted(corrected)()[0].answer(m); a.body.journal.owner = false; return a; } },
      ],
    });
    const dialog = await openJournal();
    expect(await within(dialog).findByText('Wrong bus')).toBeTruthy();
    await press(dialog, /^View receipt/);
    await within(dialog).findByAltText(/^Receipt: quote recorded/);
    expect(within(dialog).queryByRole('button', { name: /^Correct receipt|earlier receipt/ })).toBeNull();
  }, T);

  it('a server that does not say which version it sent offers no correction', async () => {
    open(TransitFleet, '', {
      route: '/transit-fleet',
      extraRoutes: () => [{ verb: 'GET', pattern: RECEIPT, feed: null, answer: picture(undefined) }, ...quoted({ hasReceipt: true })()],
    });
    const dialog = await openJournal();
    await press(dialog, /^View receipt/);
    await within(dialog).findByAltText(/^Receipt: quote recorded/);
    expect(within(dialog).queryByRole('button', { name: /^Correct receipt/ })).toBeNull();
  }, T);

  it.each([
    ['a refusal because someone corrected it first', true, () => ({ status: 409, body: { success: false, code: 'RECEIPT_CHANGED', message: 'This receipt was corrected meanwhile.' } }), 'This receipt was corrected meanwhile.'],
    ['a lost answer that had been kept', true, () => { throw new TypeError('Failed to fetch'); }, /The answer was lost, but this receipt has been corrected now/],
    ['a lost answer that was not kept', false, () => { throw new TypeError('Failed to fetch'); }, /the journal does not show it. You can try again/],
    ['an OK answer with another version', false, () => ({ status: 200, body: { success: true, revision: 3, version: 5, hasReceipt: true } }), /the journal does not show it. You can try again/],
  ])('%s is never said to be a saved correction', async (_, moved, post, said) => {
    withPreview();
    let now = { hasReceipt: true, receiptVersion: 1, receiptCorrections: [] };
    open(TransitFleet, '', {
      route: '/transit-fleet',
      extraRoutes: () => [
        { verb: 'POST', pattern: CORRECTION, feed: null, answer: () => { if (moved) now = corrected; return post(); } },
        { verb: 'GET', pattern: RECEIPT, feed: null, answer: picture(1) },
        { verb: 'GET', pattern: JOURNAL, feed: null, answer: (m) => quoted(now)()[0].answer(m) },
      ],
    });
    const dialog = await openJournal();
    await chooseRight(dialog);
    fill(dialog, 'Reason for the correction', 'Wrong bus');
    await press(dialog, 'Save correction');
    expect(await within(dialog).findByText(said)).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    // Kept for another try only while it still corrects the receipt that was opened.
    const again = within(dialog).queryByRole('button', { name: 'Save correction' });
    if (moved) expect(again).toBeNull();
    else expect(within(dialog).getByLabelText('Reason for the correction').value).toBe('Wrong bus');
  }, T);

  it('"Mark done" on a service that has a journal shows the refusal of the server', async () => {
    const refused = () => [{
      verb: 'PATCH', pattern: /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)$/, feed: null,
      answer: () => ({ status: 409, body: { success: false, message: 'Complete it from the journal.' } }),
    }];
    open(TransitFleet, '', { route: '/transit-fleet', extraRoutes: refused });
    fireEvent.click(within(await screen.findByTestId('fleet-overdue')).getAllByRole('button', { name: 'Mark done' })[0]);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Complete it from the journal.'));
    expect(toast.go).not.toHaveBeenCalled();
  }, T);
});

// ═════════════════════════════════════════════════════════════════════════════
describe('Drivers', () => {

  it("shows today's roster as the server sent it, and asks only for a window of days", async () => {
    open(TransitDrivers, '', { route: '/transit-drivers' });
    expect((await screen.findAllByText('kofi_boateng')).length).toBeGreaterThan(0);
    expect(screen.getByText('Checked in')).toBeTruthy();
    // a driver with a very long name, and an assignment with no trip yet
    expect(screen.getByText('nana_kwabena_owusu_ansah_agyeman_badu')).toBeTruthy();
    expect(screen.getByText('No trip yet')).toBeTruthy();
    const roster = asked.find((r) => r.path.includes('/transit/drivers'));
    expect(roster.path).toMatch(/startDate=\d{4}-\d{2}-\d{2}&endDate=\d{4}-\d{2}-\d{2}/);
    expect(roster.path).not.toContain('month=');
  }, T);

  it('a cancelled assignment says cancelled and offers no next step', async () => {
    open(TransitDrivers, '', { route: '/transit-drivers' });
    await screen.findAllByText('kofi_boateng');
    const tile = screen.getByText('Kumasi - Tamale Overnight').closest('div[style]').parentElement;
    expect(within(tile).getAllByText('Cancelled').length).toBeGreaterThan(0);
    expect(within(tile).queryByRole('button')).toBeNull();
  }, T);

  it('moves a driver to the next status by the assignment id', async () => {
    open(TransitDrivers, '', { route: '/transit-drivers' });
    fireEvent.click((await screen.findAllByRole('button', { name: /^Move to on duty/ }))[0]);
    await waitFor(() => expect(askedFor('/transit/drivers/', 'PATCH')).toBe(true));
    const write = asked.find((r) => r.method === 'PATCH');
    const duty = standInSays('GET', '/api/business-os/transit/drivers').roster
      .find((item) => write.path.endsWith('/' + item.id + '/status'));
    expect(duty.tripId).toEqual(expect.any(String));
    expect(write.body).toEqual({ status: 'ON_DUTY', expectedTripId: duty.tripId });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/is now on duty$/)));
  }, T);

  it('does not announce a duty when the response belongs to another trip', async () => {
    open(TransitDrivers, '', { route: '/transit-drivers', extraRoutes: () => [{
      verb: 'PATCH', pattern: /^\/api\/business-os\/transit\/drivers\/([^/]+)\/status$/,
      answer: (match) => {
        const row = standInSays('GET', '/api/business-os/transit/drivers').roster.find((a) => a.id === match[1]);
        return { status: 200, body: { success: true, assignment: { ...row, tripId: 'other-trip', status: 'ON_DUTY' } } };
      },
    }] });
    fireEvent.click((await screen.findAllByRole('button', { name: /^Move to on duty/ }))[0]);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Duty change not confirmed. Check the refreshed roster.'));
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('never names a driver after leaving the workplace during a duty change', async () => {
    const view = open(TransitDrivers, '', { route: '/transit-drivers' });
    const button = (await screen.findAllByRole('button', { name: /^Move to on duty/ }))[0];
    const original = globalThis.fetch;
    let resume;
    const hold = new Promise((resolve) => { resume = resolve; });
    let sent;
    globalThis.fetch = (input, init) => {
      if (init?.method === 'PATCH') {
        sent = hold.then(() => original(input, init));
        return sent;
      }
      return original(input, init);
    };
    fireEvent.click(button);
    await waitFor(() => expect(sent).toBeDefined());
    view.unmount();
    resume();
    await sent;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toast.stop).not.toHaveBeenCalled();
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('says the roster failed, never "Nobody is rostered today"', async () => {
    open(TransitDrivers, 'fail=drivers', { route: '/transit-drivers' });
    expect(await screen.findByText('The roster could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('Nobody is rostered today')).toBeNull();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
  }, T);

  it('lists active vehicles for an emergency reassignment and sends the ids the server wants', async () => {
    open(TransitDrivers, '', { route: '/transit-drivers' });
    await screen.findAllByText('kofi_boateng');
    fireEvent.click(screen.getByRole('button', { name: /Emergency reassign/ }));
    const tripSelect = await screen.findByLabelText('Trip to move');
    const vehicleSelect = await screen.findByLabelText('Replacement vehicle');
    const trip = standInSays('GET', '/api/business-os/transit/trips').find((t) => t.status === 'BOARDING');
    // Each trip offered says its day as well as its time: the list spans several days.
    const option = [...tripSelect.querySelectorAll('option')].find((o) => o.value === trip.id);
    expect(option.textContent).toContain(formatDateTime(trip.departureAt));
    expect(option.textContent).toMatch(/\d{4}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec/);
    fireEvent.change(tripSelect, { target: { value: trip.id } });
    // the car is out of service and is not offered
    expect(within(vehicleSelect).queryByText(/Corolla/)).toBeNull();
    const coaster = standInSays('GET', '/api/business-os/transit/fleet').fleet.find((v) => v.model === 'Coaster');
    fireEvent.change(vehicleSelect, { target: { value: coaster.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Move the trip now' }));
    await waitFor(() => expect(askedFor('/irops/reassign', 'POST')).toBe(true));
    expect(asked.find((r) => r.path.endsWith('/irops/reassign')).body).toEqual({ sourceTripId: trip.id, targetVehicleId: coaster.id });
    await screen.findByText(/Delivery could not be confirmed/);
    expect(screen.getByText(/Not reached —/)).toBeTruthy();
    expect(screen.getByText(/Seat changes were not reported/)).toBeTruthy();
  }, T);

  it('keeps each group seat and missed notice visible to the manager only in this store', async () => {
    const home = install('', () => [{
      verb: 'POST', pattern: /^\/api\/business-os\/transit\/irops\/reassign$/,
      answer: () => ({ status: 200, body: {
        success: true, newTripId: 'trip-replaced', passengersTold: 0, passengersToldBySms: 1, passengersNotReached: 2,
        seatChanges: [{ bookingId: 'group-a', from: '1A', to: '2A' }, { bookingId: 'group-a', from: '1B', to: '2B' }],
      } }),
    }]);
    const client = new QueryClient();
    const page = (id) => (
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ authed: true, user: home.user, bizProfile: { ...home.bizProfile, id } }}>
          <LazyMotion features={domAnimation}><MemoryRouter><TransitDrivers /></MemoryRouter></LazyMotion>
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    const view = render(page(home.bizProfile.id));
    await screen.findAllByText('kofi_boateng');
    fireEvent.click(screen.getByRole('button', { name: /Emergency reassign/ }));
    const trip = standInSays('GET', '/api/business-os/transit/trips').find((t) => t.status === 'BOARDING');
    const vehicle = standInSays('GET', '/api/business-os/transit/fleet').fleet.find((v) => v.model === 'Coaster');
    fireEvent.change(await screen.findByLabelText('Trip to move'), { target: { value: trip.id } });
    fireEvent.change(await screen.findByLabelText('Replacement vehicle'), { target: { value: vehicle.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Move the trip now' }));
    await screen.findByText('trip-replaced');
    expect(screen.getByText(/Not reached 2/).textContent).toContain('App notices sent 0');
    expect(screen.getAllByText('group-a')).toHaveLength(2);
    expect(screen.getByText('2A')).toBeTruthy();
    expect(screen.getByText('2B')).toBeTruthy();
    view.rerender(page('second-store'));
    expect(screen.queryByText('trip-replaced')).toBeNull();
    expect(screen.queryByText('group-a')).toBeNull();
  }, T);

  it('staff who may only manage drivers get no emergency button and no fleet request', async () => {
    open(TransitDrivers, 'as=staff&rights=transit.drivers.manage', { route: '/transit-drivers' });
    expect((await screen.findAllByText('kofi_boateng')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Emergency reassign/ })).toBeNull();
    expect(askedFor('/transit/fleet')).toBe(false);
  }, T);
});

// ═════════════════════════════════════════════════════════════════════════════
describe('Cargo', () => {

  it('shows the parcels the server sent (its `parcels`), by status, with prices in cedis', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    // A parcel's price is kept in dollars only: no cedi figure, so a dash, never a conversion.
    expect(screen.queryByText('≈ GH₵ 180.00')).toBeNull();
    expect(document.body.textContent).not.toMatch(/≈|USDC|\$\d/);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    // 14 parcels, two of them waiting on trip t1; the "On the road" column holds the three in transit
    await waitFor(() => expect(within(figure('Parcels')).getByText('14')).toBeTruthy());
    expect(screen.getAllByText('Fragile', { selector: '.i-tag' }).length).toBe(2);
    // a parcel with no sender phone and no address is still drawn
    expect(screen.getAllByText('Bag of shea butter', { selector: 'div' }).length).toBe(2);
  }, T);

  it('does not fall over on the trip list the server sends ({ success, trips }), and lists its trips', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    await screen.findByText('Carton of Kente cloth (6 pieces)');
    const filter = screen.getByLabelText('Trip');
    await waitFor(() => expect(within(filter).getAllByRole('option').length).toBeGreaterThan(1));
    expect(within(filter).getByText(/Accra to Kumasi/)).toBeTruthy();
  }, T);

  it('says the parcels failed, never "0 parcels" or "No parcels"', async () => {
    open(TransitCargo, 'fail=cargo', { route: '/transit-cargo' });
    expect(await screen.findByText('The parcels could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('No parcels')).toBeNull();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
  }, T);

  it('a failed trip list is said inline and leaves the parcels in place', async () => {
    open(TransitCargo, 'fail=trips', { route: '/transit-cargo' });
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    expect(await screen.findByText('The trip list could not be loaded just now.')).toBeTruthy();
  }, T);

  it('finds a waybill across trips, shows the latest step first and clears a previous match before a fresh search', async () => {
    const match = { id: 'way-7', businessProfileId: 'biz-1', waybillNumber: 'W-6AB9CD' };
    open(TransitCargo, 'as=staff&rights=transit.cargo.view', { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo$/, feed: 'cargo',
      answer: (m, b, url) => ({ status: 200, body: {
        success: true, parcels: new URL(url, 'http://localhost').searchParams.get('waybill') === match.waybillNumber ? [match] : [],
      } }),
    }, {
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo\/way-7$/, feed: 'cargo',
      answer: () => ({ status: 200, body: {
        success: true, parcel: { ...match, senderName: 'Esi', receiverName: 'Kwaku', status: 'IN_TRANSIT',
          description: 'Box of tools', handoverCode: '864298', proofOfDeliveryUrl: 'https://private.example/proof' },
        history: [
          { step: 'CREATED', at: '2030-01-01T08:00:00Z', by: 'Clerk', note: 'Private station note' },
          { step: 'MOVED', at: '2030-01-01T09:00:00Z', by: 'Supervisor' },
        ],
      } }),
    }] });
    fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'DELIVERED' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Find by waybill' }));
    const modal = within(await screen.findByRole('dialog', { name: 'Find by waybill' }));
    const input = modal.getByLabelText('Waybill number');
    const search = modal.getByRole('button', { name: 'Find parcel' });
    fireEvent.change(input, { target: { value: ' 6ab9cd ' } });
    fireEvent.click(search);
    expect(await modal.findByText('Esi to Kwaku', { exact: false })).toBeTruthy();
    expect(askedFor('/cargo?waybill=W-6AB9CD')).toBe(true);
    expect(screen.getByLabelText('Status').value).toBe('DELIVERED');
    expect(modal.getAllByRole('listitem')[0].textContent).toMatch(/Moved to another trip.*Supervisor/);
    expect(document.body.textContent).not.toMatch(/864298|private.example|Private station note/);
    fireEvent.change(input, { target: { value: 'W-23FREW' } });
    expect(modal.queryByText('Parcel history')).toBeNull();
    fireEvent.click(search);
    expect(await modal.findByText(/No parcel has this waybill/)).toBeTruthy();
    expect(asked.filter(r => r.path.endsWith('cargo/way-7'))).toHaveLength(1);
    expect(asked.some(r => r.method !== 'GET' && r.path.includes('/cargo'))).toBe(false);
  }, T);

  it('rejects malformed input locally and refuses a mismatched waybill response', async () => {
    let foreign = true;
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo$/, feed: 'cargo',
      answer: (m, b, url) => ({ status: 200, body: { success: true, parcels: url.includes('waybill=') ?
        [{ id: 'other', waybillNumber: 'W-6AB9CD', businessProfileId: foreign ? 'elsewhere' : 'biz-1' }] : [] } }),
    }, {
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo\/other$/, feed: 'cargo',
      answer: () => ({ status: 200, body: { success: true, history: [], parcel: {
        id: 'different', waybillNumber: 'W-6AB9CD', businessProfileId: 'biz-1', description: 'Other parcel',
      } } }),
    }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Find by waybill' }));
    const input = await screen.findByLabelText('Waybill number');
    const search = screen.getByRole('button', { name: 'Find parcel' });
    fireEvent.change(input, { target: { value: 'W-66' } });
    fireEvent.click(search);
    expect(await screen.findByText(/Enter the six characters/)).toBeTruthy();
    expect(askedFor('?waybill=')).toBe(false);
    fireEvent.change(input, { target: { value: 'W-6AB9CD' } });
    fireEvent.click(search);
    expect(await screen.findByText(/Could not confirm this parcel/)).toBeTruthy();
    expect(askedFor('/cargo/other')).toBe(false);
    foreign = false;
    fireEvent.click(search);
    expect(await screen.findByText(/Could not confirm this parcel/)).toBeTruthy();
    expect(askedFor('/cargo/other')).toBe(true);
    expect(screen.queryByText(/Other parcel/)).toBeNull();
  }, T);

  it('does not offer waybill lookup to staff without cargo visibility', async () => {
    open(TransitCargo, 'as=staff&rights=transit.trips.view', { route: '/transit-cargo' });
    expect(await screen.findByText(/transit.cargo.view/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Find by waybill' })).toBeNull();
    expect(askedFor('/transit/cargo')).toBe(false);
  }, T);

  it('staff who may only see cargo are not asked for trips and are told what that costs them', async () => {
    open(TransitCargo, 'as=staff&rights=transit.cargo.view', { route: '/transit-cargo' });
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    expect(askedFor('/marketplace/business/trips')).toBe(false);
    expect(screen.getByText(/need the right to see trips/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Parcel requests' })).toBeNull();
    expect(askedFor('/transit/parcel-requests')).toBe(false);
    expect(screen.queryByRole('button', { name: /Add a parcel/ })).toBeNull();
  }, T);

  it('links a parcel\u2019s proof of delivery only when it is an http(s) address', async () => {
    open(TransitCargo, 'proof=unsafe', { route: '/transit-cargo' });
    expect((await screen.findAllByText('Bag of shea butter')).length).toBeGreaterThan(0);
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.queryByText('Proof of delivery', { exact: false })).toBeTruthy(); // the other parcel's https proof
    expect(document.querySelectorAll('a[href^="https://res.cloudinary.com"]').length).toBe(1);
  }, T);

  it('gives a parcel without a cedi price one, sent as it was typed', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    const before = standInSays('GET', '/api/business-os/transit/cargo').parcels;
    fireEvent.click((await screen.findAllByRole('button', { name: /^Set the price of / }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Parcel price' });
    fireEvent.change(within(dialog).getByLabelText('Price (GHS)'), { target: { value: '25.505' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save price' }));
    expect(await within(dialog).findByText(/amount in cedis/)).toBeTruthy();
    expect(asked.some((r) => r.method === 'PATCH')).toBe(false);
    fireEvent.change(within(dialog).getByLabelText('Price (GHS)'), { target: { value: '25.50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save price' }));
    await waitFor(() => expect(asked.some((r) => r.method === 'PATCH')).toBe(true));
    const sent = asked.find((r) => r.method === 'PATCH');
    expect(sent.path).toMatch(/\/transit\/cargo\/[^/]+$/);
    const reviewed = before.find(p => sent.path.endsWith('/' + p.id));
    expect(sent.body).toEqual({ priceGhs: '25.50', expectedTripId: reviewed.transitTripId, expectedUpdatedAt: reviewed.updatedAt });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Price saved'));
  }, T);

  it('staff who may only look at cargo are not offered the price', async () => {
    open(TransitCargo, 'as=staff&rights=transit.cargo.view', { route: '/transit-cargo' });
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Set the price of / })).toBeNull();
  }, T);

  it('opens only the notified departure and handles a request already withdrawn', async () => {
    open(TransitCargo, '', { route: '/transit-cargo?business=biz-1&requests=trip-7', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/parcel-requests$/,
      answer: () => ({ status: 200, body: { success: true, requests: [], nextCursor: null } }),
    }] });
    expect(await screen.findByText('No requests awaiting inspection for this trip.')).toBeTruthy();
    expect(asked.filter(r => r.path.includes('/parcel-requests')).map(r => r.path))
      .toEqual(['/api/business-os/transit/parcel-requests?tripId=trip-7']);
  }, T);

  it.each([
    ['', 'business=elsewhere&requests=trip-7'],
    ['', 'business=biz-1&requests='],
    ['as=staff&rights=transit.cargo.view', 'business=biz-1&requests=trip-7'],
  ])('does not auto-open a foreign, invalid or unauthorised queue %s %s', async (staff, query) => {
    open(TransitCargo, staff, { route: '/transit-cargo?' + query });
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    expect(askedFor('/parcel-requests')).toBe(false);
  }, T);

  it('pages the filtered request queue, retries the same boundary and clears contact details', async () => {
    const token = 'opaque+key/with?symbols=';
    let failNext = true;
    const seen = [];
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/parcel-requests$/, feed: 'requests',
      answer: (m, b, url) => {
        const params = new URL(url, 'http://localhost').searchParams;
        seen.push(Object.fromEntries(params));
        const later = params.get('cursor') === token;
        if (later && failNext) {
          failNext = false;
          return { status: 503, body: { success: false, message: 'Try later.' } };
        }
        const request = {
          id: later ? 'next' : 'first', senderName: later ? 'Second sender' : 'First sender',
          origin: 'Accra', destination: 'Kumasi', departureAt: '2030-01-01T08:00:00Z',
          senderPhone: '0240000001', description: 'Fragile parcel',
        };
        return { status: 200, body: { success: true, requests: [request], nextCursor: later ? null : token } };
      },
    }] });
    const filter = await screen.findByLabelText('Trip');
    await waitFor(() => expect(filter.options.length).toBeGreaterThan(1));
    const tripId = filter.options[1].value;
    fireEvent.change(filter, { target: { value: tripId } });
    fireEvent.click(await screen.findByRole('button', { name: 'Parcel requests' }));
    fireEvent.click(await screen.findByText('Next requests'));
    fireEvent.click(await screen.findByText('Try again'));
    expect(await screen.findByText(/Second sender/)).toBeTruthy();
    expect(screen.getByText('Next requests').closest('button').disabled).toBe(true);
    fireEvent.click(screen.getByText('Previous requests'));
    expect(await screen.findByText(/First sender/)).toBeTruthy();
    expect(seen).toEqual([{ tripId }, { tripId, cursor: token }, { tripId, cursor: token }, { tripId }]);
    fireEvent.click(screen.getByText('Inspect parcel'));
    expect(await screen.findByText(/0240000001/)).toBeTruthy();
    fireEvent.change(filter, { target: { value: '' } });
    await waitFor(() => expect(seen.at(-1)).toEqual({}));
    expect(screen.queryByText(/0240000001/)).toBeNull();
    expect(await screen.findByText('Inspect parcel')).toBeTruthy();
  }, T);

  it('requires a reason and matching confirmation before declining a parcel', async () => {
    const details = {
      senderName: 'Ama', senderPhone: '+233241234567', receiverName: 'Esi', receiverPhone: '+233551234567',
      transitTripId: 't1', description: 'Box of glass', fragile: true,
    };
    const request = {
      ...details, id: 'request-9', origin: 'Accra', destination: 'Kumasi', departureAt: '2030-01-01T08:00:00Z',
      weightKg: 8, size: 'MEDIUM', status: 'REQUESTED',
    };
    let tries = 0;
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/parcel-requests$/, feed: 'requests',
      answer: () => ({ status: 200, body: { success: true, requests: tries === 2 ? [] : [request] } }),
    }, {
      verb: 'POST', pattern: /^\/api\/business-os\/transit\/parcel-requests\/request-9\/decline$/,
      answer: () => ({ status: 200, body: { success: true, request: {
        ...request, id: ++tries === 2 ? request.id : 'other', status: 'DECLINED', declineReason: 'CAPACITY',
      } } }),
    }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Parcel requests' }));
    await screen.findByText('Inspect parcel');
    expect(screen.queryByText('Next requests')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Inspect parcel' }));
    fireEvent.click(screen.getByText('Decline request'));
    expect(screen.getByText('Confirm decline').closest('button').disabled).toBe(true);
    fireEvent.click(screen.getByText('Back to inspection'));
    expect(tries).toBe(0);
    fireEvent.click(screen.getByText('Decline request'));
    fireEvent.change(screen.getByLabelText('Reason for declining'), { target: { value: 'CAPACITY' } });
    fireEvent.click(screen.getByText('Confirm decline'));
    expect(await screen.findByText(/Decline not confirmed/)).toBeTruthy();
    expect(screen.getByLabelText('Reason for declining').value).toBe('CAPACITY');
    await waitFor(() => expect(screen.getByText('Confirm decline').closest('button').disabled).toBe(false));
    fireEvent.click(screen.getByText('Confirm decline'));
    expect(await screen.findByText('No requests awaiting inspection.')).toBeTruthy();
    expect(asked.filter(r => r.path.endsWith('/decline')).map(r => r.body)).toEqual([
      { reason: 'CAPACITY' }, { reason: 'CAPACITY' },
    ]);
    expect(askedFor('/transit/cargo', 'POST')).toBe(false);
  }, T);

  it('inspects a request without editing the contacts or using the declared weight as a measurement', async () => {
    const details = {
      senderName: 'Ama', senderPhone: '+233241234567', receiverName: 'Esi', receiverPhone: '+233551234567',
      transitTripId: 't1', description: 'Box of glass', fragile: true,
    };
    const request = {
      ...details, id: 'request-9', origin: 'Accra', destination: 'Kumasi', departureAt: '2030-01-01T08:00:00Z',
      weightKg: 8, size: 'MEDIUM', status: 'REQUESTED',
    };
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/parcel-requests$/, feed: 'requests',
      answer: () => ({ status: 200, body: { success: true, requests: [request] } }),
    }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Parcel requests' }));
    await screen.findByText('Inspect parcel');
    expect(screen.queryByText('Next requests')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Inspect parcel' }));
    expect(screen.getByText(/8 kg declared/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept and issue waybill' }));
    expect(await screen.findByText(/Weigh the parcel/)).toBeTruthy();
    expect(askedFor('/transit/cargo', 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText('Measured weight (kg)'), { target: { value: '7.5' } });
    fireEvent.change(screen.getByLabelText('Agreed fare (GHS)'), { target: { value: '19.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept and issue waybill' }));
    expect(await screen.findByLabelText('Handover code')).toBeTruthy();
    expect(asked.find(r => r.method === 'POST' && r.path.endsWith('/transit/cargo')).body).toEqual({
      ...details, parcelRequestId: request.id, weightKg: 7.5, priceGhs: '19.50',
    });
  }, T);

  it('moves a parcel one step and attaches proof only with a web address', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    fireEvent.click((await screen.findAllByRole('button', { name: /^Move to loaded/ }))[0]);
    await waitFor(() => expect(askedFor('/status', 'PATCH')).toBe(true));
    expect(asked.find((r) => r.method === 'PATCH').body).toEqual({
      status: 'LOADED', expectedTripId: expect.any(String), expectedUpdatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });

    fireEvent.click((await screen.findAllByRole('button', { name: 'Hand over' }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Use a photo instead' }));
    fireEvent.change(await screen.findByLabelText('Link to the proof'), { target: { value: 'not a link' } });
    fireEvent.click(screen.getByRole('button', { name: 'Attach and mark delivered' }));
    expect(await screen.findByText(/not a web address/)).toBeTruthy();
    expect(askedFor('/proof', 'PATCH')).toBe(false);
  }, T);

  it('reconciles a lost code reply by reading the exact station record without resending', async () => {
    const old = {
      id: 'handoff', waybillNumber: 'W-4H8TQX', businessProfileId: 'biz-1', transitTripId: 'trip1', hasCode: true,
      status: 'IN_TRANSIT', nextSteps: ['DELIVERED'], updatedAt: '2026-12-28T10:00:00.000Z', description: 'Coffee beans',
    };
    const current = { ...old, status: 'DELIVERED', nextSteps: [], deliveredAt: '2026-12-28T11:00:00.000Z',
      updatedAt: '2026-12-28T11:00:00.000Z', handoverReview: { method: 'CODE', independent: false, deliveryId: 'event' } };
    let handed = false;
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [
      { verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo$/, feed: 'cargo',
        answer: () => ({ status: 200, body: { success: true, parcels: [handed ? current : old] } }) },
      { verb: 'POST', pattern: /^\/api\/business-os\/transit\/cargo\/handoff\/handover$/, feed: 'cargo',
        answer: () => { handed = true; return { status: 502, body: { success: false } }; } },
      { verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo\/handoff$/, feed: 'cargo',
        answer: () => ({ status: 200, body: { success: true, parcel: current, history: [] } }) },
    ] });
    fireEvent.click(await screen.findByRole('button', { name: 'Hand over' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hand over the parcel' });
    fireEvent.change(within(dialog).getByLabelText('Code the receiver says'), { target: { value: '042713' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));
    await waitFor(() => expect(toast.neutral).toHaveBeenCalledWith(expect.stringContaining('confirms delivery')));
    expect(toast.go).not.toHaveBeenCalled();
    expect(asked.filter(r => r.path.endsWith('/handover'))).toHaveLength(1);
    expect(asked.filter(r => r.path.endsWith('/handoff'))).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Hand over' })).toBeNull());
  }, T);

  it('stops offering parcel actions when the handover right expires', async () => {
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [
      { verb: 'POST', pattern: /\/cargo\/[^/]+\/handover$/, feed: 'cargo',
        answer: () => ({ status: 403, body: { success: false, message: 'Private access details' } }) },
    ] });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Hand over' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Hand over the parcel' });
    fireEvent.change(within(dialog).getByLabelText('Code the receiver says'), { target: { value: '042713' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));
    expect(await screen.findByText('Access changed. Reopen the parcel.')).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(asked.filter(r => r.path.endsWith('/handover'))).toHaveLength(1);
    expect(asked.filter(r => /\/cargo\/[^/]+$/.test(r.path) && r.method === 'GET')).toHaveLength(0);
  }, T);

  it('checks operator limits against the saved answer before closing', async () => {
    const pattern = /^\/api\/business-os\/transit\/parcel-limits$/;
    const original = { maxWeightKg: null, maxSize: null, allowFragile: true };
    const update = { maxWeightKg: 4.5, maxSize: 'SMALL', allowFragile: false };
    let tries = 0;
    const reply = (parcelLimits) => ({ status: 200, body: { success: true, parcelLimits } });
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [
      { verb: 'GET', pattern, answer: () => reply(original) },
      { verb: 'PUT', pattern, answer: () => reply(++tries === 1 ? original : update) },
    ] });
    fireEvent.click(await screen.findByRole('button', { name: 'Parcel limits' }));
    const form = within(await screen.findByRole('dialog', { name: 'Parcel limits' }));
    const kg = form.getByLabelText('Maximum kg per parcel');
    const submit = form.getByRole('button', { name: 'Save parcel limits' });
    fireEvent.change(kg, { target: { value: '-1' } });
    fireEvent.click(submit);
    expect(await screen.findByText(/Enter a weight above zero/)).toBeTruthy();
    expect(tries).toBe(0);
    fireEvent.change(kg, { target: { value: '4.5' } });
    fireEvent.change(form.getByLabelText('Maximum size'), { target: { value: 'SMALL' } });
    fireEvent.click(form.getByLabelText('Accept fragile parcels'));
    fireEvent.click(submit);
    expect(await screen.findByText(/Save not confirmed/)).toBeTruthy();
    expect(asked.find(r => r.method === 'PUT' && pattern.test(r.path)).body).toEqual(update);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Parcel limits' })).toBeNull());
  }, T);

  it('keeps the code private and blocks a repeat after a mismatched waybill', async () => {
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'POST', pattern: /^\/api\/business-os\/transit\/cargo$/,
      answer: (m, body) => ({ status: 200, body: {
        success: true, handoverCode: '482913', parcel: {
          ...body, id: 'other', transitTripId: 'different', businessProfileId: 'biz-1', waybillNumber: 'W-2DLE4A',
          status: 'PENDING', hasCode: true, codeBlocked: false, needsTrip: false, updatedAt: '2026-12-30T18:00:00.000Z',
        },
      } }),
    }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a parcel' }));
    const form = await screen.findByRole('dialog', { name: 'Add a parcel' });
    fireEvent.change(within(form).getByLabelText('Parcel size'), { target: { value: 'MEDIUM' } });
    const trip = within(form).getByLabelText('Trip');
    await waitFor(() => expect(within(trip).getAllByRole('option').length).toBeGreaterThan(1));
    fireEvent.change(trip, { target: { value: within(trip).getAllByRole('option')[1].value } });
    for (const [label, value] of [['Sender', 'Kojo'], ['Receiver', 'Esi'], ['Receiver phone', '0244000000'], ['What it is', 'Box'], ['Weight (kg)', '2'], ['Price (GHS)', '3.50']]) {
      fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    }
    expect(document.body.textContent).not.toMatch(/482 ?913/);
    fireEvent.click(within(form).getByRole('button', { name: 'Add parcel' }));
    expect(await screen.findByText(/Check the cargo board for a waybill/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add parcel' })).toBeNull();
    expect(screen.queryByLabelText('Handover code')).toBeNull();
    expect(toast.go).not.toHaveBeenCalledWith('Parcel added');
    expect(asked.filter(r => r.method === 'POST' && r.path.endsWith('/transit/cargo'))).toHaveLength(1);
  }, T);

  it('shows the receiver\u2019s code once when a parcel is added, and never in the list', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a parcel' }));
    const form = await screen.findByRole('dialog', { name: 'Add a parcel' });
    fireEvent.change(within(form).getByLabelText('Parcel size'), { target: { value: 'MEDIUM' } });
    const trip = within(form).getByLabelText('Trip');
    await waitFor(() => expect(within(trip).getAllByRole('option').length).toBeGreaterThan(1));
    fireEvent.change(trip, { target: { value: within(trip).getAllByRole('option')[1].value } });
    for (const [label, value] of [['Sender', 'Kojo'], ['Receiver', 'Esi'], ['Receiver phone', '0244000000'], ['What it is', 'Box'], ['Weight (kg)', '2'], ['Price (GHS)', '3.50']]) {
      fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    }
    expect(document.body.textContent).not.toMatch(/482 ?913/);
    fireEvent.click(within(form).getByRole('button', { name: 'Add parcel' }));
    const shown = await screen.findByRole('dialog', { name: 'Code for the receiver' });
    expect(asked.find(r => r.method === 'POST' && r.path.endsWith('/transit/cargo')).body.size).toBe('MEDIUM');
    expect(within(shown).getByLabelText('Handover code').textContent).toBe('482 913');
    expect(within(shown).getByText('W-7K3M9P')).toBeTruthy();
    fireEvent.click(within(shown).getByRole('button', { name: 'I have given it' }));
    await waitFor(() => expect(document.body.textContent).not.toMatch(/482 ?913/));
  }, T);

  it('hands a parcel over by the code the receiver says, and counts the tries left', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Hand over' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Hand over the parcel' });
    const code = within(dialog).getByLabelText('Code the receiver says');
    fireEvent.change(code, { target: { value: '123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));
    expect(await within(dialog).findByText('The code has six numbers.')).toBeTruthy();
    expect(askedFor('/handover', 'POST')).toBe(false);
    fireEvent.change(code, { target: { value: '111 111' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));
    expect(await within(dialog).findByText('That code is not right. 4 tries left.')).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    fireEvent.change(code, { target: { value: '482 913' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Handed over'));
    expect(asked.filter((r) => r.path.endsWith('/handover')).at(-1).body).toEqual({
      code: '482913', expectedTripId: expect.any(String), expectedUpdatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
  }, T);

  it('requires a fresh choice after a departure changes without replaying the move', async () => {
    const parcel = {
      id: 'outgoing', businessProfileId: 'biz-1', transitTripId: 'old', status: 'PENDING', needsTrip: true,
      nextSteps: ['LOADED'], waybillNumber: 'W-ABC123', updatedAt: '2026-12-29T18:00:00.000Z',
    };
    const trip = { id: 'next', origin: 'Accra', destination: 'Ho', status: 'SCHEDULED', departureAt: '2099-12-29T18:00:00.000Z' };
    const ok = data => ({ status: 200, body: { success: true, ...data } });
    let revised = false;
    open(TransitCargo, '', { route: '/transit-cargo', extraRoutes: () => [
      { verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo$/, feed: 'cargo', answer: () => ok({ parcels: [parcel] }) },
      { verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
        answer: () => ok({ trips: [revised ? { ...trip, destination: 'Keta' } : trip] }) },
      { verb: 'POST', pattern: /^\/api\/business-os\/transit\/cargo\/move$/, feed: 'cargo',
        answer: () => { revised = true; return { status: 409, body: { success: false, code: 'TRIP_CHANGED' } }; } },
    ] });
    fireEvent.click(await screen.findByRole('button', { name: 'Put on another trip' }));
    const select = await screen.findByLabelText('Trip that carries it');
    fireEvent.change(select, { target: { value: 'next' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move the parcel' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringContaining('departure changed')));
    expect(toast.go).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Put on another trip' }));
    expect((await screen.findByLabelText('Trip that carries it')).value).toBe('');
    expect(await screen.findByRole('option', { name: /Accra to Keta/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move the parcel' }).disabled).toBe(true);
    expect(asked.filter(r => r.path.endsWith('/cargo/move')).map(r => r.body)).toEqual([{
      parcelIds: ['outgoing'], tripId: 'next', expectedDepartureAt: trip.departureAt, origin: 'Accra', destination: 'Ho',
      expectedParcels: [{ id: 'outgoing', expectedTripId: 'old', expectedUpdatedAt: parcel.updatedAt }],
    }]);
  }, T);

  it('says a parcel is lost only with a reason, and makes a new code', async () => {
    open(TransitCargo, '', { route: '/transit-cargo' });
    fireEvent.click((await screen.findAllByRole('button', { name: /^Something else for / }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'It cannot be found' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as lost' }));
    expect(await screen.findByText('Say what happened in a few words.')).toBeTruthy();
    expect(askedFor('/status', 'PATCH')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make a new code for the receiver' }));
    expect((await screen.findByLabelText('Handover code')).textContent).toBe('730 264');
    expect(asked.find(r => r.path.endsWith('/code')).body).toEqual({
      expectedTripId: expect.any(String), expectedUpdatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
    fireEvent.click(screen.getByRole('button', { name: 'I have given it' }));
    fireEvent.click((await screen.findAllByRole('button', { name: /^Something else for / }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'It cannot be found' }));
    fireEvent.change(await screen.findByLabelText('What happened?'), { target: { value: 'Not on the coach at Kumasi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as lost' }));
    await waitFor(() => expect(askedFor('/status', 'PATCH')).toBe(true));
    expect(asked.find((r) => r.path.endsWith('/status')).body).toEqual({
      status: 'LOST', reason: 'Not on the coach at Kumasi',
      expectedTripId: expect.any(String), expectedUpdatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
  }, T);

  it('an admin looking in is told the trip names are owner-only and the trip list is never asked for', async () => {
    open(TransitCargo, 'as=admin', { route: '/transit-cargo' });
    expect(await screen.findByTestId('transit-cargo-owner-only')).toBeTruthy();
    expect(askedFor('/marketplace/business/trips')).toBe(false);
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
  }, T);
});

// ═════════════════════════════════════════════════════════════════════════════
describe('Connecting parcels and handover review', () => {
  const base = { id: 'p7', businessProfileId: 'biz-1', waybillNumber: 'W-6AB9CD', description: 'Box of tools',
    transitTripId: 'from', transitTrip: { id: 'from', status: 'ARRIVED', destination: 'Ho' } };
  const arrived = { ...base, status: 'IN_TRANSIT', nextSteps: ['DELIVERED'] };
  const delivered = { ...base, status: 'DELIVERED', nextSteps: [] };
  const departure = { id: 'next', businessProfileId: 'biz-1', origin: ' HO ', destination: 'Keta',
    status: 'BOARDING', departureAt: '2099-01-01T00:00:00Z' };
  const review = { deliveryId: 'event-7', version: 'event-7', state: 'PENDING', independent: true, method: 'PROOF_LINK' };

  function desk(parcel, detail, result = {}, staff = '') {
    const ok = data => ({ status: 200, body: { success: true, ...data } });
    open(TransitCargo, staff, { route: '/transit-cargo', extraRoutes: () => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo$/, feed: 'cargo',
      answer: () => ok({ parcels: [parcel] }),
    }, {
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/cargo\/p7$/, feed: 'cargo',
      answer: () => ok({ parcel: { ...parcel, ...detail }, history: [] }),
    }, {
      verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
      answer: (m, b, url) => ok(url.includes('cursor=page-2')
        ? { trips: [departure, { ...departure, id: 'old', departureAt: '2001-01-01T00:00:00Z' }] }
        : { trips: [{ ...departure, id: 'wrong', origin: 'Ho Central' }, { ...departure, id: 'loop', destination: 'Ho' }],
          hasMore: true, nextCursor: 'page-2' }),
    }, {
      verb: 'POST', pattern: /^\/api\/business-os\/transit\/cargo\/p7\/(transfer|review)$/, feed: 'cargo',
      answer: () => ok({ changed: true, ...result }),
    }] });
  }

  it('requires a real arrival and a deliberate receipt against a matching future coach, including later pages', async () => {
    desk(arrived, { transferArrivalId: 'arrival' }, { parcel: { ...base, transitTripId: 'next', status: 'PENDING' } });
    const action = await screen.findByRole('button', { name: 'Transfer to another coach' });
    expect(askedFor('/cargo/p7')).toBe(false);
    fireEvent.click(action);
    const select = await screen.findByLabelText('Next coach');
    expect([...select.options].map(o => o.value)).toEqual(['', 'next']);
    const confirm = screen.getByRole('button', { name: 'I received the parcel' });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(select, { target: { value: 'next' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Received at Ho. Load it on the next coach.'));
    expect(asked.find(r => r.path.endsWith('/p7/transfer')).body).toEqual({
      arrivalId: 'arrival', fromTripId: 'from', tripId: 'next', origin: ' HO ', destination: 'Keta',
      departureAt: departure.departureAt, receivedAtStation: true,
    });
  }, T);

  it.each([{}, { transferArrivalId: 'arrival', businessProfileId: 'other' }])('refuses missing or unrelated arrival records', async detail => {
    desk(arrived, detail);
    fireEvent.click(await screen.findByRole('button', { name: 'Transfer to another coach' }));
    expect(await screen.findByText(/Could not confirm this station record/)).toBeTruthy();
    expect(screen.queryByLabelText('Next coach')).toBeNull();
    expect(askedFor('/p7/transfer')).toBe(false);
  }, T);

  it('keeps the actions away from read-only staff', async () => {
    desk(delivered, {}, {}, 'as=staff&rights=transit.cargo.view');
    expect(await screen.findByText('Box of tools')).toBeTruthy();
    expect(screen.queryByText('Review handover')).toBeNull();
    expect(askedFor('/cargo/p7')).toBe(false);
  }, T);

  it('does not let the operator review their own handover or load proof links', async () => {
    desk(delivered, { handoverReview: { ...review, independent: false }, proofOfDeliveryUrl: 'https://private.example/proof' });
    fireEvent.click(await screen.findByRole('button', { name: 'Review handover' }));
    expect(await screen.findByText(/Another member of the cargo team/)).toBeTruthy();
    expect(screen.queryByText('Mark record reviewed')).toBeNull();
    expect(askedFor('/proof')).toBe(false);
  }, T);

  it.each([
    ['PENDING', 'Flag for follow-up', 'FOLLOW_UP'],
    ['FOLLOW_UP', 'Resolve follow-up', 'CHECKED'],
  ])('sends a versioned independent decision for %s', async (state, label, decision) => {
    const record = { ...review, state, version: state === 'PENDING' ? 'event-7' : 'flag-8' };
    desk(delivered, { handoverReview: record }, { review: { ...record, state: decision, version: 'review-9' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Review handover' }));
    expect(await screen.findByText(/Its contents have not been verified/)).toBeTruthy();
    if (state === 'FOLLOW_UP') expect(screen.queryByText('Flag for follow-up')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(decision === 'CHECKED' ? 'Handover reviewed' : 'Handover flagged for follow-up'));
    expect(asked.find(r => r.path.endsWith('/p7/review')).body).toEqual({
      deliveryId: review.deliveryId, version: record.version, decision,
    });
  }, T);

  it('never announces a mismatched review as successful', async () => {
    desk(delivered, { handoverReview: review }, { review: { ...review, state: 'CHECKED', deliveryId: 'other', version: 'result' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Review handover' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark record reviewed' }));
    expect(await screen.findByText(/Could not confirm the change/)).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
  }, T);
});

describe('Manifests', () => {
  it('lists a long timetable a day at a time, starting with the day of the next trip', async () => {
    const noon = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
    const many = [1, 2, 3].flatMap((days) => [8, 10, 12, 14].map((hour) => ({
      id: `d${days}h${hour}`, routeName: 'Route', origin: `Start ${days}`, destination: 'End', departureAt: noon(days, hour), status: 'SCHEDULED', vehicle: null, _count: { bookings: 0, seats: 0 },
    })));
    open(TransitManifests, '', { route: '/transit-manifests', extraRoutes: () => [{ verb: 'GET', pattern: /^\/api\/business-os\/transit\/trips$/, feed: 'ops-trips', answer: () => ({ status: 200, body: many }) }] });
    expect(await screen.findAllByRole('button', { name: /Start 1 to End/ })).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /Start 2 to End/ })).toBeNull();
    const second = new Date(many[4].departureAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    const day = within(screen.getByRole('tablist', { name: 'Day' })).getByRole('tab', { name: new RegExp(second) });
    fireEvent.mouseDown(day); fireEvent.click(day);
    expect(await screen.findAllByRole('button', { name: /Start 2 to End/ })).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /Start 1 to End/ })).toBeNull();
  }, T);

  const chooseFirstKumasiTrip = async () => {
    const chips = await screen.findAllByRole('button', { name: /Accra Neoplan Station to Kumasi Asafo Terminal/ });
    fireEvent.click(chips[0]);
  };

  it('shows the passengers of a trip with who has boarded and the fares held, in cedis', async () => {
    open(TransitManifests, '', { route: '/transit-manifests' });
    await chooseFirstKumasiTrip();
    expect(await screen.findByText('Ama Owusu')).toBeTruthy();
    // 9 booked: 3 boarded, 6 waiting
    await waitFor(() => expect(within(figure('Tickets boarded')).getByText('3/9')).toBeTruthy());
    expect(within(figure('Tickets boarded')).getByText(/6 not yet boarded, \d+ seats in all/)).toBeTruthy();
    expect(within(figure('Fares held')).getByText(/^GH₵ \d/)).toBeTruthy();
    expect(figure('Fares held').textContent).not.toMatch(/≈/);
    expect(figure('Fares held').textContent).not.toMatch(/\$|USDC/);
    // a passenger without a display name is shown by username
    expect(screen.getAllByRole('button', { name: 'Board by ID' }).length).toBeGreaterThan(0);
  }, T);

  it('boards by ID: the server\'s refusal is shown as it was said, then the right AZM-ID boards', async () => {
    open(TransitManifests, '', { route: '/transit-manifests' });
    await chooseFirstKumasiTrip();
    await screen.findByText('Ama Owusu');
    fireEvent.click(screen.getAllByRole('button', { name: 'Board by ID' })[0]);
    fireEvent.change(await screen.findByLabelText('Passenger AZM-ID'), { target: { value: 'AZM-000000001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Board passenger' }));
    expect(await screen.findByText('That AZM-ID is not the passenger on this booking.')).toBeTruthy();

    const manifest = Object.values(asked.find((r) => r.path.includes('/transit/manifests/')) || {});
    expect(manifest.length).toBeGreaterThan(0);
    const bookingId = asked.find((r) => r.method === 'POST' && r.path.endsWith('/manifests/board')).body.bookingId;
    const passenger = standInSays('GET', asked.find((r) => r.path.includes('/transit/manifests/')).path)
      .manifest.passengers.find((p) => p.id === bookingId);
    fireEvent.change(screen.getByLabelText('Passenger AZM-ID'), { target: { value: passenger.passenger.azamanId } });
    fireEvent.click(screen.getByRole('button', { name: 'Board passenger' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/boarded$/)));
  }, T);

  describe('a ticket sold at the counter', () => {
    const REF = 'TRN-0A1B2C3D'; // Efua Sarpong, seats 9A and 9B; the stand-in's code for it is ABC234
    const BOARD = '/api/business-os/transit/manifests/board-ticket';
    const boardings = () => asked.filter((r) => r.path === BOARD);
    const manifestReads = () => asked.filter((r) => r.method === 'GET' && r.path.includes('/transit/manifests/')).length;
    const row = (name = 'Efua Sarpong') => screen.getByText(name, { selector: '.i-row__title' }).closest('.i-row');
    // Answers the boarding route through `answer(real)`, where real() boards on the stand-in as usual.
    const boardingAnswers = (answer) => (stand) => [{
      verb: 'POST', pattern: /\/manifests\/board-ticket$/, feed: null,
      answer: (m, body, url) => answer(() => stand.routes.find((r) => r.verb === 'POST' && r.pattern.test(BOARD)).answer(m, body, url)),
    }];
    const openTicket = async (search = 'countertickets=1', extraRoutes) => {
      open(TransitManifests, search, { route: '/transit-manifests', extraRoutes });
      await chooseFirstKumasiTrip();
      fireEvent.click(await screen.findByRole('button', { name: 'Board Efua Sarpong by ticket code' }));
      return screen.findByLabelText('Ticket code');
    };
    const enter = (code) => {
      fireEvent.change(screen.getByLabelText('Ticket code'), { target: { value: code } });
      fireEvent.click(screen.getByRole('button', { name: 'Board passenger' }));
    };

    it('is listed by its buyer, paid in cash, and boards by ticket only', async () => {
      open(TransitManifests, 'countertickets=1', { route: '/transit-manifests' });
      await chooseFirstKumasiTrip();
      await screen.findByText('Efua Sarpong');
      expect(within(row()).getByText('Paid in cash')).toBeTruthy();
      expect(within(row()).getByText('GH₵ 240.00')).toBeTruthy();
      expect(within(row()).queryByRole('button', { name: 'Board by ID' })).toBeNull();
      expect(within(row('Ama Owusu')).queryByRole('button', { name: /by ticket code/ })).toBeNull();
      expect(screen.getByText(/Counter tickets board by the code on the ticket/)).toBeTruthy();
    }, T);

    it('boards the chosen row with the code the passenger gives, which is never filled in', async () => {
      const input = await openTicket();
      expect(input.value).toBe('');
      // Enter invokes the first submit button. It must never trigger Cancel.
      expect([...input.form.querySelectorAll('button')].filter(b => b.type === 'submit'))
        .toEqual([screen.getByRole('button', { name: 'Board passenger' })]);
      expect(document.body.textContent).not.toContain('ABC234');
      expect(askedFor('/counter/sales')).toBe(false); // the ticket, which holds the code, is not fetched
      expect(screen.getByRole('button', { name: 'Board passenger' }).disabled).toBe(true);
      enter('abc');
      expect(await screen.findByText('The code is the six letters and numbers on the ticket.')).toBeTruthy();
      expect(boardings()).toHaveLength(0);

      enter(' abc 234 ');
      await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Efua Sarpong boarded'));
      expect(boardings().map((r) => r.body)).toEqual([{ bookingRef: REF, code: 'ABC234' }]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(within(row()).getByText('Boarded')).toBeTruthy());
      expect(within(row('Yaw Mensah')).getByText('Waiting')).toBeTruthy();
      // Another ticket starts with an empty box, not the last code.
      fireEvent.click(screen.getByRole('button', { name: 'Board Yaw Mensah by ticket code' }));
      expect((await screen.findByLabelText('Ticket code')).value).toBe('');
    }, T);

    it('another passenger\'s code is refused in the server\'s words and boards nobody', async () => {
      await openTicket();
      enter('XYZ789');
      expect(await screen.findByText('No ticket matches that code.')).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
      expect(within(row()).getByText('Waiting')).toBeTruthy();
      expect(within(row('Yaw Mensah')).getByText('Waiting')).toBeTruthy();
    }, T);

    it('a ticket boarded meanwhile is said to be so, and the manifest is read again', async () => {
      await openTicket('countertickets=1', boardingAnswers((real) => { real(); return real(); }));
      enter('ABC234');
      expect(await screen.findByText('This passenger is already boarded.')).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
      await waitFor(() => expect(within(row()).getByText('Boarded')).toBeTruthy());
    }, T);

    it('a lost reply is looked up: the manifest shows it boarded, and it is not sent again', async () => {
      await openTicket('countertickets=1', boardingAnswers((real) => { real(); throw new TypeError('Failed to fetch'); }));
      const before = manifestReads();
      enter('ABC234');
      expect(await screen.findByText('The manifest shows this ticket boarded')).toBeTruthy();
      expect(manifestReads()).toBe(before + 1);
      expect(boardings()).toHaveLength(1);
      expect(toast.go).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Board passenger' })).toBeNull();
      expect(within(row()).getByText('Boarded')).toBeTruthy();
    }, T);

    it('a request that never arrived leaves the passenger waiting, and can be tried again', async () => {
      let tries = 0;
      await openTicket('countertickets=1', boardingAnswers((real) => { tries += 1; if (tries === 1) throw new TypeError('Failed to fetch'); return real(); }));
      enter('ABC234');
      expect(await screen.findByText(/still shows this passenger waiting/)).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Board passenger' }));
      await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Efua Sarpong boarded'));
    }, T);

    it('when the manifest cannot be read either it is not known, and only checking is offered', async () => {
      let lost = false;
      await openTicket('countertickets=1', (stand) => [
        ...boardingAnswers((real) => { real(); lost = true; throw new TypeError('Failed to fetch'); })(stand),
        {
          verb: 'GET', pattern: /^\/api\/business-os\/transit\/manifests\/([^/]+)$/, feed: null,
          answer: (m, body, url) => (lost ? { status: 500, body: { success: false, message: 'Internal error' } }
            : stand.routes.filter((r) => r.verb === 'GET' && r.feed === 'manifest').at(-1).answer(m, body, url)),
        },
      ]);
      enter('ABC234');
      expect(await screen.findByText('It is not known whether this ticket boarded')).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Board passenger' })).toBeNull();
      lost = false;
      fireEvent.click(screen.getByRole('button', { name: 'Check the manifest' }));
      expect(await screen.findByText('The manifest shows this ticket boarded')).toBeTruthy();
      expect(boardings()).toHaveLength(1);
    }, T);

    it('an answer about another booking is not taken as this one boarding', async () => {
      await openTicket('countertickets=1', boardingAnswers(() => ({
        status: 200, body: { success: true, method: 'COUNTER_TICKET', booking: { id: 'other', bookingRef: 'TRN-4E5F6A7B', status: 'IN_PROGRESS', tripId: 'other' } },
      })));
      enter('ABC234');
      expect(await screen.findByText(/did not confirm the boarding/)).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
    }, T);

    it('staff who may only see the manifest are offered no boarding; with the right they are', async () => {
      const view = 'countertickets=1&as=staff&rights=transit.trips.view,transit.manifests.view';
      open(TransitManifests, view, { route: '/transit-manifests' });
      await chooseFirstKumasiTrip();
      await screen.findByText('Efua Sarpong');
      expect(screen.queryByRole('button', { name: /by ticket code|Board by ID/ })).toBeNull();
      cleanup();
      invalidatePermissionCache();
      await openTicket(`${view},transit.manifests.manage`);
      enter('ABC234');
      await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Efua Sarpong boarded'));
    }, T);

    it('a right taken away since is the server\'s refusal, shown as said', async () => {
      await openTicket('countertickets=1', boardingAnswers(() => ({
        status: 403, body: { success: false, message: 'You do not have permission to perform this action. Required: transit.manifests.manage', requiredPermission: 'transit.manifests.manage' },
      })));
      enter('ABC234');
      expect(await screen.findByText(/You do not have permission to perform this action/)).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
    }, T);
  });

  it('shows the parcels aboard (its `parcels`) on the cargo tab', async () => {
    open(TransitManifests, '', { route: '/transit-manifests' });
    await chooseFirstKumasiTrip();
    await screen.findByText('Ama Owusu');
    fireEvent.click(screen.getByRole('tab', { name: /Cargo/ }));
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    expect(screen.queryByText('≈ GH₵ 180.00')).toBeNull();
    // A parcel here has no cedi price yet: the total is a dash, not 0.
    expect(within(figure('Cargo value')).getByText('—')).toBeTruthy();
  }, T);

  it("switching trips never shows the last trip's parcels under the new one, and adds a parcel only to the trip on screen", async () => {
    // As the app's own client does: keep the previous answer while the next loads.
    open(TransitManifests, '', { route: '/transit-manifests', queries: { placeholderData: keepPreviousData } });
    await chooseFirstKumasiTrip();
    await screen.findByText('Ama Owusu');
    fireEvent.click(screen.getByRole('tab', { name: /Cargo/ }));
    expect(await screen.findByText('Carton of Kente cloth (6 pieces)')).toBeTruthy();
    const first = document.querySelector('button[aria-pressed="true"]');
    const other = [...document.querySelectorAll('button[aria-pressed]')].find((b) => b !== first && b.textContent !== first.textContent);
    fireEvent.click(other);
    fireEvent.click(screen.getByRole('tab', { name: /Cargo/ }));
    // While the other trip's parcels load, nothing of the first trip is shown, and nothing can be added.
    expect(screen.queryByText('Carton of Kente cloth (6 pieces)')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add parcel' }).disabled).toBe(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add parcel' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Add parcel' }));
    fireEvent.change(await screen.findByLabelText('Sender'), { target: { value: 'Kojo' } });
    fireEvent.change(screen.getByLabelText('Receiver'), { target: { value: 'Esi' } });
    fireEvent.change(screen.getByLabelText('Receiver phone'), { target: { value: '0244000000' } });
    fireEvent.change(screen.getByLabelText('What it is'), { target: { value: 'Box' } });
    fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Price (GHS)'), { target: { value: '3.50' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add parcel' }));
    await waitFor(() => expect(asked.some((r) => r.method === 'POST' && r.path.endsWith('/transit/cargo'))).toBe(true));
    const posted = asked.find((r) => r.method === 'POST' && r.path.endsWith('/transit/cargo')).body.transitTripId;
    const shown = asked.filter((r) => r.method === 'GET' && r.path.includes('/transit/manifests/')).at(-1).path.split('/').pop();
    expect(posted).toBe(shown);
    const sent = asked.find((r) => r.method === 'POST' && r.path.endsWith('/transit/cargo')).body;
    expect(sent.priceGhs).toBe('3.50');
    expect(sent).not.toHaveProperty('priceUsdc');
  }, T);

  it('says the manifest failed, never "No passengers booked yet"', async () => {
    open(TransitManifests, 'fail=manifest', { route: '/transit-manifests' });
    await chooseFirstKumasiTrip();
    expect(await screen.findByText('The manifest could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('No passengers booked yet')).toBeNull();
  }, T);

  it('says the trip list failed, never "No trips"', async () => {
    open(TransitManifests, 'fail=ops-trips', { route: '/transit-manifests' });
    expect(await screen.findByText('The trips could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('No trips from yesterday on')).toBeNull();
  }, T);

  it('staff who may only see manifests are told they cannot see trips, and are not asked for them', async () => {
    open(TransitManifests, 'as=staff&rights=transit.manifests.view', { route: '/transit-manifests' });
    expect(await screen.findByText('You do not have the right to see the trips.')).toBeTruthy();
    expect(askedFor('/transit/trips')).toBe(false);
  }, T);

  it('staff without the cargo right still see the manifest; only the cargo tab says no', async () => {
    open(TransitManifests, 'as=staff&rights=transit.trips.view,transit.manifests.view', { route: '/transit-manifests' });
    await chooseFirstKumasiTrip();
    expect(await screen.findByText('Ama Owusu')).toBeTruthy();
    expect(askedFor('/transit/cargo')).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: /Cargo/ }));
    expect(await screen.findByText('You do not have the right to see the parcels.')).toBeTruthy();
  }, T);
});
