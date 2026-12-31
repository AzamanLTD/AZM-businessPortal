// The cart on the customer's phone while the till rings it up, and the receipt
// that stays there (AZM-backend docs/till-on-the-phone.md), against the
// stand-in server (e2e/standin/counter.js).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { posOutbox } from '@/lib/posOutbox';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { counterStandIn } from '../../e2e/standin/counter';
import { serve } from '../../e2e/standin/serve';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));
const line = vi.hoisted(() => {
  const handlers = new Map();
  return { handlers, socket: { on: (e, h) => handlers.set(e, h), off: (e, h) => { if (handlers.get(e) === h) handlers.delete(e); } } };
});
vi.mock('@/lib/socket', () => ({ getSocket: () => line.socket }));

const { default: POS } = await import('@/pages/POS');

const LIVE = '/api/business-os/pos/live';
const ORDER = '/api/business-os/pos/order';
let baskets;
let queries;
let sent = [];
let answer; // set to hold back or replace what the server says
function mount(search = 'till=open&stock=untracked', override = null) {
  invalidatePermissionCache();
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  if (q.has('outletStock')) home.who.products.find(p => p.id === 'r1').locationId = 'loc-2';
  baskets = counter.baskets;
  serve([...counter.routes, ...home.routes], { failing: home.failing });
  const served = window.fetch;
  sent = []; answer = override;
  window.fetch = async (input, init = {}) => {
    const one = { method: (init.method || 'GET').toUpperCase(), path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null };
    sent.push({ ...one, workplace: new Headers(init.headers).get('x-azaman-business') });
    return (await answer?.(one)) ?? served(input, init);
  };
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  queries = client;
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}><MemoryRouter><POS /></MemoryRouter></LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const item = (name) => screen.getAllByTestId('pos-item').find((b) => b.textContent.includes(name));
const ready = () => waitFor(() => expect(item('Kelewele').disabled).toBe(false));
const phone = () => screen.getByTestId('customer-phone');
const changes = () => sent.filter((r) => r.method === 'PUT' && r.path.startsWith(LIVE)).map((r) => r.body);
const requests = () => sent.filter((r) => r.path === LIVE).map((r) => r.body);
const branchPicker = () => screen.findByRole('combobox', { name: 'Branch for this sale' });
const connect = () => screen.getByRole('button', { name: 'Connect' });
const respond = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
async function enterFour(code = '0007') {
  fireEvent.click(await screen.findByRole('button', { name: 'Show it on their phone' }));
  fireEvent.change(screen.getByLabelText("Customer's code"), { target: { value: code } });
  return branchPicker();
}
function signal(basket) {
  act(() => line.handlers.get('till_customer_changed')({ basket: { ...basket } }));
}
async function typeCode(code) {
  fireEvent.click(await screen.findByRole('button', { name: 'Show it on their phone' }));
  fireEvent.change(screen.getByLabelText("Customer's code"), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
}
async function pay() {
  fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
  fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: /Confirm payment/ }));
  return screen.findByTestId('receipt-total');
}

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(() => { cleanup(); onlineManager.setOnline(true); });

describe('a shop outlet at the till', () => {
  const second = { id: 'loc-2', label: 'East Legon branch' };
  const terms = (branches = [second], branchRequired = true) => respond({
    success: true, available: true, currency: 'GHS', taxRules: [], methods: ['CASH'], branches, branchRequired,
  });
  const scoped = (r) => {
    if (r.path.includes('/employees/me')) return respond({ employee: { canUseTill: true, effectivePermissions: [] } });
    if (r.path.includes('/pos/settlement?')) return terms();
    if (r.path.startsWith('/api/business-os/pos/products?')) {
      const query = new URL(r.path, 'http://local').searchParams;
      if (query.get('branchId') !== second.id) return respond({}, 403);
      const row = { id: 'r1', name: 'Legon only', priceGhs: '135.00', stockQty: 2, soldOut: false, branch: second };
      return query.get('cursor') === 'r1'
        ? respond({ success: true, products: [{ ...row, id: 'p4', name: 'Shared', branch: null }], nextCursor: null })
        : respond({ success: true, products: [row], nextCursor: 'r1' });
    }
    return null;
  };
  const picker = () => screen.getByRole('combobox', { name: 'Till outlet' });
  async function selectOutlet() {
    fireEvent.change(await screen.findByRole('combobox', { name: 'Till outlet' }), { target: { value: second.id } });
    await waitFor(() => expect(item('Shared')).toBeEnabled());
  }

  it('keeps a scoped cashier off the general catalogue and pins a paged local item to checkout', async () => {
    mount('type=RETAIL&till=open&branches=2&outletStock&as=staff&rights=orders.manage', scoped);
    await screen.findByText('Choose the branch for this sale');
    expect(screen.queryByLabelText('Search items')).toBeNull();
    expect(screen.queryByRole('complementary', {name:'Cart'})).toBeNull();
    expect(within(screen.getByLabelText('Till access')).getByLabelText('Till outlet')).toBeEnabled();
    expect(screen.queryByTestId('pos-item')).toBeNull();
    expect(screen.queryByTestId('customer-phone')).toBeNull();
    await selectOutlet();
    expect(sent.some(r => r.path.includes('/api/business/products'))).toBe(false);
    expect(sent.filter(r => r.path.includes('/pos/products?')).map(r => r.workplace)).toEqual(['biz-1', 'biz-1']);
    fireEvent.click(item('Legon only'));
    expect(picker()).toBeDisabled();
    await pay();
    expect(sent.find(r => r.path === ORDER).body).toMatchObject({
      locationId: second.id, items: [{ productId: 'r1', quantity: 1 }],
    });
  });

  it.each(['0007', '482913'])('keeps the selected outlet on phone connection %s, even before an item', async (code) => {
    mount('type=RETAIL&till=open&branches=2&outletStock', scoped);
    await selectOutlet();
    fireEvent.click(screen.getByRole('button', { name: 'Show it on their phone' }));
    fireEvent.change(screen.getByLabelText("Customer's code"), { target: { value: code } });
    await waitFor(() => expect(connect()).toBeEnabled());
    expect(screen.queryByLabelText('Branch for this sale')).toBeNull();
    fireEvent.click(connect());
    await waitFor(() => expect(requests()).toEqual([{ code, locationId: second.id }]));
    expect(picker()).toBeDisabled();
    await waitFor(() => expect(phone()).toHaveAttribute('data-status', code === '0007' ? 'ASKING' : 'LIVE'));
    fireEvent.click(item('Legon only'));
    await pay();
    expect(sent.find(r => r.path === ORDER).body).toMatchObject({ liveBasketId: 'basket-1', locationId: second.id });
  });

  it('replays the queued sale at its original outlet after the cashier switches', async () => {
    const first = { id: 'loc-1', label: 'Central' };
    mount('type=RETAIL&till=open&branches=2&outletStock', r => {
      if (r.path.includes('/pos/settlement?')) return terms([first, second]);
      if (r.path.includes('branchId=loc-1')) return respond({ success: true, products: [], nextCursor: null });
      return scoped(r);
    });
    await selectOutlet();
    fireEvent.click(item('Legon only'));
    act(() => window.dispatchEvent(new Event('offline')));
    await pay();
    expect(sent.some(r => r.path === ORDER)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.change(picker(), { target: { value: first.id } });
    expect(picker()).toHaveValue(first.id);
    expect(screen.queryByText('Legon only')).toBeNull();
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(sent.find(r => r.path === ORDER)?.body).toMatchObject({
      locationId: second.id, items: [{ productId: 'r1', quantity: 1 }],
    }));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('1 offline order(s) synced!'));
  });

  it('stops a replay between sales when another cashier takes over the same shop', async () => {
    const owner = posOutbox('biz-1', 20);
    const cashier = posOutbox('biz-1', 77);
    const sale = (key, locationId) => ({
      items: [{ productId: 'r1', quantity: 1 }], source: 'POS', paymentMethod: 'CASH',
      cashGiven: 200, locationId, idempotencyKey: key,
    });
    const first = sale('first', 'loc-1');
    const next = sale('next', second.id);
    owner.enqueue({ type: 'CREATE_ORDER', payload: first });
    owner.enqueue({ type: 'CREATE_ORDER', payload: next });
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const original = mount('type=RETAIL&till=open&branches=2', r => r.path === ORDER ? pending : scoped(r));
    await waitFor(() => expect(sent.filter(r => r.path === ORDER).map(r => r.body)).toEqual([first]));
    original.unmount();
    const replacement = mount('type=RETAIL&till=open&branches=2&as=staff&rights=orders.manage', scoped);
    await screen.findByLabelText('Till outlet');
    await act(async () => {
      finish(respond({ success: true, order: { id: 'one', businessProfileId: 'biz-1',
        locationId: first.locationId, idempotencyKey: first.idempotencyKey, status: 'COMPLETED' } }));
    });
    await waitFor(() => expect(owner.queued().map(row => row.payload)).toEqual([next]));
    expect(owner.queued()[0].refusals).toBe(0);
    expect(cashier.queued()).toEqual([]);
    expect(sent.filter(r => r.path === ORDER)).toEqual([]);
    expect(toast.go).not.toHaveBeenCalled();
    expect(toast.stop).not.toHaveBeenCalled();
    replacement.unmount();
    mount('type=RETAIL&till=open&branches=2', scoped);
    await waitFor(() => expect(owner.queued()).toEqual([]));
    expect(sent.filter(r => r.path === ORDER).map(r => r.body)).toEqual([next]);
  });

  it('drops the draft and phone if the selected outlet is withdrawn', async () => {
    mount('type=RETAIL&till=open&branches=2&outletStock', scoped);
    await selectOutlet();
    await typeCode('482913');
    await waitFor(() => expect(phone()).toHaveAttribute('data-status', 'LIVE'));
    fireEvent.click(item('Legon only'));
    answer = r => r.path.includes('/pos/settlement?') ? terms([]) : scoped(r);
    await act(async () => { await queries.invalidateQueries({ queryKey: ['pos-settlement'] }); });
    await waitFor(() => expect(sent.some(r => r.path.endsWith('/basket-1/let-go'))).toBe(true));
    expect(screen.queryByTestId('pos-item')).toBeNull();
    expect(screen.queryByRole('button', { name: /Charge/ })).toBeNull();
    expect(sent.some(r => r.path.includes('/api/business/products'))).toBe(false);
  });

  it('does not report payment against a different branch, and retries the original checkout', async () => {
    let wrong = true;
    mount('type=RETAIL&till=open&branches=2&outletStock', r => {
      if (r.path === ORDER && wrong) {
        wrong = false;
        return respond({ success: true, order: { id: 'paid', status: 'COMPLETED', businessProfileId: 'biz-1',
          locationId: 'loc-1', idempotencyKey: r.body.idempotencyKey } });
      }
      return scoped(r);
    });
    await selectOutlet();
    fireEvent.click(item('Legon only'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '200' } });
    const confirm = screen.getByRole('button', { name: /Confirm payment/ });
    fireEvent.click(confirm);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/may have gone through/), expect.anything()));
    expect(screen.queryByTestId('receipt-total')).toBeNull();
    fireEvent.click(confirm);
    await screen.findByTestId('receipt-total');
    const orders = sent.filter(r => r.path === ORDER);
    expect(orders[1].body).toEqual(orders[0].body);
  });
});

describe('the customer’s phone at the till', () => {
  it('uses the exact selected branch for the last four digits, the basket and the receipt', async () => {
    mount('till=open&stock=untracked&branches=2'); await ready();
    const select = await enterFour();
    expect(select).toHaveValue('');
    expect(connect()).toBeDisabled();
    fireEvent.submit(select.closest('form'));
    expect(requests()).toEqual([]);
    fireEvent.change(select, { target: { value: 'loc-2' } });
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    expect(phone()).toHaveTextContent('East Legon branch');
    expect(requests()).toEqual([{ code: '0007', locationId: 'loc-2' }]);
    const asked = baskets.get('basket-1');
    signal({ ...asked, customer: { name: 'Hidden' } });
    signal({ ...asked, status: 'LIVE', locationId: 'loc-1', customer: { name: 'Wrong branch' } });
    expect(phone()).not.toHaveTextContent(/Hidden|Wrong branch/);
    expect(phone()).toHaveAttribute('data-status', 'ASKING');
    fireEvent.click(item('Kelewele'));
    await waitFor(() => expect(asked.lines).toEqual([{ productId: 'p4', quantity: 1 }]));
    Object.assign(asked, { status: 'LIVE', customer: { name: 'Ama' } });
    signal(asked);
    expect(phone()).toHaveTextContent('Ama');
    fireEvent.click(item('Kelewele'));
    await waitFor(() => expect(asked.lines).toEqual([{ productId: 'p4', quantity: 2 }]));
    await pay();
    expect(sent.find((r) => r.path === ORDER).body).toMatchObject({ liveBasketId: asked.id, locationId: 'loc-2' });
    expect(sent.filter((r) => r.path.startsWith(LIVE) || r.path === ORDER).every((r) => r.workplace === 'biz-1')).toBe(true);
    expect(screen.getByTestId('receipt-kept')).toHaveTextContent("The receipt is on Ama's phone");
  });

  it('can sell at the only branch before approval and shows a scannable receipt, without a name', async () => {
    mount(); await ready();
    expect(await enterFour()).toHaveValue('loc-1');
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    expect(requests()).toEqual([{ code: '0007', locationId: 'loc-1' }]);
    fireEvent.click(item('Kelewele'));
    await pay();
    expect(sent.find((r) => r.path === ORDER).body).toMatchObject({ liveBasketId: 'basket-1', locationId: 'loc-1' });
    expect(baskets.get('basket-1').status).toBe('CLOSED');
    expect(screen.getByTestId('receipt-code')).toBeInTheDocument();
    expect(screen.queryByTestId('receipt-kept')).toBeNull();
  });

  it('retries an unanswered sale at its original branch even if the customer has left', async () => {
    mount('till=open&stock=untracked&branches=2'); await ready();
    fireEvent.change(await enterFour(), { target: { value: 'loc-2' } });
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    fireEvent.click(item('Kelewele'));
    const orders = () => sent.filter((r) => r.path === ORDER).map((r) => r.body);
    answer = (r) => r.path === ORDER && orders().length === 1 ? respond({ success: true }) : null;
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '200' } });
    const confirm = screen.getByRole('button', { name: /Confirm payment/ });
    fireEvent.click(confirm);
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/may have gone through/), expect.anything()));
    signal({ ...baskets.get('basket-1'), status: 'CLOSED', closedBy: 'CUSTOMER' });
    fireEvent.click(confirm);
    await screen.findByTestId('receipt-total');
    expect(orders()).toHaveLength(2);
    expect(orders()[1]).toMatchObject({ locationId: 'loc-2', idempotencyKey: orders()[0].idempotencyKey });
    expect(orders()[1]).not.toHaveProperty('liveBasketId');
  });

  it('never distinguishes a miss from a duplicate and still accepts the shopping code without a branch', async () => {
    mount(); await ready();
    await enterFour('9999');
    fireEvent.click(connect());
    const message = (await screen.findByRole('alert')).textContent;
    expect(message).toMatch(/shopping code/);
    answer = (r) => r.path === LIVE && r.body.code === '8888'
      ? respond({ success: false, code: 'NEARBY_UNAVAILABLE', message: 'Two possible customers' }, 409) : null;
    const field = screen.getByLabelText("Customer's code");
    fireEvent.change(field, { target: { value: '8888' } });
    fireEvent.click(connect());
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    fireEvent.change(field, { target: { value: '482913' } });
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    expect(requests().at(-1)).toEqual({ code: '482913' });
  });

  it('requires the cashier’s own branch grant and lets go when a refresh withdraws it', async () => {
    mount('till=open&stock=untracked&branches=2&as=staff&rights=orders.manage,orders.view,products.view,restaurant.menu.view');
    let allowed = true;
    answer = (r) => r.path === '/api/access/me?business=biz-1' ? respond({
      success: true, user: { id: 77 }, businesses: [{ businessId: 'biz-1', outletIds: null,
        business: ['orders.view'], outlets: { 'loc-2': allowed ? ['orders.manage'] : [] } }],
    }) : null;
    const select = await enterFour();
    expect(select).toHaveValue('');
    expect(select).not.toHaveTextContent('Osu');
    fireEvent.change(select, { target: { value: 'loc-2' } });
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    allowed = false;
    await act(async () => queries.invalidateQueries({ queryKey: ['pos-presence-branches'] }));
    await waitFor(() => expect(baskets.get('basket-1').status).toBe('CLOSED'));
    signal({ ...baskets.get('basket-1'), status: 'LIVE', customer: { name: 'Old customer' } });
    expect(phone()).not.toHaveTextContent('Old customer');
  });

  it('does not guess an outlet when the active list fails, and keeps full IDs usable', async () => {
    mount('till=open&stock=untracked&fail=fulfilment-options'); await ready();
    await typeCode('0007');
    await screen.findByText(/No branch confirmed/);
    expect(connect()).toBeDisabled();
    expect(requests()).toEqual([]);
    fireEvent.change(screen.getByLabelText("Customer's code"), { target: { value: 'AZM-000000123' } });
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    expect(requests()).toEqual([{ code: 'AZM-000000123' }]);
  });

  it('rejects a response from another branch before sending any items', async () => {
    mount(); await ready();
    answer = (r) => r.path === LIVE ? respond({ success: true, basket: {
      id: 'other', status: 'ASKING', connectedBy: 'PRESENCE', locationId: 'loc-2', customer: { name: 'Wrong' },
    } }) : null;
    fireEvent.click(item('Kelewele'));
    await enterFour();
    fireEvent.click(connect());
    expect(await screen.findByRole('alert')).toHaveTextContent('shopping code');
    expect(changes()).toEqual([]);
    expect(sent.some((r) => r.path === LIVE + '/other/let-go')).toBe(true);
  });

  it('forgets the entered digits and rejects a late connection when a sale finishes first', async () => {
    mount(); await ready();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    answer = (r) => r.path === LIVE ? held : null;
    fireEvent.click(item('Kelewele'));
    await enterFour();
    fireEvent.click(connect());
    await waitFor(() => expect(requests()).toHaveLength(1));
    await pay();
    expect(sent.find((r) => r.path === ORDER).body).not.toHaveProperty('liveBasketId');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(within(phone()).getByRole('button', { name: 'Show it on their phone' }));
    expect(screen.getByLabelText("Customer's code")).toHaveValue('');
    await act(async () => release(respond({ success: true, basket: {
      id: 'late', status: 'ASKING', connectedBy: 'PRESENCE', locationId: 'loc-1',
    } })));
    await waitFor(() => expect(sent.some((r) => r.path === LIVE + '/late/let-go')).toBe(true));
    expect(changes()).toEqual([]);
    expect(phone()).not.toHaveTextContent('Asking their phone');
  });

  it('drops a cancelled request that returns after connecting at another branch', async () => {
    mount('till=open&stock=untracked&branches=2'); await ready();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    answer = (r) => r.path === LIVE && r.body.locationId === 'loc-1' ? held : null;
    fireEvent.change(await enterFour(), { target: { value: 'loc-1' } });
    fireEvent.click(connect());
    await waitFor(() => expect(requests()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: "Go on without the customer's phone" }));
    fireEvent.change(await enterFour(), { target: { value: 'loc-2' } });
    await waitFor(() => expect(connect()).toBeEnabled());
    fireEvent.click(connect());
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    await act(async () => release(respond({ success: true, basket: {
      id: 'late', status: 'ASKING', connectedBy: 'PRESENCE', locationId: 'loc-1',
    } })));
    await waitFor(() => expect(sent.some((r) => r.path === LIVE + '/late/let-go')).toBe(true));
    expect(phone()).toHaveTextContent('East Legon');
    expect(sent.some((r) => r.path === LIVE + '/late' && r.method === 'PUT')).toBe(false);
  });

  it('shows who is watching, and sends the whole cart, without a price, for every change', async () => {
    mount(); await ready();
    fireEvent.click(item('Kelewele'));
    await typeCode('482913');
    await waitFor(() => expect(phone()).toHaveTextContent('AmaSees this on their phone'));
    await waitFor(() => expect(changes()).toEqual([{ items: [{ productId: 'p4', quantity: 1 }], change: 1 }]));
    fireEvent.click(item('Kelewele'));
    await waitFor(() => expect(changes().at(-1)).toEqual({ items: [{ productId: 'p4', quantity: 2 }], change: 2 }));
  });

  it('keeps the receipt on the phone of whoever watched, and the next cart is nobody’s', async () => {
    mount(); await ready();
    await typeCode('482913');
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    fireEvent.click(item('Kelewele'));
    await pay();
    expect(sent.find((r) => r.path === '/api/business-os/pos/order').body.liveBasketId).toBe('basket-1');
    expect(screen.getByTestId('receipt-kept')).toHaveTextContent("The receipt is on Ama's phone");
    expect(screen.queryByTestId('receipt-code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(phone()).toHaveTextContent('Show it on their phone');
    const before = sent.length;
    fireEvent.click(item('Kelewele'));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(sent.slice(before).filter((r) => r.path.startsWith(LIVE))).toEqual([]);
  });

  it('without a customer, the receipt has a code to scan', async () => {
    mount(); await ready();
    fireEvent.click(item('Kelewele'));
    await pay();
    expect(sent.find((r) => r.path === '/api/business-os/pos/order').body).not.toHaveProperty('liveBasketId');
    expect(screen.getByRole('img', { name: 'Code for this receipt' })).toBeInTheDocument();
    expect(screen.queryByTestId('receipt-kept')).toBeNull();
  });

  it('an Azaman number only asks; the name is shown after their yes', async () => {
    mount(); await ready();
    await typeCode('AZM-000000123');
    await waitFor(() => expect(phone()).toHaveTextContent('Asking their phone'));
    expect(phone()).not.toHaveTextContent('Ama');
    act(() => line.handlers.get('till_customer_changed')({ basket: { id: 'basket-1', status: 'LIVE', closedBy: null, revision: 1, customer: { name: 'Ama', pictureUrl: null }, expiresAt: new Date(Date.now() + 60_000).toISOString() } }));
    expect(phone()).toHaveTextContent('AmaSees this on their phone');
    // An older word that arrives late takes nobody off.
    act(() => line.handlers.get('till_customer_changed')({ basket: { id: 'basket-1', status: 'ASKING', closedBy: null, revision: 0, customer: null } }));
    expect(phone()).toHaveTextContent('Ama');
  });

  it('says when the customer took it off, keeps the cart, and sells without them', async () => {
    mount(); await ready();
    await typeCode('482913');
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    fireEvent.click(item('Kelewele'));
    act(() => line.handlers.get('till_customer_changed')({ basket: { id: 'basket-1', status: 'CLOSED', closedBy: 'CUSTOMER', revision: 1, customer: null } }));
    expect(phone()).toHaveTextContent('Ama took this basket off their phone. Carry on as usual.');
    expect(screen.getByTestId('pos-total')).toHaveTextContent('GH₵ 26.14');
    fireEvent.click(within(phone()).getByRole('button', { name: 'Close this message' }));
    expect(phone()).not.toHaveTextContent('took this basket off');
    await pay();
    expect(screen.getByTestId('receipt-code')).toBeInTheDocument();
  });

  it('sends one change at a time and skips what was overtaken', async () => {
    mount(); await ready();
    await typeCode('482913');
    await waitFor(() => expect(changes()).toHaveLength(1));
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    let release;
    const held = new Promise((r) => { release = r; });
    answer = async (one) => { if (one.method === 'PUT') await held; };
    for (let i = 0; i < 4; i += 1) fireEvent.click(item('Kelewele'));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(changes()).toHaveLength(2);
    await act(async () => { release(); });
    await waitFor(() => expect(changes().at(-1).items).toEqual([{ productId: 'p4', quantity: 4 }]));
    expect(changes()).toHaveLength(3);
    expect(changes().map((c) => c.change)).toEqual([1, 2, 3]);
  });

  it('says when a change did not reach the phone, tries it again, and still sells', async () => {
    mount(); await ready();
    await typeCode('482913');
    await waitFor(() => expect(changes()).toHaveLength(1));
    let down = true;
    answer = async (one) => (one.method === 'PUT' && down ? new Response('{"success":false,"message":"Busy"}', { status: 503, headers: { 'Content-Type': 'application/json' } }) : null);
    fireEvent.click(item('Kelewele'));
    await waitFor(() => expect(phone()).toHaveTextContent('has not reached their phone yet'));
    expect(screen.getByRole('button', { name: /Charge/ })).toBeEnabled();
    down = false;
    await waitFor(() => expect(phone()).toHaveTextContent('Sees this on their phone'), { timeout: 4000 });
    expect(changes().at(-1).items).toEqual([{ productId: 'p4', quantity: 1 }]);
  });

  it('a code that does not work is said beside the field, and nothing else changes', async () => {
    mount(); await ready();
    await typeCode('111111');
    expect(await screen.findByRole('alert')).toHaveTextContent('This code does not work. Ask the customer to show a new one.');
    expect(screen.getByLabelText("Customer's code")).toHaveValue('111111');
    expect(toast.stop).not.toHaveBeenCalled();
  });

  it('a scanner reading the customer’s code connects the phone, here and from a paired phone', async () => {
    mount(); await ready();
    const find = screen.getByRole('textbox', { name: 'Search items' });
    fireEvent.change(find, { target: { value: `azaman://shop/${'a'.repeat(32)}` } });
    fireEvent.keyDown(find, { key: 'Enter' });
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    expect(find).toHaveValue('');
    fireEvent.click(within(phone()).getByRole('button', { name: 'Let go' }));
    expect(phone()).toHaveTextContent('Show it on their phone');
    await waitFor(() => expect(sent.some((r) => r.path === `${LIVE}/basket-1/let-go`)).toBe(true));
    act(() => line.handlers.get('device_scan')({ kind: 'QR', value: `azaman://shop/${'b'.repeat(32)}`, staffName: 'esi' }));
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    expect(toast.neutral).not.toHaveBeenCalled();
  });

  it('lets the customer go when the page is left, and is not offered where nothing can be sold', async () => {
    const page = mount(); await ready();
    await typeCode('482913');
    await waitFor(() => expect(phone()).toHaveTextContent('Ama'));
    page.unmount();
    expect(sent.at(-1)).toMatchObject({ method: 'POST', path: `${LIVE}/basket-1/let-go` });
    mount('till=closed&stock=untracked');
    await screen.findByTestId('pos-till-closed');
    expect(screen.queryByTestId('customer-phone')).toBeNull();
  });
});
describe('numbered units at the Shop counter', () => {
  const serialItem = (id, name) => ({
    id, name, priceGhs: '20.00', stockQty: 4, soldOut: false,
    serialRequired: true, serialSaleReady: true,
  });
  const stock = [serialItem('r1', 'Radio'), serialItem('r2', 'Handset')];
  const counter = (rows = stock, options = {}) => r => {
    if (r.path.includes('/pos/settlement?')) return respond({
      success: true, available: true, currency: 'GHS', taxRules: [], methods: ['CASH'],
      branches: [], branchRequired: false, serialSaleReady: true, ...options,
    });
    if (r.path.includes('/pos/products?')) return respond({ success: true, products: rows, nextCursor: null });
    if (r.path === ORDER) {
      const qty = r.body.items.reduce((n, i) => n + i.quantity, 0);
      return respond({
        success: true, computedGrand: String(qty * 20), change: String(200 - qty * 20),
        serialUnitCount: r.body.items.reduce((n, i) => n + (i.serialNumbers?.length || 0), 0),
        order: { id: 'sale-1', status: 'COMPLETED', currency: 'GHS', businessProfileId: 'biz-1',
          idempotencyKey: r.body.idempotencyKey },
      });
    }
    if (r.path.endsWith('/sale-1/undo')) return respond({
      success: true, order: { id: 'sale-1', status: 'CANCELLED' }, already: false,
      serialUnitCount: 2, giveBackGhs: '40.00', countByHand: [],
    });
    return null;
  };
  const sale = () => sent.filter(r => r.path === ORDER);
  const confirm = () => screen.getByRole('button', { name: 'Confirm payment' });
  const enter = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const begin = async (items = ['Radio'], respondTo = counter()) => {
    mount('type=RETAIL&till=open', respondTo);
    await waitFor(() => expect(item('Radio')).toBeEnabled());
    items.forEach(name => fireEvent.click(item(name)));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '200' } });
  };

  it('requires the actual units on sale and return and keeps them off receipts and the phone', async () => {
    await begin(['Radio', 'Handset']);
    expect(confirm()).toBeDisabled();
    enter('Serial numbers for Radio', 'Case-123');
    enter('Serial numbers for Handset', 'case-123');
    expect(confirm()).toBeDisabled();
    await waitFor(() => expect(screen.getByText(/same serial appears on two items/)).toBeVisible());
    enter('Serial numbers for Handset', 'Case-124');
    fireEvent.click(confirm());
    await screen.findByTestId('receipt-total');
    expect(sale()[0].body.items).toEqual([
      { productId: 'r1', quantity: 1, serialNumbers: ['Case-123'] },
      { productId: 'r2', quantity: 1, serialNumbers: ['Case-124'] },
    ]);
    expect(document.body.textContent).not.toContain('Case-12');
    expect(JSON.stringify(sent.filter(r => r.path !== ORDER))).not.toContain('Case-12');
    expect(JSON.stringify(queries.getMutationCache().getAll().map(m => m.state.variables))).not.toContain('Case-12');
    expect(JSON.stringify(localStorage)).not.toContain('Case-12');
    fireEvent.click(screen.getByRole('button', { name: /Take this sale back/ }));
    const undo = await screen.findByRole('button', { name: 'Take the sale back' });
    fireEvent.click(screen.getByRole('button', { name: 'Wrong item' }));
    enter('Returned serial numbers', 'Case-123');
    expect(undo).toBeDisabled();
    enter('Returned serial numbers', 'Case-123\nCase-124');
    expect(undo).toBeDisabled();
    const returned = screen.getByRole('checkbox', { name: /All returned units/ });
    fireEvent.click(returned);
    expect(undo).toBeEnabled();
    enter('Returned serial numbers', 'Case-124\nCase-123');
    expect(undo).toBeDisabled();
    fireEvent.click(returned);
    fireEvent.click(undo);
    await screen.findByTestId('undo-give-back');
    expect(sent.find(r => r.path.endsWith('/sale-1/undo')).workplace).toBe('biz-1');
    expect(sent.find(r => r.path.endsWith('/sale-1/undo')).body).toEqual({
      reason: 'Wrong item', returnedSerialNumbers: ['Case-124', 'Case-123'],
    });
  });

  it('needs all numbers, refuses offline recording and discards the inputs on cancellation', async () => {
    await begin(['Radio', 'Radio']);
    enter('Serial numbers for Radio', 'one');
    expect(confirm()).toBeDisabled();
    enter('Serial numbers for Radio', 'one\ntwo');
    expect(confirm()).toBeEnabled();
    act(() => window.dispatchEvent(new Event('offline')));
    expect(confirm()).toBeDisabled();
    await waitFor(() => expect(screen.getByText(/Connect to the internet to check serial/)).toBeVisible());
    expect(screen.queryByText(/Order will be queued offline/)).toBeNull();
    expect(posOutbox('biz-1', 20).queued()).toEqual([]);
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    expect(await screen.findByLabelText('Serial numbers for Radio')).toHaveValue('');
    expect(sale()).toHaveLength(0);
  });

  it('never instructs a clerk to return cash from a mismatched undo response', async () => {
    await begin(['Radio'], r => {
      if (r.path.endsWith('/sale-1/undo')) return respond({
        success: true, order: { id: 'sale-1', status: 'CANCELLED' },
        already: false, giveBackGhs: '20.00', countByHand: [],
      });
      return counter()(r);
    });
    enter('Serial numbers for Radio', 'radio-x');
    fireEvent.click(confirm());
    await screen.findByTestId('receipt-total');
    fireEvent.click(screen.getByRole('button', { name: /Take this sale back/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Wrong item' }));
    enter('Returned serial numbers', 'radio-x');
    fireEvent.click(screen.getByRole('checkbox', { name: /All returned units/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Take the sale back' }));
    await waitFor(() => expect(screen.getByText(/Return not confirmed/)).toBeVisible());
    expect(screen.queryByTestId('undo-give-back')).toBeNull();
    expect(sent.filter(r => r.path.endsWith('/sale-1/undo'))).toHaveLength(1);
  });

  it('withdraws a reviewed sale if serial support is turned off during payment', async () => {
    await begin();
    enter('Serial numbers for Radio', 'radio-x');
    expect(confirm()).toBeEnabled();
    answer = counter(stock, { serialSaleReady: false });
    await act(async () => { await queries.invalidateQueries({ queryKey: ['pos-settlement'] }); });
    await waitFor(() => expect(screen.getByText(/Serial numbers cannot be checked/)).toBeVisible());
    expect(confirm()).toBeDisabled();
    expect(screen.queryByDisplayValue('radio-x')).toBeNull();
    expect(sale()).toHaveLength(0);
  });

  it('replays only the exact same units if the server did not confirm the count', async () => {
    let lost = true;
    await begin(['Radio', 'Radio'], r => {
      if (r.path === ORDER && lost) {
        lost = false;
        return respond({ success: true, serialUnitCount: 1, order: { id: 'x', status: 'COMPLETED',
          businessProfileId: 'biz-1', idempotencyKey: r.body.idempotencyKey } });
      }
      return counter()(r);
    });
    enter('Serial numbers for Radio', 'radio-A\nradio-B');
    fireEvent.click(confirm());
    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(screen.queryByTestId('receipt-total')).toBeNull();
    enter('Serial numbers for Radio', 'radio-C\nradio-B');
    fireEvent.click(confirm());
    await waitFor(() => expect(toast.stop).toHaveBeenCalledTimes(2));
    expect(sale()).toHaveLength(1);
    enter('Serial numbers for Radio', 'RADIO-B\nradio-A');
    fireEvent.click(confirm());
    await screen.findByTestId('receipt-total');
    expect(sale()[1].body.idempotencyKey).toBe(sale()[0].body.idempotencyKey);
  });

  it.each([
    { serialSaleReady: false },
    { serialRequired: undefined },
  ])('rejects incomplete serial capability %j', async patch => {
    await begin(['Radio'], counter([{ ...stock[0], ...patch }]));
    expect(confirm()).toBeDisabled();
    expect(screen.queryByLabelText('Serial numbers for Radio')).toBeNull();
    expect(sale()).toHaveLength(0);
  });
});
