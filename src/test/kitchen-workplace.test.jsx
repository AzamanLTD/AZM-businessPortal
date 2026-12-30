// The kitchen of someone with two workplaces: every ticket, figure and staff
// request names the one on screen, and nothing asked for or changed in one is
// ever shown in the other. The page is mounted for real; only `fetch` and the
// socket are replaced.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { keepPreviousData, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { ToastHost } from '@/lib/toast';
import RestaurantKitchen from '@/pages/RestaurantKitchen';
import { forgetSeen } from '@/lib/newOrders';
import { resetOrderSound } from '@/lib/orderSound';
import { installFakeAudio } from './fakeAudio';

const live = vi.hoisted(() => ({ socket: null }));
vi.mock('@/lib/socket', async (original) => ({ ...(await original()), getSocket: () => live.socket }));

const OSU = { id: 'biz-osu', userId: 1, businessName: 'Osu Kitchen', category: 'FOOD_BEVERAGE' };
const TEMA = { id: 'biz-tema', userId: 1, businessName: 'Tema Kitchen', category: 'FOOD_BEVERAGE' };
const NAMES = { [OSU.id]: 'Osu', [TEMA.id]: 'Tema' };
const NEXT = { NEW: 'PREPARING', PREPARING: 'READY', READY: 'SERVED' };

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const settle = () => act(() => new Promise((r) => { setTimeout(r, 30); }));
const says = () => document.querySelector('[aria-live="polite"]').textContent;

let db;       // workplace id -> its tickets
let calls;    // { method, path, business, body }
let held;     // (call) => a promise the answer waits for, or nothing

const initialTime = '2026-12-29T18:02:01.007Z';
const assignedTime = '2026-12-29T18:03:01.010Z';
const ticket = (business, number, status) => ({
  locationId: business + '-outlet', updatedAt: initialTime,
  id: `${business}-t${number}`, businessProfileId: business, ticketNumber: number, status, tableNumber: `${NAMES[business]} table ${number}`,
  sentAt: new Date(Date.now() - 60_000).toISOString(), employeeId: null, allergyAlerts: [],
  items: [{ id: `${business}-i${number}`, name: `${NAMES[business]} dish ${number}`, quantity: 1, status, station: 'GRILL', modifiers: [], productId: null }],
});

function respond({ method, path, business, body }) {
  const mine = db[business] || [];
  const url = new URL(path, 'http://x');
  const at = url.pathname.replace('/api/business-os', '');
  if (at === '/restaurant/kds') {
    const status = url.searchParams.get('status');
    const allOrders = mine.filter((t) => (status ? t.status === status : ['NEW', 'PREPARING', 'READY'].includes(t.status)));
    return [200, { success: true, board: { allOrders: structuredClone(allOrders) } }];
  }
  if (at === '/restaurant/kds/stats') {
    const count = (s) => mine.filter((t) => t.status === s).length;
    return [200, { success: true, stats: { newCount: count('NEW'), preparingCount: count('PREPARING'), readyCount: count('READY'), avgPrepTimeMinutes: business === OSU.id ? 11 : 22 } }];
  }
  if (at === '/employees') {
    return [200, { success: true, employees: [{ id: `${business}-chef`, status: 'ACTIVE', role: 'CHEF', user: { username: `${NAMES[business]} chef` } }] }];
  }
  if (at === '/restaurant/86ed-items') return [200, { success: true, items: [] }];
  const [, id, action] = /^\/restaurant\/kds\/([^/]+)\/(bump|status|item-status|assign-chef)$/.exec(at) || [];
  const found = mine.find((t) => t.id === id);
  if (method === 'GET' || !found) return [400, { success: false, message: 'Kitchen order not found.' }];
  if (action === 'bump') found.status = NEXT[found.status];
  if (action === 'status') {
    if (body.status !== found.status && body.status !== NEXT[found.status]) return [409, { success: false }];
    found.status = body.status;
  }
  if (action === 'item-status') found.items[0].status = body.status;
  if (action === 'assign-chef') {
    if (body.expectedEmployeeId !== found.employeeId || body.expectedStatus !== found.status
      || body.locationId !== found.locationId || body.expectedUpdatedAt !== found.updatedAt) {
      return [409, { success: false, code: 'TICKET_CHANGED' }];
    }
    found.employeeId = body.employeeId;
    if (found.status === 'NEW') found.status = 'PREPARING';
    found.updatedAt = assignedTime;
  }
  return [200, { success: true, order: found }];
}

function open(business = OSU, worker = 1) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000, placeholderData: keepPreviousData }, mutations: { retry: false } } });
  const tree = (bizProfile, id = worker) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id }, bizProfile, isAdmin: false, isOwner: id === bizProfile?.userId, authed: true }}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><RestaurantKitchen /><ToastHost /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(business));
  return { show: (next, id) => view.rerender(tree(next, id)) };
}
const employee = (...effectivePermissions) => [200, { success: true, employee: {
  userId: 2, businessProfileId: OSU.id, status: 'ACTIVE', effectivePermissions,
} }];
const viewOnly = employee('restaurant.kitchen.view');
const cook = employee('restaurant.kitchen.view', 'restaurant.kitchen.manage', 'employees.view');
const rail = (status) => within(screen.getByTestId(`rail-${status}`));
const move = (step, number) => screen.getByRole('button', { name: `${step}, ticket ${number}` });
const asked = (business, method = 'GET') => calls.filter((c) => c.business === business && c.method === method);

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.localStorage.removeItem('admin_selected_biz');
  db = {
    [OSU.id]: [ticket(OSU.id, 1, 'NEW'), ticket(OSU.id, 2, 'READY')],
    [TEMA.id]: [ticket(TEMA.id, 1, 'NEW')],
  };
  calls = [];
  held = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const call = {
      method: init.method || 'GET', path: String(input).replace(/^https?:\/\/[^/]+/, ''),
      business: new Headers(init.headers).get('x-azaman-business'), body: init.body ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    // A read is answered as things stood when it was asked; a write happens when it is let through.
    const read = call.method === 'GET' ? respond(call) : null;
    const forced = await held(call);
    const [status, body] = forced || read || respond(call);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => { cleanup(); live.socket = null; vi.unstubAllGlobals(); });

describe('the workplace every kitchen request names', () => {
  it('is on each read: the board, the rails, the figures, the staff and all three ticket tabs', async () => {
    open();
    await screen.findByText('Osu table 1');
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Served' }));
    await settle();
    fireEvent.click(screen.getByRole('tab', { name: 'All tickets' }));
    await settle();
    const paths = calls.map((c) => c.path.replace('/api/business-os', ''));
    expect(paths).toEqual(expect.arrayContaining([
      '/restaurant/kds', '/restaurant/kds?status=READY', '/restaurant/kds?status=CANCELLED', '/restaurant/kds/stats', '/employees',
    ]));
    expect(paths.some((p) => p.startsWith('/restaurant/kds?status=SERVED&limit='))).toBe(true);
    expect(calls.filter((c) => c.business !== OSU.id)).toEqual([]);
  });

  it('is on each write: moving a ticket, moving an item, giving it to a chef', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    const card = within(await screen.findByTestId('ticket-1'));
    fireEvent.change(await card.findByLabelText('Chef for ticket 1'), { target: { value: 'biz-osu-chef' } });
    await card.findByRole('button', { name: 'Mark ready' });
    fireEvent.click(card.getByRole('button', { name: 'Start' }));
    await settle();
    fireEvent.click(card.getByRole('button', { name: 'Mark ready' }));
    await settle();
    const afterAssignment = { locationId: 'biz-osu-outlet', expectedEmployeeId: 'biz-osu-chef', expectedStatus: 'PREPARING', expectedUpdatedAt: assignedTime };
    expect(calls.filter((c) => c.method !== 'GET').map(({ method, path, business, body }) => [method, path.split('/').pop(), business, body])).toEqual([
      ['POST', 'assign-chef', OSU.id, {
        employeeId: 'biz-osu-chef', expectedEmployeeId: null, expectedStatus: 'NEW', expectedUpdatedAt: initialTime, locationId: 'biz-osu-outlet',
      }],
      ['PATCH', 'item-status', OSU.id, { ...afterAssignment, itemId: 'biz-osu-i1', status: 'PREPARING' }],
      ['PATCH', 'status', OSU.id, { ...afterAssignment, status: 'READY' }],
    ]);
  });

  it('rejects a stale handover and does not replace a chef chosen elsewhere', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    const card = within(await screen.findByTestId('ticket-1'));
    const picker = await card.findByLabelText('Chef for ticket 1');
    Object.assign(db[OSU.id][0], { status: 'PREPARING', employeeId: 'another-chef', updatedAt: assignedTime });
    fireEvent.change(picker, { target: { value: 'biz-osu-chef' } });
    await card.findByRole('button', { name: 'Mark ready' });
    expect(says()).toContain('This ticket changed');
    expect(says()).not.toContain('Chef assigned');
    expect(asked(OSU.id, 'POST')).toHaveLength(1);
    expect(db[OSU.id][0].employeeId).toBe('another-chef');
  });

  it('refreshes a refused item change after a handover instead of replaying it under the next chef', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    const card = within(await screen.findByTestId('ticket-1'));
    held = ({ method }) => {
      if (method !== 'PATCH') return undefined;
      Object.assign(db[OSU.id][0], { status: 'PREPARING', employeeId: 'biz-osu-chef', updatedAt: assignedTime });
      return [409, { success: false, code: 'TICKET_CHANGED' }];
    };
    fireEvent.click(card.getByRole('button', { name: 'Start' }));
    await card.findByRole('button', { name: 'Mark ready' });
    expect(says()).toContain('This ticket changed');
    expect(card.getByRole('button', { name: 'Start' })).toBeEnabled();
    expect(asked(OSU.id, 'PATCH').map(({ body }) => body)).toEqual([{
      itemId: 'biz-osu-i1', status: 'PREPARING', locationId: 'biz-osu-outlet',
      expectedEmployeeId: null, expectedStatus: 'NEW', expectedUpdatedAt: initialTime,
    }]);
  });

  it('does not mark food ready when another cook started the same ticket first', async () => {
    open();
    await screen.findByText('Osu table 1');
    db[OSU.id][0].status = 'PREPARING';
    fireEvent.click(move('Start cooking', 1));
    await rail('PREPARING').findByText('Osu table 1');
    expect(db[OSU.id][0].status).toBe('PREPARING');
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
    expect(asked(OSU.id, 'POST')).toHaveLength(0);
  });

  it('refreshes after losing the answer to a committed change and does not repeat it', async () => {
    open();
    await screen.findByText('Osu table 1');
    held = ({ method }) => {
      if (method !== 'PATCH') return undefined;
      db[OSU.id][0].status = 'PREPARING';
      throw new Error('Private failure details');
    };
    fireEvent.click(move('Start cooking', 1));
    await rail('PREPARING').findByText('Osu table 1');
    expect(says()).toContain('Ticket change not confirmed');
    expect(says()).not.toContain('Private failure');
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('does not queue a ticket press to run when connectivity returns', async () => {
    open();
    await screen.findByText('Osu table 1');
    try {
      act(() => onlineManager.setOnline(false));
      fireEvent.click(move('Start cooking', 1));
      await waitFor(() => expect(says()).toContain('offline'));
      db[OSU.id][0].status = 'PREPARING';
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    await rail('PREPARING').findByText('Osu table 1');
    expect(calls.filter(({ method }) => method !== 'GET')).toHaveLength(0);
  });

  it.each([
    { id: 'wrong' }, { businessProfileId: TEMA.id }, { status: 'READY' },
  ])('does not accept another ticket, kitchen or step as success (%j)', async (other) => {
    open();
    await screen.findByText('Osu table 1');
    held = ({ method }) => method === 'PATCH' ? [200, { success: true, order: { ...ticket(OSU.id, 1, 'PREPARING'), ...other } }] : undefined;
    fireEvent.click(move('Start cooking', 1));
    await waitFor(() => expect(says()).toContain('Ticket change not confirmed'));
    expect(says()).not.toContain('Ticket moved on');
    expect(rail('NEW').getByText('Osu table 1')).toBeTruthy();
  });

  it('must be known first: with none, nothing is asked and no rail says it is empty', async () => {
    const page = open(null);
    await settle();
    // The person's own rights are the shared permission hook's to ask for.
    expect(calls.filter((c) => !c.path.endsWith('/employees/me'))).toEqual([]);
    expect(screen.queryByText('No tickets.')).toBeNull();
    page.show(OSU);
    expect(await screen.findByText('Osu table 1')).toBeTruthy();
  });
});

describe('a switch of workplace', () => {
  it('clears the old ticket lookup but keeps the Tickets view when changing workplaces', async () => {
    const page = open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    await screen.findByText('Osu table 1');
    const field = screen.getByLabelText('Search tickets');
    fireEvent.change(field, { target: { value: 'Osu' } });
    expect(field.value).toBe('Osu');
    page.show(TEMA);
    expect(screen.getByLabelText('Search tickets').value).toBe('');
    await screen.findByText('Tema table 1');
    expect(screen.queryByText('Osu table 1')).toBeNull();
  });

  it('stops offering cached chef names and assignment when only employee access is withdrawn', async () => {
    let rights = cook;
    held = ({ path }) => path.endsWith('/employees/me') ? rights : undefined;
    open(OSU, 2);
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    await screen.findByLabelText('Chef for ticket 1');
    rights = employee('restaurant.kitchen.view', 'restaurant.kitchen.manage');
    await act(async () => invalidatePermissionCache());
    await settle();
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }));
    await screen.findByText('Start cooking');
    expect(screen.queryByLabelText('Chef for ticket 1')).toBeNull();
    expect(screen.queryByText('Osu chef')).toBeNull();
    expect(calls.filter(c => c.path.endsWith('/employees'))).toHaveLength(1);
  });

  it('leaves an open dish list when a cook loses permission to sell out dishes', async () => {
    const pending = deferred();
    let rights = employee('restaurant.kitchen.view', 'restaurant.menu.view', 'restaurant.menu.manage');
    held = ({ path }) => {
      if (path.endsWith('/employees/me')) return rights;
      if (path.endsWith('/toggle-86')) return pending.promise;
      if (path.startsWith('/api/business/products')) {
        return [200, { success: true, products: [{ id: 'rice', name: 'Rice' }], hasMore: false }];
      }
      return undefined;
    };
    open(OSU, 2);
    fireEvent.click(await screen.findByRole('tab', { name: 'Dishes' }));
    const sellOut = await screen.findByRole('button', { name: 'Mark sold out: Rice' });
    await waitFor(() => expect(sellOut).toBeEnabled());
    fireEvent.click(sellOut);
    await waitFor(() => expect(asked(OSU.id, 'POST')).toHaveLength(1));
    rights = viewOnly;
    await act(async () => invalidatePermissionCache());
    await screen.findByText('Osu dish 1');
    expect(screen.queryByTestId('kitchen-dishes')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Dishes' })).toBeNull();
    pending.resolve([200, { success: true, product: { id: 'rice', name: 'Rice', isAvailable: false } }]);
    await settle();
    expect(says()).not.toContain('Rice is sold out');
    expect(asked(OSU.id, 'POST')).toHaveLength(1);
  });

  it('does not announce a hold to the next shift after the lead loses kitchen access', async () => {
    const pending = deferred();
    let rights = cook;
    const settings = { kitchenRouting: 'CONFIRM', hold: { holdActive: false }, queuedCount: 0 };
    held = ({ path }) => {
      if (path.endsWith('/employees/me')) return rights;
      if (path.endsWith('/kitchen/settings')) return [200, { success: true, settings }];
      if (path.endsWith('/kitchen/hold')) return pending.promise;
      return undefined;
    };
    open(OSU, 2);
    fireEvent.click(await screen.findByRole('button', { name: 'Hold' }));
    await waitFor(() => expect(asked(OSU.id, 'POST')).toHaveLength(1));
    rights = employee();
    await act(async () => invalidatePermissionCache());
    await screen.findByText('You do not have access to the kitchen');
    pending.resolve([200, { success: true, settings: { ...settings, hold: { holdActive: true } } }]);
    await settle();
    expect(says()).not.toContain('kitchen is on hold');
    expect(asked(OSU.id, 'POST')).toHaveLength(1);
  });

  it('shows neither the last kitchen\'s tickets, figures and chefs nor an empty board while the next loads', async () => {
    const page = open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    await screen.findByText('Osu table 1');
    await screen.findByText('Osu chef');
    expect(screen.getByText('11 min')).toBeTruthy();

    const theirs = deferred();
    held = (c) => (c.business === TEMA.id ? theirs.promise : undefined);
    page.show(TEMA);
    await settle();
    for (const old of ['Osu table 1', 'Osu chef', '11 min']) expect(screen.queryByText(old)).toBeNull();
    expect(screen.queryByText('The kitchen board is clear')).toBeNull();

    theirs.resolve();
    expect(await screen.findByText('Tema table 1')).toBeTruthy();
    expect(await screen.findByText('Tema chef')).toBeTruthy();
    expect(screen.getByText('22 min')).toBeTruthy();
  });

  it('is not undone by the last kitchen\'s answers landing late', async () => {
    const late = deferred();
    held = (c) => (c.business === OSU.id ? late.promise : undefined);
    const page = open();
    await settle();
    page.show(TEMA);
    await screen.findByText('Tema table 1');
    late.resolve();
    await settle();
    expect(screen.queryByText(/^Osu/)).toBeNull();
    expect(screen.getByText('Tema table 1')).toBeTruthy();
    expect(screen.getByText('22 min')).toBeTruthy();
  });

  it('leaves a change with the kitchen it was pressed in: nothing said or reread here, and fresh there', async () => {
    const page = open();
    await screen.findByText('Osu table 1');
    const answered = deferred();
    held = (c) => (c.method === 'PATCH' ? answered.promise : undefined);
    fireEvent.click(move('Start cooking', 1));
    await settle();
    page.show(TEMA);
    await screen.findByText('Tema table 1');
    expect(move('Start cooking', 1)).toBeEnabled();
    const before = calls.length;
    answered.resolve();
    await settle();
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
    expect(asked(TEMA.id, 'PATCH')).toHaveLength(0);
    expect(calls.length).toBe(before);
    expect(says()).toBe('');

    page.show(OSU);
    await waitFor(() => expect(rail('PREPARING').getByText('Osu table 1')).toBeTruthy());
  });

  it('does not blame this kitchen for a change the other one refused', async () => {
    const page = open();
    await screen.findByText('Osu table 1');
    const answered = deferred();
    held = (c) => (c.method === 'PATCH' ? answered.promise : undefined);
    fireEvent.click(move('Start cooking', 1));
    await settle();
    page.show(TEMA);
    await screen.findByText('Tema table 1');
    answered.resolve([400, { success: false, message: 'Invalid status transition' }]);
    await settle();
    expect(says()).toBe('');
  });
});

it('drops a first answer read before a change and landing after it', async () => {
  const early = deferred();
  held = (c) => (c.path.includes('status=SERVED') ? early.promise : undefined);
  open();
  await screen.findByText('Osu table 2');
  held = () => undefined;
  fireEvent.click(await screen.findByRole('button', { name: 'Hand over, ticket 2' }));
  await waitFor(() => expect(rail('SERVED').getByText('Osu table 2')).toBeTruthy());
  early.resolve();
  await settle();
  expect(rail('SERVED').getByText('Osu table 2')).toBeTruthy();
});

it('hears only the tickets of the workplace on screen, and reads them as the server sends them', async () => {
  const handlers = new Map();
  live.socket = { connected: true, timeout() { return this; }, emit() {}, on: (e, fn) => handlers.set(e, fn), off: (e) => handlers.delete(e) };
  const page = open();
  await screen.findByText('Osu table 1');
  await settle();
  const event = (order) => ({ businessProfileId: order.businessProfileId, locationId: null, order });
  const osu = ticket(OSU.id, 3, 'NEW');
  const tema = ticket(TEMA.id, 9, 'NEW');

  const before = calls.length;
  act(() => { handlers.get('kds_new_order')(event(tema)); handlers.get('kds_order_updated')(event(tema)); });
  await settle();
  expect(calls.length).toBe(before);
  expect(says()).toBe('');

  db[OSU.id].push(osu);
  act(() => handlers.get('kds_new_order')(event(osu)));
  expect(await rail('NEW').findByText('Osu table 3')).toBeTruthy();
  expect(says()).toContain('New ticket #3 for Osu table 3');

  page.show(TEMA);
  await screen.findByText('Tema table 1');
  await settle();
  const after = calls.length;
  act(() => handlers.get('kds_order_updated')(event(osu)));
  await settle();
  expect(calls.length).toBe(after);
});

it('coalesces board signals, leaves on switch and rejoins only the selected job', async () => {
  const handlers = new Map();
  const emit = vi.fn();
  live.socket = {
    connected: true, timeout() { return this; }, emit,
    on: (e, fn) => handlers.set(e, fn), off: (e, fn) => { if (handlers.get(e) === fn) handlers.delete(e); },
  };
  const page = open();
  await screen.findByText('Osu table 1');
  const osu = { businessProfileId: OSU.id };
  const tema = { businessProfileId: TEMA.id };
  expect(emit).toHaveBeenCalledWith('join_kitchen_board', osu, expect.any(Function));
  const signal = handlers.get('kitchen_board_changed');
  const reads = () => calls.filter(c => c.path.endsWith('/kds/stats')).length;
  const before = reads();
  db[OSU.id].push(ticket(OSU.id, 8, 'NEW'));
  act(() => { for (let i = 0; i < 10; i++) signal(osu); });
  expect(await rail('NEW').findByText('Osu table 8')).toBeTruthy();
  expect(reads()).toBe(before + 1);
  act(() => signal(osu));
  page.show(TEMA);
  await screen.findByText('Tema table 1');
  expect(emit).toHaveBeenCalledWith('leave_kitchen_board', osu);
  emit.mockClear();
  act(() => handlers.get('connect')());
  expect(emit).toHaveBeenCalledWith('join_kitchen_board', tema, expect.any(Function));
  const after = reads();
  act(() => { signal(osu); handlers.get('kitchen_board_changed')(osu); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
  expect(reads()).toBe(after);
  cleanup();
  expect(emit).toHaveBeenCalledWith('leave_kitchen_board', tema);
  expect(handlers.has('kitchen_board_changed')).toBe(false);
});

describe('the sound of a new ticket', () => {
  let audio;
  beforeEach(() => { window.localStorage.clear(); forgetSeen(); resetOrderSound(); audio = installFakeAudio({ running: true }); });
  afterEach(() => { cleanup(); audio.remove(); resetOrderSound(); forgetSeen(); window.localStorage.clear(); });

  it('rings and shows a ticket nobody here has looked at, once for the message and the board', async () => {
    const handlers = new Map();
    live.socket = { connected: true, timeout() { return this; }, emit() {}, on: (e, fn) => handlers.set(e, fn), off: (e) => handlers.delete(e) };
    db[OSU.id] = [];
    open();
    await screen.findByTestId('kitchen-rail');
    await settle();
    expect(audio.chimes).toBe(0);
    const arrived = ticket(OSU.id, 3, 'NEW');
    db[OSU.id].push(arrived);
    act(() => handlers.get('kds_new_order')({ businessProfileId: OSU.id, order: arrived }));
    const notice = await screen.findByTestId('new-order-notice');
    expect(notice).toHaveTextContent('1 new ticket');
    expect(notice).toHaveTextContent('Ticket 3, Osu table 3');
    expect(screen.getByTestId('rail-ticket-biz-osu-t3')).toHaveAttribute('data-new', 'true');
    expect(audio.chimes).toBe(1);
    fireEvent.click(within(notice).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByTestId('new-order-notice')).toBeNull();
    expect(screen.getByTestId('rail-ticket-biz-osu-t3')).not.toHaveAttribute('data-new');
  });

  it('answered here stays answered after a reload, and a ticket sent while the board was closed rings', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    cleanup(); forgetSeen(); resetOrderSound(); window.localStorage.removeItem('az.orderSound.lastRing');
    const before = audio.chimes;
    db[OSU.id].push({ ...ticket(OSU.id, 5, 'NEW'), sentAt: new Date(Date.now() - 3_600_000).toISOString() });
    open();
    const notice = await screen.findByTestId('new-order-notice');
    expect(notice).toHaveTextContent('1 new ticket');
    expect(notice).toHaveTextContent('Osu table 5');
    expect(audio.chimes).toBe(before + 1);
  });

  it('does not ring for a ticket the kitchen has already started', async () => {
    db[OSU.id] = [ticket(OSU.id, 6, 'READY')];
    open();
    await screen.findByText('Osu table 6');
    expect(screen.queryByTestId('new-order-notice')).toBeNull();
    expect(audio.chimes).toBe(0);
  });
});

describe('Dining room estimates', () => {
  const updatedAt = '2026-01-01T00:00:00.000Z';
  const revisedAt = '2026-01-01T00:05:00.000Z';
  const active = () => Object.assign(db[OSU.id][0], {
    locationId: 'branch-osu', updatedAt, dineInTab: { id: 'tab', status: 'OPEN' },
  });
  async function enter(minutes) {
    fireEvent.click(await screen.findByRole('button', { name: 'Set ready time, ticket 1' }));
    const field = screen.getByLabelText('Minutes from now, ticket 1');
    fireEvent.change(field, { target: { value: minutes } });
    return screen.getByRole('button', { name: 'Send estimate' });
  }

  it('pins the revision to this workplace, outlet and ticket version, and only displays a confirmed time', async () => {
    const ticket = active();
    const pending = deferred();
    held = ({ method }) => method === 'PATCH' ? pending.promise : undefined;
    open();
    expect(await enter('181')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Minutes from now, ticket 1'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send estimate' }));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    expect(asked(OSU.id, 'PATCH')[0]).toMatchObject({
      path: '/api/business-os/restaurant/kds/biz-osu-t1/estimate',
      body: { locationId: 'branch-osu', expectedUpdatedAt: updatedAt, minutesFromNow: 10 },
    });
    expect(screen.queryByText('Estimate updated')).toBeNull();
    expect(screen.queryByText(/Estimated ready/)).toBeNull();
    Object.assign(ticket, { prepTimeMinutes: 12, updatedAt: revisedAt });
    pending.resolve([200, { success: true, order: ticket }]);
    await screen.findByText('Estimate updated');
    await screen.findByText(/Estimated ready/);
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }));
    await screen.findByText(/Estimated ready/);
    fireEvent.click(await enter('5'));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')[1]?.body.expectedUpdatedAt).toBe(revisedAt));
  });

  it.each([
    [409, { success: false }, /This ticket changed/],
    [403, { success: false }, /You cannot change the estimate/],
    [200, { success: true, order: { id: 'other', updatedAt: revisedAt, prepTimeMinutes: 30 } }, /estimate was not confirmed/],
  ])('never claims a saved estimate on a rejected or inconsistent answer (%i)', async (status, answer, text) => {
    active();
    held = ({ method }) => method === 'PATCH' ? [status, answer] : undefined;
    open();
    fireEvent.click(await enter('5'));
    await screen.findByText(text);
    expect(screen.queryByText('Estimate updated')).toBeNull();
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it.each([
    ['still cooking', cook, true],
    ['now view-only', viewOnly, false],
  ])('checks the employee after a successful estimate without waiting for another action (%s)', async (_role, nextGrant, allowed) => {
    const ticket = active();
    const check = deferred();
    let rights = cook;
    held = ({ method, path }) => {
      if (path.endsWith('/employees/me')) return rights;
      if (method !== 'PATCH') return undefined;
      rights = check.promise;
      Object.assign(ticket, { prepTimeMinutes: 12, updatedAt: revisedAt });
      return [200, { success: true, order: ticket }];
    };
    open(OSU, 2);
    fireEvent.click(await enter('10'));
    await waitFor(() => expect(calls.filter(c => c.path.endsWith('/employees/me'))).toHaveLength(2));
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /Start cooking|Send estimate/ })).toHaveLength(0));
    expect(says()).not.toContain('Estimate updated');
    check.resolve(nextGrant);
    await screen.findByText(/Estimated ready/);
    if (allowed) {
      await screen.findByText('Estimate updated');
      expect(move('Start cooking', 1)).toBeEnabled();
    } else {
      expect(says()).not.toContain('Estimate updated');
      expect(screen.queryAllByRole('button', { name: /Start cooking|Set ready time/ })).toHaveLength(0);
    }
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('discards an older role check that returns after the estimate and the handover', async () => {
    const order = active();
    const pending = deferred();
    const oldCheck = deferred();
    let rights = cook;
    const reads = () => calls.filter(c => c.path.endsWith('/employees/me')).length;
    held = ({ method, path }) => path.endsWith('/employees/me') ? rights : method === 'PATCH' ? pending.promise : undefined;
    open(OSU, 2);
    fireEvent.click(await enter('10'));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    rights = oldCheck.promise;
    await act(async () => invalidatePermissionCache());
    await waitFor(() => expect(reads()).toBe(2));
    rights = viewOnly;
    Object.assign(order, { prepTimeMinutes: 12, updatedAt: revisedAt });
    pending.resolve([200, { success: true, order }]);
    await waitFor(() => expect(reads()).toBe(3));
    oldCheck.resolve(cook);
    await screen.findByText(/Estimated ready/);
    await settle();
    expect(says()).not.toContain('Estimate updated');
    expect(screen.queryAllByRole('button', { name: /Start cooking|Set ready time/ })).toHaveLength(0);
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('retires the old estimate and chef list when the same cook loses write access', async () => {
    const ticket = active();
    const pending = deferred();
    let grant = cook;
    held = ({ method, path }) => path.endsWith('/employees/me') ? grant : method === 'PATCH' ? pending.promise : undefined;
    open(OSU, 2);
    fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
    await screen.findByLabelText('Chef for ticket 1');
    fireEvent.click(await enter('10'));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    grant = viewOnly;
    await act(async () => invalidatePermissionCache());
    await waitFor(() => expect(screen.queryByText('Start cooking')).toBeNull());
    pending.resolve([200, { success: true, order: { ...ticket, prepTimeMinutes: 12, updatedAt: revisedAt } }]);
    await settle();
    expect(says()).not.toContain('Estimate updated');
    expect(screen.queryByLabelText('Chef for ticket 1')).toBeNull();
    expect(screen.queryByRole('button', { name: /Set ready time/ })).toBeNull();
    expect(screen.getByText('Osu dish 1')).toBeTruthy();
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('keeps the next worker at the same kitchen off the previous board until their own tickets load', async () => {
    const previous = active();
    const pending = deferred();
    const board = deferred();
    held = ({ method }) => method === 'PATCH' ? pending.promise : undefined;
    const page = open();
    fireEvent.click(await enter('10'));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    db[OSU.id] = [ticket(OSU.id, 3, 'NEW')];
    held = ({ path }) => path.endsWith('/employees/me') ? cook : path.endsWith('/restaurant/kds') ? board.promise : undefined;
    page.show(OSU, 2);
    await settle();
    expect(screen.queryByText('Osu dish 1')).toBeNull();
    board.resolve();
    await screen.findByText('Osu dish 3');
    pending.resolve([200, { success: true, order: { ...previous, prepTimeMinutes: 12, updatedAt: revisedAt } }]);
    await settle();
    expect(says()).not.toContain('Estimate updated');
    expect(move('Start cooking', 3)).toBeEnabled();
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('keeps ticket changes closed during a refused grant check and permits a fresh check after a failed read', async () => {
    active();
    const grant = deferred();
    let rights = cook;
    held = ({ method, path }) => {
      if (path.endsWith('/employees/me')) return rights;
      if (method === 'PATCH') {
        rights = grant.promise;
        return [403, { success: false, code: 'WORK_ACCESS_CHANGED' }];
      }
      return undefined;
    };
    open(OSU, 2);
    fireEvent.click(await enter('5'));
    await waitFor(() => expect(calls.filter(c => c.path.endsWith('/employees/me'))).toHaveLength(2));
    await settle();
    expect(screen.queryAllByRole('button', { name: /Start cooking|Set ready time|Send estimate/ })).toHaveLength(0);
    grant.resolve([503, { success: false }]);
    await screen.findByText('Could not verify kitchen access.');
    rights = viewOnly;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Osu dish 1');
    expect(screen.queryAllByRole('button', { name: /Start cooking|Set ready time/ })).toHaveLength(0);
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('never shows an estimate confirmation in the next workplace', async () => {
    const ticket = active();
    const pending = deferred();
    held = ({ method }) => method === 'PATCH' ? pending.promise : undefined;
    const page = open();
    fireEvent.click(await enter('10'));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    page.show(TEMA);
    await screen.findByText('Tema dish 1');
    pending.resolve([200, { success: true, order: { ...ticket, prepTimeMinutes: 12, updatedAt: revisedAt } }]);
    await settle();
    expect(screen.queryByText('Estimate updated')).toBeNull();
    expect(asked(TEMA.id, 'PATCH')).toHaveLength(0);
  });
});

describe('Dining room preparation changes', () => {
  const addButton = 'Add instruction, ticket 1';
  const reviewButton = 'I have read the update, ticket 1';
  const instructionsPath = '/api/business-os/restaurant/kds/biz-osu-t1/instructions';
  const note = 'Keep the sauce separate';
  const combined = `No onions\n${note}`;
  const active = (changes = {}) => Object.assign(db[OSU.id][0], {
    dineInTab: { id: 'tab', status: 'OPEN' }, specialInstructions: 'No onions', needsInstructionReview: false,
    ...changes,
  });
  function support(patch) {
    held = (call) => {
      if (call.method === 'PATCH') return patch(call);
      if (call.business !== OSU.id || !/\/restaurant\/kds(\?|$)/.test(call.path)) return undefined;
      const result = respond(call);
      result[1].board.instructionReview = true;
      return result;
    };
  }
  async function enter(text) {
    fireEvent.click(await screen.findByRole('button', { name: addButton }));
    fireEvent.change(screen.getByLabelText('Additional instruction, ticket 1'), { target: { value: text } });
    return screen.getByRole('button', { name: 'Send update' });
  }

  it('appends on the rail and keeps all progress paused on both views until explicit review is confirmed', async () => {
    const order = active();
    const add = deferred();
    const review = deferred();
    support(({ path }) => path.endsWith('/acknowledge') ? review.promise : add.promise);
    open();
    const submit = await enter(`  ${note}  `);
    expect(screen.getByText(/Tell the kitchen directly about urgent changes/)).toBeInTheDocument();
    fireEvent.click(submit);
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    expect(asked(OSU.id, 'PATCH')[0]).toMatchObject({
      path: instructionsPath,
      body: { locationId: order.locationId, expectedUpdatedAt: initialTime, note },
    });
    expect(screen.queryByText(/Instructions added/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start cooking, ticket 1' })).toBeNull();
    Object.assign(order, { updatedAt: assignedTime, specialInstructions: combined, needsInstructionReview: true });
    add.resolve([200, { success: true, order }]);
    await screen.findByText(/Instructions added/);
    await screen.findByText(/No onions Keep the sauce separate/);
    expect(screen.queryByRole('button', { name: 'Start cooking, ticket 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set ready time, ticket 1' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }));
    const card = within(await screen.findByTestId('ticket-1'));
    expect(card.getByText(/Instructions changed/)).toBeInTheDocument();
    expect(card.queryByRole('button', { name: /Start|Set ready time|Add instruction/ })).toBeNull();
    expect(card.queryByLabelText('Chef for ticket 1')).toBeNull();
    const read = await card.findByRole('button', { name: reviewButton });
    await waitFor(() => expect(read).toBeEnabled());
    fireEvent.click(read);
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(2));
    expect(asked(OSU.id, 'PATCH')[1].path).toBe(`${instructionsPath}/acknowledge`);
    expect(asked(OSU.id, 'PATCH')[1].body).toEqual({ locationId: order.locationId, expectedUpdatedAt: assignedTime });
    expect(card.queryByRole('button', { name: 'Start cooking' })).toBeNull();
    expect(screen.queryByText('Instructions acknowledged')).toBeNull();
    Object.assign(order, { updatedAt: '2026-12-29T18:04:02.005Z', needsInstructionReview: false });
    review.resolve([200, { success: true, order }]);
    await screen.findByText('Instructions acknowledged');
    await card.findByRole('button', { name: 'Start cooking' });
    expect(card.getByRole('button', { name: 'Start' })).toBeEnabled();
    expect(card.getByLabelText('Chef for ticket 1')).toBeEnabled();
    expect(card.getByText(/No onions Keep the sauce separate/)).toBeInTheDocument();
  });

  it('hides new controls on a legacy board and when a dish is already on the pass', async () => {
    const order = active();
    open();
    await screen.findByText(/No onions/);
    expect(screen.queryByRole('button', { name: addButton })).toBeNull();
    order.items.push({ ...order.items[0], id: 'other', name: 'First course', status: 'READY' });
    support();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText(/First course/);
    expect(screen.queryByRole('button', { name: addButton })).toBeNull();
    expect(asked(OSU.id, 'PATCH')).toEqual([]);
  });

  it('counts the original note and separator, and retires a draft when the ticket changes', async () => {
    const order = active();
    support();
    open();
    const send = await enter('x'.repeat(491));
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Additional instruction, ticket 1'), { target: { value: 'x'.repeat(490) } });
    expect(send).toBeEnabled();
    order.updatedAt = assignedTime;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('This ticket changed. Read it before adding a note.');
    expect(screen.queryByRole('button', { name: 'Send update' })).toBeNull();
    expect(asked(OSU.id, 'PATCH')).toEqual([]);
  });

  it.each([
    [409, { success: false }, /Check its instructions again/],
    [403, { success: false }, /cannot change instructions/],
    [200, { success: true, order: { id: 'biz-osu-t1', updatedAt: assignedTime, specialInstructions: note, needsInstructionReview: true } }, /Update not confirmed/],
  ])('never claims a change if the receipt is refused or missing prior instructions (%i)', async (status, answer, text) => {
    active();
    support(() => [status, answer]);
    open();
    fireEvent.click(await enter(note));
    await screen.findByText(text);
    expect(screen.queryByText(/Instructions added/)).toBeNull();
    expect(asked(OSU.id, 'PATCH')).toHaveLength(1);
  });

  it('never announces the last workplace’s change after switching kitchens', async () => {
    const order = active();
    const pending = deferred();
    support(() => pending.promise);
    const page = open();
    fireEvent.click(await enter(note));
    await waitFor(() => expect(asked(OSU.id, 'PATCH')).toHaveLength(1));
    page.show(TEMA);
    await screen.findByText('Tema dish 1');
    pending.resolve([200, { success: true, order: { ...order, updatedAt: assignedTime, specialInstructions: combined, needsInstructionReview: true } }]);
    await settle();
    expect(screen.queryByText(/Instructions added|No onions|Keep the sauce/)).toBeNull();
    expect(asked(TEMA.id, 'PATCH')).toHaveLength(0);
  });
});
