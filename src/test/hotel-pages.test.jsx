// The hotel pages (front desk, check-in, housekeeping, rooms, stay terms)
// against the stand-in server in e2e/standin/hotel.js, which answers in the
// real routes' shapes and with their refusals (each named beside it there).
//
// What these pages used to do: read `data` where the server sends `overview`,
// `rack` and `board` (every count 0, every list empty); show a failed request as
// 0 or "No ..."; ask for feeds the person's rights do not allow; book a walk-in
// with a field the server does not read. Nothing here mocks the portal's own
// API client: each request goes all the way down to fetch.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home.js';
import { hotelStandIn } from '../../e2e/standin/hotel.js';
import { serve } from '../../e2e/standin/serve.js';
import {
  STAFF_TASK_TYPES, ghsRateError, nightRate, rackCell, readBoard, readOverview, readRack, roomRate, settableStatuses, stayPrice, taskTypeLabel, weekendJobsFor,
} from '@/lib/hotelModel';
import { CediRateProvider } from '@/lib/CediRate';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { default: HotelFrontDesk } = await import('@/pages/HotelFrontDesk');
const { default: CheckIn } = await import('@/pages/CheckIn');
const { default: HotelHousekeeping } = await import('@/pages/HotelHousekeeping');
const { default: HotelRooms } = await import('@/pages/HotelRooms');
const { default: StayTerms } = await import('@/pages/settings/StayTerms');

let sent;

/** The stand-in for one person: `as=staff&rights=a,b`, `as=admin`, `fail=feed`, `empty`. */
function startServer(search = '') {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const hotel = hotelStandIn(q, home.who);
  serve([...hotel.shadowed, ...hotel.tables, ...home.routes, ...hotel.routes], { failing: home.failing });
  const inner = window.fetch;
  sent = [];
  const spy = vi.fn(async (input, init = {}) => {
    sent.push({
      method: (init.method || 'GET').toUpperCase(),
      path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''),
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return inner(input, init);
  });
  vi.stubGlobal('fetch', spy);
  window.fetch = spy;
  return home;
}

const asked = (method, pattern) => sent.filter((r) => r.method === method && pattern.test(r.path));

function mount(ui, home) {
  const auth = {
    user: { id: home.user.id, role: home.user.role }, bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><CediRateProvider rate={10}>{ui}</CediRateProvider></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { invalidatePermissionCache(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// ── The reading rules, with no screen ────────────────────────────────────────
describe('what the pages read from the server', () => {
  it('refuses an answer in another shape instead of reading it as nothing', () => {
    expect(() => readOverview({ success: true, data: { arrivalList: [] } })).toThrow();
    expect(() => readRack({ success: true, data: [] })).toThrow();
    expect(() => readBoard({ success: true, tasks: [] })).toThrow();
    expect(readOverview({ success: true, overview: { arrivals: 2, arrivalList: [{ id: 'a' }] } }).arrivalList).toHaveLength(1);
  });

  it('reads a rack day strictly: a stay starting at midnight tomorrow is not on today', () => {
    const day = Date.parse('2026-12-01T00:00:00Z');
    const room = { status: 'AVAILABLE', reservation: { status: 'CONFIRMED', startDatetime: '2026-12-02T00:00:00.000Z', endDatetime: '2026-12-04T00:00:00.000Z' } };
    expect(rackCell(room, day, { today: true }).kind).toBe('free');
    expect(rackCell(room, day + 86_400_000, { today: false }).kind).toBe('reserved');
    expect(rackCell({ status: 'DIRTY', reservation: null }, day, { today: true }).kind).toBe('dirty');
    expect(rackCell({ status: 'DIRTY', reservation: null }, day, { today: false }).kind).toBe('free');
  });

  it('offers only the statuses the server lets a person set by hand', () => {
    expect(settableStatuses({ currentReservationId: null })).toEqual(['AVAILABLE', 'DIRTY', 'CLEANING', 'MAINTENANCE', 'RESERVED']);
    expect(settableStatuses({ currentReservationId: 'r1' })).not.toContain('AVAILABLE');
    expect(settableStatuses({ currentReservationId: 'r1' })).not.toContain('OCCUPIED');
  });
});

// ── Front desk ───────────────────────────────────────────────────────────────
describe('front desk', () => {
  it('shows the day as the server holds it: names, rooms, amounts in cedis, counts', async () => {
    mount(<HotelFrontDesk />, startServer());
    expect(await screen.findByText('kojo.appiah')).toBeTruthy();                 // an arrival
    expect(screen.getByText('ama.owusu')).toBeTruthy();                          // in the house
    expect(screen.getAllByText(/Room 202 · Deluxe/).length).toBeGreaterThan(0);
    // Kept in USDC by the server; shown in cedis at the rate (10), never dollars.
    expect(document.body.textContent).toMatch(/Stay ≈ GH₵ 1,300\.00 · deposit ≈ GH₵ 200\.00/);
    // A stay priced in cedis, with a deposit taken in cedis: exact, no "≈".
    expect(document.body.textContent).toMatch(/Stay GH₵ 9,600\.00 · deposit GH₵ 3,000\.00/);
    expect(document.body.textContent).not.toMatch(/\$\d|USDC/);
    const arrivals = screen.getAllByTestId('arrival-row');
    expect(arrivals).toHaveLength(4);
    // the figure comes from the server's count, not from a field the server never sent
    expect(within(screen.getByText('Arrivals', { selector: '.i-stat__label' }).closest('.i-stat')).getByText('4')).toBeTruthy();
    expect(asked('GET', /front-desk\?date=/)).toHaveLength(1);
  });

  it('says so when the day cannot be loaded, and draws no zero', async () => {
    mount(<HotelFrontDesk />, startServer('fail=frontdesk'));
    expect(await screen.findByText(/today's front desk could not be loaded just now/i)).toBeTruthy();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText('No arrivals')).toBeNull();
    expect(screen.queryByText('Nobody in the house')).toBeNull();
  });

  it('does not ask for the room rack of someone without the rooms right, and still shows the day', async () => {
    mount(<HotelFrontDesk />, startServer('as=staff&rights=hotel.front_desk.manage'));
    expect(await screen.findByText('kojo.appiah')).toBeTruthy();
    expect(asked('GET', /room-rack/)).toHaveLength(0);
  });

  it('checks an unpaid arrival in by hand, and sends a paid one to the QR', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    const paid = screen.getAllByTestId('arrival-row').find((row) => within(row).queryByText('adwoa.sarpong'));
    expect(within(paid).getByText('Check in by QR or ID').getAttribute('href')).toBe('/checkin');
    expect(within(paid).queryByRole('button', { name: /^Check in$/ })).toBeNull();
    const unpaid = screen.getAllByTestId('arrival-row').find((row) => within(row).queryByText('kojo.appiah'));
    fireEvent.click(within(unpaid).getByRole('button', { name: /^Check in$/ }));
    await waitFor(() => expect(asked('PATCH', /\/api\/reservations\/[^/]+\/checkin$/)).toHaveLength(1));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('kojo.appiah is checked in'));
  });

  it('books a walk-in with the guest id the server reads, found from the AZM-ID', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(screen.getByTestId('walk-in-open'));
    fireEvent.change(await screen.findByLabelText("Guest's AZM-ID"), { target: { value: 'AZM-000000301' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find guest' }));
    await screen.findByTestId('walk-in-guest');
    await waitFor(() => expect(screen.getByLabelText('Room').querySelectorAll('option').length).toBeGreaterThan(1));
    const room = [...screen.getByLabelText('Room').querySelectorAll('option')].find((o) => /Room 101/.test(o.textContent));
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: room.value } });
    fireEvent.change(screen.getByLabelText('Nights'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Deposit taken (GH₵)'), { target: { value: '200.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book and check in' }));
    await waitFor(() => expect(asked('POST', /front-desk\/walk-in$/)).toHaveLength(1));
    const body = asked('POST', /front-desk\/walk-in$/)[0].body;
    expect(body).toMatchObject({ customerId: 301, customerAzamanId: 'AZM-000000301', roomId: room.value, nights: 2, depositGhs: '200.5' });
    expect(body).not.toHaveProperty('depositUsdc');
    await waitFor(() => expect(toast.stop).not.toHaveBeenCalled());
  });

  it('in admin view the check-in and check-out buttons are off and the page says why', async () => {
    mount(<HotelFrontDesk />, startServer('as=admin'));
    await screen.findByText('kojo.appiah');
    expect(screen.getByTestId('admin-front-desk-note')).toBeTruthy();
    screen.getAllByRole('button', { name: /^Check (in|out)$/ }).forEach((b) => expect(b.disabled).toBe(true));
  });
});

// ── Room bill ────────────────────────────────────────────────────────────────

describe('room bill', () => {
  const room205 = () => screen.getAllByTestId('house-row').find((row) => within(row).queryByText('akosua.asante'));

  it('shows the bill of a stay in the house, line by line, in cedis', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    const dialog = await screen.findByTestId('room-bill-lines');
    expect(screen.getAllByTestId('room-bill-line')).toHaveLength(3);
    expect(within(dialog).getByText('Room 205 · 5 nights')).toBeTruthy();
    expect(within(dialog).getByText('2 × Jollof with chicken')).toBeTruthy();
    expect(within(dialog).getByText('Room service · akosua.asante')).toBeTruthy();
    expect(screen.getByTestId('room-bill-total').textContent).toMatch(/GH₵ 7,715\.00/);
    expect(document.body.textContent).not.toMatch(/USDC/);
    expect(asked('GET', /\/hotel\/stays\/[^/]+\/bill$/)).toHaveLength(1);
  });

  it('charges the room an exact cedi amount, then brings the bill', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    await screen.findByTestId('room-bill-lines');
    fireEvent.click(screen.getByRole('button', { name: 'Charge to the room' }));
    fireEvent.change(screen.getByLabelText('Charge for'), { target: { value: 'Laundry' } });
    fireEvent.change(screen.getByLabelText('Amount (GH₵)'), { target: { value: '30.5' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.click(within(screen.getByTestId('room-bill-charge-form')).getByRole('button', { name: 'Charge to the room' }));
    await waitFor(() => expect(asked('POST', /\/charges$/)).toHaveLength(1));
    expect(asked('POST', /\/charges$/)[0].body).toEqual({ name: 'Laundry', priceGhs: '30.50', quantity: 2 });
    await waitFor(() => expect(screen.getAllByTestId('room-bill-line')).toHaveLength(4));
    expect(screen.getByTestId('room-bill-total').textContent).toMatch(/GH₵ 7,776\.00/);

    fireEvent.click(screen.getByRole('button', { name: 'Bring the bill' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('The bill is brought: the guests can pay it in the app'));
    expect(screen.getByText(/Brought: waiting for the guests to pay/)).toBeTruthy();
    // Brought: no more charges, no cash at the desk
    expect(screen.queryByRole('button', { name: 'Charge to the room' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Paid in cash' })).toBeNull();
  });

  it('charges an open restaurant table to the room', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    await screen.findByTestId('room-bill-lines');
    fireEvent.click(screen.getByRole('button', { name: 'Charge a table' }));
    await waitFor(() => expect(screen.getByLabelText('Table').querySelectorAll('option').length).toBe(2));
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'tab-t3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Charge the table to the room' }));
    await waitFor(() => expect(asked('POST', /\/charge-table$/)).toHaveLength(1));
    expect(asked('POST', /\/charge-table$/)[0].body).toEqual({ tabId: 'tab-t3' });
    await waitFor(() => expect(screen.getByText('Lunch at the Pool Bar')).toBeTruthy());
  });

  it('takes cash at the desk, and refuses less than the bill before asking', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    await screen.findByTestId('room-bill-lines');
    fireEvent.click(screen.getByRole('button', { name: 'Paid in cash' }));
    fireEvent.change(screen.getByLabelText('Cash received (GH₵)'), { target: { value: '7000' } });
    expect(screen.getByText('That is less than the bill.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take the cash' }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Cash received (GH₵)'), { target: { value: '7720' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take the cash' }));
    await waitFor(() => expect(asked('POST', /\/settle-cash$/)).toHaveLength(1));
    expect(asked('POST', /\/settle-cash$/)[0].body).toMatchObject({ cashReceived: '7720' });
    expect(asked('POST', /\/settle-cash$/)[0].body.idempotencyKey).toBeTruthy();
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Paid in cash. Change: GH₵ 5.00.'));
    expect(screen.getByText('Paid in cash')).toBeTruthy();
  });

  it('a checkout held by an unpaid bill says so and opens the bill', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByRole('button', { name: /^Check out$/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Check out$/ }));
    await waitFor(() => expect(asked('PATCH', /\/checkout$/)).toHaveLength(1));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/room bill is not paid/)));
    expect(await screen.findByTestId('room-bill-lines')).toBeTruthy();
  });

  it('staff without the folio rights get no Room bill button; a cashier can charge but not settle', async () => {
    mount(<HotelFrontDesk />, startServer('as=staff&rights=hotel.front_desk.manage'));
    await screen.findByText('kojo.appiah');
    expect(screen.queryByTestId('room-bill-open')).toBeNull();
    cleanup();
    invalidatePermissionCache();
    mount(<HotelFrontDesk />, startServer('as=staff&rights=hotel.front_desk.manage,hotel.folio.view,hotel.folio.post'));
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    await screen.findByTestId('room-bill-lines');
    expect(screen.getByRole('button', { name: 'Charge to the room' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Bring the bill' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Paid in cash' })).toBeNull();
  });
});

// ── Check-in ─────────────────────────────────────────────────────────────────
describe('check-in', () => {
  it('shows the counts and the recent check-ins the server holds', async () => {
    mount(<CheckIn />, startServer());
    const counts = await screen.findByTestId('checkin-counts');
    await waitFor(() => expect(within(counts).queryAllByText('Could not be loaded just now.')).toHaveLength(0));
    expect(within(counts).getByText('Checked in today')).toBeTruthy();
    const recent = await screen.findByTestId('recent-checkins');
    expect(within(recent).getByText('RES-0D7E5A13')).toBeTruthy();
    expect(within(recent).getByText('≈ GH₵ 2,400.00')).toBeTruthy(); // kept in USDC, shown in cedis
    expect(within(recent).getByText('GH₵ 7,500.00')).toBeTruthy();   // priced in cedis: exact
    expect(screen.queryByText('No guests checked in yet')).toBeNull();
  });

  it('says so when the counts and the list fail, instead of 0 and "No check-ins"', async () => {
    mount(<CheckIn />, startServer('fail=checkins'));
    expect(await screen.findByText('Recent check-ins could not be loaded just now.')).toBeTruthy();
    expect(screen.getAllByText('Could not be loaded just now.')).toHaveLength(3);
    expect(screen.queryByText('No guests checked in yet')).toBeNull();
  });

  it('asks staff without a reservations or front-desk right for neither', async () => {
    mount(<CheckIn />, startServer('as=staff&rights=orders.view'));
    expect(await screen.findByText('Check a guest in')).toBeTruthy();
    await waitFor(() => expect(sent.some((r) => /employees\/me/.test(r.path))).toBe(true));
    expect(asked('GET', /checkin\/(stats|recent)/)).toHaveLength(0);
    expect(screen.queryByTestId('checkin-counts')).toBeNull();
  });

  it('asks staff who hold a front-desk right, whom the server now answers by right', async () => {
    mount(<CheckIn />, startServer('as=staff&rights=reservations.manage'));
    await screen.findByTestId('checkin-counts');
    await waitFor(() => expect(asked('GET', /checkin\/stats/)).toHaveLength(1));
    expect(asked('GET', /checkin\/recent/)).toHaveLength(1);
  });

  it('finds a guest by AZM-ID and checks an unpaid stay in', async () => {
    mount(<CheckIn />, startServer());
    fireEvent.click(await screen.findByText('AZM-ID'));
    fireEvent.change(screen.getByPlaceholderText('e.g. AZM-1234...'), { target: { value: 'azm-308' } });
    fireEvent.click(screen.getByText('Find the guest'));
    await screen.findByText('Guest found');
    expect(screen.getByText('kojo.appiah')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Check in/ }));
    await waitFor(() => expect(asked('POST', /checkin\/direct$/)).toHaveLength(1));
    expect(asked('POST', /checkin\/direct$/)[0].body).toMatchObject({ reservationId: expect.any(String) });
    expect(await screen.findByText('Check-in successful')).toBeTruthy();
  });
});

// ── Housekeeping ─────────────────────────────────────────────────────────────
describe('housekeeping', () => {
  it('shows the board the server holds: rooms, who has them, checklist progress', async () => {
    mount(<HotelHousekeeping />, startServer());
    expect((await screen.findAllByTestId('task-card')).length).toBe(13);
    const inProgress = screen.getByTestId('column-IN_PROGRESS');
    expect(within(inProgress).getByText('Room 204')).toBeTruthy();
    expect(within(inProgress).getAllByText('gifty.acquah').length).toBeGreaterThan(0);
    expect(within(inProgress).getByText('4/7')).toBeTruthy();
    expect(within(inProgress).getByText('Sent back')).toBeTruthy();         // the failed inspection that reopened Room 105
    expect(within(screen.getByTestId('column-FAILED')).getByText('Room 206')).toBeTruthy();
    expect(screen.queryByText('No housekeeping tasks')).toBeNull();
  });

  it('says so when the board cannot be loaded, not "all clear"', async () => {
    mount(<HotelHousekeeping />, startServer('fail=housekeeping'));
    expect(await screen.findByText('The housekeeping board could not be loaded just now.')).toBeTruthy();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText('No housekeeping tasks')).toBeNull();
    expect(screen.queryByTestId('task-card')).toBeNull();
  });

  it('ticks a checklist item with the fields the server reads', async () => {
    mount(<HotelHousekeeping />, startServer());
    const card = (await screen.findAllByTestId('task-card')).find((c) => within(c).queryByText('Room 204'));
    fireEvent.click(card);
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Check minibar and restock/ }));
    await waitFor(() => expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)).toHaveLength(1));
    expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)[0].body).toEqual({ itemIndex: 5, done: true });
  });

  it('the last tick completes the task and makes the room ready, not left "being cleaned"', async () => {
    mount(<HotelHousekeeping />, startServer());
    const card = (await screen.findAllByTestId('task-card')).find((c) => within(c).queryByText('Room 204'));
    fireEvent.click(card);
    const dialog = await screen.findByTestId('task-dialog');
    expect(within(dialog).getByText('Being cleaned')).toBeTruthy();
    for (const [n, name] of [[1, /Empty bins and replace liners/], [2, /Check minibar and restock/], [3, /Replace towels/]]) {
      await waitFor(() => expect(within(dialog).getByRole('button', { name }).disabled).toBe(false));
      fireEvent.click(within(dialog).getByRole('button', { name }));
      await waitFor(() => expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)).toHaveLength(n));
    }
    // The server's last tick completes the task without freeing the room; the page completes it.
    await waitFor(() => expect(asked('POST', /housekeeping\/[^/]+\/complete$/)).toHaveLength(1));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Checklist done: marked done, waiting for an inspector'));
    // The room's real state, read back from the server.
    await waitFor(() => expect(within(screen.getByTestId('task-dialog')).queryByText('Being cleaned')).toBeNull());
    expect(screen.queryByTestId('room-still-cleaning')).toBeNull();
  });

  it('when making the room ready fails after the last tick, says so and keeps "Mark done" offered', async () => {
    mount(<HotelHousekeeping />, startServer('fail=hk-complete'));
    const card = (await screen.findAllByTestId('task-card')).find((c) => within(c).queryByText('Room 204'));
    fireEvent.click(card);
    const dialog = await screen.findByTestId('task-dialog');
    for (const [n, name] of [[1, /Empty bins and replace liners/], [2, /Check minibar and restock/], [3, /Replace towels/]]) {
      await waitFor(() => expect(within(dialog).getByRole('button', { name }).disabled).toBe(false));
      fireEvent.click(within(dialog).getByRole('button', { name }));
      await waitFor(() => expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)).toHaveLength(n));
    }
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('The checklist is done, but the room was not made ready', expect.anything()));
    const still = await screen.findByTestId('room-still-cleaning');
    expect(within(still).getByRole('button', { name: 'Mark done' })).toBeTruthy();
    expect(within(screen.getByTestId('task-dialog')).getByText('Being cleaned')).toBeTruthy();
  });

  it('does not ask a housekeeper for the team list, and says what they cannot do', async () => {
    mount(<HotelHousekeeping />, startServer('as=staff&rights=hotel.housekeeping.manage,hotel.rooms.view'));
    const cards = await screen.findAllByTestId('task-card');
    expect(asked('GET', /\/api\/business-os\/employees$/)).toHaveLength(0);
    fireEvent.click(cards.find((c) => within(c).queryByText('Room 103')));
    expect(await screen.findByText('Choosing a housekeeper needs the employees right. Ask the owner.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pass inspection' })).toBeNull();
  });

  it('a task made by hand says the server cannot do it yet, not "created"', async () => {
    mount(<HotelHousekeeping />, startServer());
    await screen.findAllByTestId('task-card');
    fireEvent.click(screen.getByTestId('new-task'));
    const room = await screen.findByLabelText('Room');
    await waitFor(() => expect(room.querySelectorAll('option').length).toBeGreaterThan(1));
    fireEvent.change(room, { target: { value: room.querySelectorAll('option')[1].value } });
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(await screen.findByText(/not available yet/)).toBeTruthy();
    expect(toast.go).not.toHaveBeenCalledWith('Task created');
    expect(asked('POST', /housekeeping$/)[0].body.checklistItems[0]).toEqual({ task: expect.any(String), done: false });
  });
});

// ── Rooms ────────────────────────────────────────────────────────────────────
describe('rooms', () => {
  it('lists the rooms with their price in cedis, floor and status', async () => {
    mount(<HotelRooms />, startServer());
    const rows = await screen.findAllByTestId('room-row');
    expect(rows).toHaveLength(18);
    const room101 = rows.find((r) => within(r).queryByText('Room 101'));
    expect(within(room101).getByText('GH₵ 450.00')).toBeTruthy();   // the hotel's cedi rate, exact
    expect(within(room101).getByText('GH₵ 550.00')).toBeTruthy();   // the weekend cedi rate
    // A room priced before cedi rates: its USDC rate converted, and a nudge.
    const g01 = rows.find((r) => within(r).queryByText('Room G01'));
    expect(within(g01).getByText('≈ GH₵ 400.00')).toBeTruthy();
    expect(within(g01).getByText('Set a cedi rate under Manage')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\$\d|USDC/);
    expect(within(room101).getByText('Available')).toBeTruthy();
    expect(within(rows.find((r) => within(r).queryByText('Room G01'))).getByText('No floor')).toBeTruthy();
    expect(within(rows.find((r) => within(r).queryByText('Room 305'))).getByText('Family')).toBeTruthy();
  });

  it('says so when the rooms cannot be loaded, and draws no zero or "No rooms"', async () => {
    mount(<HotelRooms />, startServer('fail=hotel-rooms'));
    expect(await screen.findByText('The rooms could not be loaded just now.')).toBeTruthy();
    expect(screen.getAllByText('Could not be loaded just now.')).toHaveLength(5);
    expect(screen.queryByText('No rooms yet')).toBeNull();
    expect(screen.queryByText('No rooms match')).toBeNull();
  });

  it('saves a room without sending its status, and adds one with the price field the server reads', async () => {
    mount(<HotelRooms />, startServer());
    const rows = await screen.findAllByTestId('room-row');
    fireEvent.click(within(rows.find((r) => within(r).queryByText('Room 101'))).getByRole('button', { name: 'Manage' }));
    fireEvent.change(await screen.findByLabelText('Notes'), { target: { value: 'New curtains' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(asked('PATCH', /hotel\/rooms\/[^/]+$/)).toHaveLength(1));
    const body = asked('PATCH', /hotel\/rooms\/[^/]+$/)[0].body;
    expect(body).not.toHaveProperty('status');
    expect(body).toMatchObject({ roomNumber: '101', notes: 'New curtains', basePriceGhs: '450', weekendPriceGhs: '550' });
    expect(body).not.toHaveProperty('basePriceUsdc');
    expect(body).not.toHaveProperty('weekendPriceUsdc');
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Room 101 saved'));

    fireEvent.click(screen.getByTestId('add-room'));
    fireEvent.change(await screen.findByLabelText('Room number'), { target: { value: '401' } });
    fireEvent.change(screen.getAllByLabelText('Floor').at(-1), { target: { value: '4' } });
    const addRate = screen.getByLabelText('Price per night (GH₵)');
    fireEvent.change(addRate, { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Add room' }).disabled).toBe(true);  // unknown is never 0
    fireEvent.change(addRate, { target: { value: '800.123' } });
    expect(screen.getByRole('button', { name: 'Add room' }).disabled).toBe(true);  // pesewas at most
    fireEvent.change(addRate, { target: { value: '800' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add room' }));
    await waitFor(() => expect(asked('POST', /hotel\/rooms$/)).toHaveLength(1));
    expect(asked('POST', /hotel\/rooms$/)[0].body).toMatchObject({ roomNumber: '401', floor: 4, basePriceGhs: '800', roomType: 'STANDARD' });
    expect(asked('POST', /hotel\/rooms$/)[0].body).not.toHaveProperty('basePrice');
    expect(asked('POST', /hotel\/rooms$/)[0].body).not.toHaveProperty('basePriceUsdc');
  });

  it('a change of status goes to the status route, and OCCUPIED is not offered', async () => {
    mount(<HotelRooms />, startServer());
    const rows = await screen.findAllByTestId('room-row');
    fireEvent.click(within(rows.find((r) => within(r).queryByText('Room 101'))).getByRole('button', { name: 'Manage' }));
    expect(screen.queryByRole('button', { name: 'Occupied' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Dirty' }));
    await waitFor(() => expect(asked('PATCH', /rooms\/[^/]+\/status$/)).toHaveLength(1));
    expect(asked('PATCH', /rooms\/[^/]+\/status$/)[0].body).toEqual({ status: 'DIRTY' });
  });

  it('shows the rate calendar the server sends: its room types, its dates, its custom rates', async () => {
    mount(<HotelRooms />, startServer());
    await screen.findAllByTestId('room-row');
    fireEvent.click(screen.getByRole('tab', { name: 'Rate calendar' }));
    const table = await screen.findByTestId('rate-calendar');
    expect(within(table).getByText('Presidential')).toBeTruthy();
    expect(within(table).getByText('Family')).toBeTruthy();                   // a type the hotel has that the portal did not list
    const suite = within(table).getByText('Suite').closest('tr');
    expect(within(suite).getByText('GH₵ 1,500.00')).toBeTruthy();           // the Suite custom rate, in cedis
    // A custom night set before cedi rates (USDC only) has no cedi price: converted, marked.
    expect(within(suite).getByText('≈ GH₵ 995.00')).toBeTruthy();
    expect(within(table).getAllByText('Custom').length).toBeGreaterThanOrEqual(4);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(15);       // a type column and 14 nights
  });

  it('keeps the rate calendar from people without the rates right, and does not ask for it', async () => {
    mount(<HotelRooms />, startServer('as=staff&rights=hotel.rooms.view'));
    await screen.findAllByTestId('room-row');
    expect(screen.queryByRole('tab', { name: 'Rate calendar' })).toBeNull();
    expect(screen.queryByTestId('add-room')).toBeNull();
    expect(asked('GET', /rate-calendar/)).toHaveLength(0);
  });

  it('weekend nights take the cedi price the owner typed, only where there is no custom rate', () => {
    const calendar = {
      roomTypes: ['SUITE'],
      calendar: [
        { date: '2026-12-05', isWeekend: true, cells: { SUITE: { hasOverride: false } } },
        { date: '2026-12-06', isWeekend: true, cells: { SUITE: { hasOverride: true } } },
        { date: '2026-12-07', isWeekend: false, cells: { SUITE: { hasOverride: false } } },
      ],
    };
    expect(weekendJobsFor(calendar, 'SUITE', '1440.00')).toEqual([{ roomType: 'SUITE', date: '2026-12-05', priceGhs: '1440.00' }]);
    expect(weekendJobsFor(calendar, 'SUITE', '')).toEqual([]);   // nothing is invented without a price
  });

  it('reads rates as the server sends them: cedis exact, an older USDC rate converted, none as not set', () => {
    expect(roomRate({ basePriceGhs: '450.00', weekendPriceGhs: null, basePriceUsdc: 45 })).toEqual({ base: { ghs: '450.00' }, weekend: null, legacy: false });
    expect(roomRate({ basePriceGhs: null, basePriceUsdc: 40, weekendPriceUsdc: null })).toEqual({ base: { usdc: 40 }, weekend: null, legacy: true });
    expect(roomRate({ basePriceGhs: null, basePriceUsdc: 0 }).base).toBeNull();   // 0 is never set, not free
    expect(nightRate({ priceGhs: '600.00', price: null })).toEqual({ ghs: '600.00' });
    expect(nightRate({ priceGhs: null, price: 0 })).toBeNull();
    expect(stayPrice({ currency: 'GHS', amountGhs: '900', amountUsdc: 0 })).toEqual({ ghs: '900' });
    expect(stayPrice({ currency: null, amountGhs: null, amountUsdc: 0 })).toBeNull();
    expect(ghsRateError('450.5')).toBeNull();
    expect(ghsRateError('0')).toMatch(/more than zero/);
    expect(ghsRateError('4.555')).toMatch(/cedi amount/);
  });

  it('sets one night in cedis, and weekend nights at the price typed', async () => {
    mount(<HotelRooms />, startServer());
    await screen.findAllByTestId('room-row');
    fireEvent.click(screen.getByRole('tab', { name: 'Rate calendar' }));
    const table = await screen.findByTestId('rate-calendar');
    const suite = within(table).getByText('Suite').closest('tr');
    fireEvent.click(within(suite).getByText('GH₵ 1,500.00').closest('button'));
    const price = await screen.findByLabelText('Price per night (GH₵)');
    expect(price.value).toBe('1500.00');
    fireEvent.change(price, { target: { value: '1650' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save rate' }));
    await waitFor(() => expect(asked('POST', /rate-calendar$/)).toHaveLength(1));
    expect(asked('POST', /rate-calendar$/)[0].body).toMatchObject({ roomType: 'SUITE', priceGhs: '1650' });
    expect(asked('POST', /rate-calendar$/)[0].body).not.toHaveProperty('priceUsdc');

    fireEvent.click(await screen.findByRole('button', { name: 'Set weekend nights' }));
    const weekendPrice = await screen.findByLabelText('Price per night (GH₵)');
    expect(screen.getByRole('button', { name: 'Set the rates' }).disabled).toBe(true);  // no price, nothing to set
    fireEvent.change(weekendPrice, { target: { value: '520' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set the rates' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Set the rates' }));
    await waitFor(() => expect(asked('POST', /rate-calendar$/).length).toBeGreaterThan(1));
    asked('POST', /rate-calendar$/).slice(1).forEach((r) => expect(r.body).toMatchObject({ priceGhs: '520' }));
  });
});

// ── Stay terms ───────────────────────────────────────────────────────────────
describe('stay terms', () => {
  // The check-in by ID switch (the late checkout and early check-in card has its own).
  const idSwitches = () => screen.queryAllByRole('switch').filter((el) => !el.closest('[data-testid="stay-extras"]'));

  it('shows the saved terms and the limits Azaman set, and saves basis points', async () => {
    mount(<StayTerms />, startServer());
    expect(await screen.findByDisplayValue('15')).toBeTruthy();                // late share, 1500 bps
    expect(screen.getByText('At most 20%, set by Azaman.')).toBeTruthy();
    expect(screen.getByText('At most 15%, set by Azaman.')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('15'), { target: { value: '18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save terms' }));
    await waitFor(() => expect(asked('PUT', /policy\/penalties$/)).toHaveLength(1));
    expect(asked('PUT', /policy\/penalties$/)[0].body).toEqual({ lateCancelHours: 48, lateCancelBps: 1800, noShowBps: 1000 });
  });

  it('says so when the terms cannot be loaded: no zeros, nothing to save', async () => {
    mount(<StayTerms />, startServer('fail=stay-terms'));
    expect(await screen.findByText('The stay terms could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText(/At most 0%/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save terms' })).toBeNull();
  });

  it('does not show the check-in switch as on while its setting is unknown', async () => {
    mount(<StayTerms />, startServer('fail=stay-checkin'));
    expect(await screen.findByText('The check-in setting could not be loaded just now.')).toBeTruthy();
    expect(idSwitches()).toHaveLength(0);
  });

  it('lets staff without settings rights read the terms but not change them', async () => {
    mount(<StayTerms />, startServer('as=staff&rights=reservations.manage'));
    expect(await screen.findByDisplayValue('15')).toBeTruthy();
    expect(screen.getByText('Only the owner or a manager with settings rights can change these.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save terms' })).toBeNull();
    expect(idSwitches()).toHaveLength(1);
    expect(idSwitches()[0].disabled).toBe(true);
  });

  it('does not ask the server for them in admin view, where the server answers "not found"', async () => {
    mount(<StayTerms />, startServer('as=admin'));
    expect(await screen.findByText('These terms are not available in admin view.')).toBeTruthy();
    expect(asked('GET', /policy\//)).toHaveLength(0);
  });
});

// ── Late checkout and early check-in (the hotel's prices; guests take them in the app) ──

describe('late checkout and early check-in', () => {
  it('shows what the hotel offers, and saves exact cedi prices and times', async () => {
    mount(<StayTerms />, startServer());
    const card = await screen.findByTestId('stay-extras-late');
    expect(await within(card).findByDisplayValue('150.00')).toBeTruthy();
    expect(within(card).getByDisplayValue('14:00')).toBeTruthy();
    // early check-in is not offered yet: no price field
    expect(within(screen.getByTestId('stay-extras-early')).queryByLabelText('Price (GH₵)')).toBeNull();
    const [, earlySwitch] = within(screen.getByTestId('stay-extras')).getAllByRole('switch');
    fireEvent.click(earlySwitch);
    const early = screen.getByTestId('stay-extras-early');
    fireEvent.change(within(early).getByLabelText('Price (GH₵)'), { target: { value: '100.5' } });
    fireEvent.change(within(early).getByLabelText('From'), { target: { value: '10:30' } });
    fireEvent.click(within(screen.getByTestId('stay-extras')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(asked('PUT', /hotel\/stay-extras$/)).toHaveLength(1));
    expect(asked('PUT', /hotel\/stay-extras$/)[0].body).toEqual({
      lateCheckout: { priceGhs: '150.00', until: '14:00' },
      earlyCheckIn: { priceGhs: '100.50', from: '10:30' },
    });
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Saved. Guests see these in the app from now on.'));
  });

  it('refuses a price of 0 before asking the server', async () => {
    mount(<StayTerms />, startServer());
    const card = await screen.findByTestId('stay-extras-late');
    fireEvent.change(await within(card).findByDisplayValue('150.00'), { target: { value: '0' } });
    expect(screen.getByRole('alert').textContent).toMatch(/late checkout price/);
    expect(within(screen.getByTestId('stay-extras')).getByRole('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('front desk staff read them; only the rates right changes them', async () => {
    mount(<StayTerms />, startServer('as=staff&rights=hotel.front_desk.manage'));
    const card = await screen.findByTestId('stay-extras-late');
    expect(await within(card).findByDisplayValue('150.00')).toBeTruthy();
    expect(screen.getByText('Only someone with the rates right can change these.')).toBeTruthy();
    expect(within(screen.getByTestId('stay-extras')).queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('guest requests on the housekeeping board', () => {
  it('names what a guest asked for, and staff create only their own kinds', () => {
    expect(taskTypeLabel('GUEST_TOWELS')).toBe('Guest: fresh towels');
    expect(taskTypeLabel('MAINTENANCE')).toBe('Repair');
    expect(Object.keys(STAFF_TASK_TYPES)).toEqual(['CHECKOUT_CLEAN', 'DAILY_REFRESH', 'DEEP_CLEAN', 'INSPECTION']);
  });
});
