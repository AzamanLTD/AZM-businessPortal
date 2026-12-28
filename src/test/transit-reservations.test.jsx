// Seats reserved in the app and paid to the operator directly, against the stand-in server
// (e2e/standin/transit.js, ?reservations=1), which answers in the real routes' shapes and refusals.
//
// What this guards: a server without the routes shows nothing and breaks nothing; staff are asked for only
// what they may see and offered only what the server lets them do; nothing reads as paid, kept or released
// before the server says so; and an answer that was lost is said to be unknown.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { transitStandIn } from '../../e2e/standin/transit';
import { serve } from '../../e2e/standin/serve';
import TransitTrips from '@/pages/TransitTrips';
import TransitManifests from '@/pages/TransitManifests';
import TransitCounter from '@/pages/TransitCounter';
import Notifications from '@/pages/Notifications';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));
import { toast } from '@/lib/toast';
import { pressInMenu } from './rowMenu';

const realFetch = globalThis.fetch;
const T = 20_000;
let asked;
let intercept; // a test's own answer to one request, or null to let the stand-in answer

function open(Page, search = 'reservations=1', { route = '/', extraRoutes = [] } = {}) {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const transit = transitStandIn(q, home.who);
  serve([...extraRoutes, ...transit.routes, ...home.routes], { failing: home.failing });
  const inner = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const sent = { method: (init.method || 'GET').toUpperCase(), path: url.replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null };
    asked.push(sent);
    const own = intercept?.(sent);
    if (own) return own();
    return inner(input, init);
  });
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner, authed: true, loading: false };
  const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname}{l.search}</output>; };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={[route]}><Where /><Routes><Route path="*" element={<Page />} /></Routes></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return transit;
}

const list = () => screen.findByRole('list', { name: 'Reservations not paid yet' });
const rowsIn = (l) => within(l).getAllByRole('listitem');
const posts = () => asked.filter((r) => /\/confirm$/.test(r.path));

beforeEach(() => { asked = []; intercept = null; invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); globalThis.fetch = realFetch; });

describe('Reserved, not paid: on Trips', () => {
  it('lists who reserved, their seats, what to collect and until when, soonest release first', async () => {
    open(TransitTrips);
    const rows = rowsIn(await list());
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toMatch(/Seat 5A, 5B/);
    expect(rows[0].textContent).toMatch(/GH₵ 180\.00 to collect/);
    expect(rows[0].textContent).toMatch(/Held until .*\d\d:\d\d/);
    expect(rows[0].textContent).toMatch(/Accra Kaneshie to Cape Coast Pedu/);
    expect(rows[0].textContent).toMatch(/Also for 5B Akosua Frimpong/);
    expect(rows[0].textContent).toMatch(/Note: Two bags/);
    expect(screen.getByTestId('reservations-to-collect').textContent).toBe('GH₵ 405.00');
    expect(screen.getByTestId('reservations').textContent).not.toMatch(/USDC|≈|\$/);
  }, T);

  it('a server without the routes shows no reservations and no failure; the trips still show', async () => {
    open(TransitTrips, '');
    expect((await screen.findAllByText('Accra - Cape Coast')).length).toBeGreaterThan(0);
    await waitFor(() => expect(asked.some((r) => r.path.startsWith('/api/business-os/transit/reservations'))).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('reservations')).toBeNull());
    expect(screen.queryByText(/reservations could not be loaded/i)).toBeNull();
  }, T);

  it('a failed read is a failure, never an empty list', async () => {
    open(TransitTrips, 'reservations=1&fail=reservations');
    expect(await screen.findByText('The reservations could not be loaded just now.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('No reservation is waiting for payment')).toBeNull();
  }, T);

  it('records a payment only once a method is chosen, and says so only when the server does', async () => {
    open(TransitTrips);
    const first = rowsIn(await list())[0];
    fireEvent.click(within(first).getByRole('button', { name: /^Paid:/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('reservation-amount').textContent).toBe('GH₵ 180.00');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as paid' }));
    expect(await within(dialog).findByText('Choose how you were paid.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
    let answer;
    const waiting = new Promise((resolve) => { answer = resolve; });
    const standIn = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input, init) => { if (/\/confirm$/.test(String(input))) await waiting; return standIn(input, init); });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mobile money' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as paid' }));
    await new Promise((r) => setTimeout(r, 30));
    expect(toast.go).not.toHaveBeenCalled();
    answer();
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/recorded as paid$/)));
    expect(posts()[0].body).toEqual({ paid: true, method: 'MOMO' });
    await waitFor(() => expect(rowsIn(screen.getByRole('list', { name: 'Reservations not paid yet' }))).toHaveLength(1));
  }, T);

  it('keeps the seats without payment, sending no method', async () => {
    open(TransitTrips);
    fireEvent.click(within(rowsIn(await list())[0]).getByRole('button', { name: /^Keep, collect later:/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/still to be collected/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep, collect later' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/not paid yet$/)));
    expect(posts()[0].body).toEqual({ paid: false });
  }, T);

  it('releases only after asking, through the booking status route', async () => {
    open(TransitTrips);
    fireEvent.click(within(rowsIn(await list())[0]).getByRole('button', { name: /^Release:/ }));
    expect(asked.some((r) => r.method === 'PATCH')).toBe(false);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Release the seats' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Released seats 5A, 5B'));
    const sent = asked.find((r) => r.method === 'PATCH');
    expect(sent.path).toMatch(/^\/api\/transit\/bookings\/[^/]+\/status$/);
    expect(sent.body).toEqual({ status: 'CANCELLED' });
  }, T);

  it('shows the server\'s refusal as written and reads the list again', async () => {
    intercept = (r) => (/\/confirm$/.test(r.path) ? () => new Response(JSON.stringify({ success: false, code: 'RESERVATION_RELEASED', message: 'These seats were already released. Sell them again from the counter.' }), { status: 409 }) : null);
    open(TransitTrips);
    fireEvent.click(within(rowsIn(await list())[0]).getByRole('button', { name: /^Paid:/ }));
    const dialog = await screen.findByRole('dialog');
    const reads = () => asked.filter((r) => r.path.startsWith('/api/business-os/transit/reservations') && r.method === 'GET').length;
    const before = reads();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cash' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as paid' }));
    expect(await within(dialog).findByText('These seats were already released. Sell them again from the counter.')).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  }, T);

  it('a lost answer is said to be unknown, never done or refused', async () => {
    intercept = (r) => (/\/confirm$/.test(r.path) ? () => { throw new TypeError('Failed to fetch'); } : null);
    open(TransitTrips);
    fireEvent.click(within(rowsIn(await list())[0]).getByRole('button', { name: /^Paid:/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cash' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as paid' }));
    expect(await within(dialog).findByText('It is not known whether this was recorded')).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalled();
  }, T);

  it('staff who only view trips are not asked, and staff who sell may confirm but not release', async () => {
    open(TransitTrips, 'reservations=1&as=staff&rights=transit.trips.view');
    expect((await screen.findAllByText('Accra - Cape Coast')).length).toBeGreaterThan(0);
    expect(asked.some((r) => r.path.includes('/reservations'))).toBe(false);
    cleanup();
    invalidatePermissionCache();
    open(TransitTrips, 'reservations=1&as=staff&rights=transit.trips.view,transit.counter.sell');
    const row = rowsIn(await list())[0];
    expect(within(row).getByRole('button', { name: /^Paid:/ })).toBeTruthy();
    expect(within(row).queryByRole('button', { name: /^Release:/ })).toBeNull();
  }, T);

  it('the report shows what was paid directly and what is still to collect; an older server shows neither', async () => {
    const report = (direct) => [{
      verb: 'GET', pattern: /^\/api\/business-os\/transit\/trips\/([^/]+)\/report$/,
      answer: (m) => ({ status: 200, body: { success: true, report: { trip: { id: m[1], status: 'SCHEDULED' }, seats: {}, money: {}, ...(direct ? { direct } : {}) } } }),
    }];
    open(TransitTrips, 'reservations=1', { extraRoutes: report({ currency: 'GHS', paid: '180.00', toCollect: null }) });
    await pressInMenu(/^More for /, 'Trip report');
    await waitFor(() => expect(screen.getByTestId('report-direct-paid').textContent).toMatch(/GH₵ 180\.00/));
    expect(screen.getByTestId('report-direct-owed').textContent).toContain('—');
    cleanup();
    open(TransitTrips, '', { extraRoutes: report(null) });
    await pressInMenu(/^More for /, 'Trip report');
    await waitFor(() => expect(screen.getByTestId('report-sold').getAttribute('data-state')).toBe('ready'));
    expect(screen.queryByTestId('report-direct-paid')).toBeNull();
  }, T);
});

describe('A "New seat booked" notice', () => {
  const notice = (metadata) => [{
    verb: 'GET', pattern: /^\/api\/biz-notifications$|^\/api\/.*notifications$/,
    answer: () => ({ status: 200, body: { success: true, notifications: [{ id: 'n1', type: 'TRANSIT_BOOKING_NEW', title: 'Seats reserved, not paid', body: 'Ref TRN-1', isRead: true, createdAt: new Date().toISOString(), metadata }], hasMore: false, nextCursor: null, unreadCount: 0 } }),
  }];
  it.each([
    ['1', 'trip-9', '/transit-cargo?business=biz-1&requests=trip-9'],
    [undefined, 'trip-9', '/transit?trip=trip-9'],
    ['1', '', '/notifications'],
  ])('routes business trip notices by queue flag %s and trip %s', async (parcelQueue, tripId, target) => {
    const [route] = notice({ opens: 'TRIP', parcelQueue, tripId });
    const reply = route.answer();
    reply.body.notifications[0].type = 'BUSINESS_UPDATE';
    open(Notifications, 'type=TRANSIT', { route: '/notifications', extraRoutes: [{ ...route, answer: () => reply }] });
    fireEvent.click(await screen.findByTestId('notification-n1'));
    expect(screen.getByTestId('where').textContent).toBe(target);
  }, T);
  it('opens the trip it names, or the trips when it names none', async () => {
    open(Notifications, 'type=TRANSIT', { route: '/notifications', extraRoutes: notice({ bookingId: 'b1', tripId: 'trip 9' }) });
    fireEvent.click(await screen.findByTestId('notification-n1'));
    expect(screen.getByTestId('where').textContent).toBe('/transit?trip=trip%209');
    cleanup();
    open(Notifications, 'type=TRANSIT', { route: '/notifications', extraRoutes: notice(null) });
    fireEvent.click(await screen.findByTestId('notification-n1'));
    expect(screen.getByTestId('where').textContent).toBe('/transit');
  }, T);

  it('a payment to check opens that very payment, or the list when it names none', async () => {
    const payment = (metadata) => [{ ...notice(metadata)[0], answer: () => ({ status: 200, body: { success: true, notifications: [{ id: 'n1', type: 'PAYMENT_TO_CHECK', title: 'Payment to check', body: 'Seat 4A', isRead: true, createdAt: new Date().toISOString(), metadata }], hasMore: false, nextCursor: null, unreadCount: 0 } }) }];
    open(Notifications, 'type=TRANSIT', { route: '/notifications', extraRoutes: payment({ kind: 'SEAT', billId: 'b 1' }) });
    fireEvent.click(await screen.findByTestId('notification-n1'));
    expect(screen.getByTestId('where').textContent).toBe('/payments/seat/b%201');
    cleanup();
    open(Notifications, 'type=TRANSIT', { route: '/notifications', extraRoutes: payment(null) });
    fireEvent.click(await screen.findByTestId('notification-n1'));
    expect(screen.getByTestId('where').textContent).toBe('/payments');
  }, T);

  it('that trip\'s reservations are shown alone, and every trip\'s are one press away', async () => {
    open(TransitTrips, 'reservations=1', { route: '/transit?trip=none-here' });
    expect(await screen.findByText('Nothing waiting for payment on this trip')).toBeTruthy();
    expect(asked.some((r) => r.path === '/api/business-os/transit/reservations?tripId=none-here')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show every trip' }));
    expect(rowsIn(await list())).toHaveLength(2);
    expect(screen.getByTestId('where').textContent).toBe('/transit');
  }, T);
});

describe('On the manifest', () => {
  // The trip leaves three hours from now, and the page opens on today: in the evening that is tomorrow's list.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  const choose = async (name) => fireEvent.click((await screen.findAllByRole('button', { name }))[0]);

  it('a seat kept unpaid is "To collect", its payment is recorded there, and then it is "Paid to you"', async () => {
    open(TransitManifests);
    await choose(/^Accra Neoplan Station to Kumasi Asafo Terminal/);
    fireEvent.click(await screen.findByRole('button', { name: /^Record payment:/ }));
    expect(screen.getByText('To collect', { selector: '.i-tag' })).toBeTruthy();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cash' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as paid' }));
    expect(await screen.findByText('Paid to you', { selector: '.i-tag' })).toBeTruthy();
    expect(posts()[0].body).toEqual({ paid: true, method: 'CASH' });
  }, T);

  it('the conductor sees the trip\'s unpaid reservations but is offered no payment without the right', async () => {
    open(TransitManifests, 'reservations=1&as=staff&rights=transit.trips.view,transit.manifests.view,transit.manifests.manage');
    await choose(/^Accra Kaneshie to Cape Coast Pedu/);
    const row = rowsIn(await list())[0];
    expect(row.textContent).toMatch(/Held until/);
    expect(within(row).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Record payment:/ })).toBeNull();
  }, T);

  it('an older server: the seat reads as before and no payment can be recorded', async () => {
    open(TransitManifests, '');
    await choose(/^Accra Neoplan Station to Kumasi Asafo Terminal/);
    expect(await screen.findByText('Not paid in the app')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Record payment:/ })).toBeNull();
    expect(screen.queryByTestId('reservations')).toBeNull();
  }, T);
});

it('the counter lists the reservations for a seller, who may take the money', async () => {
  open(TransitCounter, 'reservations=1&as=staff&rights=transit.counter.sell', { route: '/transit-counter' });
  expect(within(rowsIn(await list())[0]).getByRole('button', { name: /^Paid:/ })).toBeTruthy();
}, T);
