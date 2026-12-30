// The Ride counter on a phone: one step to a screen, over the same sale as the wide page
// (transit-counter.test.jsx). Only fetch is stood in for.
//
// What this guards: each step stands alone; the seats are the server's, at the server's places;
// the total asked for is the one sent; a refusal, a stale read and a sale with no answer stop the
// sale here as they do on the wide page; looking for a ticket leaves the sale in hand alone.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = { perms: ['*'], adminView: false };
vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({
    status: 'resolved',
    hasPermission: (key) => [].concat(key).some((k) => state.perms.includes('*') || state.perms.includes(k)),
  }),
}));
vi.mock('@/lib/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'agent' }, bizProfile: { id: 'biz' }, isAdminView: state.adminView }),
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));
import TransitCounter from '@/pages/TransitCounter';
import { coachPlan, seatFare } from '@/lib/phoneCounterModel';

const BASE = '/api/business-os/transit/counter';
const trip = (id, destination, plate, more = {}) => ({ id, routeName: `${destination} Express`, origin: 'Accra', destination, departureAt: '2030-01-15T09:00:00.000Z', status: 'SCHEDULED', availableSeats: 3, capacity: 6, vehicle: { id: 'coach-' + id, licensePlate: plate }, fareGhs: '30.00', sellable: true, ...more });
const TRIPS = [trip('trip-1', 'Kumasi', 'GR-1234-20'), trip('trip-2', 'Ho', 'GA-7801-23'), trip('trip-3', 'Tamale', 'GN-1-20', { fareGhs: null, sellable: false })];
// Two rows of two and one, with the walkway drawn as the third column.
const cell = (seatId, row, col, status, fareGhs = '30.00') => ({ seatId, row, col, type: 'WINDOW', status: server.taken.includes(seatId) ? 'OCCUPIED' : status, fareGhs });
const seatRows = () => [
  cell('1A', 1, 1, 'AVAILABLE'), cell('1B', 1, 2, 'OCCUPIED'), cell('1C', 1, 3, 'SPACE', null), cell('1D', 1, 4, 'AVAILABLE', '45.50'),
  cell('2A', 2, 1, 'AVAILABLE'), cell('2B', 2, 2, 'HELD'), cell('2C', 2, 3, 'SPACE', null), cell('2D', 2, 4, 'BLOCKED'),
];
const TICKET = { bookingId: 'bk-1', bookingRef: 'TRN-1A2B3C4D', code: 'ABC234', qr: 'AZT1.TRN-1A2B3C4D.ABC234', origin: 'Accra', destination: 'Kumasi', departureAt: TRIPS[0].departureAt, seats: [{ seatId: '1A' }, { seatId: '1D' }], buyerName: 'Ama Mensah', totalGhs: '75.50', paidBy: 'CASH', status: 'CONFIRMED' };
const ROW = { id: 'bk-1', bookingRef: TICKET.bookingRef, channel: 'COUNTER', status: 'CONFIRMED', buyerName: 'Ama Mensah', seats: TICKET.seats };

let asked;
let server;
let wide;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  state.perms = ['*'];
  state.adminView = false;
  asked = [];
  wide = false;
  server = { trips: TRIPS, taken: [], manifests: {}, sale: () => ({ status: 201, body: { success: true, booking: { id: 'bk-1', bookingRef: TICKET.bookingRef, status: 'CONFIRMED' }, ticket: TICKET, sms: { status: 'NOT_ASKED' } } }) };
  window.matchMedia = (query) => ({ matches: query === '(max-width: 767px)' && !wide, media: query, addEventListener() {}, removeEventListener() {} });
  globalThis.fetch = vi.fn(async (input, init = {}) => {
    const path = (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    asked.push({ method, path, body });
    if (path === `${BASE}/setup`) return json(200, { success: true, sms: { available: false } });
    if (path.startsWith(`${BASE}/trips?`)) return json(200, { success: true, trips: server.trips });
    if (/\/trips\/trip-\d\/seats$/.test(path)) {
      if (server.seatsDown) return json(500, { success: false, message: 'Internal error' });
      return json(200, { success: true, availableCount: 3, totalSeats: 6, seats: seatRows() });
    }
    if (path === `${BASE}/sales` && method === 'POST') {
      const out = server.sale(body);
      if (out === 'drop') throw new TypeError('Failed to fetch');
      return json(out.status, out.body);
    }
    if (path === `${BASE}/sales/bk-1/ticket`) return json(200, { success: true, ticket: TICKET });
    const list = /\/transit\/manifests\/(trip-\d)$/.exec(path);
    if (list) return json(200, { success: true, manifest: { passengers: server.manifests[list[1]] || [] } });
    return json(404, { success: false, message: `No stand-in for ${method} ${path}` });
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); delete window.matchMedia; });

const open = (client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) => render(
  <QueryClientProvider client={client}>
    <TransitCounter />
  </QueryClientProvider>,
);
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const sales = () => asked.filter((r) => r.path === `${BASE}/sales`);
const steps = () => [...document.querySelectorAll('[data-step]')].map((el) => el.dataset.step);
async function toSeats(to = /Accra to Kumasi/) {
  fireEvent.click((await screen.findByText(to, { selector: '.pc-trip__to' })).closest('button'));
  await screen.findByTestId('phone-step-seats');
}
async function toBuyer() {
  await toSeats();
  fireEvent.click(await screen.findByRole('button', { name: /Seat 1A: free/ }));
  press(/Seat 1D: free/);
  press('Continue');
  fireEvent.change(screen.getByLabelText("Buyer's name"), { target: { value: 'Ama Mensah' } });
}
const takeCash = () => { press(/Sell for GH₵ 75\.50 cash/); press(/I have GH₵ 75\.50: sell/); };

describe('the Ride counter on a phone', () => {
  it('stops a same-price coach swap at the cash step and sends the replacement only after a new review', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    open(client);
    await toBuyer();
    press(/Sell for GH₵ 75\.50 cash/);
    expect(screen.getByRole('dialog')).toHaveTextContent('GR-1234-20');
    server.trips = [{ ...TRIPS[0], vehicle: { id: 'replacement', licensePlate: 'GT-7777-27' } }];
    await client.refetchQueries({ queryKey: ['counter-trips'] });
    await screen.findByText('Do not take cash');
    expect(screen.getByRole('dialog')).toHaveTextContent('GR-1234-20');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('GT-7777-27');
    expect(screen.getByRole('button', { name: /: sell/ })).toBeDisabled();
    press('Go back');
    expect(sales()).toHaveLength(0);
    press(/Sell for GH₵ 75\.50 cash/);
    expect(screen.getByRole('dialog')).toHaveTextContent('GT-7777-27');
    press(/I have GH₵ 75\.50: sell/);
    await screen.findByTestId('counter-ticket');
    expect(sales()).toHaveLength(1);
    expect(sales()[0].body.expectedVehicleId).toBe('replacement');
  });

  it('goes from a departure to its seats, to the buyer, to the ticket, one step at a time', async () => {
    open();
    await screen.findByTestId('counter-trips');
    expect(steps()).toEqual(['trips']);
    fireEvent.change(screen.getByLabelText('Find a departure'), { target: { value: 'gr-1234' } });
    expect(screen.queryByText('Accra to Ho')).toBeNull();

    await toSeats();
    expect(steps()).toEqual(['seats']);
    expect(screen.getByRole('heading', { name: 'Accra to Kumasi' })).toHaveFocus();
    fireEvent.click(await screen.findByRole('button', { name: /Seat 1A: free/ }));
    press(/Seat 1D: free/);
    expect(screen.getByTestId('counter-total').textContent).toMatch(/75\.50/);
    expect(screen.queryByLabelText("Buyer's name")).toBeNull();

    press('Continue');
    expect(steps()).toEqual(['buyer']);
    // Back keeps the seats.
    press('Back to seats');
    expect(screen.getByRole('button', { name: /Seat 1A: chosen/ })).toHaveAttribute('aria-pressed', 'true');
    press('Continue');
    fireEvent.change(screen.getByLabelText("Buyer's name"), { target: { value: 'Ama Mensah' } });
    press(/Sell for GH₵ 75\.50 cash/);
    expect(sales()).toHaveLength(0);
    press(/I have GH₵ 75\.50: sell/);

    const ticket = await screen.findByTestId('counter-ticket');
    expect(within(ticket).getByTestId('ticket-code').textContent).toBe('ABC234');
    expect(sales().map((r) => r.body)).toEqual([{ tripId: 'trip-1', seatIds: ['1A', '1D'], buyerName: 'Ama Mensah', expectedTotalGhs: '75.50',
      expectedDepartureAt: TRIPS[0].departureAt, expectedVehicleId: 'coach-trip-1',
      expectedSeats: [{ seatId: '1A', row: 1, col: 1, fareGhs: '30.00' }, { seatId: '1D', row: 1, col: 4, fareGhs: '45.50' }] }]);
    fireEvent.click(within(ticket).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(steps()).toEqual(['seats']));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('draws the server\'s seats with the driver at the front, and only free ones can be chosen', async () => {
    open();
    await toSeats();
    await screen.findByRole('button', { name: /Seat 1A: free/ });
    expect(screen.getByRole('img', { name: 'Driver' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Seat 1B: sold' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Seat 2B: held by someone paying' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Seat 2D: blocked' })).toBeDisabled();
    expect(screen.queryByTitle(/Seat 1C/)).toBeNull();
    expect(screen.getByRole('button', { name: /Seat 1D: free/ }).style.gridColumn).toMatch(/^4/);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('says a refusal in the server\'s words on the buyer step, and reads the seats again', async () => {
    server.sale = () => { server.taken = ['1D']; return { status: 409, body: { success: false, code: 'SEATS_TAKEN', message: 'Seat 1D is already sold.' } }; };
    open();
    await toBuyer();
    takeCash();
    expect(await screen.findByText('Seat 1D is already sold.')).toBeTruthy();
    expect(steps()).toEqual(['buyer']);
    expect(await screen.findByText(/Seat 1D was just taken/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sell for GH₵ 30\.00 cash/ })).toBeEnabled();
    expect(screen.queryByTestId('counter-ticket')).toBeNull();
  });

  it('keeps a seat that was taken out of the sale when it comes free again', async () => {
    open();
    await toSeats();
    fireEvent.click(await screen.findByRole('button', { name: /Seat 1A: free/ }));
    press(/Seat 1D: free/);
    server.taken = ['1D'];
    press('Read the seats again');
    expect(await screen.findByText(/Seat 1D was just taken/)).toBeTruthy();
    server.taken = [];
    press('Read the seats again');
    expect(await screen.findByRole('button', { name: /Seat 1D: free/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('counter-total').textContent).toMatch(/30\.00/);
    // The notice stays until the seller has chosen again.
    expect(screen.getByText(/Seat 1D was just taken/)).toBeTruthy();
    press(/Seat 1D: free/);
    expect(screen.queryByText(/just taken/)).toBeNull();
    expect(screen.getByTestId('counter-total').textContent).toMatch(/75\.50/);
  });

  it('says again which rows are in view when a notice changes the room for them', async () => {
    let room = 300;
    let resized;
    vi.stubGlobal('ResizeObserver', class { constructor(tell) { resized = tell; } observe() {} disconnect() {} });
    const high = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => room);
    const all = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 400);
    try {
      open();
      await toSeats();
      expect(await screen.findByText('Rows 1–2 of 2')).toBeTruthy();
      room = 200;
      act(() => resized());
      expect(screen.getByText('Rows 1–1 of 2')).toBeTruthy();
    } finally { high.mockRestore(); all.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('holds a sale with no answer on every step until it is checked', async () => {
    server.sale = () => 'drop';
    open();
    await toBuyer();
    takeCash();
    const words = 'Not known whether the sale went through';
    await screen.findByText(words);
    expect(await screen.findByRole('button', { name: /Sell for/ })).toBeDisabled();
    press('Back to seats');
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Seat 2A: free/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    press('Back to departures');
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText('Accra to Ho').closest('button')).toBeDisabled();
    press('Find ticket');
    expect(screen.getByText(words)).toBeTruthy();

    server.manifests['trip-1'] = [ROW];
    press('Check the passenger list');
    expect(await screen.findByTestId('counter-ticket')).toBeTruthy();
    expect(screen.queryByText(words)).toBeNull();
    expect(sales()).toHaveLength(1);
  });

  it('checks a sale with no answer from the buyer step without asking for the cash again', async () => {
    server.sale = () => 'drop';
    open();
    await toBuyer();
    takeCash();
    fireEvent.click(await screen.findByRole('button', { name: 'Check the passenger list' }));
    await waitFor(() => expect(screen.queryByText('Not known whether the sale went through')).toBeNull());
    // The box that asked for the cash fades out; asked again, it would stay.
    await waitFor(() => expect(screen.queryByRole('button', { name: /: sell/ })).toBeNull());
    expect(sales()).toHaveLength(1);
  });

  it('sells nothing from seats that could not be read again', async () => {
    open();
    await toSeats();
    fireEvent.click(await screen.findByRole('button', { name: /Seat 1A: free/ }));
    server.seatsDown = true;
    press('Read the seats again');
    await screen.findByTestId('out-of-date');
    press('Continue');
    expect(screen.getByRole('button', { name: /Sell for/ })).toBeDisabled();
    server.seatsDown = false;
    fireEvent.click(within(screen.getByTestId('out-of-date')).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Sell for/ })).toBeEnabled());
  });

  it('goes back to the departures when the chosen one is no longer listed', async () => {
    open();
    await toSeats();
    await screen.findByRole('button', { name: /Seat 1A: free/ });
    server.trips = [TRIPS[1]];
    press('Read the seats again');
    expect(await screen.findByText(/not on this day's list any more/)).toBeTruthy();
    expect(steps()).toEqual(['trips']);
  });

  it('finds a ticket on another departure and leaves the sale in hand alone', async () => {
    server.manifests['trip-2'] = [ROW];
    open();
    await toSeats();
    fireEvent.click(await screen.findByRole('button', { name: /Seat 1A: free/ }));
    press('Back to departures');
    press('Find ticket');
    fireEvent.change(screen.getByLabelText('Departure'), { target: { value: 'trip-2' } });
    fireEvent.click(await screen.findByRole('button', { name: `Open ticket ${TICKET.bookingRef}` }));
    fireEvent.click(within(await screen.findByTestId('counter-ticket')).getByRole('button', { name: 'Done' }));
    press('Back to departures');
    await toSeats();
    expect(await screen.findByRole('button', { name: /Seat 1A: chosen/ })).toBeTruthy();
  });

  it('does not sell a trip with no cedi fare, and asks nothing without the right or for an admin', async () => {
    open();
    await toSeats(/Accra to Tamale/);
    expect(screen.getByText('This trip has no cedi fare')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    cleanup();
    asked = [];
    state.perms = ['transit.trips.view'];
    open();
    expect(await screen.findByText('You do not have the right to see the counter.')).toBeTruthy();
    cleanup();
    state.perms = ['*'];
    state.adminView = true;
    open();
    expect(await screen.findByTestId('counter-owner-only')).toBeTruthy();
    expect(asked).toHaveLength(0);
  });

  it('keeps the whole page on a wide screen', async () => {
    wide = true;
    open();
    expect(await screen.findByRole('heading', { name: '1. Departure' })).toBeTruthy();
    expect(steps()).toEqual([]);
  });
});

describe('the drawing of the coach', () => {
  const grid = (rows, cols, space = () => false) => Array.from({ length: rows * cols }, (_, i) => {
    const row = Math.floor(i / cols) + 1;
    const col = (i % cols) + 1;
    return { seatId: `${row}-${col}`, row, col, status: space(row, col) ? 'SPACE' : 'AVAILABLE' };
  });

  it('narrows a column with no seat in any row into the aisle', () => {
    const plan = coachPlan(grid(3, 5, (row, col) => col === 3));
    expect(plan.aisleTrack).toBe(3);
    expect(plan.track(4)).toBe(4);
    expect(plan.template.match(/24px/g)).toHaveLength(1);
  });

  it('keeps a full column where the back row has a seat in the walkway', () => {
    const plan = coachPlan(grid(3, 5, (row, col) => col === 3 && row < 3));
    expect(plan.aisleTrack).toBeNull();
    expect(plan.track(5)).toBe(5);
  });

  it('opens a gap down the middle of four full columns, and none through two', () => {
    const four = coachPlan(grid(2, 4));
    expect([four.aisleTrack, four.track(2), four.track(3)]).toEqual([3, 2, 4]);
    expect(coachPlan(grid(2, 2)).aisleTrack).toBeNull();
    expect(coachPlan([]).rows).toBe(0);
  });

  it('writes a seat\'s own fare, and an unknown one as unknown', () => {
    expect([seatFare('30.00'), seatFare('45.50'), seatFare(null)]).toEqual(['30', '45.50', '—']);
  });
});
