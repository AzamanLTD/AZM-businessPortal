// The cart on the customer's phone while the till rings it up, and the receipt
// that stays there (AZM-backend docs/till-on-the-phone.md), against the
// stand-in server (e2e/standin/counter.js).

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
const line = vi.hoisted(() => {
  const handlers = new Map();
  return { handlers, socket: { on: (e, h) => handlers.set(e, h), off: (e, h) => { if (handlers.get(e) === h) handlers.delete(e); } } };
});
vi.mock('@/lib/socket', () => ({ getSocket: () => line.socket }));

const { default: POS } = await import('@/pages/POS');

const LIVE = '/api/business-os/pos/live';
let sent = [];
let answer; // set to hold back or replace what the server says
function mount(search = 'till=open&stock=untracked') {
  invalidatePermissionCache();
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  serve([...counter.routes, ...home.routes], { failing: home.failing });
  const served = window.fetch;
  sent = []; answer = null;
  window.fetch = async (input, init = {}) => {
    const one = { method: (init.method || 'GET').toUpperCase(), path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null };
    sent.push(one);
    return (await answer?.(one)) ?? served(input, init);
  };
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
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
afterEach(() => { cleanup(); });

describe('the customer’s phone at the till', () => {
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
