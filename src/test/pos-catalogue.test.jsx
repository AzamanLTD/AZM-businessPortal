// The till with a large menu or shop, against the stand-in server
// (e2e/standin/counter.js): every page of the catalogue, pages that fail,
// search and scanning, and how often the server is asked after a sale.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { counterStandIn } from '../../e2e/standin/counter';
import { serve } from '../../e2e/standin/serve';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));
const phone = vi.hoisted(() => {
  const handlers = new Map();
  return {
    handlers,
    socket: { on: (e, h) => handlers.set(e, h), off: (e, h) => { if (handlers.get(e) === h) handlers.delete(e); } },
  };
});
vi.mock('@/lib/socket', () => ({ getSocket: () => phone.socket }));

const { default: POS, reconcileCart } = await import('@/pages/POS');

let sent = [];
function mount(search = '', change = () => {}, answer = null) {
  invalidatePermissionCache();
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  change(home.who.products);
  serve([...counter.routes, ...home.routes], { failing: home.failing });
  const served = window.fetch;
  sent = [];
  window.fetch = (input, init = {}) => {
    sent.push({ method: (init.method || 'GET').toUpperCase(), path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null });
    return served(input, init);
  };
  if (answer) interceptLists(answer);
  const auth = {
    user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><POS /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}
const item = (name) => screen.getAllByTestId('pos-item').find((b) => b.textContent.includes(name));
const orders = () => sent.filter((r) => r.method === 'POST' && r.path === '/api/business-os/pos/order');

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(() => { cleanup(); });

const lists = () => sent.filter((r) => r.path.startsWith('/api/business/products?'));
const find = () => screen.getByRole('textbox', { name: 'Search items' });
const type = (value) => fireEvent.change(find(), { target: { value } });
const enter = () => fireEvent.keyDown(find(), { key: 'Enter' });
/** Adds `n` priced products older than every seeded one, so they are on the last pages. */
const stocked = (n, over = {}) => (rows) => {
  const base = rows.find((p) => p.id === 'r3');
  for (let i = 1; i <= n; i += 1) {
    rows.push({ ...base, id: `x${i}`, name: `Shelf item ${i}`, sku: `X-${i}`, barcode: `77000${String(i).padStart(5, '0')}`,
      priceGhs: '10.00', stockQty: null, createdAt: new Date(Date.UTC(2020, 0, 1) - i * 60_000).toISOString(), ...over });
  }
};
/** Answers the product list with `answer(params)` when it gives something, else as the server does. */
function interceptLists(answer) {
  const next = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://stand-in.invalid');
    if (url.pathname !== '/api/business/products') return next(input, init);
    const given = await answer(url.searchParams);
    if (!given) return next(input, init);
    return new Response(JSON.stringify(given.body), { status: given.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  };
}
async function pay() {
  fireEvent.click(screen.getByRole('button', { name: /^Charge/ }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: /^Exact/ }));
  fireEvent.click(dialog.getByRole('button', { name: /Confirm payment/ }));
  await screen.findByTestId('receipt-total');
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
}

describe.each([['Eat', 'type=RESTAURANT&till=open'], ['Shop', 'type=RETAIL&till=open']])('a large catalogue: %s', (_, search) => {
  it('finds and rings up an item from the last page, and draws the rest a part at a time', async () => {
    mount(search, stocked(260));
    await waitFor(() => expect(lists()).toHaveLength(6));
    await waitFor(() => expect(screen.queryByTestId('pos-catalog-note')).toBeNull());
    expect(screen.getAllByTestId('pos-item')).toHaveLength(120);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getAllByTestId('pos-item')).toHaveLength(240);
    type('260 shelf');
    expect(screen.getAllByTestId('pos-item')).toHaveLength(1);
    enter();
    expect(find()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'One more Shelf item 260' })).toBeInTheDocument();
  });

  it('sells what arrived when a later page fails, says it is not all, and loads the rest on a second try', async () => {
    const lost = { on: true };
    mount(search, stocked(120), (params) => (lost.on && params.get('cursor') ? { status: 429, body: { success: false, message: 'Rate limit exceeded.' } } : null));
    await waitFor(() => expect(screen.getByTestId('pos-catalog-note')).toHaveTextContent('Only 50 items could be loaded; there are more.'));
    type('7700000120');
    enter();
    expect(toast.stop).toHaveBeenCalledWith('7700000120 is not among the 50 items loaded so far.');
    expect(screen.getByText('7700000120 is not among the 50 items loaded so far.')).toBeInTheDocument();
    lost.on = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByTestId('pos-catalog-note')).toBeNull());
    enter();
    expect(screen.getByRole('button', { name: 'One more Shelf item 120' })).toBeInTheDocument();
  });
});

describe('an answer that is not the catalogue', () => {
  it('is a failure with a way to try again, never an empty shop', async () => {
    let broken = true;
    mount('type=RETAIL&till=open', undefined, () => (broken ? { body: { success: true } } : null));
    expect(await screen.findByTestId('pos-products-failed')).toHaveTextContent('The products could not be loaded just now');
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
  });

  it('keeps the items and the basket when a refresh fails, and says how old they are', async () => {
    const { client } = mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(item('Kente strip scarf'));
    interceptLists(() => ({ status: 500, body: { success: false, message: 'Internal error' } }));
    await act(async () => { await client.invalidateQueries({ queryKey: ['pos-products'] }); });
    expect(await screen.findByTestId('pos-catalog-note')).toHaveTextContent(/Prices and stock could not be checked again/);
    expect(item('Kente strip scarf')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
  });

  it('does not take a line off the cart because part of the catalogue lacks it', () => {
    const cart = [{ id: 'gone', name: 'Gone', price: 5, qty: 1, most: 50 }];
    expect(reconcileCart(cart, [], { complete: false })).toEqual({ cart, notes: [] });
    expect(reconcileCart(cart, []).cart).toEqual([]);
  });
});

describe('scanning and searching', () => {
  it('says a code is unknown and selects it, so the next scan replaces it', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    type('9999999');
    enter();
    expect(toast.stop).toHaveBeenCalledWith('No item has the code or name 9999999.');
    expect([find().selectionStart, find().selectionEnd]).toEqual([0, 7]);
  });

  it('shows an item for a part of its code but never rings it up from that', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    type('04003');
    expect(screen.getAllByTestId('pos-item')).toHaveLength(1);
    enter();
    expect(screen.queryByRole('button', { name: /^Charge/ })).toBeNull();
  });

  it('asks which one when two items share a barcode', async () => {
    mount('type=RETAIL&till=open', stocked(2, { barcode: '5550001' }));
    await waitFor(() => expect(item('Shelf item 1')).toBeTruthy());
    type('5550001');
    enter();
    expect(toast.stop).toHaveBeenCalledWith('2 items have the code 5550001. Tap the right one.');
    expect(screen.getAllByTestId('pos-item')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Charge/ })).toBeNull();
  });

  it('a branch barcode on keyboard and paired phone needs a specific SKU and still respects the till scope', async () => {
    mount('type=RETAIL&till=open', rows => {
      stocked(2, { barcode: '5550001' })(rows);
      rows.find(p => p.id === 'x2').locationId = 'another-branch';
    });
    await waitFor(() => expect(item('Shelf item 1')).toBeTruthy());
    type('5550001');
    enter();
    act(() => phone.handlers.get('device_scan')({ kind: 'BARCODE', value: '5550001' }));
    expect(toast.stop).toHaveBeenCalledTimes(2);
    expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/exact SKU/));
    expect(toast.go).not.toHaveBeenCalled();
    type('X-2');
    enter();
    expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/sold at one branch/));
    expect(screen.queryByRole('button', { name: /^Charge/ })).toBeNull();
    type('X-1');
    enter();
    expect(screen.getByRole('button', { name: 'One more Shelf item 1' })).toBeInTheDocument();
  });

  it('never auto-adds the only visible match when a later page could contain another branch', async () => {
    mount('type=RETAIL&till=open', rows => {
      stocked(120)(rows);
      const first = rows.find(p => p.id === 'r1');
      Object.assign(rows.find(p => p.id === 'x120'), { barcode: first.barcode, locationId: 'another-branch' });
    }, params => params.get('cursor') ? { status: 429, body: { success: false } } : null);
    await waitFor(() => expect(screen.getByTestId('pos-catalog-note')).toHaveTextContent('Only 50 items could be loaded'));
    type('6291003040017');
    enter();
    act(() => phone.handlers.get('device_scan')({ kind: 'BARCODE', value: '6291003040017' }));
    expect(toast.stop).toHaveBeenCalledTimes(2);
    expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/catalogue is incomplete/));
    expect(toast.go).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Charge/ })).toBeNull();
  });

  it('does not say a scan was added when the cart already holds all that is left', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Shea butter 250g')).toBeTruthy());
    const scan = () => phone.handlers.get('device_scan')({ kind: 'BARCODE', value: '6291003040017', staffName: 'esi' });
    // Three scans before the screen is drawn again; two are left.
    act(() => { scan(); scan(); scan(); });
    expect(toast.go).toHaveBeenCalledTimes(2);
    expect(toast.stop).toHaveBeenCalledWith('Shea butter 250g: only 2 left, all in the cart');
    expect(screen.getByLabelText('2 in the cart')).toBeInTheDocument();
  });

  it('offers what a search finds in the other categories', async () => {
    mount('till=open');
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^Food and beverage/ }));
    type('kente');
    expect(screen.getByText('Nothing in Food and beverage')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 in all items' }));
    expect(item('Kente strip scarf')).toBeTruthy();
  });
});

describe('stock after a sale', () => {
  it('a long catalogue is not walked again: the units sold come off what is held', async () => {
    mount('type=RETAIL&till=open', stocked(260));
    await waitFor(() => expect(lists()).toHaveLength(6));
    await waitFor(() => expect(screen.queryByTestId('pos-catalog-note')).toBeNull());
    fireEvent.click(item('Kente strip scarf'));
    await pay();
    expect(item('Kente strip scarf')).toHaveTextContent('13 in stock');
    expect(lists()).toHaveLength(6);
  });

  it('a short one is asked for again, and shows the server’s count', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(item('Kente strip scarf'));
    await pay();
    await waitFor(() => expect(lists()).toHaveLength(2));
    await waitFor(() => expect(item('Kente strip scarf')).toHaveTextContent('13 in stock'));
  });
});
