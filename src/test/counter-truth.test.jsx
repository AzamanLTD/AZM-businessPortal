// The restaurant counter against the server as it really answers.
//
// The stand-in server below keeps tabs in memory and answers in the real
// routes' shapes with the real routes' refusals (each named beside it).
// Nothing mocks the portal's own API client: requests go down to fetch.
//
// The page this replaces could not open a tab (its guest search sent a
// parameter the server ignores), read one tab's answer wrongly, sent the
// kitchen a ticket the server cannot take, and had no way to take cash.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { OpenTabDialog } from '@/components/counter/CounterDialogs';
import Counter from '@/pages/DineInV2';
import { CediRateProvider } from '@/lib/CediRate';

const OWNER_ID = 20;
const BUSINESS = { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };

const PRODUCTS = [
  { id: 'p1', name: 'Jollof rice', category: 'FOOD', priceUsdc: '6.50000000', priceGhs: '95.00', imageUrls: [], isActive: true, isAvailable: true },
  { id: 'p2', name: 'Waakye special', category: 'FOOD', priceUsdc: '5.00000000', priceGhs: '70.00', imageUrls: [], isActive: true, isAvailable: true },
  { id: 'p5', name: 'Red red', category: 'FOOD', priceUsdc: '4.50000000', priceGhs: null, imageUrls: [], isActive: true, isAvailable: true },   // no confirmed cedi price
  { id: 'p7', name: 'Sobolo', category: 'BEVERAGE', priceUsdc: '1.50000000', priceGhs: '18.00', imageUrls: [], isActive: true, isAvailable: true },
  { id: 'p9', name: 'Banku', category: 'FOOD', priceUsdc: '3.00000000', priceGhs: '40.00', imageUrls: [], isActive: true, isAvailable: true,
    variants: [{ name: 'Size', options: [{ name: 'Small', priceDeltaGhs: '0.00' }, { name: 'Large', priceDeltaGhs: '15.00' }] }],
    modifierGroups: [{ name: 'Extras', maxSelection: 2, options: [{ name: 'Egg', priceDeltaGhs: '3.50' }, { name: 'Shito', priceDeltaGhs: '2.00' }] }] },
];
const PEOPLE = [
  { id: 301, username: 'ama', azamanId: 'AZM-AMA' }, { id: 302, username: 'yaw', azamanId: 'AZM-YAW' }, { id: 304, username: 'kwesi', azamanId: 'AZM-KWESI' },
];
const TABLES = [{ id: 't4', locationId: 'loc-1', label: 'Table 4' }, { id: 'tv', locationId: 'loc-1', label: 'VIP Room' }];
const LEVY = { id: 'tax-1', name: 'Levies', type: 'PERCENTAGE', value: '2.5', isDefault: true };

const cedi = (p) => `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
const pesewas = (t) => { const [w, f = ''] = String(t).split('.'); return BigInt(w) * 100n + BigInt((f + '00').slice(0, 2)); };

let asked; let tabs; let seq; let serverOptions;

function line(tab, product, quantity) {
  seq += 1;
  return tab.currency === 'GHS'
    ? { id: `i${seq}`, productId: product.id, name: product.name, quantity, unitPriceGhs: product.priceGhs, lineTotalGhs: cedi(pesewas(product.priceGhs) * BigInt(quantity)), unitPriceUsdc: '0', lineTotalUsdc: '0' }
    : { id: `i${seq}`, productId: product.id, name: product.name, quantity, unitPriceGhs: null, lineTotalGhs: null, unitPriceUsdc: product.priceUsdc, lineTotalUsdc: (Number(product.priceUsdc) * quantity).toFixed(8) };
}
function tabRow(over) {
  seq += 1;
  return { id: `tab-${seq}`, businessProfileId: 'biz-1', locationId: 'loc-1', tableId: null, customerId: 301, status: 'OPEN', openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    currency: null, subtotalUsdc: '0', taxTotalUsdc: '0', grandTotalUsdc: '0', items: [], billRequestedAt: null, ...over };
}

/** A server for one person. `rights` null is the owner. */
function serve({ rights = null, failing = [], refuseItem = null, dropCashOnce = false, menuPage } = {}) {
  serverOptions = { dropCashOnce };
  const owner = rights === null;
  const holds = (...keys) => owner || keys.some((k) => rights.includes(k));
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const no = (message, status = 400, code) => json(status, { success: false, ...(code ? { code } : {}), message });
  const person = (id) => PEOPLE.find((p) => p.id === id) || null;
  const dineIn = (fn) => (...a) => (holds('restaurant.dinein.manage') ? fn(...a) : no('You do not have permission for this.', 403));

  const routes = [
    ['GET', /^\/api\/business-os\/employees\/me$/, () => json(200, owner ? { success: true, employee: null } : { success: true, employee: { id: 'e1', role: 'WAITER', effectivePermissions: rights } })],
    // GET /api/dine-in/tabs — { success, tabs } with items and customer, and NO table label
    ['GET', /^\/api\/dine-in\/floor\/handovers$/, dineIn(() => json(200, { success: true, offers: [], eligible: [], review: [] }))],
    ['GET', /^\/api\/dine-in\/tabs$/, dineIn(() => (failing.includes('tabs') ? no('Internal error', 500)
      : json(200, { success: true, tabs: tabs.filter((t) => ['OPEN', 'FINALIZED'].includes(t.status)).map((t) => ({ ...t, customer: person(t.customerId), invoice: null })) })))],
    ['GET', /^\/api\/dine-in\/guests$/, dineIn(() => json(200, { success: true, guests: [...new Set(tabs.map((t) => t.customerId))].map(person) }))],
    // GET /api/dine-in/tabs/:id — { success, tab } with the table
    ['GET', /^\/api\/dine-in\/tabs\/([^/]+)$/, dineIn((m) => {
      const tab = tabs.find((t) => t.id === m[1]);
      return json(200, { success: true, tab: tab ? { ...tab, customer: person(tab.customerId), table: TABLES.find((t) => t.id === tab.tableId) || null } : null });
    })],
    // POST /api/dine-in/tabs — the raw tab; a customer by exact AZM-ID; one open tab each
    ['POST', /^\/api\/dine-in\/tabs$/, dineIn((m, body) => {
      // walkIn: a tab with no customer, in cedis, named by guestLabel or its table (dineInService.openTab)
      if (body.walkIn === true) {
        if (body.customerAzamanId) return no('A walk-in tab has no customer. Send walkIn or customerAzamanId, not both.', 400, 'WALK_IN_WITH_CUSTOMER');
        if (body.currency !== 'GHS') return no('A walk-in tab is paid in cash, in cedis. Open it in GHS.', 400, 'WALK_IN_GHS_ONLY');
        const label = String(body.guestLabel || '').trim() || TABLES.find((t) => t.id === body.tableId)?.label;
        if (!label) return no('A walk-in tab needs a guest name, or a table that has a label.', 400, 'WALK_IN_LABEL_REQUIRED');
        const tab = tabRow({ customerId: null, guestLabel: label, locationId: body.locationId || null, tableId: body.tableId || null, currency: 'GHS', openedAt: new Date().toISOString() });
        tabs.unshift(tab);
        return json(201, tab);
      }
      const customer = PEOPLE.find((p) => p.azamanId === body.customerAzamanId);
      if (!customer) return no(`No customer found with AZM-ID: ${body.customerAzamanId}`);
      if (tabs.some((t) => t.customerId === customer.id && t.status === 'OPEN')) return no('Customer already has an open tab at this business.');
      const tab = tabRow({ customerId: customer.id, locationId: body.locationId || null, tableId: body.tableId || null, currency: body.currency === 'GHS' ? 'GHS' : null, openedAt: new Date().toISOString() });
      tabs.unshift(tab);
      return json(201, tab);
    })],
    // POST /api/dine-in/tabs/:id/items — the raw line; the server prices it
    ['POST', /^\/api\/dine-in\/tabs\/([^/]+)\/items$/, dineIn((m, body) => {
      const tab = tabs.find((t) => t.id === m[1]);
      if (!tab || tab.status !== 'OPEN') return no('Cannot mutate a tab that is not OPEN.');
      const product = PRODUCTS.find((p) => p.id === body.productId);
      if (!product) return no('Product not found or unavailable.');
      if (refuseItem === product.id || (tab.currency === 'GHS' && !product.priceGhs)) {
        return no('This item has no confirmed GHS price. Set one before adding it to a cedi tab.', 422, 'GHS_PRICE_UNAVAILABLE');
      }
      const item = line(tab, product, body.quantity);
      tab.items.push(item);
      return json(200, item);
    })],
    ['POST', /^\/api\/dine-in\/tabs\/([^/]+)\/finalize$/, dineIn((m) => {
      const tab = tabs.find((t) => t.id === m[1]);
      Object.assign(tab, { status: 'FINALIZED', subtotalUsdc: '12.00000000', taxTotalUsdc: '0.30000000', grandTotalUsdc: '12.30000000' });
      return json(200, tab);
    })],
    // GET /api/business/products — a menu or retail view right, else 403
    ['GET', /^\/api\/business\/products$/, () => (holds('restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage')
      ? json(200, { success: true, products: PRODUCTS, hasMore: false, nextCursor: null }) : no('You do not own a business profile.', 403))],
    ['GET', /^\/api\/business\/locations$/, () => (holds('locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage')
      ? json(200, { success: true, locations: [{ id: 'loc-1', name: 'Osu branch' }] }) : no('You do not have permission for this.', 403))],
    ['GET', /^\/api\/business\/locations\/([^/]+)\/tables$/, () => json(200, { success: true, tables: TABLES })],
    // GET /api/business-os/tax-presets — invoices.view, invoices.manage or settings.manage (businessTaxPresetCanonicalRoutes.js)
    ['GET', /^\/api\/business-os\/tax-presets$/, () => (holds('invoices.view', 'invoices.manage', 'settings.manage') ? json(200, { success: true, presets: [LEVY] }) : no('You do not have permission to perform this action. Required: invoices.view or invoices.manage or settings.manage', 403))],
    // POST /api/business-os/restaurant/kds — restaurant.kitchen.manage; items by productId
    ['POST', /^\/api\/business-os\/restaurant\/kds$/, (m, body) => {
      if (!holds('restaurant.kitchen.manage')) return no('You do not have permission for this.', 403);
      if (!(body.items || []).every((i) => PRODUCTS.some((p) => p.id === i.productId))) return no('Product not found for this business');
      return json(201, { success: true, order: { id: 'k12', ticketNumber: 12, status: 'NEW', items: body.items } });
    }],
    // POST /api/business-os/pos/cash-close-tab — orders.manage; OPEN tab; tax added; short cash refused
    ['POST', /^\/api\/business-os\/pos\/cash-close-tab$/, (m, body) => {
      if (!holds('orders.manage')) return no('You do not have permission for this.', 403);
      const tab = tabs.find((t) => t.id === body.tabId);
      const answer = () => json(200, { success: true, tab, currency: 'GHS', subtotal: Number(tab.subtotalGhs), taxTotal: Number(tab.taxTotalGhs), grandTotal: Number(tab.grandTotalGhs), change: Number(cedi(pesewas(tab.cashReceived) - pesewas(tab.grandTotalGhs))) });
      if (tab.idempotencyKey && tab.idempotencyKey === body.idempotencyKey) return answer();
      if (tab.status !== 'OPEN') return no(`Tab is ${tab.status}, not OPEN.`, 409, 'TAB_ALREADY_CLOSED');
      const subtotal = tab.items.reduce((s, i) => s + pesewas(i.lineTotalGhs), 0n);
      const tax = ((subtotal * 250_000_000n + 5_000n) / 10_000n + 500_000n) / 1_000_000n;   // 2.5%, to 8 places then the pesewa, half up
      const cash = pesewas(body.cashReceived);
      if (cash < subtotal + tax) return no('Insufficient cash received.', 400, 'INSUFFICIENT_CASH');
      Object.assign(tab, { status: 'PAID', paymentMethod: 'CASH', idempotencyKey: body.idempotencyKey, subtotalGhs: cedi(subtotal), taxTotalGhs: cedi(tax), grandTotalGhs: cedi(subtotal + tax), cashReceived: cedi(cash) });
      return answer();
    }],
  ];

  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const full = String(typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    const path = full.split('?')[0];
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    asked.push({ method, path, full, body });
    if (menuPage && path === '/api/business/products') return menuPage(new URL(full, 'http://localhost').searchParams, json);
    for (const [verb, pattern, answer] of routes) {
      const m = verb === method ? pattern.exec(path) : null;
      if (!m) continue;
      const response = answer(m, body || {});
      // The close went through on the server, but its answer never arrived.
      if (path.endsWith('/cash-close-tab') && serverOptions.dropCashOnce) { serverOptions.dropCashOnce = false; throw new TypeError('Failed to fetch'); }
      return response;
    }
    return json(404, { success: false, message: 'Not found' });
  }));
}

function open({ as = 'owner' } = {}) {
  const user = { id: as === 'owner' ? OWNER_ID : 77, username: as === 'owner' ? 'abby' : 'kofi', role: 'USER' };
  const auth = { user, bizProfile: BUSINESS, isAdmin: false, isAdminView: false, isOwner: as === 'owner', authed: true, loading: false };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><CediRateProvider rate={10}><Counter /></CediRateProvider></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const posts = (fragment) => asked.filter((a) => a.method === 'POST' && a.path.includes(fragment));
const askedFor = (fragment) => asked.some((a) => a.path.includes(fragment));
const pick = async (tab) => { fireEvent.click(await screen.findByTestId(`tab-card-${tab.id}`)); await screen.findByTestId('tab-panel'); };
const add = (name, times = 1) => { for (let i = 0; i < times; i += 1) fireEvent.click(screen.getByRole('button', { name: `Add ${name}` })); };

let cashTab; let appTab;

beforeEach(() => {
  asked = []; seq = 0;
  invalidatePermissionCache();
  cashTab = tabRow({ customerId: 301, tableId: 'tv', currency: 'GHS' });
  cashTab.items.push(line(cashTab, PRODUCTS[0], 2));                                   // 2 × Jollof = 190.00
  appTab = tabRow({ customerId: 302, tableId: 't4', currency: null, billRequestedAt: new Date(Date.now() - 3 * 60_000).toISOString() });
  appTab.items.push(line(appTab, PRODUCTS[0], 1));
  tabs = [cashTab, appTab];
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('finding dishes on a large menu', () => {
  it('finds the 601st dish with reversed search words without drawing the whole menu', async () => {
    serve({ menuPage: (params, json) => {
      const page = Number(params.get('cursor'));
      return json(200, page === 12 ? { products: [PRODUCTS[1]], hasMore: false } : {
        products: Array.from({ length: 50 }, (_, i) => ({ ...PRODUCTS[0], id: 'dish-' + (page * 50 + i) })),
        hasMore: true, nextCursor: String(page + 1),
      });
    } });
    open();
    await screen.findByTestId('menu-item-dish-0');
    expect(await screen.findByText('Show more items (481 left)')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-item-p2')).toBeNull();
    const showSearch = screen.queryByRole('button', { name: 'Find an item' });
    if (showSearch) fireEvent.click(showSearch);
    fireEvent.change(screen.getByLabelText('Find an item'), { target: { value: 'special waakye' } });
    expect(await screen.findByTestId('menu-item-p2')).toBeInTheDocument();
  });

  it('keeps earlier dishes and retries when the next cursor is missing', async () => {
    let complete = false;
    serve({ menuPage: (_, json) => json(200, { products: complete ? PRODUCTS : [PRODUCTS[0]], hasMore: !complete }) });
    open();
    expect(await screen.findByText('Only part of the menu loaded.')).toBeInTheDocument();
    expect(screen.getByTestId('menu-item-p1')).toBeInTheDocument();
    complete = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('menu-item-p2')).toBeInTheDocument();
    expect(screen.queryByText('Only part of the menu loaded.')).toBeNull();
  });

  it('refuses a malformed first page without telling the team its menu is empty', async () => {
    serve({ menuPage: (_, json) => json(200, { success: true }) });
    open();
    expect(await screen.findByTestId('menu-failed')).toBeInTheDocument();
    expect(screen.queryByText('No items on the menu yet')).toBeNull();
  });
});

describe('the order line', () => {
  it('keeps a handover review available to the owner at the counter', async () => {
    serve();
    open();
    expect(await screen.findByText('No handovers waiting.')).toBeTruthy();
    expect(askedFor('/dine-in/floor/handovers')).toBe(true);
  });

  it('shows each open tab with its table\'s own name, the table that asked for the bill first', async () => {
    serve();
    open();
    const cards = await screen.findAllByRole('listitem');
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual([`tab-card-${appTab.id}`, `tab-card-${cashTab.id}`]);
    // The list carries only the table's id; the label comes from the branch's tables.
    await waitFor(() => expect(cards[1].textContent).toContain('VIP Room'));
    expect(cards[0].textContent).toContain('Asked for the bill');
    expect(cards[0].textContent).toContain('Pays in app');
    expect(cards[1].textContent).toContain('GH₵ 190.00');
    expect(cards[1].textContent).toContain('Cash');
  });

  it('says the tabs are not known when they fail to load, not that there are none', async () => {
    serve({ failing: ['tabs'] });
    open();
    expect(await screen.findByTestId('order-line-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('order-line-empty')).toBeNull();
  });
});

describe('the menu', () => {
  // This replaces DineInV2.realtime.contract.test.js, which pinned the old
  // page's source text. The rule it protected is kept and tested as
  // behaviour: the menu follows the PICKED tab's branch, never the branch
  // being chosen in the open-a-tab form.
  it('is the picked tab\'s branch\'s menu, and the open-a-tab form does not change it', async () => {
    serve();
    open();
    await screen.findAllByRole('listitem');
    await waitFor(() => expect(asked.some((a) => a.full === '/api/business/products?limit=50&isActive=true')).toBe(true));

    await pick(cashTab);
    await waitFor(() => expect(asked.some((a) => a.full === '/api/business/products?limit=50&isActive=true&locationId=loc-1')).toBe(true));

    const before = asked.filter((a) => a.path === '/api/business/products').length;
    fireEvent.click(screen.getByTestId('open-tab'));
    // The business has one branch, so it is taken without a question.
    await waitFor(() => expect(asked.filter((a) => a.path === '/api/business/locations/loc-1/tables').length).toBeGreaterThan(0));
    expect(asked.filter((a) => a.path === '/api/business/products').length).toBe(before);
  });
});

describe('taking an order on a cedi tab', () => {
  it('adds the round to the tab with the note, never sends a price, and makes no second kitchen ticket', async () => {
    serve();
    open();
    await pick(cashTab);
    await screen.findByRole('button', { name: 'Add Waakye special' });
    add('Waakye special', 2); add('Sobolo');

    // Not on the tab yet: it is this round, and what is due is not shown beside it.
    expect(screen.getByTestId('round-subtotal').textContent).toBe('GH₵ 158.00');
    expect(screen.getByTestId('tab-subtotal').textContent).toBe('GH₵ 190.00');
    expect(screen.queryByTestId('tab-due')).toBeNull();

    fireEvent.change(screen.getByLabelText('Note for the kitchen'), { target: { value: ' no pepper ' } });
    fireEvent.click(screen.getByTestId('add-and-send'));
    await waitFor(() => expect(posts('/items')).toHaveLength(2));

    const items = posts('/items');
    expect(items.map((p) => [p.body.productId, p.body.quantity])).toEqual([['p2', 2], ['p7', 1]]);
    for (const p of items) { expect(p.body.unitPriceUsdc).toBeUndefined(); expect(p.body.priceGhs).toBeUndefined(); }

    // The kitchen reads the note on the dish; the server makes the ticket when the dish goes on.
    expect(items.map((p) => p.body.note)).toEqual(['no pepper', 'no pepper']);

    // Now it is on the tab, the round is empty, and what is due is shown with tax.
    await waitFor(() => expect(screen.getByTestId('tab-subtotal').textContent).toBe('GH₵ 348.00'));
    expect(screen.queryByTestId('tab-round')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('tab-due').textContent).toBe('GH₵ 356.70'));   // 348.00 + 2.5% = 8.70
    expect(posts('/restaurant/kds')).toHaveLength(0);
  });

  it('asks for the size and the extras of a dish one at a time, and sends what was chosen', async () => {
    serve();
    open();
    await pick(cashTab);
    await screen.findByRole('button', { name: 'Add Banku' });
    add('Banku');
    const asked1 = await screen.findByTestId('choose-options');
    expect(asked1).toHaveTextContent('Size');
    expect(asked1).not.toHaveTextContent('Egg');
    fireEvent.click(within(asked1).getByRole('button', { name: /Large/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Egg/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add to the round · GH₵ 58\.50/ }));   // 40 + 15 + 3.50
    // The same dish in another size is its own line.
    add('Banku');
    fireEvent.click(await screen.findByRole('button', { name: /^Small/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add to the round · GH₵ 40\.00/ }));
    expect(screen.getAllByTestId('round-line-p9')).toHaveLength(2);
    expect(screen.getByTestId('round-subtotal').textContent).toBe('GH₵ 98.50');

    fireEvent.click(screen.getByTestId('add-and-send'));
    await waitFor(() => expect(posts('/items')).toHaveLength(2));
    expect(posts('/items').map((p) => p.body.selection)).toEqual([{ Size: 'Large', Extras: ['Egg'] }, { Size: 'Small' }]);
  });

  it('shows an item with no cedi price as not sellable on a cedi tab, and sellable on a USDC one', async () => {
    serve();
    open();
    await pick(cashTab);
    expect(await screen.findByTestId('menu-item-p5-why')).toHaveTextContent('No cedi price set');
    expect(screen.queryByRole('button', { name: 'Add Red red' })).toBeNull();

    fireEvent.click(screen.getByTestId(`tab-card-${appTab.id}`));
    expect(await screen.findByRole('button', { name: 'Add Red red' })).toBeEnabled();
  });

  it('when the server refuses one item, keeps the ones before it on the tab and the rest on the round', async () => {
    serve({ refuseItem: 'p7' });
    open();
    await pick(cashTab);
    await screen.findByRole('button', { name: 'Add Waakye special' });
    add('Waakye special'); add('Sobolo');
    fireEvent.click(screen.getByTestId('add-and-send'));

    await waitFor(() => expect(screen.getByTestId('tab-subtotal').textContent).toBe('GH₵ 260.00'));   // 190 + 70; the Sobolo is not on it
    expect(screen.getByTestId('round-line-p7')).toBeInTheDocument();
    expect(screen.queryByTestId('round-line-p2')).toBeNull();
  });
});

describe('taking cash', () => {
  const openCash = async () => {
    await pick(cashTab);
    fireEvent.click(await screen.findByTestId('close-with-cash'));
    return screen.findByLabelText('Cash received (GH₵)');
  };

  it('shows what is due with tax, refuses short cash before asking, and records the server\'s figures', async () => {
    serve();
    open();
    const cash = await openCash();
    await waitFor(() => expect(screen.getByTestId('cash-due').textContent).toBe('GH₵ 194.75'));   // 190.00 + 4.75

    fireEvent.change(cash, { target: { value: '194.74' } });
    expect(screen.getByTestId('cash-short')).toBeInTheDocument();
    expect(screen.getByTestId('cash-confirm')).toBeDisabled();

    fireEvent.change(cash, { target: { value: '200' } });
    expect(screen.getByTestId('cash-change').textContent).toContain('GH₵ 5.25');
    fireEvent.click(screen.getByTestId('cash-confirm'));

    const result = await screen.findByTestId('cash-result');
    expect(within(result).getByTestId('cash-result-total').textContent).toBe('GH₵ 194.75');
    expect(within(result).getByTestId('cash-result-change').textContent).toBe('GH₵ 5.25');

    const sent = posts('/cash-close-tab')[0].body;
    expect(sent).toMatchObject({ tabId: cashTab.id, cashReceived: '200.00', currency: 'GHS' });
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    // The portal sends the cash, never a total: the server decides what is owed.
    expect(Object.keys(sent).sort()).toEqual(['cashReceived', 'currency', 'idempotencyKey', 'tabId']);
    expect(cashTab.status).toBe('PAID');
  });

  it('when the answer is lost, asks again with the SAME key, so the payment is recorded once', async () => {
    serve({ dropCashOnce: true });
    open();
    const cash = await openCash();
    fireEvent.change(cash, { target: { value: '200' } });
    fireEvent.click(screen.getByTestId('cash-confirm'));

    expect(await screen.findByTestId('cash-problem')).toHaveTextContent(/did not hear back/i);
    expect(screen.queryByTestId('cash-result')).toBeNull();

    fireEvent.click(screen.getByTestId('cash-confirm'));
    expect(await screen.findByTestId('cash-result')).toBeInTheDocument();
    const [first, second] = posts('/cash-close-tab');
    expect(second.body.idempotencyKey).toBe(first.body.idempotencyKey);
    expect(screen.getByTestId('cash-result-change').textContent).toBe('GH₵ 5.25');
  });

  it('a different cash amount is a different request, with a different key', async () => {
    serve({ dropCashOnce: true });
    open();
    const cash = await openCash();
    fireEvent.change(cash, { target: { value: '200' } });
    fireEvent.click(screen.getByTestId('cash-confirm'));
    await screen.findByTestId('cash-problem');
    fireEvent.change(cash, { target: { value: '250' } });
    fireEvent.click(screen.getByTestId('cash-confirm'));
    await waitFor(() => expect(posts('/cash-close-tab')).toHaveLength(2));
    const [first, second] = posts('/cash-close-tab');
    expect(second.body.idempotencyKey).not.toBe(first.body.idempotencyKey);
  });
});

describe('a tab paid in the app', () => {
  it('has no cash close; the bill is sent to the guest and the tab waits for them', async () => {
    serve();
    open();
    await pick(appTab);
    expect(screen.queryByTestId('close-with-cash')).toBeNull();
    fireEvent.click(await screen.findByTestId('send-bill'));
    await waitFor(() => expect(posts('/finalize')).toHaveLength(1));
    expect(await screen.findByTestId('tab-awaiting-app')).toBeInTheDocument();
    // A tab kept in dollars has no cedi figure on the server: a dash, never a conversion.
    expect(screen.getByTestId('tab-bill').textContent).toBe('—');
    expect(screen.queryByTestId('send-bill')).toBeNull();
  });
});

describe('opening a tab', () => {
  it('opens it in cedis for cash by default, by the guest\'s AZM-ID, and shows the server\'s refusal as it is', async () => {
    serve();
    open();
    fireEvent.click(await screen.findByTestId('open-tab'));
    const guest = await screen.findByLabelText("Guest's AZM-ID");

    fireEvent.change(guest, { target: { value: 'AZM-NOBODY' } });
    fireEvent.click(screen.getByTestId('open-tab-submit'));
    expect(await screen.findByTestId('open-tab-error')).toHaveTextContent('No customer found with AZM-ID: AZM-NOBODY');

    fireEvent.change(guest, { target: { value: 'AZM-KWESI' } });
    fireEvent.click(screen.getByTestId('open-tab-submit'));
    await waitFor(() => expect(posts('/api/dine-in/tabs').filter((p) => p.path === '/api/dine-in/tabs')).toHaveLength(2));
    const sent = posts('/api/dine-in/tabs').filter((p) => p.path === '/api/dine-in/tabs')[1].body;
    expect(sent).toMatchObject({ customerAzamanId: 'AZM-KWESI', currency: 'GHS' });

    // The new tab is picked and is a cash tab.
    const panel = await screen.findByTestId('tab-panel');
    await waitFor(() => expect(panel.textContent).toContain('@kwesi'));
    expect(panel.textContent).toContain('Cash, in cedis');
  });

  it('offers no USDC tab: every tab the owner opens is in cedis', async () => {
    serve();
    open();
    fireEvent.click(await screen.findByTestId('open-tab'));
    fireEvent.change(await screen.findByLabelText("Guest's AZM-ID"), { target: { value: 'AZM-KWESI' } });
    expect(screen.queryByTestId('pay-USDC')).toBeNull();
    expect(screen.getByRole('dialog').textContent).not.toMatch(/USDC|\$/);
    fireEvent.click(screen.getByTestId('open-tab-submit'));
    await waitFor(() => expect(posts('/api/dine-in/tabs').some((p) => p.body?.customerAzamanId === 'AZM-KWESI')).toBe(true));
    expect(posts('/api/dine-in/tabs').find((p) => p.body?.customerAzamanId === 'AZM-KWESI').body).toMatchObject({ currency: 'GHS' });
  });
});

describe('a walk-in guest', () => {
  it('opens a cedi tab with no AZM-ID, by the name given, and the line and ticket call it by that name', async () => {
    serve();
    open();
    fireEvent.click(await screen.findByTestId('open-tab'));
    fireEvent.click(await screen.findByTestId('who-WALK_IN'));
    // No AZM-ID is asked for, and nothing can be opened without a name or a table.
    expect(screen.queryByLabelText("Guest's AZM-ID")).toBeNull();
    expect(screen.queryByTestId('pay-USDC')).toBeNull();
    expect(screen.getByTestId('open-tab-submit')).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Guest's name"), { target: { value: 'Esi at the bar' } });
    fireEvent.click(screen.getByTestId('open-tab-submit'));

    await waitFor(() => expect(posts('/api/dine-in/tabs').filter((p) => p.path === '/api/dine-in/tabs')).toHaveLength(1));
    const sent = posts('/api/dine-in/tabs')[0].body;
    expect(sent).toMatchObject({ walkIn: true, guestLabel: 'Esi at the bar', currency: 'GHS' });
    expect(sent).not.toHaveProperty('customerAzamanId');

    const panel = await screen.findByTestId('tab-panel');
    await waitFor(() => expect(panel.textContent).toContain('Esi at the bar'));
    expect(panel.textContent).toContain('Walk-in, cash in cedis');
    // In the line after the table that asked for the bill.
    await waitFor(() => expect(screen.getAllByRole('listitem').map((c) => c.textContent).some((t) => t.includes('Esi at the bar') && t.includes('Walk-in · 0 items'))).toBe(true));
  });

  it('with two branches, asks which one before it offers a table', async () => {
    const onLocation = vi.fn();
    render(<OpenTabDialog open onClose={() => {}} onOpen={vi.fn()} busy={false} error={null} pastGuests={[]} locationsRefused={false} tables={[]} tablesLoading={false}
      locations={[{ id: 'loc-1', name: 'Osu branch' }, { id: 'loc-2', name: 'Tema branch' }]} onLocation={onLocation} />);
    fireEvent.click(await screen.findByTestId('who-WALK_IN'));
    const branch = await screen.findByLabelText('Branch');
    expect(within(branch).getAllByRole('option').map((o) => o.textContent)).toEqual(['No branch', 'Osu branch', 'Tema branch']);
    fireEvent.change(branch, { target: { value: 'loc-2' } });
    expect(onLocation).toHaveBeenLastCalledWith('loc-2');
  });

  it('with no name, is named by the table picked, and sends no label', async () => {
    serve();
    open();
    fireEvent.click(await screen.findByTestId('open-tab'));
    fireEvent.click(await screen.findByTestId('who-WALK_IN'));
    expect(screen.queryByLabelText('Branch')).toBeNull();
    await waitFor(() => expect(screen.getByLabelText('Table')).toBeEnabled());
    await waitFor(() => expect(within(screen.getByLabelText('Table')).getAllByRole('option').length).toBeGreaterThan(1));
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 't4' } });
    fireEvent.click(screen.getByTestId('open-tab-submit'));

    await waitFor(() => expect(posts('/api/dine-in/tabs').filter((p) => p.path === '/api/dine-in/tabs')).toHaveLength(1));
    const sent = posts('/api/dine-in/tabs')[0].body;
    expect(sent).toMatchObject({ walkIn: true, locationId: 'loc-1', tableId: 't4', currency: 'GHS' });
    expect(sent).not.toHaveProperty('guestLabel');
    const panel = await screen.findByTestId('tab-panel');
    await waitFor(() => expect(panel.querySelector('h2').textContent).toBe('Table 4'));
  });
});

describe('someone on the team', () => {
  it('a waiter takes orders and sends them to the kitchen, but cannot take payment or read the tax', async () => {
    serve({ rights: ['restaurant.dinein.manage', 'restaurant.menu.view', 'restaurant.kitchen.manage'] });
    open({ as: 'staff' });
    await pick(cashTab);
    expect(await screen.findByTestId('cash-not-allowed')).toBeInTheDocument();
    expect(screen.queryByTestId('close-with-cash')).toBeNull();
    // Tax is not known to them, which is not the same as no tax.
    expect(screen.getByTestId('tab-tax').textContent).toBe('added when closed');
    expect(askedFor('/tax-presets')).toBe(false);

    await screen.findByRole('button', { name: 'Add Sobolo' });
    add('Sobolo');
    fireEvent.click(screen.getByTestId('add-and-send'));
    await waitFor(() => expect(posts('/items')).toHaveLength(1));
    expect(posts('/restaurant/kds')).toHaveLength(0);
  });

  it('without the menu right is told so, and the menu is not asked for', async () => {
    serve({ rights: ['restaurant.dinein.manage'] });
    open({ as: 'staff' });
    expect(await screen.findByTestId('menu-refused')).toBeInTheDocument();
    await screen.findAllByRole('listitem');
    expect(askedFor('/api/business/products')).toBe(false);
  });

  it('without the dine-in right is not shown the counter, and no tab is asked for', async () => {
    serve({ rights: ['orders.view'] });
    open({ as: 'staff' });
    expect(await screen.findByTestId('counter-refused')).toBeInTheDocument();
    await waitFor(() => expect(askedFor('/employees/me')).toBe(true));
    expect(askedFor('/api/dine-in/')).toBe(false);
  });
});
