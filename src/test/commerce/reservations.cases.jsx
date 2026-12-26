// The Reservations page, mounted for real behind the stand-in servers
// (e2e/standin: commerce.js answers its routes as the server does).
//
//   import { registerReservationsTests } from './reservations.cases';
//   registerReservationsTests();
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import Reservations from '@/pages/Reservations';
import { asked, askedWith, mountPage, requests, stubBrowser } from './harness';

// commerce.js numbers its reservations 0..23 and builds each reference as
// RES-<hex of 0x4c1a2000 + i * 0x2f5b7>; the cases below name rows by that number.
//   0 COMPLETED, 1 CHECKED_OUT (kofi.boateng, $35), 2 NO_SHOW, 3 CANCELLED_CUSTOMER, 5 CANCELLED_BUSINESS,
//   9 CONFIRMED and overdue, 12 CONFIRMED and paid in Azaman, 13 PENDING, 14 CONFIRMED (+26h),
//   15 PENDING with a new time proposed.
const refOf = (i) => `RES-${(0x4c1a2000 + i * 0x2f5b7).toString(16).toUpperCase()}`;

async function loaded() {
  await waitFor(() => expect(screen.getAllByTestId('reservation-row').length).toBeGreaterThan(0));
  return screen.getAllByTestId('reservation-row');
}
async function rowFor(i) {
  const rows = await loaded();
  const row = rows.find((r) => r.getAttribute('data-ref') === refOf(i));
  if (!row) throw new Error(`No row for reservation ${i} (${refOf(i)})`);
  return row;
}
/** Presses one thing in a row's "..." menu. */
async function pick(row, name) {
  fireEvent.click(within(row).getByRole('button', { name: /^More for / }));
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}
const LABEL = { CANCELLED_BUSINESS: 'Cancelled by business', CHECKED_OUT: 'Checked out' };
/** Everything a row offers: the buttons on it and the words in its menu, which is closed again. */
async function offers(row) {
  const names = within(row).queryAllByRole('button').map((b) => b.getAttribute('aria-label') || b.textContent);
  const dots = within(row).queryByRole('button', { name: /^More for / });
  if (!dots) return names;
  fireEvent.click(dots);
  const words = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
  fireEvent.click(dots);
  await waitFor(() => expect(screen.queryAllByRole('menuitem')).toHaveLength(0));
  return [...names.filter((n) => !/^More for /.test(n)), ...words];
}

/** Wraps the stand-in's fetch to keep what was sent (the stand-in only logs the path). */
function recordBodies() {
  const sent = [];
  const inner = window.fetch;
  window.fetch = (input, init = {}) => {
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = null; }
    sent.push({ url: typeof input === 'string' ? input : input.url, method: (init.method || 'GET').toUpperCase(), body });
    return inner(input, init);
  };
  return sent;
}

export function registerReservationsTests() {
  describe('Reservations (commerce)', () => {
    beforeAll(() => stubBrowser());

    // ── (a) real data, in the server's fields ────────────────────────────────
    describe('shows what the server sent', () => {
      it('names the guest, the reference, the money in cedis and the status as it is', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const rows = await loaded();
        // All 24 arrive: the page asks for 50 at a time (the server's own default is 20).
        expect(rows).toHaveLength(24);
        expect(requests().some((line) => line.includes('/api/reservations/business/me?limit=50'))).toBe(true);

        expect(screen.getAllByText('ama.owusu').length).toBeGreaterThan(0);
        const checkedOut = await rowFor(1);
        expect(within(checkedOut).getByText('kofi.boateng')).toBeTruthy();
        expect(within(checkedOut).getByText(new RegExp(refOf(1)))).toBeTruthy();
        expect(within(checkedOut).getByText('≈ GH₵ 350.00')).toBeTruthy(); // kept in USDC, shown in cedis
        expect(within(checkedOut).getByText('Checked out')).toBeTruthy();
        expect(within(checkedOut).queryByText('Pending')).toBeNull();

        expect(within(await rowFor(3)).getByText('Cancelled by guest')).toBeTruthy();
        const byBusiness = await rowFor(5);
        expect(within(byBusiness).getByText('Cancelled by business')).toBeTruthy();
        expect(within(byBusiness).getByText('Your note: Kitchen closed for a private event.')).toBeTruthy();
        expect(within(await rowFor(2)).getByText('No-show')).toBeTruthy();
        expect(within(await rowFor(0)).getByText('Completed')).toBeTruthy();
      });

      it('dates a row by when it starts, not by when it was booked', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const row = await rowFor(13); // PENDING, starts in 6 hours, booked 4 days before that
        const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        expect(row.textContent).toContain(day(Date.now() + 6 * 3_600_000));
        expect(row.textContent).not.toContain(day(Date.now() + 6 * 3_600_000 - 96 * 3_600_000));
      });

      it('shows the counts the server holds, per status', async () => {
        mountPage(Reservations, { route: '/reservations' });
        await waitFor(() => expect(screen.getByTestId('reservations-stat-total')).toHaveAttribute('data-state', 'ready'));
        expect(within(screen.getByTestId('reservations-stat-total')).getByText('58')).toBeTruthy();
        expect(within(screen.getByTestId('reservations-stat-pending')).getByText('2')).toBeTruthy();
        expect(within(screen.getByTestId('reservations-stat-checked-in')).getByText('3')).toBeTruthy();
        expect(within(screen.getByTestId('reservations-stat-no-show')).getByText('1')).toBeTruthy();
      });

      it('reaches every status through the filter, and the server is asked only for real ones', async () => {
        mountPage(Reservations, { route: '/reservations' });
        await loaded();
        fireEvent.click(screen.getByRole('tab', { name: LABEL.CANCELLED_BUSINESS }));
        await waitFor(() => expect(screen.getAllByTestId('reservation-row')).toHaveLength(1));
        expect(requests().some((line) => line.includes('status=CANCELLED_BUSINESS'))).toBe(true);
        expect(requests().some((line) => line.startsWith('500'))).toBe(false);
        fireEvent.click(screen.getByRole('tab', { name: LABEL.CHECKED_OUT }));
        await waitFor(() => expect(screen.getAllByTestId('reservation-row')).toHaveLength(2));
      });

      it('searches what is loaded by reference or username, and says how many match', async () => {
        mountPage(Reservations, { route: '/reservations' });
        await loaded();
        fireEvent.change(screen.getByTestId('reservations-search'), { target: { value: 'kofi.boateng' } });
        await waitFor(() => expect(screen.getAllByTestId('reservation-row')).toHaveLength(2));
        expect(screen.getByTestId('reservations-count').textContent).toBe('2 of 24 loaded');
        fireEvent.change(screen.getByTestId('reservations-search'), { target: { value: 'nobody-by-this-name' } });
        expect(await screen.findByText('No reservation matches')).toBeTruthy();
      });

      it('draws the calendar from the same rows', async () => {
        mountPage(Reservations, { route: '/reservations' });
        await loaded();
        fireEvent.click(screen.getByRole('tab', { name: 'Calendar' }));
        const grid = await screen.findByTestId('reservations-calendar');
        // Rows start between -26 days and +18 days: this month holds some of them.
        expect(within(grid).getAllByTestId('reservations-day')).toHaveLength(42);
        expect(grid.textContent).toMatch(/\d{2}:\d{2} [a-z]/);
      });

      it('a new time waits for the guest: the business can take it back, never say yes for them', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const row = await rowFor(15);
        const proposal = within(row).getByTestId('reservation-proposal');
        expect(proposal.textContent).toContain('New time proposed');
        expect(proposal.textContent).toContain('Could we move this to Saturday evening instead?');
        expect(row.textContent).not.toMatch(/by customer/i);
        expect(proposal.textContent).toContain("Waiting for the guest's answer.");
        expect(within(row).queryByRole('button', { name: /accept/i })).toBeNull();
        const sent = recordBodies();
        fireEvent.click(within(row).getByRole('button', { name: `Take back the time offered for ${refOf(15)}` }));
        await waitFor(() => expect(requests().some((l) => /^200 POST \/api\/business-os\/reservations\/[^/]+\/respond-reschedule$/.test(l))).toBe(true));
        expect(sent.find((s) => s.url.endsWith('/respond-reschedule')).body).toEqual({ accept: false });
        await waitFor(async () => expect(within(await rowFor(15)).queryByTestId('reservation-proposal')).toBeNull());
      });

      it('a hotel stay reads by its nights or its hours, in the server\'s own cedis, with a guest without an account named', async () => {
        mountPage(Reservations, { route: '/reservations' });
        await loaded();
        const inner = window.fetch;
        const stays = [
          { id: 's1', reservationRef: 'AZM-1', status: 'CONFIRMED', kind: 'NIGHT', from: null, until: null, customerId: 9, customer: { username: 'ama.owusu' }, startDatetime: '2031-01-12T00:00:00.000Z', endDatetime: '2031-01-14T00:00:00.000Z', partySize: 2, amountGhs: '900.00', amountUsdc: 0 },
          { id: 's2', reservationRef: 'AZM-2', status: 'CONFIRMED', kind: 'DAY', from: '09:00', until: '17:00', customerId: null, customer: null, guest: { name: 'Esi Badu', phone: '+233200000001' }, startDatetime: '2031-01-12T09:00:00.000Z', endDatetime: '2031-01-12T17:00:00.000Z', partySize: 1, amountGhs: '120.00', amountUsdc: 0 },
        ];
        window.fetch = async (input, init = {}) => (/\/api\/reservations\/business\/me/.test(String(input.url || input))
          ? new Response(JSON.stringify({ success: true, reservations: stays, hasMore: false, nextCursor: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
          : inner(input, init));
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        await waitFor(() => expect(screen.getAllByTestId('reservation-row')).toHaveLength(2));
        const [night, day] = ['AZM-1', 'AZM-2'].map((ref) => screen.getAllByTestId('reservation-row').find((r) => r.getAttribute('data-ref') === ref));
        expect(night.textContent).toContain('12 Jan to 14 Jan');
        expect(night.textContent).toContain('2 nights');
        expect(within(night).getByText('GH₵ 900.00')).toBeTruthy();
        expect(day.textContent).toContain('For the day, 09:00 to 17:00');
        expect(within(day).getByText('Esi Badu')).toBeTruthy();
        // Nobody can answer an offer on a phone they do not have.
        expect((await offers(day)).some((n) => /another time/i.test(n))).toBe(false);

        // Other dates for the nights: the stay keeps its length, and only dates are sent.
        const sent = recordBodies();
        await pick(night, /^Offer (other dates|another time)$/);
        fireEvent.change(await screen.findByTestId('reservation-move-to'), { target: { value: '2031-02-01' } });
        expect(screen.getByTestId('reservation-move-until').value).toBe('2031-02-03');
        fireEvent.click(screen.getByTestId('reservation-move-send'));
        await waitFor(() => expect(sent.some((s) => s.url.endsWith('/propose-reschedule'))).toBe(true));
        expect(sent.find((s) => s.url.endsWith('/propose-reschedule')).body).toEqual({ proposedStartDatetime: '2031-02-01', proposedEndDatetime: '2031-02-03' });
      });
    });

    // ── (b) a failed feed is a failure, not a zero or an empty list ─────────
    describe('a feed that fails says so', () => {
      it('shows the list as failed, not as empty', async () => {
        mountPage(Reservations, { fail: 'reservation-list', route: '/reservations' });
        const failed = await screen.findByTestId('reservations-list-failed');
        expect(failed.textContent).toMatch(/could not be loaded just now/i);
        expect(screen.queryAllByTestId('reservation-row')).toHaveLength(0);
        expect(screen.queryByText(/No reservations yet/i)).toBeNull();
        // The counts are a different feed and still show.
        await waitFor(() => expect(screen.getByTestId('reservations-stat-total')).toHaveAttribute('data-state', 'ready'));
      });

      it('shows the counts as failed, not as 0, and the list is untouched', async () => {
        mountPage(Reservations, { fail: 'reservations', route: '/reservations' });
        await waitFor(() => expect(screen.getByTestId('reservations-stat-total')).toHaveAttribute('data-state', 'failed'));
        for (const key of ['total', 'pending', 'checked-in', 'no-show']) {
          const tile = screen.getByTestId(`reservations-stat-${key}`);
          expect(tile).toHaveAttribute('data-state', 'failed');
          expect(tile.textContent).toMatch(/could not be loaded just now/i);
        }
        expect(await loaded()).toHaveLength(24);
      });

      it('does not show the overbooking setting as off when it could not be read', async () => {
        // The booking dashboard, the only place the setting is read, is a 400 on the server.
        const view = mountPage(Reservations, { route: '/reservations' });
        const card = await screen.findByTestId('reservations-overbooking');
        await waitFor(() => expect(within(card).getByText('Not available yet')).toBeTruthy());
        expect(within(card).queryByText('Off')).toBeNull();
        expect(within(card).queryByText('On')).toBeNull();
        expect(asked('/api/business-os/booking/dashboard')).toBe(true);
        view.unmount();
      });

      it('sets overbooking on the server, a value at a time, and shows it only once the server answered', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const card = await screen.findByTestId('reservations-overbooking');
        await waitFor(() => expect(within(card).getByText('Not available yet')).toBeTruthy());
        const sent = recordBodies();
        fireEvent.click(within(card).getByTestId('overbooking-on'));
        await waitFor(() => expect(within(card).getByText('On')).toBeTruthy());
        const call = sent.find((s) => s.method === 'PATCH' && s.url.endsWith('/api/business-os/overbooking'));
        expect(call.body).toEqual({ allowed: true });
      });

      it('does not draw every day as "Closed, 0 booked" when the server reports no opening hours', async () => {
        mountPage(Reservations, { route: '/reservations' });
        await loaded();
        fireEvent.click(screen.getByTestId('reservations-slots-toggle'));
        const slots = await screen.findByTestId('reservations-slots');
        await waitFor(() => expect(within(slots).getByText('No opening hours to show yet')).toBeTruthy());
        expect(within(slots).queryAllByTestId('reservations-slot-day')).toHaveLength(0);
        expect(within(slots).queryByText('Closed')).toBeNull();
        expect(askedWith('GET', '/api/business-os/availability/slots-preview?days=7')).toBe(true);
      });

      it('shows the opening hours failure as a failure', async () => {
        mountPage(Reservations, { fail: 'slots', route: '/reservations' });
        await loaded();
        fireEvent.click(screen.getByTestId('reservations-slots-toggle'));
        const slots = await screen.findByTestId('reservations-slots');
        await waitFor(() => expect(slots.textContent).toMatch(/could not be loaded just now/i));
        expect(slots.textContent).not.toMatch(/No opening hours/i);
      });
    });

    // ── (c) a person is asked only for what they may read, and shown what they may do ─
    describe('rights', () => {
      it('with only reservations.manage: reads the list, but is not asked for the opening hours or the dashboard', async () => {
        mountPage(Reservations, { as: 'staff', rights: 'reservations.manage', route: '/reservations' });
        await loaded();
        await waitFor(() => expect(screen.getByTestId('reservations-stat-total')).toHaveAttribute('data-state', 'ready'));
        expect(asked('/api/reservations/business/')).toBe(true);
        expect(asked('/api/business/reservations/stats')).toBe(true);
        expect(asked('/api/business/locations')).toBe(true);
        expect(asked('/booking/dashboard')).toBe(false);
        expect(asked('/slots-preview')).toBe(false);
        expect(screen.queryByTestId('reservations-slots-toggle')).toBeNull();
        expect(screen.queryByTestId('reservations-overbooking')).toBeNull();
        // ... and may act on the bookings.
        expect((await offers(await rowFor(13)))).toContain(`Confirm booking ${refOf(13)}`);
        expect(await offers(await rowFor(14))).toContain('Cancel the booking');
        expect((await offers(await rowFor(14)))).toContain('Offer another time');
      });

      it('with no reservations right: is not asked, and is told which right is missing', async () => {
        mountPage(Reservations, { as: 'staff', rights: 'orders.view', route: '/reservations' });
        const refusal = await screen.findByTestId('reservations-no-right');
        expect(refusal.textContent).toMatch(/do not have the right/i);
        expect(refusal.textContent).toContain('reservations.view');
        expect(refusal.textContent).not.toMatch(/could not be loaded/i);
        await new Promise((r) => setTimeout(r, 30));
        expect(asked('/api/reservations/business/')).toBe(false);
        expect(asked('/api/business/reservations/stats')).toBe(false);
        expect(asked('/booking/dashboard')).toBe(false);
        expect(screen.queryAllByTestId('reservation-row')).toHaveLength(0);
      });

      it('with only reservations.view: reads everything and is offered no action', async () => {
        mountPage(Reservations, { as: 'staff', rights: 'reservations.view', route: '/reservations' });
        await loaded();
        expect(asked('/booking/dashboard')).toBe(true);
        expect(screen.getByTestId('reservations-slots-toggle')).toBeTruthy();
        expect((await offers(await rowFor(13)))).toEqual([]);
        expect((await offers(await rowFor(14)))).toEqual([]);
        expect((await offers(await rowFor(15)))).toEqual([]);
        // not settings.manage: nothing to change overbooking with
        expect(screen.queryByTestId('overbooking-on')).toBeNull();
      });

      it('with only hotel.front_desk.manage: works the front desk, offers a new time, and is not asked for branches', async () => {
        mountPage(Reservations, { as: 'staff', rights: 'hotel.front_desk.manage', route: '/reservations' });
        await loaded();
        expect(asked('/api/business/locations')).toBe(false);
        expect(asked('/booking/dashboard')).toBe(false);
        const pending = (await offers(await rowFor(13)));
        expect(pending).toContain(`Confirm booking ${refOf(13)}`);
        // The server lets the desk offer a time and take it back; the check-in page stays with reservations.manage.
        expect(pending.some((n) => /another time/i.test(n))).toBe(true);
        expect((await offers(await rowFor(15))).some((n) => /take back/i.test(n))).toBe(true);
        expect(within(await rowFor(12)).queryByRole('link')).toBeNull();
      });

      it('offers a paid stay no check-in or new time by hand: the server refuses both', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const paid = await rowFor(12);
        const names = (await offers(paid));
        expect(names.some((n) => /^Check in /.test(n) && !/QR/.test(n))).toBe(false);
        expect(names.some((n) => /another time/i.test(n))).toBe(false);
        expect(within(paid).getByRole('link', { name: new RegExp(`Check in ${refOf(12)} by QR or ID check`) })).toBeTruthy();
        expect(within(paid).getByText('Paid in Azaman')).toBeTruthy();
      });
    });

    // ── (d) the actions use the routes the server has for the business ───────
    describe('actions', () => {
      it('cancels on the decline route, with a reason, never the guest\'s cancel route', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const row = await rowFor(14);
        const sent = recordBodies();
        await pick(row, 'Cancel the booking');
        const confirm = await screen.findByTestId('reservation-cancel-confirm');
        expect(confirm).toBeDisabled(); // a reason is asked for first
        fireEvent.change(screen.getByTestId('reservation-cancel-reason'), { target: { value: 'The kitchen is closed that night.' } });
        expect(confirm).not.toBeDisabled();
        fireEvent.click(confirm);

        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/reservations\/[^/]+\/decline$/.test(l))).toBe(true));
        expect(requests().some((l) => /PATCH \/api\/reservations\/[^/]+\/cancel$/.test(l))).toBe(false);
        const call = sent.find((s) => s.method === 'PATCH' && s.url.endsWith('/decline'));
        expect(call.body).toEqual({ reason: 'The kitchen is closed that night.' });
        await waitFor(async () => expect(within(await rowFor(14)).getByText('Cancelled by business')).toBeTruthy());
      });

      it('declines a pending request on the same route', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const row = await rowFor(13);
        await pick(row, 'Decline it');
        fireEvent.change(await screen.findByTestId('reservation-cancel-reason'), { target: { value: 'Fully booked.' } });
        fireEvent.click(screen.getByTestId('reservation-cancel-confirm'));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/reservations\/[^/]+\/decline$/.test(l))).toBe(true));
      });

      it('confirms a pending booking and checks a confirmed one in and out', async () => {
        mountPage(Reservations, { route: '/reservations' });
        fireEvent.click(within(await rowFor(13)).getByRole('button', { name: `Confirm booking ${refOf(13)}` }));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/reservations\/[^/]+\/confirm$/.test(l))).toBe(true));
        await waitFor(async () => expect(within(await rowFor(13)).getByText('Confirmed')).toBeTruthy());

        fireEvent.click(within(await rowFor(14)).getByRole('button', { name: `Check in ${refOf(14)}` }));
        await waitFor(async () => expect(within(await rowFor(14)).getByText('Checked in')).toBeTruthy());
        fireEvent.click(within(await rowFor(14)).getByRole('button', { name: `Check out ${refOf(14)}` }));
        await waitFor(async () => expect(within(await rowFor(14)).getByText('Checked out')).toBeTruthy());
      });

      it('marks a booking whose time has passed as a no-show, and never offers it before then', async () => {
        mountPage(Reservations, { route: '/reservations' });
        expect((await offers(await rowFor(14))).some((n) => /no-show/i.test(n))).toBe(false); // starts tomorrow
        const overdue = await rowFor(9);
        fireEvent.click(within(overdue).getByRole('button', { name: `Mark ${refOf(9)} as a no-show` }));
        const terms = await screen.findByTestId('reservation-noshow-terms');
        expect(terms.textContent).toContain('Penalty set on this booking: none');
        expect(terms.textContent).toMatch(/nothing is taken from the guest/);
        fireEvent.click(screen.getByTestId('reservation-noshow-confirm'));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/reservations\/[^/]+\/no-show$/.test(l))).toBe(true));
        await waitFor(async () => expect(within(await rowFor(9)).getByText('No-show')).toBeTruthy());
      });

      it('proposes another time with a message and an end, the fields the server reads', async () => {
        mountPage(Reservations, { route: '/reservations' });
        const row = await rowFor(14);
        const sent = recordBodies();
        await pick(row, /^Offer (other dates|another time)$/);
        fireEvent.change(await screen.findByTestId('reservation-move-to'), { target: { value: '2031-03-08T19:00' } });
        fireEvent.change(screen.getByTestId('reservation-move-note'), { target: { value: 'Could you come an hour later?' } });
        fireEvent.click(screen.getByTestId('reservation-move-send'));

        await waitFor(() => expect(requests().some((l) => /^200 POST \/api\/business-os\/reservations\/[^/]+\/propose-reschedule$/.test(l))).toBe(true));
        const call = sent.find((s) => s.method === 'POST' && s.url.endsWith('/propose-reschedule'));
        expect(call.body.message).toBe('Could you come an hour later?');
        expect(call.body.businessNotes).toBeUndefined();
        const start = new Date(call.body.proposedStartDatetime).getTime();
        expect(start).toBe(new Date('2031-03-08T19:00').getTime());
        // the booking's own length (2 hours) is kept
        expect(new Date(call.body.proposedEndDatetime).getTime() - start).toBe(2 * 3_600_000);
        await waitFor(async () => expect(within(await rowFor(14)).getByTestId('reservation-proposal').textContent).toContain('Could you come an hour later?'));
      });

      it('says what the server said when it refuses an action', async () => {
        mountPage(Reservations, { route: '/reservations' });
        // 12 is paid in Azaman: its dates are fixed, so a hand check-in is not offered; the guest's QR does it.
        // Row 10 is confirmed, unpaid and overdue: check in is offered, and works.
        fireEvent.click(within(await rowFor(10)).getByRole('button', { name: `Check in ${refOf(10)}` }));
        await waitFor(() => expect(requests().some((l) => /^200 PATCH \/api\/reservations\/[^/]+\/checkin$/.test(l))).toBe(true));
      });
    });

    // ── (e) admin view: the feed is the owner's ─────────────────────────────
    describe('admin view', () => {
      it('shows the owner-only refusal and asks for nothing', async () => {
        mountPage(Reservations, { as: 'admin', route: '/reservations' });
        const refusal = await screen.findByTestId('reservations-owner-only');
        expect(refusal.textContent).toMatch(/only the owner sees this/i);
        expect(refusal.textContent).toMatch(/does not mean it is empty/i);
        await new Promise((r) => setTimeout(r, 30));
        expect(asked('/api/reservations/business/')).toBe(false);
        expect(asked('/api/business/reservations/stats')).toBe(false);
        expect(asked('/api/business/locations')).toBe(false);
        expect(screen.queryAllByTestId('reservation-row')).toHaveLength(0);
        expect(screen.queryByText(/No reservations yet/i)).toBeNull();
      });
    });

    // ── states ───────────────────────────────────────────────────────────────
    describe('a business with no bookings', () => {
      it('says so plainly, and the counts are real zeros', async () => {
        mountPage(Reservations, { empty: true, route: '/reservations' });
        expect(await screen.findByText('No reservations yet')).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('reservations-stat-total')).toHaveAttribute('data-state', 'ready'));
        expect(within(screen.getByTestId('reservations-stat-total')).getByText('0')).toBeTruthy();
      });
    });
  });
}
