// The station counter and boarding a counter ticket, against the stand-in server
// (e2e/standin/transit.js), which answers in the real routes' shapes and refusals. Nothing here mocks
// the portal's own API client: every request goes down to fetch.
//
// What this guards: an agent picks seats on the seat map the app uses and sells them for cash at the
// total the seat map shows; a seat sold or held elsewhere meanwhile is refused in the server's words
// and the map is read again; wallet pay holds the seats in the passenger's name; staff without the
// right are told so; the manifest shows a counter ticket as paid in cash, in cedis, and the conductor
// boards it by its code.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { transitStandIn } from '../../e2e/standin/transit';
import { serve } from '../../e2e/standin/serve';
import TransitCounter, { totalGhs } from '@/pages/TransitCounter';
import TransitManifests from '@/pages/TransitManifests';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));
import { CediRateProvider } from '@/lib/CediRate';

const realFetch = globalThis.fetch;
let asked;
let transit;

function install(search = '') {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  transit = transitStandIn(q, home.who);
  serve([...home.routes, ...transit.routes], { failing: home.failing });
  const inner = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    asked.push({ method: (init.method || 'GET').toUpperCase(), path: url.replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null });
    return inner(input, init);
  });
  return home;
}

/** Ask the stand-in directly (another agent, the app), as the server would be asked. */
function standIn(verb, path, body = {}) {
  const route = transit.routes.find((r) => r.verb === verb && r.pattern.test(path));
  return route.answer(route.pattern.exec(path), body, `http://localhost:3000${path}`);
}

function open(Page, search = '') {
  const home = install(search);
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner, authed: true, loading: false };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><CediRateProvider rate={10}><Page /></CediRateProvider></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const T = 20_000;
// The first Accra → Kumasi departure of the day (the stand-in runs two).
const departure = async () => (await screen.findAllByRole('button', { name: /Accra Neoplan Station → Kumasi Asafo Terminal/ }, { timeout: T }))[0];
const freeSeat = async (tripId) => {
  const map = standIn('GET', `/api/business-os/transit/counter/trips/${tripId}/seats`).body;
  return map.seats.find((s) => s.status === 'AVAILABLE');
};

beforeEach(() => {
  asked = [];
  invalidatePermissionCache();
  vi.clearAllMocks();
  // Midday, so the stand-in's departures half an hour from now fall on today's date.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T12:00:00'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  globalThis.fetch = realFetch;
});

describe('Counter', () => {
  it('sums cedis exactly, and an unknown fare is unknown', () => {
    const seats = [{ seatId: '1A', fareGhs: '150.10' }, { seatId: '1B', fareGhs: '150.20' }, { seatId: '2A', fareGhs: null }];
    expect(totalGhs(seats, ['1A', '1B'])).toBe('300.30');
    expect(totalGhs(seats, ['1A', '2A'])).toBeNull();
  });

  it('staff without the right are told which right to ask for', async () => {
    open(TransitCounter, 'as=staff&rights=transit.manifests.manage');
    expect(await screen.findByText(/Sell tickets at the counter/, {}, { timeout: T })).toBeTruthy();
    expect(asked.some((r) => r.path.includes('/transit/counter/'))).toBe(false);
  }, T);

  it('an agent sells two seats for cash at the total shown, and gets the ticket', async () => {
    open(TransitCounter, 'as=staff&rights=transit.counter.sell');
    fireEvent.click(await departure());
    const map = await waitFor(() => {
      const r = asked.find((x) => /\/counter\/trips\/[^/]+\/seats$/.test(x.path));
      if (!r) throw new Error('no seat map yet');
      return r.path.split('/')[6];
    }, { timeout: T });
    const all = standIn('GET', `/api/business-os/transit/counter/trips/${map}/seats`).body.seats.filter((s) => s.status === 'AVAILABLE');
    const [a, b] = all;
    fireEvent.click(await screen.findByTitle(new RegExp(`^Seat ${a.seatId}:`), {}, { timeout: T }));
    fireEvent.click(screen.getByTitle(new RegExp(`^Seat ${b.seatId}:`)));
    const total = (Number(a.fareGhs) + Number(b.fareGhs)).toFixed(2);
    fireEvent.change(screen.getByLabelText("Buyer's name"), { target: { value: 'Efua Boateng' } });
    fireEvent.change(screen.getByLabelText('Phone (optional)'), { target: { value: '024 412 3456' } });
    fireEvent.click(screen.getByRole('button', { name: /^Cash received/ }));

    const ticket = await screen.findByTestId('counter-ticket', {}, { timeout: T });
    const sale = asked.find((r) => r.method === 'POST' && r.path.endsWith('/transit/counter/sales'));
    expect(sale.body).toMatchObject({ tripId: map, seatIds: [a.seatId, b.seatId], buyerName: 'Efua Boateng', buyerPhone: '024 412 3456', expectedTotalGhs: total, sendSms: false });
    expect(within(ticket).getByText(/Sold to Efua Boateng/)).toBeTruthy();
    expect(within(ticket).getByText(/^[A-Z2-9]{6}$/)).toBeTruthy();
    // The seats are sold on the one seat map.
    const after = standIn('GET', `/api/business-os/transit/counter/trips/${map}/seats`).body.seats;
    expect(after.filter((s) => [a.seatId, b.seatId].includes(s.seatId)).map((s) => s.status)).toEqual(['OCCUPIED', 'OCCUPIED']);
  }, T * 2);

  it('a seat sold elsewhere meanwhile is refused in the server\'s words and dropped from the pick', async () => {
    open(TransitCounter, 'as=staff&rights=transit.counter.sell');
    fireEvent.click(await departure());
    const tripId = await waitFor(() => {
      const r = asked.find((x) => /\/counter\/trips\/[^/]+\/seats$/.test(x.path));
      if (!r) throw new Error('no seat map yet');
      return r.path.split('/')[6];
    }, { timeout: T });
    const seat = await freeSeat(tripId);
    fireEvent.click(await screen.findByTitle(new RegExp(`^Seat ${seat.seatId}:`), {}, { timeout: T }));
    // Another agent sells it first.
    expect(standIn('POST', '/api/business-os/transit/counter/sales', { tripId, seatIds: [seat.seatId], buyerName: 'Kojo' }).status).toBe(201);
    fireEvent.change(screen.getByLabelText("Buyer's name"), { target: { value: 'Efua' } });
    fireEvent.click(screen.getByRole('button', { name: /^Cash received/ }));
    expect(await screen.findByText(new RegExp(`Seat ${seat.seatId} is already sold`), {}, { timeout: T })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Pick seats' })).toBeTruthy();
  }, T * 2);

  it('wallet pay holds the seats in the passenger\'s name', async () => {
    open(TransitCounter, 'as=staff&rights=transit.counter.sell');
    fireEvent.click(await departure());
    const tripId = await waitFor(() => {
      const r = asked.find((x) => /\/counter\/trips\/[^/]+\/seats$/.test(x.path));
      if (!r) throw new Error('no seat map yet');
      return r.path.split('/')[6];
    }, { timeout: T });
    const seat = await freeSeat(tripId);
    fireEvent.click(await screen.findByTitle(new RegExp(`^Seat ${seat.seatId}:`), {}, { timeout: T }));
    fireEvent.click(screen.getByRole('tab', { name: /Azaman wallet/ }));
    fireEvent.change(screen.getByLabelText("Passenger's AZM-ID"), { target: { value: 'azm 100000412' } });
    fireEvent.click(screen.getByRole('button', { name: /Hold for them to pay in the app/ }));
    expect(await screen.findByText(/held for Ama/, {}, { timeout: T })).toBeTruthy();
    const hold = asked.find((r) => r.path.endsWith('/counter/wallet-holds'));
    expect(hold.body).toEqual({ tripId, seatIds: [seat.seatId], azamanId: 'azm 100000412' });
  }, T * 2);
});

describe('Manifests: a counter ticket', () => {
  it('shows as paid in cash, in cedis, and boards by its code', async () => {
    open(TransitManifests, '');
    const trips = standIn('GET', '/api/business-os/transit/counter/trips').body.trips;
    const t1 = trips.find((t) => t.origin === 'Accra Neoplan Station'); // the earliest: the list is in departure order
    const map = standIn('GET', `/api/business-os/transit/counter/trips/${t1.id}/seats`).body.seats;
    const seat = map.find((s) => s.status === 'AVAILABLE');
    const sold = standIn('POST', '/api/business-os/transit/counter/sales', { tripId: t1.id, seatIds: [seat.seatId], buyerName: 'Efua Boateng' }).body;

    // The first Accra to Kumasi departure: the one the ticket was sold on.
    fireEvent.click((await screen.findAllByRole('button', { name: /Accra Neoplan Station to Kumasi Asafo Terminal/ }, { timeout: T }))[0]);
    const row = (await screen.findByText('Efua Boateng', {}, { timeout: T })).closest('.i-row');
    expect(within(row).getByText('Paid cash at the counter')).toBeTruthy();
    expect(within(row).getByText('Counter')).toBeTruthy();
    expect(within(row).getByText(/GH₵/)).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Board by ID' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Ticket'), { target: { value: `${sold.ticket.bookingRef} ${sold.ticket.code.toLowerCase()}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    await waitFor(() => expect(asked.some((r) => r.path.endsWith('/manifests/board-ticket'))).toBe(true), { timeout: T });
    const call = asked.find((r) => r.path.endsWith('/manifests/board-ticket'));
    expect(call.body).toEqual({ bookingRef: sold.ticket.bookingRef, code: sold.ticket.code.toLowerCase() });
    await waitFor(() => expect(within(screen.getByText('Efua Boateng').closest('.i-row')).getByText('Boarded')).toBeTruthy(), { timeout: T });
  }, T * 2);
});
