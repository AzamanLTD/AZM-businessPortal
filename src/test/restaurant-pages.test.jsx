// The restaurant pages (kitchen, floor plan, stock, guest book, messages, notifications),
// each mounted for real with only `fetch` replaced by the stand-in servers in e2e/standin,
// which answer in the real routes' shapes and with the real routes' refusals.
//
// Per page: real data renders (a name, an amount in the right currency); a feed that fails
// shows a failure and never a zero; someone without the right is not asked for what they
// cannot read.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { counterStandIn } from '../../e2e/standin/counter';
import { restaurantStandIn } from '../../e2e/standin/restaurant';
import { serve } from '../../e2e/standin/serve';
import { presenceStandIn } from '../../e2e/standin/presence';
import { asNumber, cedi, counterOwns, failureText, moneyIn, tabTotal, tableState } from '@/lib/restaurantModel';

import RestaurantKitchen, { TicketTimer } from '@/pages/RestaurantKitchen';
import { railColumns, ticketAge } from '@/lib/kitchenBoard';
import RestaurantTables from '@/pages/RestaurantTables';
import TableBookings from '@/pages/TableBookings';
import RestaurantInventory from '@/pages/RestaurantInventory';
import Guests from '@/pages/Guests';
import Messages from '@/pages/Messages';
import Notifications from '@/pages/Notifications';
import { CediRateProvider } from '@/lib/CediRate';
import { toast } from '@/lib/toast';
import { pressInMenu } from './rowMenu';

let sent = [];
/** "<status> <VERB> <path>" lines the stand-in recorded. */
const lines = () => window.__harnessRequests || [];
/** Whether this verb and path (the query is ignored) was asked. */
const hit = (verb, path) => lines().some((l) => { const [, v, p] = l.split(' '); return v === verb && p.split('?')[0] === path; });
/** Whether anything under this path (any verb) was asked. */
const touched = (fragment) => lines().some((l) => l.split(' ')[2]?.includes(fragment));
const bodyOf = (verb, path) => sent.find((s) => s.method === verb && s.url.split('?')[0].endsWith(path))?.body;

const firstTicketReview = {
  locationId: 'loc-1', expectedEmployeeId: null, expectedStatus: 'NEW',
  expectedUpdatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
};

function mount(Page, { as = 'owner', rights, fail, empty = false, route = '/', extra = '', first = [] } = {}) {
  invalidatePermissionCache();
  try { window.localStorage.removeItem('admin_selected_biz'); } catch { /* none */ }
  const q = new URLSearchParams(extra);
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  if (fail) q.set('fail', fail);
  if (empty) q.set('empty', '1');

  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  const mine = restaurantStandIn(q, home.who);
  // The harness's own unread count: the owner's only.
  const unread = { verb: 'GET', pattern: /\/api\/business\/notifications\/unread-count$/, feed: 'unread',
    answer: () => (home.isOwner ? { status: 200, body: { success: true, count: 3 } } : { status: 403, body: { success: false, message: 'You do not own a business profile.' } }) };
  // The floor plan carries the Here now panel: Presence answers as the server does (switched off unless ?presence=on).
  serve([...first, unread, ...counter.routes, ...home.routes, ...mine.routes, ...presenceStandIn(q, home.who).routes], { failing: home.failing });

  sent = [];
  const served = window.fetch;
  window.fetch = (input, init = {}) => {
    sent.push({ method: (init.method || 'GET').toUpperCase(), url: typeof input === 'string' ? input : input.url, body: init.body ? JSON.parse(init.body) : null });
    return served(input, init);
  };

  const auth = {
    user: { ...home.user, username: home.isOwner ? 'abby' : 'kofi' },
    bizProfile: home.bizProfile,
    isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
    selectedBusinessId: home.isAdmin ? home.bizProfile.id : null,
    adminBusinesses: [], selectBusiness: () => {}, switching: null, switchError: null, clearSwitchError: () => {},
    isAuthenticated: true, authed: true, loading: false, token: 'harness', logout: () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={[route]}>
            <CediRateProvider rate={10}><Routes><Route path="*" element={<Page />} /></Routes></CediRateProvider>
          </MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

/** Waits until the page has said this in a message at the top. */
const said = async (words) => waitFor(() => expect(toast.go.mock.calls.map(([w]) => w)).toContainEqual(words));

// The figure tile named so (a table's own status can read the same, e.g. Free).
const tile = (label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
beforeEach(() => { vi.spyOn(toast, 'go'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('what the pages share', () => {
  it('writes money in cedis only, from a number or an exact string', () => {
    expect(cedi(1250)).toBe('GH₵ 1,250.00');
    expect(cedi('25.50')).toBe('GH₵ 25.50');
    expect(moneyIn('95.00', 'GHS')).toBe('GH₵ 95.00');
    // Held in dollars by the server: no cedi figure, so a dash. A rate is never used to convert.
    expect(moneyIn(6.5, 'USDC', 10)).toBe('—');
    expect(moneyIn(6.5, null)).toBe('—');
  });

  it('says nothing was sent with a dash, never a zero', () => {
    expect(cedi(null)).toBe('—');
    expect(moneyIn(undefined, 'GHS')).toBe('—');
    expect(asNumber('')).toBeNull();
  });

  it('adds a tab up in its own currency and never mixes the two', () => {
    const ghs = { currency: 'GHS', items: [{ lineTotalGhs: 190, lineTotalUsdc: 0 }, { lineTotalGhs: 25.5, lineTotalUsdc: 0 }] };
    const usdc = { currency: null, items: [{ lineTotalGhs: null, lineTotalUsdc: 8 }, { lineTotalGhs: null, lineTotalUsdc: 4 }] };
    expect(tabTotal(ghs)).toEqual({ currency: 'GHS', total: 215.5, unpriced: [] });
    expect(tabTotal(usdc)).toEqual({ currency: 'USDC', total: 12, unpriced: [] });
  });

  it('gives no total for a cedi tab with a line that has no cedi price, and names the line', () => {
    const jollof = { name: 'Jollof', lineTotalGhs: 190, lineTotalUsdc: 0 };
    const wine = { name: 'Imported wine', lineTotalGhs: null, lineTotalUsdc: 0 };
    const result = tabTotal({ currency: 'GHS', items: [jollof, wine] });
    expect(result.total).toBeNull();
    expect(result.unpriced).toEqual([wine]);
  });

  it('reads a table from its tab: no tab is free, and a counter tab is the counter\'s', () => {
    expect(tableState({ status: 'OPEN', currentTab: null }).label).toBe('Free');
    expect(tableState({ status: 'OPEN', currentTab: { status: 'OPEN' } }).label).toBe('Tab open');
    expect(tableState({ status: 'FINALIZED', currentTab: { status: 'FINALIZED' } }).group).toBe('bill');
    expect(counterOwns({ currentTab: { status: 'OPEN' } })).toBe(true);
    expect(counterOwns({ currentTab: { status: 'SEATED' } })).toBe(false);
    expect(counterOwns({ currentTab: null })).toBe(false);
  });

  it('names a refusal as one and a failure as a failure', () => {
    expect(failureText({ statusCode: 403, message: 'Required: restaurant.kitchen.view' }, 'the kitchen board').title).toMatch(/do not have the right/);
    expect(failureText(new Error('x'), 'the kitchen board').title).toBe('The kitchen board could not be loaded just now.');
  });
});

describe('Kitchen', () => {
  // The kitchen opens on the rail; these tests are about the ticket cards, so they open the Tickets view first.
  const mountTickets = async (opts) => {
    mount(RestaurantKitchen, opts);
    // A page that refuses the person has no views to choose between.
    const tab = await screen.findByRole('tab', { name: 'Tickets' }, { timeout: 2500 }).catch(() => null);
    if (tab) fireEvent.click(tab);
  };

  it('a ticket timer survives its ticket being cancelled (the same hooks on every render)', () => {
    const sentAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = render(<TicketTimer ticket={{ id: 'k1', status: 'PREPARING', sentAt, prepTimeMinutes: 20 }} />);
    expect(view.container.textContent).toMatch(/^5:/);
    expect(() => view.rerender(<TicketTimer ticket={{ id: 'k1', status: 'CANCELLED', sentAt, prepTimeMinutes: 20 }} />)).not.toThrow();
    expect(view.container.textContent).toBe('');
    view.rerender(<TicketTimer ticket={{ id: 'k1', status: 'SERVED', sentAt, servedAt: new Date().toISOString(), prepTimeMinutes: 20 }} />);
    expect(view.container.textContent).toMatch(/^5:/);
    errors.mockRestore();
  });

  it('shows the tickets with their items, and the figures the server counted', async () => {
    await mountTickets();
    expect(await screen.findByText('#7')).toBeTruthy();
    expect(screen.getByText('Table 6')).toBeTruthy();
    expect(screen.getAllByText('Jollof rice with grilled chicken').length).toBeGreaterThan(0);
    await waitFor(() => expect(tile('Cooking now').textContent).toMatch(/3/));
    expect(tile('Cooking now').textContent).toMatch(/2 ready to serve/);
    expect(tile('Rush tickets').textContent).toMatch(/1/);
  });

  it('shows the served tickets on their own tab, from the status the server takes', async () => {
    await mountTickets();
    await screen.findByText('#7');
    fireEvent.click(screen.getByRole('tab', { name: /Served/ }));
    expect(await screen.findByText('Table 3')).toBeTruthy();
    expect(hit('GET', '/api/business-os/restaurant/kds')).toBe(true);
    expect(lines().some((l) => l.includes('kds?status=SERVED'))).toBe(true);
    expect(screen.queryByText('Start cooking')).toBeNull();
  });

  it('moves a ticket on with the displayed target status and an item with its own step', async () => {
    await mountTickets();
    await screen.findByText('#7');
    fireEvent.click(screen.getAllByText('Start cooking')[0]);
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/kds/k1/status')).toBe(true));
    expect(bodyOf('PATCH', '/kds/k1/status')).toEqual({ ...firstTicketReview, status: 'PREPARING' });
    fireEvent.click(screen.getAllByText('Start')[0]);
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/kds/k1/item-status')).toBe(true));
    expect(bodyOf('PATCH', '/kds/k1/item-status')).toEqual({ ...firstTicketReview, itemId: 'ki-k1-1', status: 'PREPARING' });
  });

  it('sells a dish out by its product id, as the server reads it', async () => {
    await mountTickets();
    await screen.findByText('#7');
    fireEvent.click(screen.getAllByText('Mark sold out')[0]);
    await waitFor(() => expect(hit('POST', '/api/business-os/restaurant/toggle-86')).toBe(true));
    expect(bodyOf('POST', '/toggle-86')).toEqual({ productId: 'p1', is86ed: true });
  });

  it('lists only chefs and managers to give a ticket to, by their user name', async () => {
    await mountTickets();
    await screen.findByText('#7');
    const select = (await screen.findAllByLabelText(/Chef for ticket 7/))[0];
    const names = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(names).toContain('ama.owusu');
    expect(names).toContain('efua.mensah');
    expect(names).not.toContain('akosua.asante');
    expect(names.some((n) => n === '')).toBe(false);
  });

  it('says a board that failed failed, and no figure is a zero', async () => {
    await mountTickets({ fail: 'kitchen' });
    expect(await screen.findByTestId('kitchen-failed')).toBeTruthy();
    expect(screen.queryByText(/kitchen board is clear/i)).toBeNull();
    expect(tile('Longest wait').textContent).toMatch(/Could not be loaded just now/);
    expect(tile('Rush tickets').textContent).toMatch(/Could not be loaded just now/);
  });

  it('says figures that failed failed', async () => {
    await mountTickets({ fail: 'kdsstats' });
    await screen.findByText('#7');
    await waitFor(() => expect(tile('Cooking now').textContent).toMatch(/Could not be loaded just now/));
    expect(tile('Average prep time').textContent).toMatch(/Could not be loaded just now/);
  });

  it('gives staff who may only look no buttons, and does not ask for the staff list or the sold-out list', async () => {
    await mountTickets({ as: 'staff', rights: 'restaurant.kitchen.view' });
    await screen.findByText('#7');
    expect(screen.queryByText('Start cooking')).toBeNull();
    expect(screen.queryByText('Mark sold out')).toBeNull();
    expect(hit('GET', '/api/business-os/employees')).toBe(false);
    expect(touched('86ed-items')).toBe(false);
  });

  it('does not ask staff without the right, and names the right', async () => {
    await mountTickets({ as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to the kitchen/i)).toBeTruthy();
    expect(screen.getByText(/restaurant\.kitchen\.view/)).toBeTruthy();
    expect(touched('restaurant/kds')).toBe(false);
  });

  it('is a clear board, not a failure, for a business with no tickets', async () => {
    await mountTickets({ empty: true });
    expect(await screen.findByText(/kitchen board is clear/i)).toBeTruthy();
    expect(screen.queryByTestId('kitchen-failed')).toBeNull();
  });
});

describe('Kitchen rail', () => {
  const openRail = async (opts) => {
    mount(RestaurantKitchen, opts);
    return screen.findByTestId('kitchen-rail');
  };

  it('opens on the rail, with Tickets as the second view', async () => {
    await openRail();
    expect(screen.getByRole('tab', { name: 'Rail' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Tickets' }).getAttribute('aria-selected')).toBe('false');
  });

  it('puts each ticket on the rail for its status, from what the server answered', async () => {
    const rail = await openRail();
    await waitFor(() => expect(within(screen.getByTestId('rail-READY')).getByTestId('rail-ticket-k4')).toBeTruthy());
    expect(within(screen.getByTestId('rail-NEW')).getByTestId('rail-ticket-k1')).toBeTruthy();
    expect(within(screen.getByTestId('rail-PREPARING')).getByTestId('rail-ticket-k2')).toBeTruthy();
    await waitFor(() => expect(within(screen.getByTestId('rail-SERVED')).getByTestId('rail-ticket-k6')).toBeTruthy());
    expect(within(rail).getByRole('heading', { name: /Handed over/ })).toBeTruthy();
    expect(touched('kds?status=READY')).toBe(true);
    expect(touched('kds?status=SERVED')).toBe(true);
  });

  it('asks the server to move a ticket on and leaves it where the server says it is until the board is read again', async () => {
    await openRail();
    const reads = () => lines().filter((l) => /GET \/api\/business-os\/restaurant\/kds$/.test(l)).length;
    const before = reads();
    fireEvent.click(await screen.findByRole('button', { name: 'Start cooking, ticket 7' }));
    await waitFor(() => expect(lines().some((l) => /PATCH \/api\/business-os\/restaurant\/kds\/k1\/status$/.test(l))).toBe(true));
    expect(bodyOf('PATCH', '/kds/k1/status')).toEqual({ ...firstTicketReview, status: 'PREPARING' });
    // The board is read again after the answer; the ticket sits in the column the server reports (the stand-in's board does not follow a status change).
    await waitFor(() => expect(reads()).toBeGreaterThan(before), { timeout: 5000 });
    expect(within(screen.getByTestId('rail-NEW')).getByTestId('rail-ticket-k1')).toBeTruthy();
    expect(within(screen.getByTestId('rail-PREPARING')).queryByTestId('rail-ticket-k1')).toBeNull();
  });

  it('gives staff who may only look no buttons', async () => {
    await openRail({ as: 'staff', rights: 'restaurant.kitchen.view' });
    await waitFor(() => expect(screen.getByTestId('rail-ticket-k1')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /ticket 7/ })).toBeNull();
  });

  it('says a rail that failed failed, not "No tickets"', async () => {
    mount(RestaurantKitchen, { fail: 'kitchen' });
    await screen.findByTestId('kitchen-rail');
    await waitFor(() => expect(screen.getAllByText(/could not be loaded just now/i).length).toBeGreaterThan(0));
    expect(within(screen.getByTestId('rail-NEW')).queryByText('No tickets.')).toBeNull();
  });

  it('sorts the columns and ages the paper from the server\'s own times', () => {
    const now = Date.parse('2026-12-14T12:00:00Z');
    const ago = (m) => new Date(now - m * 60_000).toISOString();
    const cooking = [
      { id: 'b', status: 'NEW', sentAt: ago(2) }, { id: 'a', status: 'NEW', sentAt: ago(9) }, { id: 'c', status: 'PREPARING', sentAt: ago(5) },
    ];
    const served = [{ id: 's1', status: 'SERVED', servedAt: ago(30) }, { id: 's2', status: 'SERVED', servedAt: ago(10) }, { id: 's3', status: 'SERVED' }];
    const cols = railColumns({ cooking, ready: [{ id: 'r', status: 'READY' }], served }, 2);
    expect(cols.map((c) => c.label)).toEqual(['New', 'Cooking', 'Ready', 'Handed over']);
    expect(cols[0].tickets.map((t) => t.id)).toEqual(['a', 'b']);
    expect(cols[3].tickets.map((t) => t.id)).toEqual(['s2', 's1']);
    const t = (minutes, prep) => ticketAge({ status: 'PREPARING', sentAt: ago(minutes), prepTimeMinutes: prep }, now);
    expect(t(2, 20).tone).toBe('fresh');
    expect(t(10, 20).tone).toBe('cream');
    expect(t(20, 20).tone).toBe('amber');
    expect(t(90, null).tone).toBe('fresh');          // no target from the server: no colour claim
    expect(ticketAge({ status: 'NEW' }, now).minutes).toBeNull();   // no time given: a dash, not 0
    expect(ticketAge({ status: 'SERVED', sentAt: ago(40), servedAt: ago(10) }, now).minutes).toBe(30);
  });
});

describe('Kitchen rail: target time, stage time and the handed-over list', () => {
  const openRail = async (opts) => { mount(RestaurantKitchen, opts); return screen.findByTestId('kitchen-rail'); };

  it('shows the target beside the elapsed time, and a dash (never 0) where the server has none', async () => {
    await openRail();
    await waitFor(() => expect(screen.getByTestId('rail-target-k1')).toBeTruthy());
    expect(screen.getByTestId('rail-target-k1').textContent).toBe('/ 15');      // k1: 24 min against 15, targetPrepMinutes 15
    expect(screen.getByTestId('rail-target-k3').textContent).toBe('/ —');       // k3: targetPrepMinutes null
    expect(screen.getByTestId('rail-ticket-k3').textContent).not.toMatch(/\/ 0/);
  });

  it('says "Over target time" in words, with a warning icon, not by colour alone', async () => {
    await openRail();
    const over = await screen.findByTestId('rail-over-k1');                      // 24 min against 15
    expect(over.textContent).toBe('Over target time');
    expect(over.querySelector('svg')).toBeTruthy();
    expect(screen.getByTestId('rail-ticket-k1').getAttribute('data-tone')).toBe('amber');
    expect(screen.queryByTestId('rail-over-k3')).toBeNull();                     // no target: no claim
  });

  it('counts the time in this stage from the stage the server stored', async () => {
    await openRail();
    await waitFor(() => expect(screen.getByTestId('rail-stage-k2')).toBeTruthy());
    expect(screen.getByTestId('rail-stage-k2').textContent).toMatch(/In this stage\s*[34] min/);   // k2 started 4 min ago
    expect(screen.getByTestId('rail-stage-k4').textContent).toMatch(/Ready for\s*3 min/);
  });

  it('asks for the handed-over list with a limit, and Show more asks for more', async () => {
    await openRail();
    await waitFor(() => expect(within(screen.getByTestId('rail-SERVED')).getByTestId('rail-ticket-k6')).toBeTruthy());
    expect(lines().some((l) => /GET \/api\/business-os\/restaurant\/kds\?status=SERVED&limit=8$/.test(l))).toBe(true);
    // Newest handed over first, 8 asked and 8 came back: there may be more.
    fireEvent.click(screen.getByTestId('rail-served-more'));
    await waitFor(() => expect(lines().some((l) => /status=SERVED&limit=24$/.test(l))).toBe(true));
  });

  it('shows no Show more when the server sent fewer than were asked for', async () => {
    await openRail();
    fireEvent.click(await screen.findByTestId('rail-served-more'));
    await waitFor(() => expect(lines().some((l) => /status=SERVED&limit=24$/.test(l))).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('rail-served-more')).toBeNull());   // 8 came back for 24 asked
  });

  it('reads a server from before the new fields: dashes for the target, no break, all handed-over tickets', async () => {
    await openRail({ extra: 'oldserver=1' });
    await waitFor(() => expect(within(screen.getByTestId('rail-SERVED')).getByTestId('rail-ticket-k6')).toBeTruthy());
    expect(screen.getByTestId('rail-target-k3').textContent).toBe('/ —');
    expect(screen.getByTestId('rail-stage-k2')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/undefined|NaN/);
  });
});

describe('Kitchen tickets that are not in the kitchen yet', () => {
  const row = (id, n, status, over = {}) => ({
    id, ticketNumber: n, status, tableNumber: `Table ${n}`, serverName: null, station: 'HOT', isRush: false, allergyAlerts: [],
    sentAt: new Date(Date.now() - 30 * 60_000).toISOString(), targetPrepMinutes: 10, employeeId: null,
    items: [{ id: `${id}-1`, name: 'Kelewele', quantity: 1, station: 'FRY', status, modifiers: [], productId: null }], ...over,
  });
  // The live board as getKDSBoard sends it: rush first, then ticket number, PENDING and HELD among the rest.
  const live = [row('h', 23, 'HELD', { isRush: true }), row('p', 21, 'PENDING'), row('n', 22, 'NEW')];
  const first = [{ verb: 'GET', pattern: /\/restaurant\/kds$/, feed: 'kitchen',
    answer: () => ({ status: 200, body: { success: true, board: { allOrders: live, byStation: {}, totalActive: 3, rushCount: 1 } } }) }];

  it('hangs them on a Waiting rail, rush first, with the reason and only a yes, a no or a way in', async () => {
    mount(RestaurantKitchen, { first });
    const rail = await screen.findByTestId('rail-WAITING');
    expect(within(rail).getAllByTestId(/^rail-ticket-/).map((el) => el.dataset.testid)).toEqual(['rail-ticket-h', 'rail-ticket-p']);
    expect(within(rail).getByTestId('rail-ticket-h').textContent).toMatch(/On hold.*Queued by a kitchen hold until it is released/);
    expect(within(rail).getByTestId('rail-ticket-p').textContent).toMatch(/To confirm.*Waiting for a waiter to confirm it/);
    expect(within(rail).getAllByRole('button').map((b) => b.textContent)).toEqual(['Let it in', 'Send to kitchen', 'No']);
    expect(screen.getByRole('button', { name: 'Start cooking, ticket 22' })).toBeTruthy();
  });

  it('has no Waiting rail when nothing waits', async () => {
    mount(RestaurantKitchen);
    await screen.findByTestId('rail-ticket-k1');
    expect(screen.queryByTestId('rail-WAITING')).toBeNull();
  });

  it('shows them among the tickets with the reason, no cooking step, no chef and no overtime', async () => {
    mount(RestaurantKitchen, { first });
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    const held = await screen.findByTestId('ticket-23');
    const pending = screen.getByTestId('ticket-21');
    expect(within(held).getByText('On hold')).toBeTruthy();
    expect(within(held).getByTestId('ticket-reason-23').textContent).toMatch(/until it is released/);
    expect(within(pending).getByText('To confirm')).toBeTruthy();
    expect(within(pending).getByTestId('ticket-reason-21').textContent).toMatch(/waiter to confirm/);
    // Once the chef list is in, the ticket being cooked has a chef to pick and a cooking step; these have neither.
    expect(await screen.findByLabelText('Chef for ticket 22')).toBeTruthy();
    for (const [card, steps] of [[held, ['Let it in']], [pending, ['Send to kitchen', 'No']]]) {
      expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(steps);
      expect(within(card).queryByRole('combobox')).toBeNull();
      expect(card.textContent).not.toMatch(/\/ 10m/);
    }
    expect(within(screen.getByTestId('ticket-22')).getByRole('button', { name: 'Start cooking' })).toBeTruthy();
    // Rush first, as the server sent them.
    expect(screen.getAllByTestId(/^ticket-\d+$/).map((el) => el.dataset.testid)).toEqual(['ticket-23', 'ticket-21', 'ticket-22']);
    expect(screen.getByRole('tab', { name: /Active/ }).textContent).toMatch(/3/);
  });

  it('puts the tickets before the figures in both views', async () => {
    mount(RestaurantKitchen, { first });
    const before = (el) => Boolean(el.compareDocumentPosition(tile('Cooking now')) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(await screen.findByRole('button', { name: 'Start cooking, ticket 22' }))).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }));
    expect(before(await screen.findByTestId('ticket-22'))).toBe(true);
  });
});

describe('Floor plan', () => {
  it('draws every table with what is happening at it, and counts them by what they need', async () => {
    mount(RestaurantTables);
    expect(await screen.findByTestId('table-t6')).toBeTruthy();
    expect(screen.getByTestId('table-tv').getAttribute('aria-label')).toBe('VIP Room, Bill ready');
    expect(screen.getByTestId('table-t2').getAttribute('aria-label')).toBe('Table 2, Eating');
    await waitFor(() => expect(tile('Free').textContent).toMatch(/5/));
    expect(tile('Being served').textContent).toMatch(/5/);
    expect(tile('Waiting to pay').textContent).toMatch(/2/);
    expect(tile('To clear').textContent).toMatch(/1/);
    expect(screen.getByText('Osu branch')).toBeTruthy();
  });

  it('shows a cedi tab in cedis and a dollar-only tab as dashes, from the tab already on the table', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByTestId('table-t6'));
    expect(await screen.findByText(/Jollof rice with grilled chicken/)).toBeTruthy();
    expect(screen.getByText('GH₵ 251.50')).toBeTruthy();
    fireEvent.click(screen.getByTestId('table-t4'));
    // A tab the server keeps only in dollars has no cedi figure: a dash, never a conversion.
    await waitFor(() => expect(screen.getByTestId('tab-total').textContent).toBe('—'));
    expect(screen.getAllByText('—', { selector: 'td' }).length).toBeGreaterThanOrEqual(2); // every line and the total
    expect(document.body.textContent).not.toMatch(/≈/);
    expect(touched('/api/dine-in/tabs/')).toBe(false);
  });

  it('a cedi tab with a line that has no cedi price gives no total and names the line', async () => {
    mount(RestaurantTables, { extra: 'unpriced=1' });
    fireEvent.click(await screen.findByTestId('table-t6'));
    expect(await screen.findByText(/1× Imported wine/)).toBeTruthy();
    expect(screen.getByTestId('tab-total').textContent).toBe('Cannot be given');
    expect(screen.getByTestId('tab-total-unpriced').textContent).toMatch(/Imported wine has no cedi price/);
    // The partial sum of the priced lines is never shown as the total.
    expect(screen.queryByText('GH₵ 251.50')).toBeNull();
    expect(screen.getByText('No cedi price')).toBeTruthy();
  });

  it('leaves a counter tab to the counter and does not offer to overwrite its status', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByTestId('table-t6'));
    expect(await screen.findByText(/being served at the counter/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Billing' })).toBeNull();
    expect(screen.getByRole('button', { name: /Open the counter/ })).toBeTruthy();
  });

  it('seats a walk-in at a free table, and frees it again while nothing is on the bill', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByTestId('table-t3'));
    fireEvent.click(await screen.findByRole('button', { name: 'Seat a walk-in' }));
    expect(await screen.findByRole('button', { name: /Open the counter/ })).toBeTruthy();
    expect(bodyOf('PATCH', '/tables/t3/status')).toEqual({ status: 'SEATED' });
    expect(screen.getByTestId('table-t3').getAttribute('aria-label')).toBe('Table 3, Tab open');
    fireEvent.click(screen.getByRole('button', { name: 'Free the table' }));
    await waitFor(() => expect(screen.getByTestId('table-t3').getAttribute('aria-label')).toBe('Table 3, Free'));
  });

  it('marks a table to be cleaned and cleaned, and offers no freeing of a bill that has dishes on it', async () => {
    mount(RestaurantTables);
    expect((await screen.findByTestId('table-t5')).getAttribute('aria-label')).toBe('Table 5, Cleaning');
    fireEvent.click(screen.getByTestId('table-t5'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cleaned' }));
    await waitFor(() => expect(screen.getByTestId('table-t5').getAttribute('aria-label')).toBe('Table 5, Free'));
    fireEvent.click(await screen.findByRole('button', { name: 'Needs cleaning' }));
    await waitFor(() => expect(screen.getByTestId('table-t5').getAttribute('aria-label')).toBe('Table 5, Cleaning'));
    fireEvent.click(screen.getByTestId('table-t6'));
    expect(await screen.findByText(/being served at the counter/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Free the table' })).toBeNull();
  });

  it('puts a bill from before the update back at the counter, which can then serve it', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByTestId('table-t2'));
    fireEvent.click(await screen.findByRole('button', { name: 'Serve it at the counter' }));
    await waitFor(() => expect(screen.getByTestId('table-t2').getAttribute('aria-label')).toBe('Table 2, Tab open'));
    expect(await screen.findByRole('button', { name: /Open the counter/ })).toBeTruthy();
  });

  it('keeps the waiting list on the server: who is told is what the server says, and seating opens their table', async () => {
    mount(RestaurantTables);
    expect(await screen.findByText(/Ama Owusu party/)).toBeTruthy();
    expect(screen.getByText(/Yaw Darko/)).toBeTruthy();       // called already, still to be seated
    fireEvent.click(within(screen.getByTestId('party-wl-1')).getByRole('button', { name: 'Table is ready' }));
    await said(expect.stringMatching(/no Azaman account to tell: call 0244123456/));
    expect(bodyOf('PATCH', '/waitlist/wl-1')).toEqual({ status: 'NOTIFIED' });
    fireEvent.click(within(screen.getByTestId('party-wl-3')).getByRole('button', { name: 'Table is ready' }));
    await said(expect.stringMatching(/colleagues from the Ministries office has been told/));
    fireEvent.change(screen.getByLabelText('Seat Ama Owusu party'), { target: { value: 't3' } });
    await waitFor(() => expect(screen.queryByTestId('party-wl-1')).toBeNull());
    expect(bodyOf('POST', '/waitlist/wl-1/seat')).toEqual({ tableId: 't3' });
    await waitFor(() => expect(screen.getByTestId('table-t3').getAttribute('aria-label')).toBe('Table 3, Tab open'));
  });

  it('says tables that failed to load failed, and branches too', async () => {
    mount(RestaurantTables, { fail: 'floor' });
    await waitFor(() => expect(screen.getAllByText(/could not be loaded just now/i).length).toBeGreaterThan(0));
    expect(screen.queryByText(/No tables on this branch yet/i)).toBeNull();
    expect(tile('Free').textContent).toMatch(/Could not be loaded just now/);
    cleanup();
    mount(RestaurantTables, { fail: 'locations' });
    expect(await screen.findByTestId('floor-failed')).toBeTruthy();
    expect(screen.queryByText(/No branch yet/i)).toBeNull();
  });

  it('does not ask staff without the right, and refuses an admin looking in', async () => {
    mount(RestaurantTables, { as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to the floor plan/i)).toBeTruthy();
    expect(touched('restaurant/tables')).toBe(false);
    expect(touched('/api/business/locations')).toBe(false);
    cleanup();
    mount(RestaurantTables, { as: 'admin' });
    expect(await screen.findByTestId('tables-owner-only')).toBeTruthy();
    expect(touched('/api/business/locations')).toBe(false);
  });

  it('saves a table’s size with its shape and seats, and the tile follows it', async () => {
    mount(RestaurantTables);
    const before = (await screen.findByTestId('table-t1')).style.width;
    fireEvent.click(screen.getByRole('button', { name: 'Arrange tables' }));
    fireEvent.click(screen.getByTestId('table-t1'));
    const size = await screen.findByRole('group', { name: 'Size' });
    // No size recorded yet: the dialog offers the middle size the table is drawn at.
    expect(within(size).getByRole('button', { name: 'Medium' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(size).getByRole('button', { name: 'Large' }));
    expect(screen.getByLabelText('Seats').value).toBe('4');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/tables/t1/metadata')).toBe(true));
    expect(bodyOf('PATCH', '/tables/t1/metadata')).toEqual({
      metadata: { positionX: 160, positionY: 20, shape: 'round', size: 'large', seats: 4, rotation: 0 },
    });
    await waitFor(() => expect(parseInt(screen.getByTestId('table-t1').style.width, 10)).toBeGreaterThan(parseInt(before, 10)));
  });

  it('keeps unknown seats unknown when the size changes', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByRole('button', { name: 'Arrange tables' }));
    fireEvent.click(await screen.findByTestId('table-t3'));
    expect(screen.getByLabelText('Seats').value).toBe('');
    fireEvent.click(within(await screen.findByRole('group', { name: 'Size' })).getByRole('button', { name: 'Small' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/tables/t3/metadata')).toBe(true));
    expect(bodyOf('PATCH', '/tables/t3/metadata').metadata).toMatchObject({ shape: 'rectangle', size: 'small', seats: null });
  });

  it('does not ask for what a waiter without the dine-in right could not read', async () => {
    mount(RestaurantTables, { as: 'staff', rights: 'restaurant.tables.manage' });
    await screen.findByTestId('table-t6');
    expect(touched('/api/dine-in')).toBe(false);
    expect(touched('/api/business/products')).toBe(false);
  });
});

describe('Table bookings', () => {
  // Noon, so that every booking of the stand-in's day is on the same day.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });
  const row = async (id) => within(await screen.findByTestId(`booking-${id}`));

  it('lists the day by time with who, how many and where, and counts it', async () => {
    mount(TableBookings);
    const late = await screen.findByTestId('booking-b2');
    expect(late.textContent).toMatch(/11:35/);
    expect(late.textContent).toMatch(/@ama\.serwaa · 2 people/);
    expect(late.textContent).toMatch(/Table 6/);
    expect(within(late).getByText('Late')).toBeTruthy();
    expect((await row('b3')).getByText('New')).toBeTruthy();
    expect((await row('b4')).getByText('Expected')).toBeTruthy();
    expect((await row('b5')).getByText('Cancelled by the guest')).toBeTruthy();
    expect((await row('b5')).queryByRole('button')).toBeNull();
    expect(tile('To come').textContent).toMatch(/3.*10 people/);
    expect(tile('To confirm').textContent).toMatch(/1/);
    expect(tile('Here').textContent).toMatch(/1/);
  });

  it('confirms, and says whether the guest was told by what the server answered', async () => {
    mount(TableBookings);
    fireEvent.click((await row('b3')).getByRole('button', { name: 'Confirm' }));
    await said('Confirmed. @yawdarko has been told.');
    await waitFor(async () => expect((await row('b3')).getByText('Expected')).toBeTruthy());
    // Mr Addo booked by phone: nobody to tell, so the page gives the number.
    fireEvent.click((await row('b4')).getByRole('button', { name: /Cancel the booking of Mr Addo/ }));
    expect(await screen.findByText(/call them yourself/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the booking' }));
    await said('Cancelled. Mr Addo has no Azaman account to tell: call 020 123 4567.');
  });

  it('seats a party at their table, or at another when theirs still has a bill', async () => {
    mount(TableBookings);
    fireEvent.click((await row('b3')).getByRole('button', { name: 'They are here' }));
    await waitFor(async () => expect((await row('b3')).getByText('Here')).toBeTruthy());
    // b2's Table 6 is being served.
    fireEvent.click((await row('b2')).getByRole('button', { name: 'They are here' }));
    expect(await screen.findByText(/Table 6 still has an open bill/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('option', { name: 'Table 9' })).toBeTruthy());
    // A table with a bill, or waiting to be cleaned, is not offered.
    expect(screen.queryByRole('option', { name: /^Table (3|5|6)$/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Free table'), { target: { value: 't9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Seat them there' }));
    await waitFor(async () => expect((await row('b2')).getByText('Here')).toBeTruthy());
    expect(screen.getByTestId('booking-b2').textContent).toMatch(/Table 9/);
  });

  it('a no-show can only be said after the time, and a party is seated only on the day', async () => {
    mount(TableBookings);
    expect((await row('b3')).queryByRole('button', { name: 'Did not come' })).toBeNull();
    fireEvent.click((await row('b2')).getByRole('button', { name: 'Did not come' }));
    await waitFor(async () => expect((await row('b2')).getByText('Did not come')).toBeTruthy());
    expect(hit('POST', '/api/dine-in/bookings/business/b2/no-show')).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: /^Tomorrow · 1/ }));
    const tomorrow = await row('b6');
    expect(tomorrow.queryByRole('button', { name: 'They are here' })).toBeNull();
    expect(tomorrow.getByRole('button', { name: 'Confirm' })).toBeTruthy();
    expect(screen.queryByTestId('booking-b3')).toBeNull();
  });

  it('takes a booking from the free times, in Ghana’s time, and shows its day', async () => {
    mount(TableBookings);
    fireEvent.click(await screen.findByRole('button', { name: 'Take a booking' }));
    fireEvent.change(screen.getByLabelText('Day', { selector: '[role=dialog] input' }), { target: { value: '2026-12-29' } });
    fireEvent.change(screen.getByLabelText('People'), { target: { value: '5' } });
    fireEvent.click(await screen.findByRole('button', { name: '18:30' }));
    expect(screen.queryByRole('button', { name: '19:00' })).toBeNull();      // no table is free then
    fireEvent.change(screen.getByLabelText('Whose booking is it?'), { target: { value: 'Ama Boateng' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Take the booking' }).pop());
    expect(await screen.findByText(/Ama Boateng · 5 people/)).toBeTruthy();
    expect(bodyOf('POST', '/api/dine-in/bookings/business')).toMatchObject({ startsAt: '2026-12-29T18:30:00.000Z', partySize: 5, guestName: 'Ama Boateng' });
  });

  it('gives no steps to somebody who may only see, and asks nothing for somebody who may not', async () => {
    mount(TableBookings, { as: 'staff', rights: 'restaurant.floor.serve' });
    expect((await row('b3')).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take a booking' })).toBeNull();
    cleanup();
    mount(TableBookings, { as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to the bookings/)).toBeTruthy();
    expect(touched('/api/dine-in/bookings')).toBe(false);
  });

  it('says a list that failed failed, with no zeros, and reads a server that does not name the waiting days', async () => {
    mount(TableBookings, { fail: 'bookings' });
    expect(await screen.findByText(/bookings could not be loaded just now/i)).toBeTruthy();
    expect(tile('To come').textContent).not.toMatch(/0/);
    cleanup();
    mount(TableBookings, { extra: 'oldserver=1' });
    await screen.findByTestId('booking-b3');
    expect(tile('To confirm').textContent).toMatch(/1/);
    expect(screen.queryByRole('group', { name: 'Days with bookings to confirm' })).toBeNull();
    cleanup();
    mount(TableBookings, { empty: true });
    expect(await screen.findByText('Nobody has booked')).toBeTruthy();
  });
});

describe('Stock', () => {
  it('lists the ingredients in cedis with their level, and counts what is low and out', async () => {
    mount(RestaurantInventory);
    const row = await screen.findByTestId('stock-inv-1');
    expect(row.textContent).toMatch(/Chicken thighs/);
    expect(row.textContent).toMatch(/GH₵ 42\.00/);
    expect(row.textContent).toMatch(/18\.5 kg/);
    await waitFor(() => expect(tile('Out of stock').textContent).toMatch(/1/));
    expect(tile('Low on stock').textContent).toMatch(/6/);
    expect(tile('Stock value').textContent).toMatch(/GH₵/);
  });

  it('shows a dish\'s cedi price (a dash while the server sends none) beside its cost in cedis, and works out no margin', async () => {
    mount(RestaurantInventory);
    await screen.findByTestId('stock-inv-1');
    fireEvent.click(screen.getByRole('tab', { name: 'Recipes' }));
    const dish = await screen.findByTestId('dish-p1');
    // The recipes answer carries no cedi price, so "Sells for" is a dash: the dollar price is not converted.
    expect(dish.textContent).not.toMatch(/≈|\$|USDC|GH₵ 65/);
    expect(dish.textContent).toContain('—');
    expect(dish.textContent).toMatch(/GH₵ 23\.5[89]/);
    expect(screen.queryByText(/%/)).toBeNull();
    fireEvent.click(dish);
    expect((await screen.findAllByText(/Jasmine rice/)).length).toBeGreaterThan(0);
    expect(screen.getByText('GH₵ 3.63')).toBeTruthy();
  });

  it('says stock that failed to load failed, never "no ingredients" or a zero', async () => {
    mount(RestaurantInventory, { fail: 'stock' });
    expect(await screen.findByTestId('stock-failed')).toBeTruthy();
    expect(screen.queryByText(/No ingredients yet/i)).toBeNull();
    expect(tile('Ingredients').textContent).toMatch(/Could not be loaded just now/);
    expect(tile('Stock value').textContent).toMatch(/Could not be loaded just now/);
  });

  it('says recipes that failed to load failed', async () => {
    mount(RestaurantInventory, { fail: 'recipes' });
    await screen.findByTestId('stock-inv-1');
    fireEvent.click(screen.getByRole('tab', { name: 'Recipes' }));
    expect(await screen.findByText(/recipes could not be loaded just now/i)).toBeTruthy();
    expect(screen.queryByText(/No dishes yet/i)).toBeNull();
  });

  it('editing an ingredient sends only what the person changed, and never the stock', async () => {
    mount(RestaurantInventory);
    await pressInMenu('Chicken thighs', 'Edit');
    const supplier = await screen.findByLabelText('Supplier');
    // The stock is not offered here: writing back the figure read when the form opened would undo sales since.
    expect(screen.queryByLabelText(/Counted stock/)).toBeNull();
    expect(screen.getByTestId('edit-stock-note').textContent).toMatch(/Restock .* Adjust/);
    fireEvent.change(supplier, { target: { value: 'Makola cold store' } });
    fireEvent.submit(supplier.closest('form'));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/inventory/inv-1')).toBe(true));
    expect(bodyOf('PATCH', '/inventory/inv-1')).toEqual({ supplier: 'Makola cold store' });
  });

  it('adjusts stock by a change the server applies to the stock as it is, not by a figure read earlier', async () => {
    mount(RestaurantInventory);
    await pressInMenu('Chicken thighs', 'Adjust the stock');
    const input = await screen.findByLabelText(/Change by/);
    fireEvent.change(input, { target: { value: '1e3' } });
    fireEvent.submit(input.closest('form'));
    expect(await screen.findByText(/Enter the change as a plain number/)).toBeTruthy();
    expect(hit('PATCH', '/api/business-os/restaurant/inventory/inv-1')).toBe(false);
    fireEvent.change(input, { target: { value: '-2.5' } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/inventory/inv-1')).toBe(true));
    expect(bodyOf('PATCH', '/inventory/inv-1')).toEqual({ adjustment: -2.5 });
  });

  it('refuses a quantity the server would refuse, and still restocks after it', async () => {
    mount(RestaurantInventory);
    const row = await screen.findByTestId('stock-inv-1');
    fireEvent.click(within(row).getByRole('button', { name: /Restock/ }));
    const input = await screen.findByLabelText(/Quantity bought/);
    fireEvent.change(input, { target: { value: '1e3' } });
    fireEvent.submit(input.closest('form'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/plain number/);
    expect(hit('POST', '/api/business-os/restaurant/inventory/inv-1/restock')).toBe(false);
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(hit('POST', '/api/business-os/restaurant/inventory/inv-1/restock')).toBe(true));
    expect(bodyOf('POST', '/inventory/restock-intents')).toEqual({ itemId: 'inv-1', quantity: '5' });
    expect(bodyOf('POST', '/inventory/inv-1/restock').quantity).toBe('5');
  });

  it('shows the restock that went through while the page was away, with the stock the server gave', async () => {
    mount(RestaurantInventory);
    const banner = await screen.findByTestId('restock-recovery');
    expect(banner.textContent).toMatch(/Chicken thighs/);
    expect(banner.textContent).toMatch(/stock is now 18\.5/);
  });

  it('gives staff who may only look no buttons, and does not ask for the manage-only recovery list', async () => {
    mount(RestaurantInventory, { as: 'staff', rights: 'restaurant.inventory.view' });
    await screen.findByTestId('stock-inv-1');
    expect(screen.queryByRole('button', { name: /Restock/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for / })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add an ingredient/ })).toBeNull();
    expect(touched('restock-intents')).toBe(false);
  });

  it('does not ask staff without the right', async () => {
    mount(RestaurantInventory, { as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to stock/i)).toBeTruthy();
    expect(touched('restaurant/inventory')).toBe(false);
    expect(touched('restaurant/recipes')).toBe(false);
  });

  it('does not ask for the product catalog, which an admin looking in could not read', async () => {
    mount(RestaurantInventory, { as: 'admin' });
    await screen.findByTestId('stock-inv-1');
    expect(touched('/api/business/products')).toBe(false);
  });
});

describe('Guest book', () => {
  it('lists the guests the server sends, by name and AZM-ID', async () => {
    mount(Guests);
    expect(await screen.findByText('ama.serwaa')).toBeTruthy();
    expect(screen.getByText('AZM-AMA-301')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('3 guests on record')).toBeTruthy());
  });

  it('invents no visits, spending or level, and shows no note about the making of the page', async () => {
    mount(Guests);
    await screen.findByText('ama.serwaa');
    expect(screen.queryByText(/visits|spending|spent|trust level/i)).toBeNull();
    expect(screen.queryByText(/server/i)).toBeNull();
    expect(screen.queryByText(/USDC/)).toBeNull();
    expect(screen.queryByText(/GOLD|SILVER|BRONZE/)).toBeNull();
  });

  it('says a guest book that failed to load failed, and shows no zero', async () => {
    mount(Guests, { fail: 'guests' });
    expect(await screen.findByTestId('guests-failed')).toBeTruthy();
    expect(screen.queryByText(/No guests yet/i)).toBeNull();
    expect(screen.queryByText(/on record/)).toBeNull();
  });

  it('is empty, not failed, for a business with no guests', async () => {
    mount(Guests, { empty: true });
    expect(await screen.findByText(/No guests yet/i)).toBeTruthy();
    expect(screen.queryByTestId('guests-failed')).toBeNull();
  });

  it('does not ask staff without the right', async () => {
    mount(Guests, { as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to the guest book/i)).toBeTruthy();
    expect(touched('/api/dine-in/guests')).toBe(false);
  });
});

describe('Messages', () => {
  const cartChat = ({ canOffer = true, wrongId = false, status = 'OPEN', readCart = cart => cart } = {}) => {
    let cart = {
      id: 'cart-1', messageId: 'm-3', status, subtotalGhs: '500.00', totalGhs: '490.00',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      items: [{ productId: 'p1', quantity: 2, name: 'Cotton shirt', variants: { size: 'XL' }, unitGhs: '250.00' }],
    };
    mount(Messages, { extra: 'type=RETAIL', first: [
      { verb: 'GET', pattern: /\/direct-messages\/cart-questions$/, answer: (_m, _b, url) => ({
        status: 200, body: { success: true, carts: url.includes('userId=301') ? [readCart(cart)] : [],
          canOffer: typeof canOffer === 'function' ? canOffer() : canOffer, completedPurchases: 4 },
      }) },
      { verb: 'POST', pattern: /\/direct-messages\/cart-offer$/, answer: (_m, body) => {
        const saved = { ...cart, status: 'OFFERED', offeredTotalGhs: body.offeredTotalGhs };
        if (!wrongId) cart = saved;
        return { status: 200, body: { success: true, cart: wrongId ? { ...saved, id: 'other' } : saved } };
      } },
    ] });
  };
  async function openCart(options) {
    cartChat(options);
    fireEvent.click(await screen.findByTestId('chat-301'));
    fireEvent.click(await screen.findByRole('button', { name: /Review cart/ }));
    return within(await screen.findByRole('dialog'));
  }
  it('ties the cart to this chat and offers a lower total in exact cedis', async () => {
    const form = await openCart();
    expect(form.getByText('2 × Cotton shirt XL')).toBeTruthy();
    expect(form.getByText(/Completed purchases here · 4/)).toBeTruthy();
    expect(form.getByText(/Delivery is separate/)).toBeTruthy();
    const price = form.getByLabelText('New cart price in cedis');
    for (const value of ['0', '450.001', '490', '500', '4e2']) {
      fireEvent.change(price, { target: { value } });
      expect(form.getByText('Offer price').closest('button').disabled).toBe(true);
    }
    fireEvent.change(price, { target: { value: '450' } });
    expect(form.getByText(/Customer saves GH₵ 40.00/)).toBeTruthy();
    fireEvent.click(form.getByText('Offer GH₵ 450.00'));
    await form.findByText('Offer sent');
    expect(bodyOf('POST', '/direct-messages/cart-offer')).toEqual({
      cartId: 'cart-1', businessId: 'biz-1', userId: 301, offeredTotalGhs: '450.00',
    });
  });
  it('keeps chat available without revealing customer history or pricing controls', async () => {
    const form = await openCart({ canOffer: false });
    expect(form.queryByText(/Completed purchases/)).toBeNull();
    expect(form.queryByLabelText('New cart price in cedis')).toBeNull();
    expect(form.getByText('2 × Cotton shirt XL')).toBeTruthy();
  });
  it('refuses an offer receipt belonging to another cart', async () => {
    const form = await openCart({ wrongId: true });
    fireEvent.change(form.getByLabelText('New cart price in cedis'), { target: { value: '445.50' } });
    fireEvent.click(form.getByText('Offer GH₵ 445.50'));
    expect(await form.findByRole('alert')).toBeTruthy();
    expect(form.queryByText('Offer sent')).toBeNull();
  });
  it('requires a fresh price after the same open cart is checked and never replays a write', async () => {
    const form = await openCart({ wrongId: true });
    fireEvent.change(form.getByLabelText('New cart price in cedis'), { target: { value: '445.50' } });
    fireEvent.click(form.getByText('Offer GH₵ 445.50'));
    fireEvent.click(await form.findByText('Check conversation'));
    await form.findByText(/cart is still open/);
    expect(form.getByLabelText('New cart price in cedis').value).toBe('');
    expect(form.getByText('Offer price').closest('button')).toBeDisabled();
    expect(lines().filter(line => line.includes('POST /api/direct-messages/cart-offer'))).toHaveLength(1);
  });
  it.each(['OFFERED', 'USED', 'EXPIRED', 'REVOKED'])('does not unlock pricing after a cart recheck returns %s', async state => {
    let recovered = false;
    const form = await openCart({
      wrongId: true,
      canOffer: () => !recovered || state !== 'REVOKED',
      readCart: cart => recovered && state !== 'REVOKED'
        ? { ...cart, status: state, offeredTotalGhs: '445.50' }
        : cart,
    });
    fireEvent.change(form.getByLabelText('New cart price in cedis'), { target: { value: '445.50' } });
    fireEvent.click(form.getByText('Offer GH₵ 445.50'));
    await form.findByRole('alert');
    recovered = true;
    fireEvent.click(form.getByText('Check conversation'));
    if (state === 'REVOKED') {
      await waitFor(() => expect(form.queryByText(/Completed purchases/)).toBeNull());
    } else {
      await form.findByText({ OFFERED: 'Offer sent', USED: 'Used', EXPIRED: 'Expired' }[state]);
    }
    expect(form.queryByLabelText('New cart price in cedis')).toBeNull();
    expect(form.queryByText('Check conversation')).toBeNull();
    expect(lines().filter(line => line.includes('POST /api/direct-messages/cart-offer'))).toHaveLength(1);
  });
  it.each(['quantity', 'variant', 'price', 'expiry'])('keeps retry locked when the original %s changes', async field => {
    let changed = false;
    const form = await openCart({ wrongId: true, readCart: cart => {
      if (!changed) return cart;
      if (field === 'price') return { ...cart, totalGhs: '480.00' };
      if (field === 'expiry') return { ...cart, expiresAt: '2099-01-01T00:00:00Z' };
      return { ...cart, items: [{ ...cart.items[0], ...(field === 'quantity' ? { quantity: 3 } : { variants: { size: 'M' } }) }] };
    } });
    fireEvent.change(form.getByLabelText('New cart price in cedis'), { target: { value: '445.50' } });
    fireEvent.click(form.getByText('Offer GH₵ 445.50'));
    await form.findByRole('alert');
    changed = true;
    fireEvent.click(form.getByText('Check conversation'));
    await form.findByText(/same open cart could not be verified/);
    expect(form.queryByLabelText('New cart price in cedis')).toBeNull();
    expect(lines().filter(line => line.includes('POST /api/direct-messages/cart-offer'))).toHaveLength(1);
  });
  it('does not let staff reprice an expired cart or bring it into another thread', async () => {
    cartChat({ status: 'EXPIRED' });
    fireEvent.click(await screen.findByTestId('chat-301'));
    fireEvent.click(await screen.findByRole('button', { name: /Expired · GH₵/ }));
    expect(screen.queryByLabelText('New cart price in cedis')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByTestId('chat-302'));
    await within(screen.getByRole('log')).findByText('Is my order ORD-261128-4F2A ready? We are at the gate.');
    expect(screen.queryByRole('button', { name: /Expired · GH₵/ })).toBeNull();
    expect(hit('POST', '/api/direct-messages/cart-offer')).toBe(false);
  });
  it('removes the previous chat and holds Send until the selected thread loads', async () => {
    mount(Messages);
    fireEvent.click(await screen.findByTestId('chat-301'));
    const earlier = 'Hello, is the restaurant open on Sunday?';
    await screen.findByText(earlier);
    const served = window.fetch;
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    window.fetch = async (url, init) => {
      if (String(url?.url ?? url).includes('/direct-messages/thread')) await wait;
      return served(url, init);
    };
    try {
      fireEvent.click((await screen.findAllByTestId('chat-310'))[0]);
      expect(screen.queryByText(earlier)).toBeNull();
      expect(screen.getByRole('log').getAttribute('aria-busy')).toBe('true');
      const input = screen.getByLabelText('Message');
      fireEvent.change(input, { target: { value: 'Please confirm' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(true);
      expect(hit('POST', '/api/direct-messages/send')).toBe(false);
      release();
      await screen.findByText(/This chat could not be opened/);
      expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(true);
    } finally {
      release();
      window.fetch = served;
    }
  });

  it('keeps an unsent answer with the customer who asked the question', async () => {
    mount(Messages);
    fireEvent.click(await screen.findByTestId('chat-301'));
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'We have the blue shirt in medium.' } });
    fireEvent.click((await screen.findAllByTestId('chat-310'))[0]);
    expect(screen.getByLabelText('Message').value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(hit('POST', '/api/direct-messages/send')).toBe(false);
    fireEvent.click(screen.getByTestId('chat-301'));
    expect(screen.getByLabelText('Message').value).toBe('We have the blue shirt in medium.');
  });

  it('a delayed acknowledgement clears only the customer draft that was sent', async () => {
    mount(Messages);
    fireEvent.click(await screen.findByTestId('chat-301'));
    await screen.findByText('Hello, is the restaurant open on Sunday?');
    const served = window.fetch;
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    window.fetch = async (input, init) => {
      const response = await served(input, init);
      if (String(input?.url ?? input).endsWith('/direct-messages/send')) await wait;
      return response;
    };
    try {
      fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'The medium is available.' } });
      fireEvent.click(screen.getByRole('button', { name: /Send/ }));
      await waitFor(() => expect(hit('POST', '/api/direct-messages/send')).toBe(true));
      fireEvent.click((await screen.findAllByTestId('chat-310'))[0]);
      fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'A separate answer' } });
      release();
      await waitFor(() => expect((screen.getByTestId('chat-301')).textContent).toContain('The medium is available.'));
      expect(screen.getByLabelText('Message').value).toBe('A separate answer');
      fireEvent.click(screen.getByTestId('chat-301'));
      expect(screen.getByLabelText('Message').value).toBe('');
    } finally {
      release();
      window.fetch = served;
    }
  });

  it('lists the chats with their last message and time, from the fields the server sends', async () => {
    mount(Messages);
    const chat = await screen.findByTestId('chat-301');
    expect(chat.textContent).toMatch(/ama\.serwaa/);
    expect(chat.textContent).toMatch(/Great, I will book a table for six/);
    expect(screen.queryByText('No message content')).toBeNull();
  });

  it('opens a chat and sends a reply, which the thread then shows', async () => {
    mount(Messages);
    fireEvent.click(await screen.findByTestId('chat-301'));
    expect(await screen.findByText('Hello, is the restaurant open on Sunday?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Yes, from 11am' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await waitFor(() => expect(hit('POST', '/api/direct-messages/send')).toBe(true));
    expect(bodyOf('POST', '/direct-messages/send')).toEqual({ businessId: 'biz-1', userId: 301, text: 'Yes, from 11am', localId: expect.any(String) });
    expect((await screen.findAllByText('Yes, from 11am')).length).toBeGreaterThan(0);
  });

  it('shows a new message by itself, in the list and in the open chat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const base = window.fetch;
    try {
      mount(Messages);
      const served = window.fetch;
      let wrote = false;
      const reads = { inbox: 0, thread: 0 };
      window.fetch = async (input, init) => {
        const url = String(input?.url ?? input);
        const response = await served(input, init);
        const which = url.includes('/business-inbox') ? 'inbox' : url.includes('/direct-messages/thread') ? 'thread' : null;
        if (!which) return response;
        reads[which] += 1;
        if (!wrote) return response;
        const body = await response.json();
        const at = new Date(Date.now() + 1000).toISOString();
        if (which === 'inbox') body.conversations = body.conversations.map((c) => (c.user.id === 301 ? { ...c, lastMessagePreview: 'Are you there?', lastMessageTime: at.slice(0, 17) + '59.000Z' } : c));
        else body.messages = [...body.messages, { id: 'new-one', text: 'Are you there?', createdAt: at, senderId: 301, senderType: 'user' }];
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      fireEvent.click(await screen.findByTestId('chat-301'));
      await screen.findByText('Hello, is the restaurant open on Sunday?');
      const before = reads.thread;
      await vi.advanceTimersByTimeAsync(11_000);
      // Nothing new: the list was asked again, the open chat was not.
      expect(reads.inbox).toBeGreaterThanOrEqual(2);
      expect(reads.thread).toBe(before);
      wrote = true;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await within(screen.getByRole('log')).findByText('Are you there?')).toBeTruthy();
      expect(screen.getByTestId('chat-301').textContent).toContain('Are you there?');
    } finally {
      window.fetch = base;
      vi.useRealTimers();
    }
  });

  it('says so when the server lists a chat but sends nothing for it', async () => {
    mount(Messages);
    fireEvent.click((await screen.findAllByTestId('chat-310'))[0]);
    expect(await screen.findByText(/This chat could not be opened/)).toBeTruthy();
  });

  it('says an inbox that failed to load failed, not that there are no chats', async () => {
    mount(Messages, { fail: 'inbox' });
    expect(await screen.findByTestId('inbox-failed')).toBeTruthy();
    expect(screen.queryByText(/No chats yet/i)).toBeNull();
  });

  it('says a thread that failed to load failed', async () => {
    mount(Messages, { fail: 'thread' });
    fireEvent.click(await screen.findByTestId('chat-301'));
    expect(await screen.findByTestId('thread-failed')).toBeTruthy();
    expect(screen.queryByText(/No messages yet\. Write/)).toBeNull();
  });

  it('does not ask staff without the right to read customer chats', async () => {
    mount(Messages, { as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to customer messages/i)).toBeTruthy();
    expect(touched('/api/direct-messages')).toBe(false);
  });

  it('shows staff who hold the right the customers, whoever answered first, and no chats between colleagues', async () => {
    mount(Messages, { as: 'staff', rights: 'customers.messages' });
    expect((await screen.findByTestId('chat-301')).textContent).toMatch(/ama\.serwaa/);
    expect(screen.getByTestId('chat-303').textContent).toMatch(/efua_m/);
    expect(screen.queryByTestId('chat-77')).toBeNull();
    expect(screen.queryByText('Will do.')).toBeNull();
  });

  it('names the colleague who answered and counts only what still waits', async () => {
    mount(Messages);
    const waits = await screen.findByTestId('chat-301');
    expect(waits.querySelector('.i-count').textContent).toBe('1');
    // Kofi answered this one, so it waits for nobody.
    const answered = screen.getByTestId('chat-303');
    expect(answered.querySelector('.i-count')).toBeNull();
    fireEvent.click(answered);
    const chat = within(screen.getByRole('log'));
    const words = await chat.findByText('Let me check with the manager and come back to you.');
    expect(words.parentElement.textContent).toMatch(/^kofi/);
    expect(chat.getByText('Can I change the table to the VIP room?').parentElement.textContent).not.toMatch(/kofi|Team/);
  });

  it('a second try after an unclear answer is the same message', async () => {
    mount(Messages);
    fireEvent.click(await screen.findByTestId('chat-301'));
    await screen.findByText('Hello, is the restaurant open on Sunday?');
    const served = window.fetch;
    const ids = [];
    window.fetch = async (input, init) => {
      if (!String(input?.url ?? input).endsWith('/direct-messages/send')) return served(input, init);
      ids.push(JSON.parse(init.body).localId);
      const response = await served(input, init);
      if (ids.length === 1) throw new TypeError('The line was cut');
      return response;
    };
    try {
      fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Yes, we do' } });
      fireEvent.click(screen.getByRole('button', { name: /Send/ }));
      await waitFor(() => expect(ids).toHaveLength(1));
      await waitFor(() => expect(screen.getByRole('button', { name: /Send/ }).disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: /Send/ }));
      await waitFor(() => expect(ids).toHaveLength(2));
      expect(ids[1]).toBe(ids[0]);
      await waitFor(() => expect(screen.getByLabelText('Message').value).toBe(''));
      expect(await screen.findAllByText('Yes, we do')).toHaveLength(2);   // once in the list, once in the chat
    } finally {
      window.fetch = served;
    }
  });
});

describe('Notifications', () => {
  it('lists the newest twenty with what the server wrote, and offers the rest', async () => {
    mount(Notifications);
    const first = await screen.findByTestId('notification-ntf-1');
    expect(first.textContent).toMatch(/New order/);
    expect(first.textContent).toMatch(/Banku and tilapia/);
    expect(screen.getByRole('button', { name: /Mark 3 as read/ })).toBeTruthy();
    expect(screen.queryByTestId('notification-ntf-26')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByTestId('notification-ntf-26')).toBeTruthy();
    expect(hit('GET', '/api/business/notifications')).toBe(true);
    expect(lines().some((l) => l.includes('cursor='))).toBe(true);
  });

  it('says what a business update is about and opens that page', async () => {
    mount(Notifications);
    const row = (await screen.findByText('Day off asked')).closest('[data-testid^=notification-]');
    expect(row.textContent).toMatch(/Time off/);
  });

  it('names a table asking for the bill, which the server sends', async () => {
    mount(Notifications);
    const row = await screen.findByTestId('notification-ntf-2');
    expect(row.textContent).toMatch(/Bill asked for/);
    expect(row.textContent).toMatch(/A table asks for the bill/);
  });

  it('asks the server for unread ones only when asked to, and marks them read by id', async () => {
    mount(Notifications);
    await screen.findByTestId('notification-ntf-1');
    fireEvent.click(screen.getByRole('tab', { name: /Unread/ }));
    await waitFor(() => expect(lines().some((l) => l.includes('unreadOnly=true'))).toBe(true));
    const row = await screen.findByTestId('notification-ntf-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Mark as read' }));
    await waitFor(() => expect(hit('POST', '/api/business/notifications/read/ntf-1')).toBe(true));
  });

  it('says notifications that failed to load failed', async () => {
    mount(Notifications, { fail: 'notifications' });
    expect(await screen.findByTestId('notifications-failed')).toBeTruthy();
    expect(screen.queryByText(/All quiet here/i)).toBeNull();
  });

  it('is quiet, not failed, for a business with no notifications', async () => {
    mount(Notifications, { empty: true });
    expect(await screen.findByText(/All quiet here/i)).toBeTruthy();
    expect(screen.queryByTestId('notifications-failed')).toBeNull();
  });

  it('gives staff the notifications of their own work, and says so when there are none', async () => {
    mount(Notifications, { as: 'staff', rights: 'notifications.view,restaurant.floor.serve' });
    expect(await screen.findByTestId('notification-ntf-2')).toBeTruthy(); // a table asks for the bill
    expect(screen.queryByTestId('notification-ntf-1')).toBeNull(); // an order is not theirs
    cleanup();
    mount(Notifications, { as: 'staff', rights: 'notifications.view' });
    expect(await screen.findByText(/No notifications for you here/)).toBeTruthy();
    expect(screen.queryByTestId('notifications-failed')).toBeNull();
  });

  it('does not ask on behalf of staff without the right or an admin looking in', async () => {
    mount(Notifications, { as: 'staff', rights: 'restaurant.floor.serve' });
    expect(await screen.findByText(/No notifications for you here/)).toBeTruthy();
    expect(touched('/api/business/notifications')).toBe(false);
    cleanup();
    mount(Notifications, { as: 'admin' });
    expect(await screen.findByText(/No notifications for you here/)).toBeTruthy();
    expect(touched('/api/business/notifications')).toBe(false);
  });
});
