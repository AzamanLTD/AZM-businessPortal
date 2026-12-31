// The Ride counter page against a stand-in of the real counter routes
// (AZM-backend routes/businessOSRoutes.js "RIDE: THE STATION COUNTER"). The portal's own
// API client runs: only fetch is stood in for.
//
// What this guards: a sale is shown as sold only after the server's 201 and its ticket; the
// total the buyer was told is sent; a refusal is said in the server's words and sells nothing;
// a sale with no answer is "not known" and blocks selling again until it is checked; a ticket
// is found again to reprint; staff without the right and admins looking in are not asked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { toast } from '@/lib/toast';
import TransitCounter from '@/pages/TransitCounter';

const DEP = '2030-01-15T09:00:00.000Z';
const TRIP = { id: 'trip-1', routeName: 'Accra - Kumasi Express', origin: 'Accra', destination: 'Kumasi', departureAt: DEP, status: 'SCHEDULED', availableSeats: 2, capacity: 4, vehicle: { licensePlate: 'GR-1234-20', type: 'BUS' }, fareGhs: '30.00', sellable: true };
const NO_FARE = { ...TRIP, id: 'trip-2', routeName: 'Tema - Ho', origin: 'Tema', destination: 'Ho', fareGhs: null, sellable: false };
const seatRows = (taken = []) => [
  { seatId: '1A', row: 1, col: 1, type: 'WINDOW', status: taken.includes('1A') ? 'OCCUPIED' : 'AVAILABLE', fareGhs: '30.00' },
  { seatId: '1B', row: 1, col: 2, type: 'AISLE', status: 'OCCUPIED', fareGhs: '30.00' },
  { seatId: '2A', row: 2, col: 1, type: 'WINDOW', status: taken.includes('2A') ? 'OCCUPIED' : 'AVAILABLE', fareGhs: '30.00' },
  { seatId: '2B', row: 2, col: 2, type: 'AISLE', status: 'HELD', fareGhs: '30.00' },
];
const TICKET = { bookingId: 'bk-1', bookingRef: 'TRN-1A2B3C4D', code: 'ABC234', qr: 'AZT1.TRN-1A2B3C4D.ABC234', businessName: 'VIP Coaches', routeName: TRIP.routeName, origin: 'Accra', destination: 'Kumasi', departureAt: DEP, seats: [{ seatId: '1A', passengerName: null }, { seatId: '2A', passengerName: null }], buyerName: 'Ama Mensah', currency: 'GHS', totalGhs: '60.00', paidBy: 'CASH', soldAt: '2030-01-15T08:00:00.000Z', status: 'CONFIRMED' };

let asked;
let server; // { sale: fn(body) -> {status, body} | 'drop', taken: [], manifest: [] }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  state.perms = ['*'];
  state.adminView = false;
  asked = [];
  server = { taken: [], manifest: [], sale: () => ({ status: 201, body: { success: true, booking: { id: 'bk-1', bookingRef: TICKET.bookingRef, status: 'CONFIRMED' }, ticket: TICKET, sms: { status: 'NOT_ASKED' } } }) };
  globalThis.fetch = vi.fn(async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    asked.push({ method, path, body });
    if (path === '/api/business-os/transit/counter/setup') return json(200, { success: true, currency: 'GHS', paidBy: ['CASH', 'WALLET'], sms: { available: false } });
    if (server.tripsDown && path.startsWith('/api/business-os/transit/counter/trips?')) return json(503, { success: false });
    if (path.startsWith('/api/business-os/transit/counter/trips?')) return json(200, { success: true, trips: server.trips ?? [TRIP, NO_FARE] });
    if (path === '/api/business-os/transit/counter/trips/trip-1/seats') {
      if (server.seatsDown) return json(500, { success: false, message: 'Internal error' });
      const seats = server.seats ?? seatRows(server.taken);
      return json(200, { success: true, tripId: 'trip-1', currency: 'GHS', availableCount: seats.filter((s) => s.status === 'AVAILABLE').length, totalSeats: 4, seats });
    }
    if (path === '/api/business-os/transit/counter/sales' && method === 'POST') {
      const out = server.sale(body);
      if (out === 'drop') throw new TypeError('Failed to fetch');
      return json(out.status, out.body);
    }
    if (path === '/api/business-os/transit/counter/sales/bk-1/ticket') return json(200, { success: true, ticket: TICKET });
    if (path === '/api/business-os/transit/manifests/trip-1') return json(200, { success: true, manifest: { passengers: server.manifest } });
    return json(404, { success: false, message: `No stand-in for ${method} ${path}` });
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function open() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <TransitCounter />
    </QueryClientProvider>,
  );
}

async function chooseTripAndSeats() {
  const list = await screen.findByTestId('counter-trips');
  fireEvent.click(within(list).getByText(/Accra to Kumasi/).closest('button'));
  fireEvent.click(await screen.findByTitle(/Seat 1A: free/));
  fireEvent.click(screen.getByTitle(/Seat 2A: free/));
  fireEvent.change(screen.getByLabelText("Buyer's name"), { target: { value: 'Ama Mensah' } });
}
const sales = () => asked.filter((r) => r.path === '/api/business-os/transit/counter/sales');

describe('the Ride counter', () => {
  it('keeps the sale and returns focus when the clerk rechecks the same departure', async () => {
    open();
    await chooseTripAndSeats();
    const list = screen.getByTestId('counter-trips');
    const panel = list.closest('details');
    expect(panel.open).toBe(false);
    expect(screen.getByTestId('coach-seats')).toBeVisible();
    fireEvent.click(panel.querySelector('summary'));
    fireEvent.click(within(list).getByText(/Accra to Kumasi/).closest('button'));
    expect(panel.open).toBe(false);
    expect(panel.querySelector('summary')).toHaveFocus();
    expect(screen.getByTestId('counter-total').textContent).toMatch(/60\.00/);
    expect(screen.getByLabelText("Buyer's name")).toHaveValue('Ama Mensah');
    expect(sales()).toHaveLength(0);
  });

  it('sells for cash with the total the buyer was told, and shows the ticket only once the server sold it', async () => {
    open();
    await chooseTripAndSeats();
    expect(screen.getByTestId('counter-total').textContent).toMatch(/60\.00/);
    expect(screen.getByRole('button', { name: /Seat 1A: chosen/ })).toHaveAttribute('aria-pressed', 'true');
    // Sold and held seats cannot be picked.
    expect(screen.getByTitle(/Seat 1B: sold/).tagName).not.toBe('BUTTON');
    expect(screen.getByTitle('Seat 2B: held temporarily').tagName).not.toBe('BUTTON');

    fireEvent.click(screen.getByRole('button', { name: /Sell for GH₵ 60\.00 cash/ }));
    // Asked first: nothing is sent until the agent says the cash is in hand.
    expect(sales()).toHaveLength(0);
    expect(screen.queryByTestId('counter-ticket')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /I have GH₵ 60\.00: sell/ }));

    const ticket = await screen.findByTestId('counter-ticket');
    expect(sales()).toHaveLength(1);
    expect(sales()[0].body).toEqual({ tripId: 'trip-1', seatIds: ['1A', '2A'], buyerName: 'Ama Mensah', expectedTotalGhs: '60.00', expectedDepartureAt: DEP,
      expectedSeats: [{ seatId: '1A', row: 1, col: 1, fareGhs: '30.00' }, { seatId: '2A', row: 2, col: 1, fareGhs: '30.00' }] });
    expect(within(ticket).getByTestId('ticket-code').textContent).toBe('ABC234');
    expect(within(ticket).getByText('TRN-1A2B3C4D')).toBeTruthy();
    expect(within(ticket).getByTestId('ticket-seats').textContent).toBe('1A, 2A');
    expect(within(ticket).getByLabelText('Ticket QR code')).toBeTruthy();
    expect(within(ticket).getByText('Sold')).toBeTruthy();
  });

  it('says a refusal in the server\'s words, sells nothing, and reads the seats again', async () => {
    server.sale = () => ({ status: 409, body: { success: false, code: 'SEATS_TAKEN', message: 'Seat 2A is already sold.', seats: ['2A'] } });
    open();
    await chooseTripAndSeats();
    const seatReads = () => asked.filter((r) => r.path.endsWith('/trip-1/seats')).length;
    const before = seatReads();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
    expect(await screen.findByText('Seat 2A is already sold.')).toBeTruthy();
    expect(screen.queryByTestId('counter-ticket')).toBeNull();
    await waitFor(() => expect(seatReads()).toBeGreaterThan(before));
  });

  it('holds a sale with no answer as not known, blocks selling again, and finds it on the passenger list', async () => {
    server.sale = () => 'drop';
    open();
    await chooseTripAndSeats();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
    expect(await screen.findByText('Not known whether the sale went through')).toBeTruthy();
    expect(screen.queryByTestId('counter-ticket')).toBeNull();
    expect((await screen.findByRole('button', { name: /Sell for/ })).disabled).toBe(true);

    // It did go through: the passenger list has it.
    server.manifest = [{ id: 'bk-1', bookingRef: TICKET.bookingRef, channel: 'COUNTER', status: 'CONFIRMED', buyerName: 'Ama Mensah', seats: [{ seatId: '1A' }, { seatId: '2A' }] }];
    server.taken = ['1A', '2A'];
    fireEvent.click(screen.getByRole('button', { name: 'Check the passenger list' }));
    expect(await screen.findByTestId('counter-ticket')).toBeTruthy();
    expect(toast.go).toHaveBeenCalledWith('The sale did go through');
    expect(screen.queryByText('Not known whether the sale went through')).toBeNull();
    expect(sales()).toHaveLength(1);
  });

  it('without the passenger list, clears a sale with no answer only when the seats are free again', async () => {
    state.perms = ['transit.counter.sell'];
    server.sale = () => 'drop';
    open();
    await chooseTripAndSeats();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
    await screen.findByText('Not known whether the sale went through');

    server.taken = ['1A'];
    fireEvent.click(await screen.findByRole('button', { name: 'Check the seats' }));
    expect(await screen.findByTestId('counter-unknown-note')).toBeTruthy();
    expect(asked.some((r) => r.path.includes('/manifests/'))).toBe(false);

    server.taken = [];
    fireEvent.click(screen.getByRole('button', { name: 'Check the seats' }));
    await waitFor(() => expect(toast.neutral).toHaveBeenCalledWith('No sale was recorded. You can sell these seats now.'));
    expect(screen.queryByText('Not known whether the sale went through')).toBeNull();
  });

  it('finds a counter ticket on the departure again to reprint it', async () => {
    server.manifest = [
      { id: 'app-1', bookingRef: 'TRN-00000000', channel: 'APP', status: 'CONFIRMED', seats: [{ seatId: '1B' }] },
      { id: 'bk-1', bookingRef: TICKET.bookingRef, channel: 'COUNTER', status: 'CONFIRMED', buyerName: 'Ama Mensah', seats: [{ seatId: '1A' }, { seatId: '2A' }] },
    ];
    open();
    const list = await screen.findByTestId('counter-trips');
    fireEvent.click(within(list).getByText(/Accra to Kumasi/).closest('button'));
    fireEvent.click(await screen.findByRole('button', { name: `Open ticket ${TICKET.bookingRef}` }));
    expect(screen.queryByRole('button', { name: 'Open ticket TRN-00000000' })).toBeNull();
    const ticket = await screen.findByTestId('counter-ticket');
    expect(within(ticket).getByTestId('ticket-total').textContent).toMatch(/60\.00 cash/);
    expect(asked.some((r) => r.path === '/api/business-os/transit/counter/sales/bk-1/ticket')).toBe(true);
  });

  it('does not offer a trip with no cedi fare for sale', async () => {
    open();
    const list = await screen.findByTestId('counter-trips');
    fireEvent.click(within(list).getByText(/Tema to Ho/).closest('button'));
    expect(await screen.findByText('This trip has no cedi fare')).toBeTruthy();
    expect(screen.queryByTestId('counter-sale')).toBeNull();
  });

  it('asks nothing of the server for staff without the counter right, or an admin looking in', async () => {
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
});

it('keeps a mismatched ticket unconfirmed and blocks another sale', async () => {
  server.sale = () => ({status: 201, body: {success:true, booking:{id:'other', status:'CONFIRMED', bookingRef:TICKET.bookingRef}, ticket:TICKET}});
  open();
  await chooseTripAndSeats();
  fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
  fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
  await screen.findByText(/Not known whether the sale went through/);
  expect(screen.queryByTestId('counter-ticket')).toBeNull();
  expect(sales()).toHaveLength(1);
});

describe('a seat map that could not be read again', () => {
  const again = () => fireEvent.click(screen.getByRole('button', { name: 'Read the seats again' }));

  it.each(['departure', 'vehicle', 'sales closed', 'individual fares', 'seat position'])('requires a fresh cash review when %s changes with the same trip ID and total', async (change) => {
    const original = { ...TRIP, vehicle: { ...TRIP.vehicle, id: 'coach-one' } };
    server.trips = [original];
    open();
    await chooseTripAndSeats();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    const dialog = screen.getByRole('dialog');
    const reviewed = dialog.querySelector('p').textContent;
    expect(reviewed).toContain('GR-1234-20');
    if (change === 'departure') server.trips = [{ ...original, departureAt: '2030-01-15T10:00:00.000Z' }];
    if (change === 'vehicle') server.trips = [{ ...original, vehicle: { ...original.vehicle, id: 'coach-two' } }];
    if (change === 'sales closed') server.trips = [{ ...original, sellable: false }];
    if (change === 'seat position') {
      server.seats = seatRows();
      server.seats[0].row = 3;
    }
    if (change === 'individual fares') {
      server.seats = seatRows();
      server.seats[0].fareGhs = '35.00';
      server.seats[2].fareGhs = '25.00';
    }
    fireEvent.click(screen.getByText('Read the seats again').closest('button'));
    await screen.findByText('Do not take cash');
    expect(dialog.querySelector('p').textContent).toBe(reviewed);
    const confirm = screen.getByRole('button', { name: /I have GH₵ 60\.00: sell/ });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(sales()).toHaveLength(0);
  });

  it('refreshes departures and seats after a changed trip refusal without taking cash again', async () => {
    server.sale = () => ({ status: 409, body: { success: false, code: 'TRIP_CHANGED', message: 'The departure or vehicle changed. Check the trip again.' } });
    open();
    await chooseTripAndSeats();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
    await screen.findByText('The departure or vehicle changed. Check the trip again.');
    await waitFor(() => expect(asked.filter((r) => r.path.includes('/counter/trips?')).length).toBe(2));
    expect(asked.filter((r) => r.path.endsWith('/trip-1/seats'))).toHaveLength(2);
    expect(sales()).toHaveLength(1);
    expect(screen.queryByTestId('counter-ticket')).toBeNull();
    expect(screen.queryByText(/Not known whether/)).toBeNull();
  });

  it('requires reconciliation for a ticket issued for a different departure', async () => {
    const confirm = server.sale;
    server.sale = () => {
      const result = confirm();
      result.body.ticket = { ...TICKET, departureAt: '2030-01-15T11:00:00.000Z' };
      return result;
    };
    open();
    await chooseTripAndSeats();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
    await screen.findByText(/Not known whether the sale went through/);
    expect(screen.queryByTestId('counter-ticket')).toBeNull();
    expect(sales()).toHaveLength(1);
  });

  it('stays on screen marked as old, and sells nothing until it is read', async () => {
    open();
    await chooseTripAndSeats();
    server.seatsDown = true;
    again();
    const mark = await screen.findByTestId('out-of-date');
    expect(mark.textContent).toMatch(/Selling waits until the seats are read again/);
    expect(screen.getByRole('button', { name: /Seat 1A: chosen/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sell for/ })).toBeDisabled();

    // Someone else bought 1A meanwhile: it drops out as soon as the map is read.
    server.seatsDown = false;
    server.taken = ['1A'];
    fireEvent.click(within(mark).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByTestId('out-of-date')).toBeNull());
    expect(screen.getByText(/Seat 1A was just taken/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sell for GH₵ 30\.00 cash/ })).toBeEnabled();
    expect(sales()).toHaveLength(0);
  });

  it('requires a current departure even when the seat map still works', async () => {
    open();
    await chooseTripAndSeats();
    server.tripsDown = true;
    again();
    const warning = await screen.findByTestId('out-of-date');
    expect(warning).toHaveTextContent('Refresh departures before taking cash.');
    expect(screen.getByRole('button', { name: /Sell for/ })).toBeDisabled();
    expect(screen.queryByText('Read the seats again')).toBeNull();
    server.tripsDown = false;
    fireEvent.click(within(warning).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Sell for/ })).toBeEnabled());
    expect(sales()).toHaveLength(0);
  });

  it('stops a sale whose cash step was already open', async () => {
    open();
    await chooseTripAndSeats();
    fireEvent.click(screen.getByRole('button', { name: /Sell for/ }));
    server.seatsDown = true;
    fireEvent.click(screen.getByText('Read the seats again').closest('button'));
    await screen.findByTestId('out-of-date');
    expect(screen.getByRole('button', { name: /: sell/ })).toBeDisabled();
    expect(screen.queryByText('Take the cash first')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /: sell/ }));
    expect(await screen.findByText(/Read them again before taking the cash/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus());
    expect(sales()).toHaveLength(0);
  });
});
