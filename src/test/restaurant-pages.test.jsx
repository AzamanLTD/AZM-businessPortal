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
import { asNumber, cedi, counterOwns, failureText, moneyIn, tabTotal, tableState, usd } from '@/lib/restaurantModel';

import RestaurantKitchen, { TicketTimer } from '@/pages/RestaurantKitchen';
import RestaurantTables from '@/pages/RestaurantTables';
import RestaurantInventory from '@/pages/RestaurantInventory';
import Guests from '@/pages/Guests';
import Messages from '@/pages/Messages';
import Notifications from '@/pages/Notifications';

let sent = [];
/** "<status> <VERB> <path>" lines the stand-in recorded. */
const lines = () => window.__harnessRequests || [];
/** Whether this verb and path (the query is ignored) was asked. */
const hit = (verb, path) => lines().some((l) => { const [, v, p] = l.split(' '); return v === verb && p.split('?')[0] === path; });
/** Whether anything under this path (any verb) was asked. */
const touched = (fragment) => lines().some((l) => l.split(' ')[2]?.includes(fragment));
const bodyOf = (verb, path) => sent.find((s) => s.method === verb && s.url.split('?')[0].endsWith(path))?.body;

function mount(Page, { as = 'owner', rights, fail, empty = false, route = '/', extra = '' } = {}) {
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
  serve([unread, ...counter.routes, ...home.routes, ...mine.routes], { failing: home.failing });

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
            <Routes><Route path="*" element={<Page />} /></Routes>
          </MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

// The figure tile named so (a table's own status can read the same, e.g. Free).
const tile = (label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => { cleanup(); });

describe('what the pages share', () => {
  it('writes money in the currency it came in, from a number or an exact string', () => {
    expect(cedi(1250)).toBe('GH₵ 1,250.00');
    expect(cedi('25.50')).toBe('GH₵ 25.50');
    expect(usd(12.5)).toBe('$12.50');
    expect(moneyIn('95.00', 'GHS')).toBe('GH₵ 95.00');
    expect(moneyIn(6.5, 'USDC')).toBe('$6.50');
  });

  it('says nothing was sent with a dash, never a zero', () => {
    expect(cedi(null)).toBe('—');
    expect(usd(undefined)).toBe('—');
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
    mount(RestaurantKitchen);
    expect(await screen.findByText('#7')).toBeTruthy();
    expect(screen.getByText('Table 6')).toBeTruthy();
    expect(screen.getAllByText('Jollof rice with grilled chicken').length).toBeGreaterThan(0);
    await waitFor(() => expect(tile('Cooking now').textContent).toMatch(/3/));
    expect(tile('Cooking now').textContent).toMatch(/2 ready to serve/);
    expect(tile('Rush tickets').textContent).toMatch(/1/);
  });

  it('shows the served tickets on their own tab, from the status the server takes', async () => {
    mount(RestaurantKitchen);
    await screen.findByText('#7');
    fireEvent.click(screen.getByRole('tab', { name: /Served/ }));
    expect(await screen.findByText('Table 3')).toBeTruthy();
    expect(hit('GET', '/api/business-os/restaurant/kds')).toBe(true);
    expect(lines().some((l) => l.includes('kds?status=SERVED'))).toBe(true);
    expect(screen.queryByText('Start cooking')).toBeNull();
  });

  it('moves a ticket on with the bump route and an item with its own step', async () => {
    mount(RestaurantKitchen);
    await screen.findByText('#7');
    fireEvent.click(screen.getAllByText('Start cooking')[0]);
    await waitFor(() => expect(hit('POST', '/api/business-os/restaurant/kds/k1/bump')).toBe(true));
    fireEvent.click(screen.getAllByText('Start')[0]);
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/kds/k1/item-status')).toBe(true));
    expect(bodyOf('PATCH', '/kds/k1/item-status')).toEqual({ itemId: 'ki-k1-1', status: 'PREPARING' });
  });

  it('marks a line out only after saying the dish will be sold out, on the ticket\'s own line', async () => {
    mount(RestaurantKitchen);
    await screen.findByText('#7');
    fireEvent.click(screen.getAllByText('Out')[0]);
    const ask = await screen.findByTestId('out-dialog');
    expect(ask.textContent).toMatch(/marked sold out/);
    expect(hit('POST', '/api/business-os/restaurant/kds/k1/items/ki-k1-1/out')).toBe(false);
    fireEvent.click(within(ask).getByText('Mark out and sold out'));
    await waitFor(() => expect(hit('POST', '/api/business-os/restaurant/kds/k1/items/ki-k1-1/out')).toBe(true));
  });

  it('reads the kitchen hold from the kitchen settings', async () => {
    mount(RestaurantKitchen);
    expect((await screen.findByTestId('kitchen-hold')).textContent).toMatch(/Kitchen hold off/);
    expect(hit('GET', '/api/business-os/restaurant/kitchen/settings')).toBe(true);
    // No socket in the test: the board says it is checking, not live.
    expect(screen.getByTestId('kitchen-live').textContent).toMatch(/Checking every 15 s/);
  });

  it('lists only chefs and managers to give a ticket to, by their user name', async () => {
    mount(RestaurantKitchen);
    await screen.findByText('#7');
    const select = (await screen.findAllByLabelText(/Chef for ticket 7/))[0];
    const names = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(names).toContain('ama.owusu');
    expect(names).toContain('efua.mensah');
    expect(names).not.toContain('akosua.asante');
    expect(names.some((n) => n === '')).toBe(false);
  });

  it('says a board that failed failed, and no figure is a zero', async () => {
    mount(RestaurantKitchen, { fail: 'kitchen' });
    expect(await screen.findByTestId('kitchen-failed')).toBeTruthy();
    expect(screen.queryByText(/kitchen board is clear/i)).toBeNull();
    expect(tile('Longest wait').textContent).toMatch(/Could not be loaded just now/);
    expect(tile('Rush tickets').textContent).toMatch(/Could not be loaded just now/);
  });

  it('says figures that failed failed', async () => {
    mount(RestaurantKitchen, { fail: 'kdsstats' });
    await screen.findByText('#7');
    await waitFor(() => expect(tile('Cooking now').textContent).toMatch(/Could not be loaded just now/));
    expect(tile('Average prep time').textContent).toMatch(/Could not be loaded just now/);
  });

  it('gives staff who may only look no buttons, and does not ask for the staff list or the sold-out list', async () => {
    mount(RestaurantKitchen, { as: 'staff', rights: 'restaurant.kitchen.view' });
    await screen.findByText('#7');
    expect(screen.queryByText('Start cooking')).toBeNull();
    expect(screen.queryByText('Out')).toBeNull();
    expect(hit('GET', '/api/business-os/employees')).toBe(false);
    expect(touched('86ed-items')).toBe(false);
  });

  it('does not ask staff without the right, and names the right', async () => {
    mount(RestaurantKitchen, { as: 'staff', rights: 'orders.view' });
    expect(await screen.findByText(/do not have access to the kitchen/i)).toBeTruthy();
    expect(screen.getByText(/restaurant\.kitchen\.view/)).toBeTruthy();
    expect(touched('restaurant/kds')).toBe(false);
  });

  it('is a clear board, not a failure, for a business with no tickets', async () => {
    mount(RestaurantKitchen, { empty: true });
    expect(await screen.findByText(/kitchen board is clear/i)).toBeTruthy();
    expect(screen.queryByTestId('kitchen-failed')).toBeNull();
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

  it('shows a cedi tab in cedis and a dollar tab in dollars, from the tab already on the table', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByTestId('table-t6'));
    expect(await screen.findByText(/Jollof rice with grilled chicken/)).toBeTruthy();
    expect(screen.getByText('GH₵ 251.50')).toBeTruthy();
    fireEvent.click(screen.getByTestId('table-t4'));
    expect(await screen.findByText('$12.00')).toBeTruthy();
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

  it('sets the status of a table the floor plan is serving', async () => {
    mount(RestaurantTables);
    fireEvent.click(await screen.findByTestId('table-t1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Eating' }));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/tables/t1/status')).toBe(true));
    expect(bodyOf('PATCH', '/tables/t1/status')).toEqual({ status: 'EATING' });
  });

  it('keeps the waiting list on the server', async () => {
    mount(RestaurantTables);
    expect(await screen.findByText(/Ama Owusu party/)).toBeTruthy();
    expect(screen.getByText(/Efua Mensah and colleagues/)).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('party-wl-1')).getByRole('button', { name: 'Mark notified' }));
    await waitFor(() => expect(hit('PATCH', '/api/business-os/restaurant/waitlist/wl-1')).toBe(true));
    expect(bodyOf('PATCH', '/waitlist/wl-1')).toEqual({ status: 'NOTIFIED' });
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

  it('shows a dish\'s price in dollars beside its cost in cedis, and works out no margin', async () => {
    mount(RestaurantInventory);
    await screen.findByTestId('stock-inv-1');
    fireEvent.click(screen.getByRole('tab', { name: 'Recipes' }));
    const dish = await screen.findByTestId('dish-p1');
    expect(dish.textContent).toMatch(/\$6\.50/);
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
    const row = await screen.findByTestId('stock-inv-1');
    fireEvent.click(within(row).getByRole('button', { name: /Edit Chicken thighs/ }));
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
    const row = await screen.findByTestId('stock-inv-1');
    fireEvent.click(within(row).getByRole('button', { name: /Adjust Chicken thighs/ }));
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
    await waitFor(() => expect(tile('Guests on record').textContent).toMatch(/3/));
  });

  it('says plainly what it does not have, and invents none of it', async () => {
    mount(Guests);
    await screen.findByText('ama.serwaa');
    expect(screen.getByText(/Visits, spending and trust level are not available yet/)).toBeTruthy();
    expect(screen.queryByText(/USDC/)).toBeNull();
    expect(screen.queryByText(/GOLD|SILVER|BRONZE/)).toBeNull();
  });

  it('says a guest book that failed to load failed, and shows no zero', async () => {
    mount(Guests, { fail: 'guests' });
    expect(await screen.findByTestId('guests-failed')).toBeTruthy();
    expect(screen.queryByText(/No guests yet/i)).toBeNull();
    expect(tile('Guests on record').textContent).toMatch(/Could not be loaded just now/);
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
    expect(bodyOf('POST', '/direct-messages/send')).toEqual({ businessId: 'biz-1', userId: 301, text: 'Yes, from 11am' });
    expect((await screen.findAllByText('Yes, from 11am')).length).toBeGreaterThan(0);
  });

  it('says so when the server lists a chat but sends nothing for it', async () => {
    mount(Messages);
    fireEvent.click((await screen.findAllByTestId('chat-77'))[0]);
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

  it('shows staff who hold the right the chats (and, as the server does, names the starter of a chat they did not start)', async () => {
    mount(Messages, { as: 'staff', rights: 'customers.messages' });
    expect((await screen.findAllByTestId('chat-20')).length).toBeGreaterThan(0);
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

  it('does not ask for the owner\'s notifications on behalf of staff or an admin looking in', async () => {
    mount(Notifications, { as: 'staff', rights: 'notifications.view' });
    expect(await screen.findByText(/Notifications go to the owner/)).toBeTruthy();
    expect(touched('/api/business/notifications')).toBe(false);
    cleanup();
    mount(Notifications, { as: 'admin' });
    expect(await screen.findByText(/Notifications go to the owner/)).toBeTruthy();
    expect(touched('/api/business/notifications')).toBe(false);
  });
});
