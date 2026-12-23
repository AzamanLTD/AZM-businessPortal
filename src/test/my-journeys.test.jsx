// My journeys on Home, against the server as it answers (backend
// routes/businessOSRoutes.js /employees/me and /transit/drivers/my-schedule).
// Nothing mocks the portal's own API client: each request goes down to fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import MyJourneys from '@/components/home/MyJourneys';

const tripOf = (over = {}) => ({
  id: 't1', routeName: 'Coastal express', origin: 'Accra', destination: 'Takoradi',
  departureAt: '2026-12-23T07:00:00.000Z', arrivalAt: '2026-12-23T12:30:00.000Z', status: 'SCHEDULED', ...over,
});
const rowOf = (over = {}) => ({
  id: 'a1', businessProfileId: 'biz-1', status: 'ASSIGNED', role: 'DRIVER', assignmentDate: '2026-12-23T00:00:00.000Z',
  trip: tripOf(), vehicle: { licensePlate: 'GT 100-26' }, ...over,
});
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (schedule) => json(200, { success: true, schedule });

let job;
let rows;
let calls;
let answers; // 'me' | 'list' → an answer that replaces the server's own

beforeEach(() => {
  calls = [];
  answers = {};
  rows = [rowOf()];
  job = { id: 'e1', businessProfileId: 'biz-1', userId: 77, status: 'ACTIVE', role: 'DRIVER', hourlyRateUsdc: '9.87', effectivePermissions: [] };
  window.localStorage.clear();
  invalidatePermissionCache();
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    const business = new Headers(init.headers).get('x-azaman-business');
    calls.push({ method: init.method || 'GET', path, business });
    if (path.endsWith('/employees/me')) return answers.me ? answers.me(business) : json(200, { success: true, employee: job });
    if (path.includes('/my-schedule')) return answers.list ? answers.list(business) : ok(rows);
    return json(404, { success: false, message: 'Not found' });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const asked = () => calls.filter((c) => c.path.includes('/my-schedule'));
const settle = () => act(() => new Promise((r) => { setTimeout(r, 40); }));
const card = () => screen.queryByTestId('my-journeys');

function open({ userId = 77, business = {}, client, ...auth } = {}) {
  const queries = client || new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (biz = {}, person = userId) => (
    <QueryClientProvider client={queries}>
      <AuthContext.Provider value={{
        user: { id: person, role: 'USER' }, isAdmin: false, isAdminView: false,
        bizProfile: { id: 'biz-1', userId: 20, businessName: 'Coast Lines', category: 'LOGISTICS', ...business, ...biz }, ...auth,
      }}>
        <MemoryRouter><MyJourneys /></MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { queries, change: (biz, person) => view.rerender(tree(biz, person)) };
}

describe('who sees it', () => {
  it.each(['DRIVER', 'MANAGER'])('an active %s, asked for at the workplace on screen', async (role) => {
    job.role = role;
    open();
    expect(await screen.findByTestId('my-journey')).toBeInTheDocument();
    expect(asked()).toEqual([{ method: 'GET', path: '/api/business-os/transit/drivers/my-schedule?view=work', business: 'biz-1' }]);
  });
  it.each([
    ['the owner', { userId: 20 }],
    ['an admin', { isAdmin: true, isAdminView: true }],
    ['an admin known only by role', { user: { id: 77, role: 'ADMIN' } }],
    ['nobody signed in', { user: null }],
    ['no business', { bizProfile: null }],
    ['a restaurant driver', { business: { category: 'FOOD_BEVERAGE' } }],
    ['a fuel station manager', { business: { category: 'FUEL' } }],
  ])('not %s', async (_, who) => {
    open(who);
    await settle();
    expect(card()).toBeNull();
    expect(asked()).toHaveLength(0);
  });
  it.each([
    ['staff who do not drive', () => { job.role = 'RECEPTIONIST'; }],
    ['an owner by employment', () => { job.role = 'OWNER'; }],
    ['a suspended driver', () => { job.status = 'SUSPENDED'; }],
    ['someone who left', () => { job = null; }],
  ])('not %s', async (_, change) => {
    change();
    open();
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/employees/me'))).toBe(true));
    await settle();
    expect(card()).toBeNull();
    expect(asked()).toHaveLength(0);
  });
  it.each([['another workplace', { businessProfileId: 'biz-2' }], ['another person', { userId: 78 }], ['no role', { role: undefined }]])(
    'a job naming %s opens nothing, and can be checked again', async (_, over) => {
      const good = job;
      job = { ...job, ...over };
      open();
      const failed = await screen.findByTestId('my-journeys-failed');
      expect(asked()).toHaveLength(0);
      job = good;
      fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
      expect(await screen.findByTestId('my-journey')).toBeInTheDocument();
    });
});

describe('what it says', () => {
  it('the journey in Ghana time, and nothing about pay', async () => {
    open();
    const row = await screen.findByTestId('my-journey');
    expect(row).toHaveTextContent(/Wed,? 23 December, 07:00/);
    for (const text of ['Accra to Takoradi', 'Route: Coastal express', 'Arrives: 12:30.', 'Trip: Scheduled', 'Vehicle: GT 100-26', 'Your role: Driver', 'Assigned']) {
      expect(row).toHaveTextContent(text);
    }
    expect(document.body).not.toHaveTextContent('9.87');
  });
  it('the day of an arrival after midnight', async () => {
    rows = [rowOf({ trip: tripOf({ departureAt: '2026-12-23T23:30:00.000Z', arrivalAt: '2026-12-24T05:00:00.000Z' }) })];
    open();
    expect(await screen.findByTestId('my-journey')).toHaveTextContent(/Arrives: 05:00 on Thu,? 24 December/);
  });
  it('a dash for what is not known', async () => {
    rows = [rowOf({ role: 'HELPER', trip: tripOf({ arrivalAt: null, routeName: '', status: 'PAUSED' }), vehicle: { licensePlate: null } })];
    open();
    expect(await screen.findByTestId('my-journey')).toHaveTextContent('Route: —. Arrives: —. Trip: —.Vehicle: —. Your role: —.');
  });
  it('a duty with no trip and no vehicle', async () => {
    rows = [rowOf({ trip: null, vehicle: null, status: 'ON_DUTY' })];
    open();
    const row = await screen.findByTestId('my-journey');
    expect(row).toHaveTextContent('No trip is set for this duty.');
    expect(row).toHaveTextContent('On duty');
  });
  it('the first three, with the rest one tap away', async () => {
    rows = [1, 2, 3, 4, 5].map((n) => rowOf({ id: `a${n}` }));
    open();
    expect(await screen.findByText('2 more')).toBeInTheDocument();
    expect(screen.getAllByTestId('my-journey')).toHaveLength(5);
    expect(screen.getByText('2 more').closest('details').querySelectorAll('li')).toHaveLength(2);
  });
  it('that none are assigned only when the server says so', async () => {
    rows = [];
    open();
    expect(await screen.findByText('No journeys are assigned to you')).toBeInTheDocument();
  });
  it('that it is loading until the server answers', async () => {
    let release;
    answers.list = () => new Promise((r) => { release = () => r(ok([])); });
    open();
    expect(await screen.findByRole('status', { name: 'Loading your journeys' })).toBeInTheDocument();
    expect(screen.queryByText('No journeys are assigned to you')).toBeNull();
    await act(async () => release());
    expect(await screen.findByText('No journeys are assigned to you')).toBeInTheDocument();
  });
});

describe('an answer that cannot be trusted shows no journeys', () => {
  it.each([
    ['an older server\'s whole record', () => ok([rowOf({ userId: 77, employeeId: 'e1', employee: { hourlyRateUsdc: '9.87' } })])],
    ['a trip with a fare', () => ok([rowOf({ trip: { ...tripOf(), fareGhs: 120 } })])],
    ['a vehicle with more than its plate', () => ok([rowOf({ vehicle: { licensePlate: 'GT 1', driverPhone: '+233' } })])],
    ['a row of another workplace beside a good one', () => ok([rowOf(), rowOf({ id: 'a2', businessProfileId: 'biz-2' })])],
    ['the same row twice', () => ok([rowOf(), rowOf()])],
    ['a finished duty', () => ok([rowOf({ status: 'COMPLETED' })])],
    ['a cancelled trip', () => ok([rowOf({ trip: tripOf({ status: 'CANCELLED' }) })])],
    ['a time that is not one', () => ok([rowOf({ trip: tripOf({ departureAt: 'soon' }) })])],
    ['a missing trip field', () => { const trip = tripOf(); delete trip.arrivalAt; return ok([rowOf({ trip })]); }],
    ['no list', () => json(200, { success: true })],
    ['no success', () => json(200, { schedule: [] })],
    ['a refusal', () => json(403, { success: false, code: 'NOT_ACTIVE_EMPLOYEE', message: 'No.' })],
    ['a server error', () => json(502, {})],
    ['a lost connection', () => { throw new TypeError('Failed to fetch'); }],
  ])('%s, and it can be tried again', async (_, reply) => {
    answers.list = reply;
    open();
    const failed = await screen.findByTestId('my-journeys-failed');
    expect(screen.queryByTestId('my-journey')).toBeNull();
    expect(screen.queryByText('No journeys are assigned to you')).toBeNull();
    answers.list = null;
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('my-journey')).toBeInTheDocument();
  });
});

describe('after journeys are on screen', () => {
  const refresh = (queries) => act(() => queries.refetchQueries({ queryKey: ['my-journeys'] }));
  it('a lost connection keeps them, marked as possibly out of date', async () => {
    const { queries } = open();
    await screen.findByTestId('my-journey');
    answers.list = () => { throw new TypeError('Failed to fetch'); };
    await refresh(queries);
    expect(await screen.findByTestId('my-journeys-old')).toBeInTheDocument();
    expect(screen.getByTestId('my-journey')).toBeInTheDocument();
  });
  it.each([
    ['a refusal', () => json(403, { success: false, code: 'NOT_ACTIVE_EMPLOYEE' })],
    ['an unreadable answer', () => ok([rowOf({ businessProfileId: 'biz-2' })])],
  ])('%s takes them away', async (_, reply) => {
    const { queries } = open();
    await screen.findByTestId('my-journey');
    answers.list = reply;
    await refresh(queries);
    expect(await screen.findByTestId('my-journeys-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('my-journey')).toBeNull();
  });
  it('someone who stops driving no longer sees them', async () => {
    const { queries } = open();
    await screen.findByTestId('my-journey');
    job = { ...job, role: 'RECEPTIONIST' };
    await refresh(queries);
    await waitFor(() => expect(card()).toBeNull());
  });
  it.each([['workplace', { id: 'biz-2' }, 77], ['person', {}, 78]])(
    'another %s never sees them while their own load, even where the app keeps earlier answers', async (_, biz, person) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
      const { change } = open({ client });
      await screen.findByTestId('my-journey');
      const next = biz.id || 'biz-1';
      job = { ...job, businessProfileId: next, userId: person };
      let release;
      answers.list = () => new Promise((r) => { release = () => r(ok([rowOf({ id: 'b1', businessProfileId: next, trip: tripOf({ destination: 'Tamale' }) })])); });
      change(biz, person);
      expect(screen.queryByTestId('my-journey')).toBeNull();
      await waitFor(() => expect(asked()).toHaveLength(2));
      expect(asked()[1].business).toBe(next);
      expect(screen.queryByTestId('my-journey')).toBeNull();
      await act(async () => release());
      expect(await screen.findByText('Accra to Tamale')).toBeInTheDocument();
    });
});
