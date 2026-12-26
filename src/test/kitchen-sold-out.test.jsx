// Sold-out marks on the kitchen's tickets while the screen stays open and a
// colleague changes the menu. The page is mounted for real; only `fetch` is
// replaced, by the stand-in servers with the two sold-out routes held here so a
// test decides what the menu says and when each answer lands.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { restingClient } from '@/components/desk/PaneScope';
import { ToastHost } from '@/lib/toast';
import { SOLD_OUT_EVERY } from '@/hooks/useKitchenSoldOut';
import RestaurantKitchen from '@/pages/RestaurantKitchen';
import { homeStandIn } from '../../e2e/standin/home';
import { restaurantStandIn } from '../../e2e/standin/restaurant';
import { serve } from '../../e2e/standin/serve';

const JOLLOF = 'Jollof rice with grilled chicken';
const row = (id, name) => ({ id, name, isAvailable: false });
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const answer = (items) => ({ status: 200, body: { success: true, items } });
const confirm = (body) => ({ status: 200, body: { success: true, product: { id: body.productId, isAvailable: !body.is86ed } } });

const live = vi.hoisted(() => ({ socket: null }));
vi.mock('@/lib/socket', async (original) => ({ ...(await original()), getSocket: () => live.socket }));

let menu;      // the sold-out rows the server holds
let onList;    // () => answer | promise
let onToggle;  // (body) => answer | promise
let writes;

const reads = () => (window.__harnessRequests || []).filter((l) => l.includes('86ed-items')).length;
const says = () => document.querySelector('[aria-live="polite"]').textContent;
const button = (name) => screen.getAllByRole('button', { name })[0];
const sellJollof = () => button(`Mark sold out: ${JOLLOF}`);
const restoreJollof = () => button(`Back on: put ${JOLLOF} back on the menu`);
const marks = () => screen.queryAllByText('Sold out').length;
const pass = (ms = SOLD_OUT_EVERY) => act(() => vi.advanceTimersByTimeAsync(ms));

function open({ rights } = {}) {
  invalidatePermissionCache();
  const q = new URLSearchParams(rights ? { as: 'staff', rights } : {});
  const home = homeStandIn(q);
  const kitchen = restaurantStandIn(q, home.who);
  serve([
    { verb: 'GET', pattern: /\/restaurant\/86ed-items$/, answer: (m, body, url, headers) => onList(new Headers(headers).get('x-azaman-business')) },
    { verb: 'POST', pattern: /\/restaurant\/toggle-86$/, answer: (m, body, url, headers) => { writes.push(body); return onToggle(body, new Headers(headers).get('x-azaman-business')); } },
    // controllers/businessProductController.js listProducts: { success, products, hasMore, nextCursor }
    { verb: 'GET', pattern: /^\/api\/business\/products$/, answer: () => ({ status: 200, body: { success: true, products: home.who.products, hasMore: false, nextCursor: null } }) },
    ...home.routes, ...kitchen.routes,
  ]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 }, mutations: { retry: false } } });
  const tree = ({ business = home.bizProfile, folded = false } = {}) => (
    <QueryClientProvider client={folded ? restingClient(client) : client}>
      <AuthContext.Provider value={{ user: home.user, bizProfile: business, isAdmin: false, isAdminView: false, isOwner: home.isOwner, authed: true }}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><RestaurantKitchen /><ToastHost /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { business: home.bizProfile, show: (next) => view.rerender(tree(next)) };
}
async function openTickets(options) {
  const page = open(options);
  fireEvent.click(await screen.findByRole('tab', { name: 'Tickets' }));
  await screen.findByText('#7');
  await pass(50);
  return page;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.localStorage.removeItem('admin_selected_biz');
  menu = [];
  writes = [];
  onList = () => answer([...menu]);
  onToggle = (body) => {
    menu = menu.filter((p) => p.id !== body.productId);
    if (body.is86ed) menu.push(row(body.productId, 'dish'));
    return confirm(body);
  };
});
afterEach(() => { cleanup(); live.socket = null; focusManager.setFocused(undefined); vi.useRealTimers(); });

describe('the dishes, each with its picture', () => {
  it('sells a dish out before a guest orders it, lists it under Sold out, and brings it back', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Dishes' }));
    const dishes = await screen.findByTestId('kitchen-dishes');
    fireEvent.click(await within(dishes).findByRole('button', { name: `Mark sold out: ${JOLLOF}` }));
    await within(dishes).findByRole('button', { name: `Back on: put ${JOLLOF} back on the menu` });
    expect(writes).toEqual([{ productId: 'p1', is86ed: true }]);
    fireEvent.click(within(dishes).getByRole('button', { name: /^Sold out\s*1$/ }));
    expect(within(dishes).getAllByRole('article')).toHaveLength(1);
    fireEvent.click(within(dishes).getByRole('button', { name: `Back on: put ${JOLLOF} back on the menu` }));
    await within(dishes).findByText('Nothing is sold out');
  });

  it('is not offered to someone who may not change the menu', async () => {
    open({ rights: 'restaurant.kitchen.view,restaurant.menu.view' });
    await screen.findByRole('tab', { name: 'Tickets' });
    expect(screen.queryByRole('tab', { name: 'Dishes' })).toBeNull();
  });
});

describe('a colleague changes a dish while the tickets stay open', () => {
  it('names the selected kitchen on the read and the write', async () => {
    const seen = [];
    onList = (id) => { seen.push(['read', id]); return answer([]); };
    onToggle = (body, id) => { seen.push(['write', id]); return confirm(body); };
    const { business } = await openTickets();
    fireEvent.click(sellJollof());
    await waitFor(() => expect(seen).toContainEqual(['write', business.id]));
    expect(seen[0]).toEqual(['read', business.id]);
  });
  it('marks it sold out, then back on, and says so politely each time', async () => {
    await openTickets();
    expect(marks()).toBe(0);

    menu = [row('p1', JOLLOF)];
    await pass();
    expect(marks()).toBeGreaterThan(0);
    expect(restoreJollof()).toBeTruthy();
    expect(says()).toContain(`${JOLLOF} is now sold out`);

    menu = [];
    await pass();
    expect(marks()).toBe(0);
    expect(sellJollof()).toBeTruthy();
    expect(says()).toContain(`${JOLLOF} is back on the menu`);
  });

  it('does not announce how things already stood, an unchanged answer, or a dish on no ticket', async () => {
    menu = [row('p1', JOLLOF)];
    await openTickets();
    expect(marks()).toBeGreaterThan(0);
    await pass();
    menu = [...menu, row('not-on-a-ticket', 'Off the board')];
    await pass();
    expect(reads()).toBe(3);
    expect(says()).toBe('');
  });

  it('keeps the search and the keyboard focus through a refresh', async () => {
    await openTickets();
    const search = screen.getByLabelText('Search tickets');
    fireEvent.change(search, { target: { value: 'jollof' } });
    const pressed = sellJollof();
    pressed.focus();
    menu = [row('p1', JOLLOF)];
    await pass();
    expect(search.value).toBe('jollof');
    expect(document.activeElement).toBe(pressed);
    expect(pressed.textContent).toBe('Back on');
  });
});

describe('the person\'s own change', () => {
  it('is not undone by an older answer that lands after it, and is said once', async () => {
    await openTickets();
    const older = deferred();
    onList = () => older.promise;
    await pass(); // a check leaves, and the server reads the menu before the change
    onList = () => answer([...menu]);

    fireEvent.click(sellJollof());
    await pass(50);
    older.resolve(answer([]));
    await pass(50);

    expect(writes).toEqual([{ productId: 'p1', is86ed: true }]);
    expect(marks()).toBeGreaterThan(0);
    expect(says()).toContain(`${JOLLOF} is sold out`);
    expect(says()).not.toContain('now sold out');
    expect(says()).not.toContain('back on the menu');
  });

  it('is not undone by the first list, read before the change and landing after it', async () => {
    const older = deferred();
    onList = () => older.promise;
    await openTickets();
    onList = () => answer([...menu]);
    fireEvent.click(sellJollof());
    await pass(50);
    older.resolve(answer([]));
    await pass(50);
    expect(marks()).toBeGreaterThan(0);
  });

  it('shows nothing as done before the server confirms, and holds the checks until then', async () => {
    await openTickets();
    const answered = deferred();
    onToggle = () => answered.promise;
    fireEvent.click(sellJollof());
    await pass(50);
    expect(sellJollof()).toBeDisabled();
    expect(marks()).toBe(0);
    expect(says()).toBe('');

    menu = [row('p1', JOLLOF)];
    answered.resolve(confirm({ productId: 'p1', is86ed: true }));
    await pass(50);
    expect(marks()).toBeGreaterThan(0);
    expect(restoreJollof()).toBeEnabled();
  });

  it('is not announced as a colleague\'s when a check sees it before the confirmation', async () => {
    await openTickets();
    const answered = deferred();
    onToggle = () => answered.promise;
    fireEvent.click(sellJollof());
    menu = [row('p1', JOLLOF)];
    await pass();
    expect(says()).toBe('');
    answered.resolve(confirm({ productId: 'p1', is86ed: true }));
    await pass(50);
    expect(says()).toContain(`${JOLLOF} is sold out`);
    expect(says()).not.toContain('now sold out');
  });

  it('keeps every change busy while several are on their way, and reads the list once after the last', async () => {
    await openTickets();
    const first = deferred();
    const second = deferred();
    onToggle = (body) => (body.productId === 'p1' ? first.promise : second.promise);
    const other = screen.getAllByRole('button', { name: /^Mark sold out: / }).find((b) => !b.getAttribute('aria-label').includes(JOLLOF));
    fireEvent.click(sellJollof());
    fireEvent.click(other);
    await pass(50);
    expect(sellJollof()).toBeDisabled();
    expect(other).toBeDisabled();

    const before = reads();
    const [a, b] = writes;
    menu = [row(a.productId, 'a'), row(b.productId, 'b')];
    first.resolve(confirm(a));
    await pass(50);
    expect(restoreJollof()).toBeEnabled();
    expect(other).toBeDisabled();
    expect(reads()).toBe(before);
    second.resolve(confirm(b));
    await pass(50);
    expect(other).toBeEnabled();
    expect(reads()).toBe(before + 1);
  });

  it('that is refused leaves the dish as the server holds it, and says it failed', async () => {
    await openTickets();
    onToggle = () => ({ status: 500, body: { success: false, message: 'Internal error' } });
    fireEvent.click(sellJollof());
    await pass(50);
    expect(marks()).toBe(0);
    expect(says()).toContain('Could not change this dish');
    expect(sellJollof()).toBeEnabled();
  });
});

describe('a check that fails', () => {
  it('keeps the last marks, says they may be old, and clears that when a check answers', async () => {
    menu = [row('p1', JOLLOF)];
    await openTickets();
    onList = () => ({ status: 500, body: { success: false, message: 'Internal error' } });
    await pass();
    expect(marks()).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('may be out of date');

    onList = () => answer([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await pass(50);
    expect(screen.queryByTestId('kitchen-sold-out-failed')).toBeNull();
    expect(marks()).toBe(0);
  });

  it('treats an answer in an unknown shape as a failure, not as nothing sold out', async () => {
    onList = () => ({ status: 200, body: { success: true } });
    await openTickets();
    expect(screen.getByTestId('kitchen-sold-out-failed')).toHaveTextContent('could not be loaded');
  });

  it('stops asking after a refusal', async () => {
    onList = () => ({ status: 403, body: { success: false, message: 'Refused' } });
    await openTickets();
    const before = reads();
    await pass(SOLD_OUT_EVERY * 3);
    expect(reads()).toBe(before);
  });
});

describe('what it costs the server', () => {
  it('asks once per interval on the tickets, and not at all on the rail', async () => {
    open();
    await screen.findByTestId('kitchen-rail');
    await pass(SOLD_OUT_EVERY * 2);
    expect(reads()).toBe(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }));
    await pass(50);
    expect(reads()).toBe(1);
    await pass(SOLD_OUT_EVERY * 2);
    expect(reads()).toBe(3);
  });

  it('does not ask while the window is hidden or the sheet is folded', async () => {
    const page = await openTickets();
    focusManager.setFocused(false);
    await pass(SOLD_OUT_EVERY * 2);
    expect(reads()).toBe(1);
    page.show({ folded: true });
    focusManager.setFocused(true);
    await pass(SOLD_OUT_EVERY * 2);
    expect(reads()).toBe(1);
  });

  it('does not ask for someone who may not read the list', async () => {
    await openTickets({ rights: 'restaurant.kitchen.view,restaurant.menu.manage' });
    await pass();
    expect(reads()).toBe(0);
  });
});

describe('another business', () => {
  it('starts from its own list: no marks and no news carried over', async () => {
    menu = [row('p1', JOLLOF)];
    const page = await openTickets();
    expect(marks()).toBeGreaterThan(0);
    const theirs = deferred();
    onList = () => theirs.promise;
    page.show({ business: { ...page.business, id: 'another-business' } });
    await pass(50);
    expect(marks()).toBe(0);
    theirs.resolve(answer([]));
    await pass(50);
    expect(marks()).toBe(0);
    expect(says()).toBe('');
  });

  it('is not told about a change that was sent from the one before', async () => {
    const page = await openTickets();
    const answered = deferred();
    onToggle = () => answered.promise;
    fireEvent.click(sellJollof());
    await pass(50);
    page.show({ business: { ...page.business, id: 'another-business' } });
    await pass(50);
    expect(sellJollof()).toBeEnabled();
    answered.resolve(confirm({ productId: 'p1', is86ed: true }));
    await pass(50);
    expect(marks()).toBe(0);
    expect(says()).toBe('');
  });
});


it('rereads the current workplace on live changes and reconnect, never trusts event data', async () => {
  const handlers = new Map();
  live.socket = {
    connected: true,
    timeout() { return this; },
    emit: vi.fn(),
    on: (event, fn) => handlers.set(event, fn),
    off: (event) => handlers.delete(event),
  };
  const { business } = await openTickets();
  const selection = { businessProfileId: business.id };
  expect(live.socket.emit).toHaveBeenCalledWith('join_business_menu', selection, expect.any(Function));
  const changed = handlers.get('business_menu_changed');
  const initial = reads();
  changed({ businessProfileId: 'another' });
  await pass(320);
  expect(reads()).toBe(initial);
  menu = [row('p1', JOLLOF)];
  for (let i = 0; i < 8; i++) changed({ ...selection, isAvailable: true });
  await pass(320);
  expect(reads()).toBe(initial + 1);
  expect(marks()).toBeGreaterThan(0);
  menu = [];
  handlers.get('connect')();
  live.socket.emit.mock.calls.at(-1)[2](null, { ok: true, ...selection });
  await pass(320);
  expect(marks()).toBe(0);
  changed(selection);
  cleanup();
  await pass(320);
  expect(reads()).toBe(initial + 2);
  expect(live.socket.emit).toHaveBeenCalledWith('leave_business_menu', selection);
  expect(handlers.has('business_menu_changed')).toBe(false);
});
