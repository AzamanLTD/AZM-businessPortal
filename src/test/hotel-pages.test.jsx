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
import { presenceStandIn } from '../../e2e/standin/presence.js';
import { DAY, STAFF_TASK_TYPES, cediAmount, columnOf, dayAndNightFit, freeForTheDay, rackCell, readBoard, readHotelSettings, readOverview, readRack, settableStatuses, stayLine, taskTypeLabel, typePrice, walkInClash, walkInEnd, weekendJobsFor } from '@/lib/hotelModel';
import { sentBackReason } from '@/lib/housekeepingState';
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
function startServer(search = '', intercept) {
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const hotel = hotelStandIn(q, home.who);
  // The front desk carries the Here now panel: Presence answers as the server does (switched off unless ?presence=on).
  serve([...hotel.shadowed, ...hotel.tables, ...home.routes, ...hotel.routes, ...presenceStandIn(q, home.who).routes], { failing: home.failing });
  const inner = window.fetch;
  sent = [];
  const spy = vi.fn(async (input, init = {}) => {
    const request = {
      method: (init.method || 'GET').toUpperCase(),
      path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''),
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(init.body) : undefined,
    };
    sent.push(request);
    const next = () => inner(input, init);
    return intercept?.(request, next) ?? next();
  });
  vi.stubGlobal('fetch', spy);
  window.fetch = spy;
  return home;
}

const asked = (method, pattern) => sent.filter((r) => r.method === method && pattern.test(r.path));

function mount(ui, home, onClient) {
  const auth = {
    user: { id: home.user.id, role: home.user.role }, bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.bizProfile?.userId === home.user.id,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  onClient?.(client);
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
  it('takes a typed cedi rate only as the server does: above zero, at most two decimals, sent as the text typed', () => {
    expect(cediAmount('450')).toBe('450');
    expect(cediAmount(' 450.50 ')).toBe('450.50');
    expect(cediAmount('0')).toBeNull();
    expect(cediAmount('0.00')).toBeNull();
    expect(cediAmount('450.505')).toBeNull();
    expect(cediAmount('-5')).toBeNull();
    expect(cediAmount('')).toBeNull();
    expect(cediAmount('abc')).toBeNull();
  });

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
  it('closes the walk-in and discards guest data when management becomes read-only', async () => {
    let client;
    mount(<HotelFrontDesk />, startServer('as=staff&rights=hotel.front_desk.manage,reservations.manage,hotel.rooms.view'), (c) => { client = c; });
    await screen.findByText('kojo.appiah');
    fireEvent.click(screen.getByTestId('walk-in-open'));
    await screen.findByLabelText("Guest's AZM-ID");
    client.setQueriesData({ queryKey: ['business-rights'] }, ['hotel.guests.view']);
    await waitFor(() => expect(screen.queryByTestId('walk-in-open')).toBeNull());
    expect(screen.queryByLabelText("Guest's AZM-ID")).toBeNull();
    await screen.findByText('kojo.appiah');
    expect(asked('GET', /hotel\/front-desk/).length).toBeGreaterThan(1);
  });

  it('shows the day as the server holds it: names, rooms, amounts in cedis, counts', async () => {
    mount(<HotelFrontDesk />, startServer());
    expect(await screen.findByText('kojo.appiah')).toBeTruthy();                 // an arrival
    expect(screen.getByText('ama.owusu')).toBeTruthy();                          // in the house
    expect(screen.getAllByText(/Room 202 · Deluxe/).length).toBeGreaterThan(0);
    // The server's own cedi figures (amountGhs, depositGhs), as sent: nothing converted, so no "≈".
    expect(document.body.textContent).toMatch(/Stay GH₵ 1,300\.00 · deposit GH₵ 200\.00/);
    expect(document.body.textContent).not.toMatch(/≈/);
    // An older stay the server holds only in dollars has no cedi figure: a dash, never 0 and never converted.
    expect(document.body.textContent).toMatch(/Stay —/);
    expect(document.body.textContent).not.toMatch(/Stay GH₵ 0\.00/);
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

  it('waits for an available room before offering check-in at either desk entry', async () => {
    const home = startServer();
    const base = window.fetch;
    vi.stubGlobal('fetch', async (input, init) => {
      const reply = await base(input, init);
      if (!String(input.url || input).includes('/hotel/front-desk')) return reply;
      const body = await reply.json();
      for (const arrival of body.overview.arrivalList) {
        if (arrival.room) arrival.room.status = 'CLEANING';
      }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    mount(<HotelFrontDesk />, home);
    await screen.findByText('kojo.appiah');
    for (const guest of ['kojo.appiah', 'adwoa.sarpong']) {
      const row = screen.getAllByTestId('arrival-row').find(node => within(node).queryByText(guest));
      expect(within(row).getByText(/Check-in opens/)).toBeTruthy();
      expect(within(row).queryByRole('button', { name: /^Check in$/ })).toBeNull();
      expect(within(row).queryByRole('link', { name: /Check in by QR/ })).toBeNull();
    }
  });

  it('checks an unpaid arrival in by hand, and sends a paid one to the QR', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    const paid = screen.getAllByTestId('arrival-row').find((row) => within(row).queryByText('adwoa.sarpong'));
    expect(within(paid).getByText('Check in by QR or ID').getAttribute('href')).toBe('/checkin');
    expect(within(paid).queryByRole('button', { name: /^Check in$/ })).toBeNull();
    const unpaid = screen.getAllByTestId('arrival-row').find((row) => within(row).queryByText('kojo.appiah'));
    expect(within(unpaid).getByText(/^Room now:/).textContent).toMatch(/Available|Occupied|Dirty|Cleaning|Reserved|Maintenance|Out of service/);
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
    // Room 305 has no stay this week. (Room 101 has a booking from the day
    // after tomorrow, which a two-night walk-in from now runs into: see below.)
    const room = [...screen.getByLabelText('Room').querySelectorAll('option')].find((o) => /Room 305/.test(o.textContent));
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: room.value } });
    fireEvent.change(screen.getByLabelText('Nights'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book and check in' }));
    await waitFor(() => expect(asked('POST', /front-desk\/walk-in$/)).toHaveLength(1));
    const body = asked('POST', /front-desk\/walk-in$/)[0].body;
    expect(body).toMatchObject({ customerId: 301, customerAzamanId: 'AZM-000000301', roomId: room.value, nights: 2 });
    await waitFor(() => expect(toast.stop).not.toHaveBeenCalled());
  });

  it('in admin view the check-in and check-out buttons are off and the page says why', async () => {
    mount(<HotelFrontDesk />, startServer('as=admin'));
    await screen.findByText('kojo.appiah');
    expect(screen.getByTestId('admin-front-desk-note')).toBeTruthy();
    screen.getAllByRole('button', { name: /^Check (in|out)$/ }).forEach((b) => expect(b.disabled).toBe(true));
  });
});

// ── Front desk: walk-ins, moves and what the server's answers lead to ────────

/** Answer one route with a refusal, leaving every other request to the stand-in. */
function refuse(method, pattern, status, body) {
  const base = window.fetch;
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const path = String(input.url || input);
    if ((init.method || 'GET').toUpperCase() === method && pattern.test(path)) {
      sent.push({ method, path: path.replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }
    return base(input, init);
  });
}

async function openWalkIn(azamanId = 'AZM-000000301') {
  fireEvent.click(screen.getByTestId('walk-in-open'));
  fireEvent.change(await screen.findByLabelText("Guest's AZM-ID"), { target: { value: azamanId } });
  fireEvent.click(screen.getByRole('button', { name: 'Find guest' }));
  await screen.findByTestId('walk-in-guest');
  await waitFor(() => expect(screen.getByLabelText('Room').querySelectorAll('option').length).toBeGreaterThan(1));
}
const roomOption = (number) => [...screen.getByLabelText('Room').querySelectorAll('option')].find((o) => new RegExp(`Room ${number}\\b`).test(o.textContent));
const todayText = () => new Date().toISOString().split('T')[0];

describe('walk-in nights against the rack', () => {
  // 15:00 on a day, and the rack days from that day.
  const now = Date.parse('2026-12-21T15:00:00Z');
  const midnight = (n) => new Date(Date.parse('2026-12-21T00:00:00Z') + n * DAY).toISOString();
  const rackWith = (stay) => [{ id: 'r1', reservation: stay }, { id: 'r2', reservation: null }];
  const week = (stayOnDay) => Array.from({ length: 7 }, (_, i) => rackWith(stayOnDay(i)));

  // The server keeps a walk-in by its dates (services/hotelWalkIn): two nights from the 21st leave on the 23rd.
  it('a walk-in is kept by its dates, so it can end the day the next guest arrives and not a night later', () => {
    const arriving = { startDatetime: midnight(2), endDatetime: midnight(4), status: 'CONFIRMED' };
    const days = week((i) => (i >= 2 && i < 4 ? arriving : null));
    expect(walkInEnd(2, now)).toBe(Date.parse(midnight(2)));
    expect(walkInClash(days, 'r1', 1, now)).toEqual({ state: 'clear' });
    expect(walkInClash(days, 'r1', 2, now)).toEqual({ state: 'clear' });
    expect(walkInClash(days, 'r1', 3, now)).toMatchObject({ state: 'clash', from: Date.parse(midnight(2)), status: 'CONFIRMED', maxNights: 2 });
    expect(walkInClash(days, 'r2', 3, now)).toEqual({ state: 'clear' });
  });

  it('a room let for the day keeps a night walk-in out until its hours are over, and no longer', () => {
    const forTheDay = { kind: 'DAY', startDatetime: '2026-12-21T09:00:00.000Z', endDatetime: '2026-12-21T17:00:00.000Z', status: 'CHECKED_IN' };
    const days = week((i) => (i === 0 ? forTheDay : null));
    expect(walkInClash(days, 'r1', 1, now)).toMatchObject({ state: 'clash', maxNights: 0, until: Date.parse('2026-12-21T17:00:00Z') });
    expect(walkInClash(days, 'r1', 1, Date.parse('2026-12-21T17:30:00Z'))).toEqual({ state: 'clear' });
  });

  it('a stay in the list beside the first one is met too', () => {
    const leaving = { startDatetime: midnight(-1), endDatetime: midnight(1), status: 'PENDING' };
    const arriving = { startDatetime: midnight(1), endDatetime: midnight(3), status: 'CONFIRMED' };
    const days = Array.from({ length: 7 }, (_, i) => [{ id: 'r1', reservation: i === 1 ? arriving : null, stays: i === 1 ? [leaving, arriving] : [] }]);
    expect(walkInClash(days, 'r1', 2, now)).toMatchObject({ state: 'clash', from: Date.parse(midnight(-1)) });
  });

  it('counts a booking awaiting confirmation, as the server does, and says when the room is not free now', () => {
    const pending = { startDatetime: midnight(0), endDatetime: midnight(1), status: 'PENDING' };
    const days = week((i) => (i === 0 ? pending : null));
    expect(walkInClash(days, 'r1', 1, now)).toMatchObject({ state: 'clash', status: 'PENDING', maxNights: 0 });
  });

  it('says what it could not check: a day not loaded, or nights past the week', () => {
    const days = week(() => null);
    days[1] = undefined;
    expect(walkInClash(days, 'r1', 2, now)).toEqual({ state: 'unknown' });
    expect(walkInClash(week(() => null), 'r1', 9, now)).toEqual({ state: 'beyond', checkedNights: 7 });
  });
});

describe('front desk handoffs', () => {
  it('a walk-in that runs into the next booking says so, offers the nights that fit, and sends nothing', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    await openWalkIn();
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: roomOption('101').value } });
    fireEvent.change(screen.getByLabelText('Nights'), { target: { value: '3' } });
    const clash = await screen.findByTestId('walk-in-clash');
    expect(clash.textContent).toMatch(/Room 101 has a confirmed booking from/);
    expect(screen.getByRole('button', { name: 'Book and check in' }).disabled).toBe(true);
    // The next guest arrives the day after tomorrow, the day a two-night walk-in leaves.
    fireEvent.click(within(clash).getByRole('button', { name: /^Book 2 nights$/ }));
    expect(screen.getByLabelText('Nights').value).toBe('2');
    await waitFor(() => expect(screen.queryByTestId('walk-in-clash')).toBeNull());
    expect(screen.getByRole('button', { name: 'Book and check in' }).disabled).toBe(false);
    expect(asked('POST', /front-desk\/walk-in$/)).toHaveLength(0);
  });

  it('a refused walk-in keeps the dialog open with the reason beside it, and reads the rooms again', async () => {
    const home = startServer();
    refuse('POST', /front-desk\/walk-in$/, 400, { success: false, message: 'Room is closed for part of those nights (Plumbing).' });
    mount(<HotelFrontDesk />, home);
    await screen.findByText('kojo.appiah');
    await openWalkIn();
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: roomOption('305').value } });
    const racksBefore = asked('GET', /room-rack/).length;
    fireEvent.click(screen.getByRole('button', { name: 'Book and check in' }));
    expect((await screen.findByTestId('walk-in-error')).textContent).toBe('Room is closed for part of those nights (Plumbing).');
    expect(toast.stop).toHaveBeenCalledWith('Room is closed for part of those nights (Plumbing).');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByTestId('walk-in-booked')).toBeNull();
    await waitFor(() => expect(asked('GET', /room-rack/).length).toBeGreaterThan(racksBefore));
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('a booked walk-in shows what the server confirmed, then hands over to the room bill', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    await openWalkIn();
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: roomOption('305').value } });
    fireEvent.click(screen.getByRole('button', { name: 'Book and check in' }));
    const booked = await screen.findByTestId('walk-in-booked');
    expect(booked.textContent).toMatch(/is checked in to room 305/);
    expect(booked.textContent).toMatch(/RES-[0-9A-F]+/);
    fireEvent.click(within(booked).getByTestId('walk-in-open-bill'));
    expect(asked('POST', /front-desk\/walk-in$/)).toHaveLength(1);
    await waitFor(() => expect(asked('GET', /\/hotel\/stays\/[^/]+\/bill$/).length).toBeGreaterThan(0));
    expect(await screen.findByText(/Room bill · room 305/)).toBeTruthy();
  });

  it('on another day, a walk-in still picks from the rooms free now', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    const tomorrow = new Date(Date.now() + DAY).toISOString().split('T')[0];
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: tomorrow } });
    await waitFor(() => expect(asked('GET', new RegExp(`room-rack\\?date=${tomorrow}`)).length).toBeGreaterThan(0));
    await openWalkIn();
    expect(asked('GET', new RegExp(`room-rack\\?date=${todayText()}`)).length).toBeGreaterThan(0);
    // free now, though the rack for tomorrow counts the stay arriving the day after as on it
    expect(roomOption('101')).toBeTruthy();
  });

  it('an arrival the server says is paid in the app is sent to the QR or ID check', async () => {
    const home = startServer();
    refuse('PATCH', /\/api\/reservations\/[^/]+\/checkin$/, 409, { success: false, code: 'QR_CHECKIN_REQUIRED', message: 'This stay is paid in Azaman.' });
    mount(<HotelFrontDesk />, home);
    await screen.findByText('kojo.appiah');
    const row = () => screen.getAllByTestId('arrival-row').find((node) => within(node).queryByText('kojo.appiah'));
    fireEvent.click(within(row()).getByRole('button', { name: /^Check in$/ }));
    await waitFor(() => expect(within(row()).getByText('Check in by QR or ID').getAttribute('href')).toBe('/checkin'));
    expect(within(row()).queryByRole('button', { name: /^Check in$/ })).toBeNull();
    expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/QR or an ID check/));
  });

  it('a check-in refused because the stay changed reads the day again', async () => {
    const home = startServer();
    refuse('PATCH', /\/api\/reservations\/[^/]+\/checkin$/, 409, { success: false, code: 'RESERVATION_NOT_CHECKIN_READY', message: 'Reservation is CANCELLED_CUSTOMER, cannot check in.' });
    mount(<HotelFrontDesk />, home);
    await screen.findByText('kojo.appiah');
    const before = asked('GET', /front-desk\?date=/).length;
    const row = screen.getAllByTestId('arrival-row').find((node) => within(node).queryByText('kojo.appiah'));
    fireEvent.click(within(row).getByRole('button', { name: /^Check in$/ }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Reservation is CANCELLED_CUSTOMER, cannot check in.'));
    await waitFor(() => expect(asked('GET', /front-desk\?date=/).length).toBeGreaterThan(before));
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('a refused room move keeps the dialog open with the reason, and a move that goes through names the new room', async () => {
    const home = startServer();
    mount(<HotelFrontDesk />, home);
    await screen.findByText('kojo.appiah');
    const house = () => screen.getAllByTestId('house-row').find((node) => within(node).queryByText(/^Room 102 ·/));
    fireEvent.click(within(house()).getByRole('button', { name: 'Move room' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText('New room').querySelectorAll('option').length).toBeGreaterThan(1));
    const target = [...within(dialog).getByLabelText('New room').querySelectorAll('option')].find((o) => /Room 305/.test(o.textContent));
    fireEvent.change(within(dialog).getByLabelText('New room'), { target: { value: target.value } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'AC fault' } });

    const base = window.fetch;
    let refuseOnce = true;
    vi.stubGlobal('fetch', async (input, init = {}) => {
      if (refuseOnce && /move-room$/.test(String(input.url || input))) {
        refuseOnce = false;
        sent.push({ method: 'POST', path: String(input.url || input), body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ success: false, message: 'New room is not available' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return base(input, init);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move guest' }));
    expect((await within(dialog).findByTestId('move-error')).textContent).toBe('New room is not available');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(asked('POST', /move-room$/)[0].body).toMatchObject({
      expectedRoomId: expect.any(String), expectedStatus: 'CHECKED_IN', newRoomId: target.value,
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Move guest' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/is moved to room 305$/)));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

// ── Room bill ────────────────────────────────────────────────────────────────

describe('room bill', () => {
  const room205 = () => screen.getAllByTestId('house-row').find((row) => within(row).queryByText('akosua.asante'));

  async function enterCharge(intercept, empty = false) {
    mount(<HotelFrontDesk />, startServer('', intercept));
    await screen.findByText('kojo.appiah');
    const room = empty ? screen.getAllByTestId('house-row').find((row) => within(row).queryByText(/^Room 302 ·/)) : room205();
    fireEvent.click(within(room).getByTestId('room-bill-open'));
    if (empty) {
      fireEvent.click(await screen.findByRole('button', { name: 'Open room bill' }));
      await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Room bill opened'));
      expect(asked('POST', /\/charges/)).toHaveLength(0);
    }
    fireEvent.click(await screen.findByRole('button', { name: 'Charge to the room' }));
    fireEvent.change(screen.getByLabelText('Charge for'), { target: { value: 'Laundry' } });
    fireEvent.change(screen.getByLabelText('Amount (GH₵)'), { target: { value: '30.5' } });
    fireEvent.click(within(screen.getByTestId('room-bill-charge-form')).getByRole('button', { name: 'Charge to the room' }));
  }

  it('opens the checked-in room separately and uses a null reviewed total for the first charge', async () => {
    await enterCharge(undefined, true);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Charged to the room'));
    const opening = asked('POST', /\/open$/)[0];
    expect(opening.body.roomId).toBeTruthy();
    expect(asked('POST', /\/charges\/reviewed$/)[0].body).toMatchObject({
      expectedRoomId: opening.body.roomId, expectedItemIds: [], expectedTotalGhs: null,
    });
  });

  it('replays only the original key and body when a server-confirmed post loses its reply', async () => {
    let lost = false;
    await enterCharge(async (req, next) => {
      const response = await next();
      if (req.path.endsWith('/charges/reviewed') && !lost) {
        lost = true;
        throw new Error('Disconnected');
      }
      return response;
    });
    const retry = await screen.findByRole('button', { name: 'Retry same charge' });
    expect(screen.getByLabelText('Charge for').disabled).toBe(true);
    expect(toast.go).not.toHaveBeenCalledWith('Charged to the room');
    await waitFor(() => expect(retry.disabled).toBe(false));
    fireEvent.click(retry);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Charged to the room'));
    const posts = asked('POST', /\/charges\/reviewed$/);
    expect(posts).toHaveLength(2);
    expect(posts[0].headers.get('Idempotency-Key')).toBe(posts[1].headers.get('Idempotency-Key'));
    expect(posts[0].body).toEqual(posts[1].body);
    expect(screen.getAllByTestId('room-bill-line')).toHaveLength(4);
  });

  it('rechecks a mismatched posted amount by reading without sending another charge', async () => {
    let reads = 0;
    await enterCharge(async (req, next) => {
      const response = await next();
      if (!req.path.endsWith('/bill') || ++reads !== 3) return response;
      const json = await response.json();
      json.data.items.at(-1).lineTotalGhs = '3.05';
      return Response.json(json);
    });
    const check = await screen.findByRole('button', { name: 'Check posted charge' });
    expect(toast.go).not.toHaveBeenCalledWith('Charged to the room');
    await waitFor(() => expect(check.disabled).toBe(false));
    fireEvent.click(check);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Charged to the room'));
    expect(asked('POST', /\/charges/)).toHaveLength(1);
  });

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
    await waitFor(() => expect(asked('POST', /\/charges\/reviewed$/)).toHaveLength(1));
    const posted = asked('POST', /\/charges\/reviewed$/)[0];
    expect(asked('POST', /\/charges$/)).toHaveLength(0);
    expect(posted.headers.get('Idempotency-Key')).toMatch(/^room-charge-[\w-]+$/);
    expect(posted.headers.get('x-azaman-business')).toBeTruthy();
    expect(posted.body).toEqual({ name: 'Laundry', priceGhs: '30.50', quantity: 2,
      expectedRoomId: expect.stringMatching(/000000000011$/), expectedTabId: 'tab-room-205',
      expectedItemIds: ['rb-1', 'rb-2', 'rb-3'], expectedTotalGhs: '7715.00' });
    await waitFor(() => expect(screen.getAllByTestId('room-bill-line')).toHaveLength(4));
    expect(screen.getByTestId('room-bill-total').textContent).toMatch(/GH₵ 7,776\.00/);
    expect(asked('GET', /\/bill$/)).toHaveLength(3);
    expect(toast.go).toHaveBeenCalledWith('Charged to the room');

    fireEvent.click(screen.getByRole('button', { name: 'Bring the bill' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Bill brought. Settlement is still pending.'));
    expect(asked('POST', /\/finalize$/)).toHaveLength(1);
    expect(asked('POST', /\/finalize$/)[0].body).toEqual({
      expectedRoomId: posted.body.expectedRoomId, expectedTabId: 'tab-room-205',
      expectedItemIds: expect.arrayContaining(['rb-1', 'rb-2', 'rb-3']), expectedTotalGhs: '7776.00',
    });
    expect(asked('POST', /\/finalize$/)[0].body.expectedItemIds).toHaveLength(4);
    expect(screen.getByText('Brought · settlement pending')).toBeTruthy();
    expect(screen.getByText(/The guest pays the hotel directly/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check room payment' }).getAttribute('href')).toBe('/payments/table/tab-room-205');
    expect(screen.getByTestId('room-bill-dialog').textContent).not.toMatch(/in the app|in the Azaman app/i);
    // Brought: no more charges, no cash at the desk
    expect(screen.queryByRole('button', { name: 'Charge to the room' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Paid in cash' })).toBeNull();
  });

  async function deskBill(change, query = '') {
    let reads = 0;
    mount(<HotelFrontDesk />, startServer(query, async (req, next) => {
      const response = await next();
      if (!req.path.endsWith('/bill') && !req.path.endsWith('/finalize')) return response;
      const answer = await response.json();
      if (req.path.endsWith('/bill')) reads += 1;
      change(answer.data, reads, req.method);
      return Response.json(answer);
    }));
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    await screen.findByTestId('room-bill-lines');
  }

  it('keeps a disabled folio readable without offering charges, cash or a final bill', async () => {
    await deskBill(() => {}, 'folio-off');
    expect(screen.getByText(/Room bills are switched off/)).toBeTruthy();
    expect(screen.queryByTestId('room-bill-actions')).toBeNull();
    expect(screen.queryByText(/record cash|bring the bill/i)).toBeNull();
  });

  it('keeps cash available for a walk-in without stranding the guest on a final bill', async () => {
    await deskBill((bill) => { bill.host = null; });
    expect(screen.queryByRole('button', { name: 'Bring the bill' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Paid in cash' }).disabled).toBe(false);
    expect(screen.getByText(/no linked account/)).toBeTruthy();
  });

  it.each(['host', 'disabled', 'tab', 'line', 'merchant'])('checks changed %s before bringing a bill', async (change) => {
    await deskBill((bill, reads) => {
      if (reads < 2) return;
      if (change === 'host') bill.host.id += 1;
      if (change === 'disabled') bill.enabled = false;
      if (change === 'tab') bill.tabId = 'other';
      if (change === 'line') bill.items[0].id = 'other';
      if (change === 'merchant') bill.businessProfileId = 'other';
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bring the bill' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/stay or bill changed/i)));
    expect(asked('POST', /\/finalize$/)).toHaveLength(0);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it.each(['write', 'read'])('does not announce a final bill after an inconsistent %s', async (step) => {
    await deskBill((bill, reads, method) => {
      if (step === 'write' && method === 'POST') bill.tabId = 'another';
      if (step === 'read' && reads >= 3) bill.businessProfileId = 'another';
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bring the bill' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/could not be confirmed/)));
    expect(asked('POST', /\/finalize$/)).toHaveLength(1);
    expect(toast.go).not.toHaveBeenCalled();
    if (step === 'read') expect(screen.queryByRole('link', { name: 'Check room payment' })).toBeNull();
  });

  it('a direct payment is settled without calling it cash or an app payment', async () => {
    await deskBill((bill) => Object.assign(bill, { settled: true, status: 'PAID', paymentMethod: 'MOMO' }));
    expect(screen.getByText('Settled')).toBeTruthy();
    expect(screen.getByTestId('room-bill-dialog').textContent).not.toMatch(/cash|in the app|in the Azaman app/i);
  });

  it('does not promote an inconsistent paid status to settlement', async () => {
    await deskBill((bill) => Object.assign(bill, { settled: false, status: 'PAID', paymentMethod: 'CASH' }));
    expect(screen.getByText('Check payment')).toBeTruthy();
    expect(screen.getByTestId('room-bill-total').textContent).toMatch(/^Total/);
    expect(screen.getByTestId('room-bill-dialog').textContent).not.toMatch(/Paid in cash/);
  });

  it('does not link a view-only clerk to payment decisions on a final bill', async () => {
    await deskBill((bill) => { bill.status = 'FINALIZED'; }, 'as=staff&rights=hotel.front_desk.manage,hotel.folio.view');
    expect(screen.getByText('Brought · settlement pending')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Check room payment' })).toBeNull();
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

  it.each(['tab', 'merchant', 'ledger'])('does not announce cash with an inconsistent %s', async (field) => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    fireEvent.click(within(room205()).getByTestId('room-bill-open'));
    await screen.findByTestId('room-bill-lines');
    const base = window.fetch;
    vi.stubGlobal('fetch', async (input, init = {}) => {
      if (!/settle-cash$/.test(String(input.url || input))) return base(input, init);
      const answer = await (await base(input, init)).json();
      if (field === 'tab') answer.data.tabId = 'other';
      if (field === 'merchant') answer.data.businessProfileId = 'other';
      if (field === 'ledger') answer.data.cashRecord.match = 'REVERSED';
      return new Response(JSON.stringify(answer), { headers: { 'Content-Type': 'application/json' } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Paid in cash' }));
    fireEvent.change(screen.getByLabelText('Cash received (GH₵)'), { target: { value: '7720' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take the cash' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/could not be confirmed/)));
    expect(toast.go).not.toHaveBeenCalledWith(expect.stringMatching(/Paid in cash/));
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
    expect(asked('POST', /\/settle-cash$/)[0].body).toMatchObject({
      cashReceived: '7720', expectedRoomId: expect.any(String), expectedTabId: 'tab-room-205',
      expectedItemIds: expect.any(Array), expectedTotalGhs: '7715.00',
    });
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
    expect(within(recent).getByText('GH₵ 2,400.00')).toBeTruthy(); // the server's own cedi figure (amountGhs), not converted
    expect(screen.queryByText('Nobody is checked in now')).toBeNull();
  });

  it('says so when the counts and the list fail, instead of 0 and "No check-ins"', async () => {
    mount(<CheckIn />, startServer('fail=checkins'));
    expect(await screen.findByText('The guests who are here could not be loaded just now.')).toBeTruthy();
    expect(screen.getAllByText('Could not be loaded just now.')).toHaveLength(3);
    expect(screen.queryByText('Nobody is checked in now')).toBeNull();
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
  it('only loads room handovers after the housekeeping board is authorized', async () => {
    mount(<HotelHousekeeping />, startServer('as=staff&emp=4&rights=hotel.housekeeping.manage'));
    expect(await screen.findByText('No handovers waiting.')).toBeTruthy();
    expect(asked('GET', /\/duty-handovers\?kind=ROOM$/)).toHaveLength(1);
  });

  it('does not load assignments for a view-only front desk worker', async () => {
    mount(<HotelHousekeeping />, startServer('as=staff&rights=hotel.rooms.view'));
    await screen.findByText('You do not have access to housekeeping.');
    expect(asked('GET', /\/duty-handovers/)).toHaveLength(0);
  });

  it('closes an open clean and its assignment controls when access is revoked', async () => {
    let client;
    mount(<HotelHousekeeping />, startServer('as=staff&emp=4&rights=hotel.housekeeping.manage,employees.view'), (c) => { client = c; });
    fireEvent.click(await cardOf('Room 105'));
    await screen.findByTestId('task-dialog');
    client.setQueriesData({ queryKey: ['business-rights'] }, []);
    await screen.findByText('You do not have access to housekeeping.');
    expect(screen.queryByTestId('task-dialog')).toBeNull();
    expect(screen.queryByText('Room 105')).toBeNull();
    expect(screen.queryByTestId('new-task')).toBeNull();
  });

  it('does not announce a delayed claim after housekeeping access is revoked', async () => {
    let client, release;
    const home = startServer('as=staff&emp=4&rights=hotel.housekeeping.manage', async ({ path }, next) => {
      const response = await next();
      if (path.endsWith('/take')) await new Promise(resolve => { release = resolve; });
      return response;
    });
    mount(<HotelHousekeeping />, home, c => { client = c; });
    fireEvent.click(await cardOf('Room 106'));
    const dialog = await screen.findByTestId('task-dialog');
    const take = await within(dialog).findByRole('button', { name: 'Take it and start' });
    fireEvent.click(take);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    expect(take).toBeDisabled();
    client.setQueriesData({ queryKey: ['business-rights'] }, []);
    await screen.findByText('You do not have access to housekeeping.');
    release();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(toast.go).not.toHaveBeenCalled();
    expect(screen.queryByTestId('task-dialog')).toBeNull();
  });

  it('shows the board the server holds: rooms, who has them, checklist progress', async () => {
    mount(<HotelHousekeeping />, startServer());
    expect((await screen.findAllByTestId('task-card')).length).toBe(13);
    const inProgress = screen.getByTestId('column-IN_PROGRESS');
    expect(within(inProgress).getByText('Room 204')).toBeTruthy();
    expect(within(inProgress).getAllByText('gifty.acquah').length).toBeGreaterThan(0);
    expect(within(inProgress).getByText('4/7')).toBeTruthy();
    expect(within(screen.getByTestId('column-FAILED')).getByText('Room 206')).toBeTruthy();
    expect(screen.queryByText('No housekeeping tasks')).toBeNull();
  });

  // Rooms 204 and 202 are gifty.acquah's, 105 is samuel.kyei's (emp 3 and 4 in the stand-in).
  const GIFTY = 'as=staff&emp=3&rights=hotel.housekeeping.manage,hotel.rooms.view';
  const LEGACY = GIFTY + '&legacyChecklist=1';
  const reviewChecks = dialog => {
    const unchecked = dialog.querySelectorAll('button[aria-pressed="false"]');
    expect(unchecked.length).toBeGreaterThan(0);
    const finish = within(dialog).getByRole('button', { name: 'Mark done' });
    expect(finish).toBeDisabled();
    for (const item of unchecked) {
      expect(finish).toBeDisabled();
      fireEvent.click(item);
    }
    expect(finish).toBeEnabled();
    return finish;
  };
  const cardOf = async (room) => (await screen.findAllByTestId('task-card')).find((c) => within(c).queryByText(room));
  const statOf = (label) => screen.getAllByText(label).map((e) => e.closest('.i-stat')).find(Boolean);

  it('puts a clean the server reopened after a failed inspection first, in "Sent back", with the reason', async () => {
    mount(<HotelHousekeeping />, startServer());
    const card = await cardOf('Room 105');                                 // IN_PROGRESS, inspectionPassed false
    const column = screen.getByTestId('column-FAILED');
    expect(column.contains(card)).toBe(true);
    expect(screen.getAllByTestId(/^column-/)[0]).toBe(column);
    expect(within(column).getAllByTestId('task-card')).toHaveLength(2);
    expect(within(card).getByText('Sent back')).toBeTruthy();
    expect(within(card).getByText('Mould behind the bathroom mirror. Redo.')).toBeTruthy();
    // Shown and counted once: not in progress as well.
    expect(within(screen.getByTestId('column-IN_PROGRESS')).queryByText('Room 105')).toBeNull();
    expect(within(statOf('Sent back')).getByText('2')).toBeTruthy();
    expect(within(statOf('In progress')).getByText('2')).toBeTruthy();
  });

  it('a sent-back clean keeps its actions; done again, it waits for an inspector', async () => {
    mount(<HotelHousekeeping />, startServer('as=staff&emp=4&rights=hotel.housekeeping.manage,employees.view'));
    fireEvent.click(await cardOf('Room 105'));
    const dialog = await screen.findByTestId('task-dialog');
    expect(within(dialog).getByText('Sent back after an inspection: Mould behind the bathroom mirror. Redo.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Reassign' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Descale shower and taps/ }).disabled).toBe(false);
    fireEvent.click(reviewChecks(dialog));
    await waitFor(() => expect(within(screen.getByTestId('column-COMPLETED')).queryByText('Room 105')).toBeTruthy());
    expect(within(screen.getByTestId('column-FAILED')).queryByText('Room 105')).toBeNull();
  });

  it('requires fresh checks on a failed clean before self-inspecting the new completion', async () => {
    mount(<HotelHousekeeping />, startServer('as=staff&emp=4&rights=hotel.housekeeping.manage,hotel.housekeeping.inspect'));
    fireEvent.click(await cardOf('Room 303'));
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.change(within(dialog).getByLabelText('Inspection note (needed to fail)'), { target: { value: 'Bins not emptied' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fail inspection' }));
    await within(dialog).findByText(/Sent back after an inspection: Bins not emptied/);
    expect(dialog.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Note for the inspector (optional)'), { target: { value: 'Bins emptied' } });
    fireEvent.click(within(dialog).getByRole('switch'));
    const finish = reviewChecks(dialog);
    expect(asked('POST', /inspect$/)).toHaveLength(1);
    fireEvent.click(finish);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Done and inspected'));
    const inspected = asked('POST', /inspect$/);
    expect(inspected).toHaveLength(2);
    expect(inspected[1].body.passed).toBe(true);
    expect(inspected[1].body.expectedCompletedAt).not.toBe(inspected[0].body.expectedCompletedAt);
    const { board } = await (await window.fetch('/api/business-os/hotel/housekeeping')).json();
    const saved = board.inspected.find(t => t.room.roomNumber === '303');
    expect(saved.description).toContain('Bins emptied');
    expect(saved.completedAt).toBe(inspected[1].body.expectedCompletedAt);
    expect(saved.checklistItems.every(i => i.done)).toBe(true);
  });

  it('failing an inspection moves the clean to "Sent back" with the reason just written', async () => {
    mount(<HotelHousekeeping />, startServer());
    fireEvent.click(await cardOf('Room 303'));
    const dialog = await screen.findByTestId('task-dialog');
    expect(within(dialog).getByRole('button', { name: 'Fail inspection' }).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Inspection note (needed to fail)'), { target: { value: 'Bins not emptied' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fail inspection' }));
    expect(await within(screen.getByTestId('column-FAILED')).findByText('Bins not emptied')).toBeTruthy();
    expect(asked('POST', /\/inspect$/)[0].body).toEqual({
      passed: false, notes: 'Bins not emptied', expectedCompletedAt: expect.stringMatching(/^\d{4}-/),
    });
  });

  it('someone without the inspect right sees the reason but gets no inspecting', async () => {
    mount(<HotelHousekeeping />, startServer('as=staff&emp=4&rights=hotel.housekeeping.manage,hotel.rooms.view'));
    fireEvent.click(await cardOf('Room 105'));
    const dialog = await screen.findByTestId('task-dialog');
    expect(within(dialog).getByText(/Mould behind the bathroom mirror/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Mark done' })).toBeTruthy();
    expect(within(dialog).queryByText('Complete and inspect it myself')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Reassign' })).toBeNull();
  });

  it('losing inspection rights during a save keeps the board but drops the inspector controls', async () => {
    const home = startServer('as=staff&emp=2&rights=hotel.housekeeping.manage,hotel.housekeeping.inspect', ({ path }) => {
      if (!path.endsWith('/inspect')) return;
      home.rights.splice(home.rights.indexOf('hotel.housekeeping.inspect'), 1);
      return new Response(JSON.stringify({
        success: false, code: 'WORK_ACCESS_CHANGED', message: 'Your workplace access has changed. Reopen your workplace.',
      }), { status: 403 });
    });
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 303'));
    const dialog = await screen.findByTestId('task-dialog');
    // This worker has no team list. The board also reads their own employee
    // record for task assignment, separately from the shared rights request.
    const readsBeforeSave = asked('GET', /employees\/me$/).length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pass inspection' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Your workplace access has changed. Reopen your workplace.'));
    await waitFor(() => expect(screen.queryByTestId('task-dialog')).toBeNull());
    fireEvent.click(await cardOf('Room 303'));
    const reopened = await screen.findByTestId('task-dialog');
    expect(within(reopened).getByText(/waiting for an inspector.*inspect right/)).toBeTruthy();
    expect(within(reopened).queryByRole('button', { name: /Pass inspection|Fail inspection/ })).toBeNull();
    expect(asked('GET', /employees\/me$/)).toHaveLength(readsBeforeSave + 1);
    expect(asked('POST', /\/inspect$/)).toHaveLength(1);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('does not inspect a later clean of the same room with a stale completion time', async () => {
    startServer();
    const path = '/api/business-os/hotel/housekeeping';
    const pending = async () => (await (await window.fetch(path)).json()).board.completed;
    const before = await pending();
    const task = before.find((t) => t.room.roomNumber === '303');
    const refusal = await window.fetch(`${path}/${task.id}/inspect`, {
      method: 'POST', body: JSON.stringify({ passed: true, expectedCompletedAt: new Date(Date.parse(task.completedAt) - 1).toISOString() }),
    });
    expect(refusal.status).toBe(409);
    expect(await refusal.json()).toMatchObject({ success: false, code: 'NOT_READY_TO_INSPECT' });
    expect(await pending()).toEqual(before);
  });

  it.each([
    ['workplace', { businessProfileId: 'other-hotel' }],
    ['task', { id: 'other-task' }],
    ['room', { roomId: 'other-room' }],
    ['clean', { completedAt: '2020-10-10T00:00:00.000Z' }],
    ['decision', { inspectionPassed: false }],
    ['status', { status: 'IN_PROGRESS' }],
  ])('does not announce a pass when the reply has the wrong %s', async (_name, patch) => {
    const home = startServer('', async ({ path }, next) => {
      const response = await next();
      if (!path.endsWith('/inspect')) return response;
      const answer = await response.json();
      return new Response(JSON.stringify({ ...answer, task: { ...answer.task, ...patch } }));
    });
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 303'));
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pass inspection' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Could not confirm the inspection. Check the housekeeping board.'));
    expect(toast.go).not.toHaveBeenCalled();
    // The server did save the task. Reconcile with the board, never replay the decision.
    expect(await within(screen.getByTestId('column-INSPECTED')).findByText('Room 303')).toBeTruthy();
    expect(asked('POST', /\/inspect$/)).toHaveLength(1);
  });

  it.each(['complete', 'inspect', 'neither'])('self-inspection checks both replies when %s is unconfirmed', async (step) => {
    const home = startServer('', ({ path }) => {
      if (path.endsWith(`/${step}`)) return new Response(JSON.stringify({ success: false }));
    });
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 106'));
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'I will do it' }));
    fireEvent.click(await within(dialog).findByRole('switch'));
    toast.go.mockClear();
    fireEvent.click(reviewChecks(dialog));
    if (step === 'neither') {
      await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Done and inspected'));
      expect(toast.stop).not.toHaveBeenCalled();
    } else {
      if (step === 'complete') {
        await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Could not confirm completion. Check the housekeeping board.'));
      } else {
        await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Marked done, but the inspection could not be confirmed', expect.anything()));
      }
      expect(toast.go).not.toHaveBeenCalled();
    }
    expect(asked('POST', /\/inspect$/)).toHaveLength(step === 'complete' ? 0 : 1);
  });

  it('only a reopened or failed task is sent back, and a blank reason is no reason', () => {
    const task = (status, inspectionPassed, inspectionNote = null) => ({ status, inspectionPassed, inspectionNote });
    expect(columnOf(task('IN_PROGRESS', false))).toBe('FAILED');
    expect(columnOf(task('FAILED', false))).toBe('FAILED');
    expect(columnOf(task('IN_PROGRESS', null))).toBe('IN_PROGRESS');
    expect(columnOf(task('COMPLETED', false))).toBe('COMPLETED');          // cleaned again, not yet inspected again
    expect(columnOf(task('INSPECTED', true))).toBe('INSPECTED');
    expect(sentBackReason(task('IN_PROGRESS', false, ' Hair in the shower '))).toBe('Hair in the shower');
    expect(sentBackReason(task('IN_PROGRESS', false, '  '))).toBeNull();
    expect(sentBackReason(task('INSPECTED', true, 'All good.'))).toBeNull();
  });

  it('says so when the board cannot be loaded, not "all clear"', async () => {
    mount(<HotelHousekeeping />, startServer('fail=housekeeping'));
    expect(await screen.findByText('The housekeeping board could not be loaded just now.')).toBeTruthy();
    expect(screen.getAllByText('Could not be loaded just now.').length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText('No housekeeping tasks')).toBeNull();
    expect(screen.queryByTestId('task-card')).toBeNull();
  });

  it('holds every tick locally, including the last, until explicit completion with the inspector note', async () => {
    const home = startServer(GIFTY);
    const { board } = await (await window.fetch('/api/business-os/hotel/housekeeping')).json();
    const task = board.inProgress.find(t => t.room.roomNumber === '204');
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 204'));
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.change(within(dialog).getByLabelText('Note for the inspector (optional)'), { target: { value: '  Mirror replaced  ' } });
    const finish = reviewChecks(dialog);
    expect(asked('PATCH', /checklist$/)).toHaveLength(0);
    expect(asked('POST', /complete$/)).toHaveLength(0);
    expect(within(dialog).getByText('To be cleaned')).toBeTruthy();
    fireEvent.click(finish);
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Marked done, waiting for an inspector'));
    expect(asked('POST', /complete$/).map(x => x.body)).toEqual([{
      notes: 'Mirror replaced',
      checklistReview: { version: task.updatedAt, roomId: task.roomId, items: task.checklistItems.map(i => ({ task: i.task.trim(), done: true })) },
    }]);
    const latest = (await (await window.fetch('/api/business-os/hotel/housekeeping')).json()).board.completed.find(t => t.id === task.id);
    expect(latest.description).toContain('Mirror replaced');
    expect(latest.checklistItems.every(item => item.done === true)).toBe(true);
  });

  it('invalidates a draft when a refreshed checklist changes and retains no local completion', async () => {
    let client;
    mount(<HotelHousekeeping />, startServer(GIFTY), c => { client = c; });
    fireEvent.click(await cardOf('Room 204'));
    const dialog = await screen.findByTestId('task-dialog');
    const finish = reviewChecks(dialog);
    const { board } = await (await window.fetch('/api/business-os/hotel/housekeeping')).json();
    const task = board.inProgress.find(t => t.room.roomNumber === '204');
    await window.fetch('/api/business-os/hotel/housekeeping/' + task.id + '/checklist', {
      method: 'PATCH', body: JSON.stringify({ itemIndex: 0, done: false }),
    });
    await client.invalidateQueries({ queryKey: ['hotelBoard'] });
    await waitFor(() => expect(finish).toBeDisabled());
    expect(toast.stop).toHaveBeenCalledWith('The task changed. Review the current checklist again.');
    expect(asked('POST', /complete$/)).toHaveLength(0);
  });

  it('can still finish a task created without a checklist', async () => {
    const dialog = await openTask('Room 305');
    fireEvent.click(within(dialog).getByRole('button', { name: 'I will do it' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Marked done, waiting for an inspector'));
    expect(asked('POST', /complete$/)[0].body).toBeUndefined();
  });

  it.each([
    { updatedAt: 'bad' }, { checklistVersion: null }, { checklistVersion: '2025-01-01T00:00:00.000Z' },
    { checklistItems: [{ task: 'Bath', done: 'true' }] }, { checklistItems: undefined }, { checklistItems: [] },
  ])(
    'does not treat an unreadable checklist as empty %j', async patch => {
      const home = startServer(GIFTY, async ({ path }, next) => {
        const result = await next();
        if (!path.endsWith('/housekeeping')) return result;
        const body = await result.json();
        Object.assign(body.board.inProgress.find(t => t.room.roomNumber === '204'), patch);
        return Response.json(body);
      });
      mount(<HotelHousekeeping />, home);
      fireEvent.click(await cardOf('Room 204'));
      const dialog = await screen.findByTestId('task-dialog');
      expect(within(dialog).getByText(/checklist could not be verified/)).toBeTruthy();
      expect(within(dialog).getByRole('button', { name: 'Mark done' })).toBeDisabled();
      expect(asked('POST', /complete$/)).toHaveLength(0);
    }
  );

  it('does not self-inspect when a completion receipt omits the reviewed items', async () => {
    const home = startServer('', async ({ path }, next) => {
      const result = await next();
      if (!path.endsWith('/complete')) return result;
      const body = await result.json();
      delete body.task.checklistItems;
      return Response.json(body);
    });
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 106'));
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'I will do it' }));
    fireEvent.click(await within(dialog).findByRole('switch'));
    toast.go.mockClear();
    fireEvent.click(reviewChecks(dialog));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Could not confirm completion. Check the housekeeping board.'));
    expect(asked('POST', /inspect$/)).toHaveLength(0);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('ticks a checklist item with the fields the server reads', async () => {
    const legacy = startServer(LEGACY);
    const { board } = await (await window.fetch('/api/business-os/hotel/housekeeping')).json();
    const task = board.inProgress.find(t => t.room.roomNumber === '204');
    expect(task.updatedAt).toMatch(/^\d{4}-/);
    expect(task.checklistVersion).toBeUndefined();
    mount(<HotelHousekeeping />, legacy);
    const card = (await screen.findAllByTestId('task-card')).find((c) => within(c).queryByText('Room 204'));
    fireEvent.click(card);
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Check minibar and restock/ }));
    await waitFor(() => expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)).toHaveLength(1));
    expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)[0].body).toEqual({ itemIndex: 5, done: true });
  });

  it('does not mark a room done when the checklist acknowledgement is for another task', async () => {
    const home = startServer(LEGACY, ({ path }) => {
      if (path.endsWith('/checklist')) return new Response(JSON.stringify({ success: true, task: { id: 'another-task', status: 'COMPLETED' } }));
    });
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 204'));
    const dialog = await screen.findByTestId('task-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Check minibar and restock/ }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('Could not confirm the checklist item. Check the housekeeping board.'));
    expect(asked('POST', /\/complete$/)).toHaveLength(0);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('the last tick completes the task and makes the room ready, not left "being cleaned"', async () => {
    mount(<HotelHousekeeping />, startServer(LEGACY));
    const card = (await screen.findAllByTestId('task-card')).find((c) => within(c).queryByText('Room 204'));
    fireEvent.click(card);
    const dialog = await screen.findByTestId('task-dialog');
    expect(within(dialog).getByText('To be cleaned')).toBeTruthy();
    for (const [n, name] of [[1, /Empty bins and replace liners/], [2, /Check minibar and restock/], [3, /Replace towels/]]) {
      await waitFor(() => expect(within(dialog).getByRole('button', { name }).disabled).toBe(false));
      fireEvent.click(within(dialog).getByRole('button', { name }));
      await waitFor(() => expect(asked('PATCH', /housekeeping\/[^/]+\/checklist$/)).toHaveLength(n));
    }
    // The server's last tick completes the task without freeing the room; the page completes it.
    await waitFor(() => expect(asked('POST', /housekeeping\/[^/]+\/complete$/)).toHaveLength(1));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Checklist done: marked done, waiting for an inspector'));
    // The room's real state, read back from the server.
    await waitFor(() => expect(within(screen.getByTestId('task-dialog')).queryByText('To be cleaned')).toBeNull());
    expect(screen.queryByTestId('room-still-cleaning')).toBeNull();
  });

  it('when making the room ready fails after the last tick, says so and keeps "Mark done" offered', async () => {
    mount(<HotelHousekeeping />, startServer(`${LEGACY}&fail=hk-complete`));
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
    expect(within(screen.getByTestId('task-dialog')).getByText('To be cleaned')).toBeTruthy();
  });

  const openTask = async (room, search) => {
    mount(<HotelHousekeeping />, startServer(search));
    fireEvent.click(await cardOf(room));
    return screen.findByTestId('task-dialog');
  };
  const cannotFinish = (dialog) => {
    expect(within(dialog).queryByRole('button', { name: /Check minibar and restock/ })).toBeNull();
    expect(within(dialog).getByText('Check minibar and restock')).toBeTruthy();       // still shown, to read
    expect(within(dialog).queryByRole('button', { name: 'Mark done' })).toBeNull();
    expect(within(dialog).queryByLabelText(/Note for the inspector/)).toBeNull();
    expect(within(dialog).queryByText('Complete and inspect it myself')).toBeNull();
  };

  it.each([
    ['owner', 'unclaimedRework', 'I will do it'],
    ['housekeeper', 'unclaimedRework&as=staff&emp=4&rights=hotel.housekeeping.manage', 'Take it and start'],
  ])('a %s can claim unassigned rework without reassigning it or losing the inspection note', async (_role, search, name) => {
    const dialog = await openTask('Room 105', search);
    fireEvent.click(await within(dialog).findByRole('button', { name }));
    expect(await within(dialog).findByRole('button', { name: 'Mark done' })).toBeTruthy();
    expect(within(dialog).getByText(/Mould behind the bathroom mirror/)).toBeTruthy();
    expect(asked('POST', /\/take$/)).toHaveLength(1);
    expect(asked('POST', /\/assign$/)).toHaveLength(0);
  });

  it('a stale unclaimed room cannot silently take a clean from the colleague who just claimed it', async () => {
    const dialog = await openTask('Room 106', 'as=staff&emp=4&rights=hotel.housekeeping.manage');
    const take = await within(dialog).findByRole('button', { name: 'Take it and start' });
    const path = '/api/business-os/hotel/housekeeping';
    const { board } = await (await window.fetch(path)).json();
    const task = board.pending.find(t => t.room.roomNumber === '106');
    const colleague = board.inProgress.find(t => t.room.roomNumber === '204');
    const saved = await window.fetch(`${path}/${task.id}/assign`, {
      method: 'POST', body: JSON.stringify({ employeeId: colleague.employeeId }),
    });
    expect(saved.ok).toBe(true);
    fireEvent.click(take);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/Someone else/)));
    expect(asked('POST', /\/take$/)).toHaveLength(1);
    expect(asked('POST', /\/assign$/)).toHaveLength(1);
    expect(await within(dialog).findByTestId('not-your-task')).toHaveTextContent('gifty.acquah');
    expect(toast.go).not.toHaveBeenCalled();
  });

  it.each([
    ['take', 'mine', false], ['take', 'id', 'other'], ['take', 'room', { id: 'other' }],
    ['assign', 'employeeId', 'other'], ['assign', 'userId', 999], ['assign', 'businessProfileId', 'other'],
    ['assign', 'roomId', 'other'], ['assign', 'status', 'PENDING'],
  ])('reconciles once without announcing a %s reply with the wrong %s', async (method, field, value) => {
    const claim = method === 'take';
    const home = startServer(claim ? '' : 'as=staff&emp=4&rights=hotel.housekeeping.manage', async ({ path }, next) => {
      if (!path.endsWith('/' + method)) return next();
      const body = await (await next()).json();
      body[claim ? 'data' : 'task'][field] = value;
      return new Response(JSON.stringify(body));
    });
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf(claim ? 'Room 106' : 'Room 204'));
    const dialog = await screen.findByTestId('task-dialog');
    const button = await within(dialog).findByRole('button', { name: claim ? 'I will do it' : 'Take it over' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/confirm the assignment/i)));
    expect(await within(dialog).findByRole('button', { name: 'Mark done' })).toBeTruthy();
    expect(asked('POST', /\/(take|assign)$/)).toHaveLength(1);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('the owner sees whose task it is and can reassign it, but not tick it or mark it done', async () => {
    const dialog = await openTask('Room 204');
    cannotFinish(dialog);
    expect(within(dialog).getByTestId('not-your-task').textContent).toMatch(/^gifty\.acquah has this task\..*reassign it below\.$/);
    expect(within(dialog).getByRole('button', { name: 'Reassign' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Take it over' })).toBeNull();     // the owner has no employee row
  });

  it('the owner starts and finishes a clean themselves, without being on the staff list', async () => {
    const dialog = await openTask('Room 106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'I will do it' }));
    await within(dialog).findByRole('button', { name: 'Mark done' });
    fireEvent.click(reviewChecks(dialog));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Marked done, waiting for an inspector'));
    expect(asked('POST', /housekeeping\/[^/]+\/take$/)).toHaveLength(1);
    expect(asked('POST', /housekeeping\/[^/]+\/assign$/)).toHaveLength(0);
    expect(toast.stop).not.toHaveBeenCalled();
  });

  it('staff who cannot be given tasks are told who to ask, and offered nothing the server refuses', async () => {
    const dialog = await openTask('Room 204', 'as=staff&emp=7&rights=hotel.housekeeping.manage');
    cannotFinish(dialog);
    expect(within(dialog).getByTestId('not-your-task').textContent).toMatch(/ask someone who can assign tasks\.$/);
    expect(within(dialog).queryByRole('button', { name: /Take it|Reassign/ })).toBeNull();
  });

  it.each([
    ['without the employees right', 'as=staff&emp=4&rights=hotel.housekeeping.manage', 4],
    ['with the employees right', 'as=staff&emp=2&rights=hotel.housekeeping.manage,hotel.housekeeping.inspect,employees.view', 2],
  ])('a colleague %s takes the task over, and only then can work on it', async (_who, search, n) => {
    const dialog = await openTask('Room 204', search);
    cannotFinish(dialog);
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Take it over' }));
    const item = await within(dialog).findByRole('button', { name: /Check minibar and restock/ });
    const [{ body }] = asked('POST', /housekeeping\/[^/]+\/assign$/);
    expect(body.employeeId).toMatch(new RegExp(`${n}$`));
    expect(within(dialog).queryByTestId('not-your-task')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Take it over' })).toBeNull();
    fireEvent.click(item);
    await waitFor(() => expect(item.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(reviewChecks(dialog));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Marked done, waiting for an inspector'));
    expect(toast.stop).not.toHaveBeenCalled();
  });

  it('when the task was taken over meanwhile, shows the refusal and reads the board again', async () => {
    const dialog = await openTask('Room 204', LEGACY);
    const taskPath = '/api/business-os/hotel/housekeeping';
    const { board } = await (await window.fetch(taskPath)).json();
    const [mine, samuels] = ['204', '105'].map((n) => board.inProgress.find((t) => t.room.roomNumber === n));
    await window.fetch(`${taskPath}/${mine.id}/assign`, { method: 'POST', body: JSON.stringify({ employeeId: samuels.employeeId }) });
    fireEvent.click(within(dialog).getByRole('button', { name: /Check minibar and restock/ }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('The task changed or is no longer yours. Refresh your rooms.'));
    expect((await within(dialog).findByTestId('not-your-task')).textContent).toMatch(/^samuel\.kyei has this task\./);
    cannotFinish(dialog);
  });

  it('a finished task whose room was not made ready can be completed again by someone else on the team', async () => {
    const home = startServer(`${GIFTY}&fail=hk-complete`);
    const { board } = await (await window.fetch('/api/business-os/hotel/housekeeping')).json();
    const task = board.inProgress.find((t) => t.room.roomNumber === '204');
    for (const itemIndex of [4, 5, 6]) {
      await window.fetch(`/api/business-os/hotel/housekeeping/${task.id}/checklist`, { method: 'PATCH', body: JSON.stringify({ itemIndex, done: true }) });
    }
    home.failing.delete('hk-complete');
    home.user.id = 604;                                                    // samuel.kyei, whose task it never was
    mount(<HotelHousekeeping />, home);
    fireEvent.click(await cardOf('Room 204'));
    const still = await screen.findByTestId('room-still-cleaning');
    fireEvent.click(within(still).getByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(screen.queryByTestId('room-still-cleaning')).toBeNull());
    expect(toast.stop).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('task-dialog')).queryByText('To be cleaned')).toBeNull();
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
    expect(within(room101).getByText('GH₵ 450.00')).toBeTruthy();
    expect(within(room101).getByText(/weekend GH₵ 550\.00/)).toBeTruthy(); // the weekend price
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
    fireEvent.click(screen.getByRole('button', { name: 'Kitchen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Shared bathroom' }));
    fireEvent.click(screen.getByRole('button', { name: 'Own bathroom' }));
    expect(screen.getByRole('button', { name: 'Shared bathroom' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(asked('PATCH', /hotel\/rooms\/[^/]+$/)).toHaveLength(1));
    const body = asked('PATCH', /hotel\/rooms\/[^/]+$/)[0].body;
    expect(body.amenities).toEqual(expect.arrayContaining(['Kitchen', 'Own bathroom']));
    expect(body.amenities).not.toContain('Shared bathroom');
    expect(body).not.toHaveProperty('status');
    expect(body).toMatchObject({ roomNumber: '101', notes: 'New curtains', basePriceGhs: '450.00', weekendPriceGhs: '550.00' });
    expect(body).not.toHaveProperty('basePriceUsdc');
    expect(body).not.toHaveProperty('weekendPriceUsdc');
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Room 101 saved'));

    fireEvent.click(screen.getByTestId('add-room'));
    fireEvent.change(await screen.findByLabelText('Room number'), { target: { value: '401' } });
    fireEvent.change(screen.getAllByLabelText('Floor').at(-1), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Base price per night (GH₵)'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kitchenette' }));
    fireEvent.click(screen.getByRole('button', { name: 'Shared bathroom' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add room' }));
    await waitFor(() => expect(asked('POST', /hotel\/rooms$/)).toHaveLength(1));
    expect(asked('POST', /hotel\/rooms$/)[0].body).toMatchObject({ roomNumber: '401', floor: 4, basePriceGhs: '80', roomType: 'STANDARD', amenities: ['Kitchenette', 'Shared bathroom'] });
    expect(asked('POST', /hotel\/rooms$/)[0].body).not.toHaveProperty('basePriceUsdc');
    expect(asked('POST', /hotel\/rooms$/)[0].body).not.toHaveProperty('basePrice');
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
    expect(within(suite).getByText('GH₵ 1,500.00')).toBeTruthy();         // the Suite custom rate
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

  it('weekend rates only touch weekend nights without a custom rate', () => {
    const calendar = {
      roomTypes: ['SUITE'],
      calendar: [
        { date: '2026-12-05', isWeekend: true, cells: { SUITE: { hasOverride: false } } },
        { date: '2026-12-06', isWeekend: true, cells: { SUITE: { hasOverride: true } } },
        { date: '2026-12-07', isWeekend: false, cells: { SUITE: { hasOverride: false } } },
      ],
    };
    expect(weekendJobsFor(calendar, [{ roomType: 'SUITE', basePriceGhs: '1200.00' }])).toEqual([{ roomType: 'SUITE', date: '2026-12-05', priceGhs: '1440.00' }]);
    // No cedi base price: nothing is worked out, and a dollar price is not used.
    expect(weekendJobsFor(calendar, [{ roomType: 'SUITE', basePriceGhs: null, basePriceUsdc: 120 }])).toEqual([]);
  });

});

// ── How the hotel sells its rooms: its own choice (AZM-STAY-01) ──────────────
describe('rooms by the night, the weekend and the day', () => {
  const settings = { weekendPriceOn: true, weekendNights: [5, 6], checkInTime: '14:00', checkOutTime: '11:00', dayStayOn: true, dayStayFrom: '09:00', dayStayUntil: '13:00' };
  const at = (time, n = 0) => `2026-12-${21 + n}T${time}:00.000Z`;
  const noon = Date.parse(at('12:00'));

  it('reads the settings strictly, and says when one room cannot serve both on a date', () => {
    expect(() => readHotelSettings({ success: true, settings: {} })).toThrow();
    expect(readHotelSettings({ success: true, settings }).dayStayFrom).toBe('09:00');
    expect(dayAndNightFit({ ...settings, dayStayFrom: '11:00' })).toEqual({ beforeNight: true, afterNight: true });
    expect(dayAndNightFit({ ...settings, dayStayUntil: '17:00' })).toEqual({ beforeNight: false, afterNight: false });
    expect(dayAndNightFit({ ...settings, checkInTime: null })).toBeNull();
  });

  it('a day stay is written with its hours, never as a night', () => {
    expect(stayLine({ kind: 'DAY', from: '09:00', until: '17:00', startDatetime: at('09:00'), endDatetime: at('17:00') })).toBe('21 Dec, 09:00 to 17:00 · for the day');
    expect(stayLine({ kind: 'NIGHT', startDatetime: at('00:00'), endDatetime: at('00:00', 1) })).toBe('21 Dec to 22 Dec · 1 night');
  });

  it('a room is free for the day when it is ready, priced, and nobody needs it before the day ends', () => {
    const room = { status: 'AVAILABLE', dayPriceGhs: 120, stays: [] };
    const night = { kind: 'NIGHT', startDatetime: at('00:00'), endDatetime: at('00:00', 1), status: 'CONFIRMED' };
    expect(freeForTheDay(room, settings, noon)).toBe(true);
    expect(freeForTheDay({ ...room, stays: [night] }, settings, noon)).toBe(true);                               // tonight's guest comes from 14:00
    expect(freeForTheDay({ ...room, stays: [night] }, { ...settings, dayStayUntil: '17:00' }, noon)).toBe(false);
    expect(freeForTheDay({ ...room, stays: [{ kind: 'DAY', startDatetime: at('09:00'), endDatetime: at('13:00') }] }, settings, noon)).toBe(false);
    expect(freeForTheDay({ ...room, dayPriceGhs: null }, settings, noon)).toBe(false);
    expect(freeForTheDay({ ...room, status: 'DIRTY' }, settings, noon)).toBe(false);
    expect(freeForTheDay(room, { ...settings, dayStayOn: false }, noon)).toBe(false);
    expect(freeForTheDay(room, settings, Date.parse(at('13:00')))).toBe(false);                                  // the day is over
  });

  it('a price a type shares is shown once; prices that differ say so', () => {
    const rooms = [{ roomType: 'SUITE', dayPriceGhs: '120.00' }, { roomType: 'SUITE', dayPriceGhs: 120 }, { roomType: 'DELUXE', dayPriceGhs: null }, { roomType: 'DELUXE', dayPriceGhs: 90 }];
    expect(typePrice(rooms, 'SUITE', 'dayPriceGhs')).toEqual({ value: 120, mixed: false });
    expect(typePrice(rooms, 'DELUXE', 'dayPriceGhs')).toEqual({ value: null, mixed: true });
  });

  const openSelling = async (search) => {
    mount(<HotelRooms />, startServer(search));
    await screen.findAllByTestId('room-row');
    fireEvent.click(screen.getByRole('tab', { name: 'How you sell' }));
    return screen.findByTestId('selling-rooms');
  };

  it('a hotel turns its weekend price off, chooses its own weekend, and the prices follow', async () => {
    await openSelling();
    const card = screen.getByTestId('weekend-choice');
    expect(within(screen.getByTestId('type-prices')).getByText('A weekend night')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Sunday night' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Save the nights' }));
    await waitFor(() => expect(asked('PUT', /hotel\/settings$/)).toHaveLength(1));
    expect(asked('PUT', /hotel\/settings$/)[0].body).toEqual({ weekendNights: [0, 5, 6] });
    await waitFor(() => expect(within(card).queryByRole('button', { name: 'Save the nights' })).toBeNull());

    fireEvent.click(within(card).getByRole('switch'));
    await waitFor(() => expect(within(card).getByRole('switch').getAttribute('aria-checked')).toBe('false'));
    expect(asked('PUT', /hotel\/settings$/)[1].body).toEqual({ weekendPriceOn: false });
    expect(within(screen.getByTestId('type-prices')).queryByText('A weekend night')).toBeNull();
    // The list of rooms stops naming a weekend price too.
    fireEvent.click(screen.getByRole('tab', { name: 'Rooms' }));
    expect(screen.queryByText(/weekend GH₵/)).toBeNull();
  });

  it('selling the day asks for the hours first, warns when they meet the night, then takes the prices', async () => {
    await openSelling();
    const card = screen.getByTestId('day-choice');
    expect(within(screen.getByTestId('type-prices')).queryByText('The day')).toBeNull();
    fireEvent.click(within(card).getByRole('switch'));
    expect(asked('PUT', /hotel\/settings$/)).toHaveLength(0);          // nothing is on yet
    fireEvent.change(within(card).getByLabelText('The day starts at'), { target: { value: '12:00' } });
    fireEvent.change(within(card).getByLabelText('The day ends at'), { target: { value: '10:00' } });
    expect(within(card).getByRole('alert').textContent).toBe('The day must end later than it starts.');
    fireEvent.change(within(card).getByLabelText('The day ends at'), { target: { value: '17:00' } });
    expect(within(card).getByTestId('day-night-clash').textContent).toMatch(/after your check-in time \(14:00\)/);
    fireEvent.click(within(card).getByRole('button', { name: 'Start selling the day' }));
    await waitFor(() => expect(asked('PUT', /hotel\/settings$/)).toHaveLength(1));
    expect(asked('PUT', /hotel\/settings$/)[0].body).toEqual({ dayStayOn: true, dayStayFrom: '12:00', dayStayUntil: '17:00' });

    const cell = await screen.findByRole('button', { name: 'Family, the day: Not sold. Change' });
    fireEvent.click(cell);
    fireEvent.change(await screen.findByLabelText('Price (GH₵)'), { target: { value: '350' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save price' }));
    await waitFor(() => expect(asked('PUT', /hotel\/room-price$/)).toHaveLength(1));
    expect(asked('PUT', /hotel\/room-price$/)[0].body).toEqual({ kind: 'DAY', roomType: 'FAMILY', priceGhs: '350' });
    expect(await screen.findByRole('button', { name: 'Family, the day: GH₵ 350.00. Change' })).toBeTruthy();
  });

  it('a hotel with no times is asked for them first, and a refusal is said in the server\'s words', async () => {
    mount(<HotelRooms />, startServer('empty'));
    fireEvent.click(await screen.findByRole('tab', { name: 'How you sell' }));
    const card = await screen.findByTestId('day-choice');
    fireEvent.click(within(card).getByRole('switch'));
    expect(within(card).getByText('Save your check-in and check-out times above first.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Start selling the day' }).disabled).toBe(true);
  });

  it('settings that cannot be read are said to be so: no switch is drawn as off', async () => {
    mount(<HotelRooms />, startServer('fail=hotel-settings'));
    fireEvent.click(await screen.findByRole('tab', { name: 'How you sell' }));
    expect(await screen.findByText('How the hotel sells its rooms could not be loaded just now.')).toBeTruthy();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
  });

  it('a hotel that does not sell the day offers no day price anywhere', async () => {
    mount(<HotelRooms />, startServer());
    const rows = await screen.findAllByTestId('room-row');
    fireEvent.click(within(rows.find((r) => within(r).queryByText('Room 101'))).getByRole('button', { name: 'Manage' }));
    expect(await screen.findByLabelText('Weekend price (GH₵)')).toBeTruthy();
    expect(screen.queryByLabelText('Price for the day (GH₵)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(asked('PATCH', /hotel\/rooms\/[^/]+$/)).toHaveLength(1));
    expect(asked('PATCH', /hotel\/rooms\/[^/]+$/)[0].body).not.toHaveProperty('dayPriceGhs');
  });

  it('the desk lets a room for the day, by name, and says the hour it ends', async () => {
    mount(<HotelFrontDesk />, startServer('day-stays'));
    await screen.findByText('kojo.appiah');
    fireEvent.click(screen.getByTestId('walk-in-open'));
    fireEvent.click(await screen.findByRole('tab', { name: 'For the day, until 23:59' }));
    fireEvent.click(screen.getByRole('tab', { name: 'No account' }));
    fireEvent.change(screen.getByLabelText("Guest's name"), { target: { value: 'Esi Badu' } });
    await waitFor(() => expect(roomOption('305')).toBeTruthy());
    expect(roomOption('303')).toBeUndefined();                          // it has no price for the day
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: roomOption('305').value } });
    expect(screen.getByTestId('day-price').textContent).toBe('GH₵ 350.00');
    expect(screen.queryByLabelText('Nights')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Book and check in' }));
    await waitFor(() => expect(asked('POST', /front-desk\/walk-in$/)).toHaveLength(1));
    const body = asked('POST', /front-desk\/walk-in$/)[0].body;
    expect(body).toMatchObject({ guestName: 'Esi Badu', stay: 'DAY' });
    expect(body).not.toHaveProperty('nights');
    expect(body).not.toHaveProperty('customerId');
    expect((await screen.findByTestId('walk-in-booked')).textContent).toMatch(/Esi Badu is checked in to room 305.*23:59/);
  });

  it('a hotel that sells only nights is offered no day at the desk', async () => {
    mount(<HotelFrontDesk />, startServer());
    await screen.findByText('kojo.appiah');
    await openWalkIn();
    expect(screen.queryByRole('tab', { name: /For the day/ })).toBeNull();
    expect(screen.getByLabelText('Nights')).toBeTruthy();
  });

  it('the rack shows the guest for the day and the guest for that night in one room', async () => {
    mount(<HotelFrontDesk />, startServer('day-stays'));
    await screen.findByText('kojo.appiah');
    fireEvent.click(screen.getByRole('tab', { name: 'Room rack' }));
    const also = await screen.findAllByTestId('rack-also');
    expect(also).toHaveLength(1);
    expect(also[0].textContent).toMatch(/^Tonight: /);
    expect(also[0].closest('button').textContent).toMatch(/Booked · 00:00 to 13:59/);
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
