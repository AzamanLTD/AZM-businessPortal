// The till (POS) against the stand-in server (e2e/standin/counter.js), which
// answers as the real routes do (checked against the server on 30 Nov).
//
// What the till used to do with the real server: show every item at
// "GHS 0.00" (it read `product.price`, a field the server never sends; prices
// are `priceUsdc` and, for cash, `priceGhs`), send `qty` where the server
// reads `quantity`, and ask for the tax presets of people the server refuses
// them to.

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
import { CediRateProvider } from '@/lib/CediRate';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));
// A paired phone's scans arrive on the portal user's socket (device_scan).
const phone = vi.hoisted(() => {
  const handlers = new Map();
  return {
    handlers,
    socket: { on: (e, h) => handlers.set(e, h), off: (e, h) => { if (handlers.get(e) === h) handlers.delete(e); } },
  };
});
vi.mock('@/lib/socket', () => ({ getSocket: () => phone.socket }));

const { default: POS, ReceiptModal, tillSellable } = await import('@/pages/POS');
const { notRecordedKey } = await import('@/lib/posOutbox');
const { receiptAmounts } = await import('@/lib/posCheckout');

let sent = [];
function mount(search = '') {
  invalidatePermissionCache();
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  serve([...counter.routes, ...home.routes], { failing: home.failing });
  const served = window.fetch;
  sent = [];
  window.fetch = (input, init = {}) => {
    sent.push({ method: (init.method || 'GET').toUpperCase(), path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null });
    return served(input, init);
  };
  const auth = {
    user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><POS /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const item = (name) => screen.getAllByTestId('pos-item').find((b) => b.textContent.includes(name));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe('the till', () => {
  it('shows each item at its cedi price, and an item without one as having none, never GHS 0.00', async () => {
    mount();
    await waitFor(() => expect(item('Jollof rice with grilled chicken')).toBeTruthy());
    expect(item('Jollof rice with grilled chicken').textContent).toContain('GH₵ 95.00');
    expect(item('Red red with plantain').textContent).toContain('No cedi price');
    expect(item('Red red with plantain').disabled).toBe(true);
    expect(document.body.textContent).not.toMatch(/GHS 0\.00|GH₵ 0\.00/);
  });

  it('sends quantity, as the server reads it, and says what the server answered when it refuses the sale', async () => {
    // The menu's stock not counted, so the till offers the item; this server has no settlement route to ask.
    mount('stock=untracked');
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    fireEvent.click(item('Kelewele'));
    fireEvent.click(item('Kelewele'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    // Cash is the only way the server takes a sale; AZM and split are not offered.
    expect(screen.queryByRole('button', { name: /AZM Balance|Split/ })).toBeNull();
    const cash = await screen.findByRole('spinbutton');
    fireEvent.change(cash, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm payment/ }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    const order = sent.find((r) => r.method === 'POST' && r.path === '/api/business-os/pos/order');
    expect(order.body.items).toEqual([{ productId: 'p4', quantity: 2 }]);
    expect(toast.stop.mock.calls[0][0]).toMatch(/POS settlement is not available/);
  });

  it('does not ask for the tax presets of someone the server refuses them to', async () => {
    mount('as=staff&rights=orders.manage,restaurant.menu.view');
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    expect(sent.some((r) => r.path.startsWith('/api/business-os/tax-presets'))).toBe(false);
  });

  it('shows the cashier the queued sales the server refused for good, with their receipts void, and only their own', async () => {
    localStorage.clear();
    const sale = (id, person) => ({ id, type: 'CREATE_ORDER', payload: {}, ts: Date.now() - 60_000, status: 'NOT_RECORDED', refusals: 3,
      lastReason: 'POS settlement is not available.', receipt: { items: [{ name: 'Kelewele', qty: 2, price: 25.5 }], total: 51, currency: 'GHS' }, person });
    localStorage.setItem(notRecordedKey('biz-1', 20), JSON.stringify([sale('s-owner', 'owner')]));
    localStorage.setItem(notRecordedKey('biz-1', 77), JSON.stringify([sale('s-staff', 'staff')]));
    mount();
    const banner = await screen.findByTestId('pos-not-recorded');
    const rows = within(banner).getAllByTestId('pos-not-recorded-sale');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toMatch(/Receipt void/);
    expect(rows[0].textContent).toMatch(/2× Kelewele/);
    expect(rows[0].textContent).toContain('GH₵ 51.00');
    expect(rows[0].textContent).toMatch(/POS settlement is not available/);
    expect(screen.queryByText(/queued/)).toBeNull();
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Seen' }));
    await waitFor(() => expect(screen.queryByTestId('pos-not-recorded')).toBeNull());
    expect(JSON.parse(localStorage.getItem(notRecordedKey('biz-1', 77)))).toHaveLength(1);
    localStorage.clear();
  });

  it('shows the sales queued before the update as not recorded, never sends them, and lets the cashier dismiss each', async () => {
    localStorage.clear();
    // The till's old queue, tied to no business or person: { type, payload, id, ts, status } as it was written.
    const ts = Date.now() - 3 * 86_400_000;
    localStorage.setItem('az_pos_outbox', JSON.stringify([
      { id: 'old-1', type: 'CREATE_ORDER', ts, status: 'PENDING', payload: { items: [{ productId: 'p-unknown', qty: 2 }], paymentMethod: 'CASH', cashGiven: 50, idempotencyKey: 'k1', source: 'POS' } },
      { id: 'old-2', type: 'CREATE_ORDER', ts, status: 'FAILED', retryCount: 2, payload: { items: [{ productId: 'p-gone', qty: 1 }], paymentMethod: 'SPLIT', cashGiven: 10, azmAmount: 5, idempotencyKey: 'k2', source: 'POS' } },
    ]));
    mount();
    const banner = await screen.findByTestId('pos-not-recorded');
    const old = within(banner).getAllByTestId('pos-not-recorded-legacy-sale');
    expect(old).toHaveLength(2);
    expect(within(banner).getByTestId('pos-not-recorded-legacy').textContent).toMatch(/before the last update were not recorded/);
    expect(old[0].textContent).toMatch(/From before the update/);
    expect(old[0].textContent).toMatch(/2× an item this till does not list/);
    expect(old[0].textContent).toContain('cash handed over 50.00 (currency not stated)');
    // Cash and AZM are shown apart, never added; no currency is claimed for them.
    expect(old[1].textContent).toContain('cash handed over 10.00');
    expect(old[1].textContent).toContain('AZM 5.00');
    expect(old[1].textContent).not.toContain('15.00');
    expect(banner.textContent).not.toMatch(/GH₵|\$/);
    await new Promise((r) => setTimeout(r, 30));
    // Online, with them on the device: nothing is sent for them.
    expect(sent.filter((r) => r.method === 'POST' && r.path.includes('/pos/order'))).toEqual([]);
    fireEvent.click(within(old[0]).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.getAllByTestId('pos-not-recorded-legacy-sale')).toHaveLength(1));
    fireEvent.click(within(screen.getByTestId('pos-not-recorded-legacy-sale')).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByTestId('pos-not-recorded')).toBeNull());
    expect(localStorage.getItem('az_pos_outbox')).toBeNull();
    localStorage.clear();
  });

  it('a receipt for a sale the server recorded in dollars shows a dash, never a converted figure or dollars', () => {
    render(
      <LazyMotion features={domAnimation}>
        <CediRateProvider rate={15}><ReceiptModal bizName="Chef Abby Kitchen" onClose={() => {}} order={{
          items: [{ name: 'Kelewele', qty: 2, price: 25.5 }], paymentMethod: 'CASH', cashGiven: 0,
          amounts: receiptAmounts({ computedGrand: '3.40', computedSubtotal: '3.40', computedTax: '0', change: '0', order: { currency: null, amountUsdc: 3.4 } }, { subtotal: 51, tax: 0, total: 51 }),
        }} /></CediRateProvider>
      </LazyMotion>,
    );
    // Recorded in dollars by the server: no cedi figure was sent, so a dash; the rate (15) is not used.
    expect(screen.getByTestId('receipt-total').textContent).toBe('—');
    expect(screen.getByTestId('receipt-currency-note').textContent).toMatch(/no cedi figure/);
    expect(screen.getByTestId('receipt-currency-note').textContent).not.toMatch(/USDC|\$/);
  });

  it('offers no item the server would refuse: out of stock, sold at one branch, sold out, no cedi price', async () => {
    // A menu item nobody counts (stockQty null, catalogRows.js) is sold; counted stock at 0 is refused.
    mount();
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    expect(item('Kelewele').disabled).toBe(false);
    expect(item('Kelewele').textContent).not.toContain('Out of stock');
    expect(item('Black soap').disabled).toBe(true);
    expect(item('Black soap').textContent).toContain('Out of stock');
    // Counted stock is shown, and the cart holds no more than is left.
    expect(item('Shea butter 250g').textContent).toContain('2 in stock');
    fireEvent.click(item('Shea butter 250g'));
    fireEvent.click(item('Shea butter 250g'));
    expect(item('Shea butter 250g').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'One more Shea butter 250g' })).toBeDisabled();
    expect(tillSellable({ isAvailable: true, locationId: 'loc-2', priceGhs: '9.00', stockQty: null })).toBe('Sold at one branch');
    expect(tillSellable({ isAvailable: false, locationId: null, priceGhs: '9.00', stockQty: null })).toBe('Sold out');
    expect(tillSellable({ isAvailable: true, locationId: null, priceGhs: '9.00', stockQty: null })).toBeNull();
  });

  it('says so when the server is not taking till sales, and charges nothing', async () => {
    mount('till=closed&stock=untracked');
    expect(await screen.findByTestId('pos-till-closed')).toHaveTextContent(/cannot record a sale yet/);
    await waitFor(() => expect(item('Kelewele').disabled).toBe(false));
    fireEvent.click(item('Kelewele'));
    expect(screen.getByRole('button', { name: /Charge/ })).toBeDisabled();
    expect(sent.some((r) => r.method === 'POST')).toBe(false);
  });

  it('with the till open, records the sale and prints the server’s own lines, total and change', async () => {
    mount('till=open&stock=untracked');
    await waitFor(() => expect(item('Kelewele').disabled).toBe(false));
    expect(screen.queryByTestId('pos-till-closed')).toBeNull();
    fireEvent.click(item('Kelewele'));
    fireEvent.click(item('Kelewele'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm payment/ }));
    // 2 × 25.50 = 51.00, with the business's 2.5% levy 1.28: 52.28, and 47.72 back.
    expect(await screen.findByTestId('receipt-total')).toHaveTextContent('GH₵ 52.28');
    expect(screen.getByTestId('receipt-change')).toHaveTextContent('GH₵ 47.72');
    expect(screen.getByTestId('receipt-lines')).toHaveTextContent(/2×\s*Kelewele/);
    expect(toast.go).toHaveBeenCalledWith('Sale recorded');
  });

  it('takes a sale back from its receipt, with a reason, and says what to give back', async () => {
    mount('till=open&stock=untracked');
    await waitFor(() => expect(item('Kelewele').disabled).toBe(false));
    fireEvent.click(item('Kelewele'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm payment/ }));
    await screen.findByTestId('receipt-total');
    fireEvent.click(screen.getByRole('button', { name: /Take this sale back/ }));
    const take = await screen.findByRole('button', { name: 'Take the sale back' });
    expect(take.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Rung up twice' }));
    fireEvent.click(take);
    // 25.50 and its 2.5% levy, as the server worked it out.
    expect(await screen.findByTestId('undo-give-back')).toHaveTextContent('Give GH₵ 26.14 back from the drawer.');
  });

  it('rings up a shop’s item from its barcode, as a scanner types it and presses Enter', async () => {
    mount('type=RETAIL&till=open');
    const find = await screen.findByRole('textbox', { name: 'Search items' });
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.change(find, { target: { value: '6291003040031' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(find).toHaveValue('');
    expect(screen.getByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Charge/ })).toHaveTextContent('GH₵ 369.00');
  });

  it('only receives a paired barcode in the focused till for the selected business', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    try {
      const search = 'type=RETAIL&till=open';
      const { bizProfile } = homeStandIn(new URLSearchParams(search));
      mount(search);
      await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
      const ack = vi.fn();
      const scan = { businessProfileId: bizProfile.id, pairingId: 'p1', kind: 'BARCODE', value: '6291003040031' };
      act(() => phone.handlers.get('device_scan')(scan, ack));
      focus.mockReturnValue(true);
      act(() => phone.handlers.get('device_scan')({ ...scan, businessProfileId: 'another' }, ack));
      expect(ack).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'One more Kente strip scarf' })).toBeNull();
      act(() => phone.handlers.get('device_scan')(scan, ack));
      expect(ack).toHaveBeenCalledExactlyOnceWith({ received: true, pairingId: 'p1' });
      expect(await screen.findByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
    } finally {
      focus.mockRestore();
    }
  });

  it('a paired phone scans an item into the till; an unknown code lands in the find field', async () => {
    mount('type=RETAIL&till=open');
    const find = await screen.findByRole('textbox', { name: 'Search items' });
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    act(() => phone.handlers.get('device_scan')({ kind: 'BARCODE', value: '6291003040031', staffName: 'esi' }));
    expect(await screen.findByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
    expect(toast.go).toHaveBeenCalledWith("Kente strip scarf added from esi's phone");
    act(() => phone.handlers.get('device_scan')({ kind: 'QR', value: 'AZM-PAY-77', staffName: 'esi' }));
    expect(find).toHaveValue('AZM-PAY-77');
    expect(toast.neutral).toHaveBeenCalledWith("No item has the code AZM-PAY-77 (from esi's phone).");
  });

  it('says the menu is not open to someone without a menu right, not "No items found"', async () => {
    mount('as=staff&rights=orders.manage');
    expect(await screen.findByTestId('pos-products-failed')).toHaveTextContent(/The menu is not open to you/);
    expect(screen.queryByText('No items found')).toBeNull();
  });
});
