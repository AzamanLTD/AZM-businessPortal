// The till's checkout as a cashier works it, against the stand-in server
// (e2e/standin/counter.js): the cash counted in pesewas as the server counts
// it, the cart held still while it is being paid for, a cart kept up with the
// catalogue, a receipt that keeps the time of its sale, and the words of a
// restaurant's order or a shop's cart.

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

const {
  default: POS, tillTax, ReceiptModal, PaymentModal, cashPesewas, cashCheck, cashSuggestions, reconcileCart,
} = await import('@/pages/POS');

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

describe('the cash, counted as the server counts it', () => {
  it('reads cash typed in cedis to the pesewa, and refuses what the server would not take', () => {
    expect(cashPesewas('52.28')).toBe(5228);
    expect(cashPesewas('1,000')).toBe(100000);
    expect(cashPesewas('.5')).toBe(50);
    expect(cashPesewas('20.')).toBe(2000);
    expect(cashPesewas('')).toBeNull();
    expect(cashPesewas('-5')).toBeNull();
    expect(cashPesewas('10.005')).toBeNull();
    expect(cashPesewas('ten')).toBeNull();
  });

  it('never calls exact cash short because of a float, and says by how much it is short', () => {
    // 0.1 + 0.2 is 0.30000000000000004 in floats: GH₵ 0.30 handed over covers it.
    expect(cashCheck('0.30', 0.1 + 0.2)).toMatchObject({ enough: true, change: 0, short: null });
    expect(cashCheck('50', 52.28)).toMatchObject({ enough: false, short: 228, change: null });
    expect(cashCheck('100', 52.28)).toMatchObject({ enough: true, change: 4772 });
    expect(cashCheck('', 52.28)).toMatchObject({ enough: false, given: null, invalid: false, short: null });
    expect(cashCheck('1.234', 52.28)).toMatchObject({ enough: false, invalid: true });
  });

  it('offers the exact sum and the next round sums, never the same one twice', () => {
    expect(cashSuggestions(5228)).toEqual([5228, 5500, 6000, 10000]);
    expect(cashSuggestions(5000)).toEqual([5000, 5500, 6000, 10000]);
    expect(cashSuggestions(36900)).toEqual([36900, 37000, 40000]);
    expect(cashSuggestions(null)).toEqual([]);
  });

  it('the payment dialog says what is short, takes the exact sum in one tap, and sends that sum', () => {
    const onConfirm = vi.fn();
    render(<LazyMotion features={domAnimation}><PaymentModal total={0.1 + 0.2} onClose={() => {}} onConfirm={onConfirm} isLoading={false} /></LazyMotion>);
    const cash = screen.getByRole('spinbutton', { name: 'Cash given' });
    const confirm = screen.getByRole('button', { name: /Confirm payment/ });
    fireEvent.change(cash, { target: { value: '0.2' } });
    expect(screen.getByTestId('pos-cash-state')).toHaveTextContent('Short by GH₵ 0.10');
    expect(cash).toHaveAttribute('aria-invalid', 'true');
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Exact/ }));
    expect(cash).toHaveValue(0.3);
    expect(screen.getByRole('button', { name: /Exact/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pos-change-estimate')).toHaveTextContent('GH₵ 0.00');
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith({ method: 'CASH', cashGiven: 0.3 });
    // Enter in the cash field confirms too, as a cashier at a keypad expects.
    fireEvent.submit(cash.closest('form'));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('tells a cashier who cannot see the tax that the server adds it', () => {
    render(<LazyMotion features={domAnimation}><PaymentModal total={51} taxUnknown onClose={() => {}} onConfirm={() => {}} isLoading={false} /></LazyMotion>);
    expect(screen.queryByRole('button', { name: /^Exact/ })).toBeNull();
    expect(screen.getByRole('dialog')).toHaveTextContent(/Azaman adds it .* refuses the sale if the cash does not cover the total with tax/);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Cash given' }), { target: { value: '60' } });
    expect(screen.getByTestId('pos-cash-state')).toHaveTextContent(/Change, before tax/);
  });
});

describe('a basket that is never stale', () => {
  const product = (over) => ({ id: 'p1', name: 'Kelewele', priceGhs: '25.50', isAvailable: true, locationId: null, stockQty: null, ...over });
  const line = { id: 'p1', name: 'Kelewele', price: 25.5, qty: 3, most: 50, photo: null };

  it('keeps a cart the catalogue still agrees with as it is', () => {
    const cart = [line];
    const out = reconcileCart(cart, [product()]);
    expect(out.cart).toBe(cart);
    expect(out.notes).toEqual([]);
  });

  it('takes in a new price and the stock left, and takes off what can no longer be sold', () => {
    const cart = [line, { ...line, id: 'p2', name: 'Black soap', price: 12, qty: 1 }, { ...line, id: 'p3', name: 'Gone', price: 5, qty: 1 }];
    const out = reconcileCart(cart, [product({ priceGhs: '27.00', stockQty: 2 }), product({ id: 'p2', name: 'Black soap', priceGhs: '12.00', isAvailable: false })]);
    expect(out.cart).toEqual([{ ...line, price: 27, qty: 2, most: 2 }]);
    expect(out.notes).toEqual([
      'Kelewele is now GH₵ 27.00 each',
      'Only 2 Kelewele left',
      'Black soap was taken off: sold out',
      'Gone was taken off: no longer listed',
    ]);
  });
});

describe('the checkout, end to end', () => {
  it('rounds each default separately and distinguishes missing rules from no tax', () => {
    const levy = { type: 'PERCENTAGE', value: '2.5' };
    expect(tillTax(51, [levy, levy, { type: 'FLAT', value: '0.005' }])).toBe(2.57);
    expect(tillTax(51, [])).toBe(0);
    expect(tillTax(51, undefined)).toBeNull();
    expect(tillTax(51, [null])).toBeNull();
    expect(tillTax(51, [{ type: 'FLAT', value: 'bad' }])).toBeNull();
  });

  it('includes tax for a cashier without settings or invoice access', async () => {
    mount('type=RETAIL&till=open&as=staff&rights=orders.manage,retail.view');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(item('Kente strip scarf'));
    await waitFor(() => expect(screen.getByTestId('pos-total')).toHaveTextContent('369.00'));
    expect(sent.some(r => r.path.includes('/tax-presets'))).toBe(false);
    expect(sent.some(r => r.path.endsWith('/pos/settlement?includeTax=1&includeBranches=1'))).toBe(true);
  });

  it('holds the cart still while it is paid for: a paired phone’s scan is not added and the receipt is what was sold', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(item('Kente strip scarf'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    const dialog = await screen.findByRole('dialog');
    // A scan from the paired phone while the payment is open adds nothing.
    act(() => phone.handlers.get('device_scan')({ kind: 'BARCODE', value: '6291003040031', staffName: 'esi' }));
    expect(toast.stop).toHaveBeenCalledWith("Kente strip scarf was not added: finish the payment first (from esi's phone).");
    expect(screen.getByTestId('pos-total')).toHaveTextContent('GH₵ 369.00');
    fireEvent.click(within(dialog).getByRole('button', { name: 'GH₵ 400.00' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Confirm payment/ }));
    expect(await screen.findByTestId('receipt-total')).toHaveTextContent('GH₵ 369.00');
    expect(screen.getByTestId('receipt-change')).toHaveTextContent('GH₵ 31.00');
    expect(orders()).toHaveLength(1);
    expect(orders()[0].body).toMatchObject({ items: [{ productId: 'r3', quantity: 1 }], paymentMethod: 'CASH', cashGiven: 400 });
    expect(orders()[0].body.azmAmount).toBeUndefined();
    expect(screen.getByTestId('receipt-lines')).toHaveTextContent(/1×\s*Kente strip scarf/);
  });

  it('asks for the size, sells no size that is out, counts each size, and sends what was chosen', async () => {
    mount('type=RETAIL&till=open&sizes');
    await waitFor(() => expect(item('Azonto tee')).toBeTruthy());
    fireEvent.click(item('Azonto tee'));
    const ask = await screen.findByTestId('choose-options');
    expect(ask).toHaveTextContent('Choose one. 1 of 2.');
    expect(within(ask).getByRole('button', { name: /^L/ })).toBeDisabled();
    expect(within(ask).getByRole('button', { name: /^L/ })).toHaveTextContent('Sold out');
    fireEvent.click(within(ask).getByRole('button', { name: /^S/ }));
    // The second question. A print whose cedi price nobody set cannot be sold.
    expect(await screen.findByRole('button', { name: /Foil print/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Foil print/ })).toHaveTextContent('No cedi price');
    fireEvent.click(screen.getByRole('button', { name: /Gold print/ }));
    await waitFor(() => expect(screen.queryByTestId('choose-options')).toBeNull());
    expect(screen.getByRole('button', { name: 'One more Azonto tee, S, Gold print' })).toBeDisabled();   // one S is all there is

    // The same shirt in M, without a print, is another line at its own price.
    fireEvent.click(item('Azonto tee'));
    fireEvent.click(within(await screen.findByTestId('choose-options')).getByRole('button', { name: /^M/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Without' }));
    fireEvent.click(await screen.findByRole('button', { name: 'One more Azonto tee, M' }));
    expect(screen.getByRole('button', { name: 'One more Azonto tee, M' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Exact/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Confirm payment/ }));
    expect(await screen.findByTestId('receipt-lines')).toHaveTextContent('Size: S · Print: Gold print');
    expect(orders()[0].body.items).toEqual([
      { productId: 'r9', quantity: 1, selection: { Size: 'S', Print: 'Gold print' } },
      { productId: 'r9', quantity: 2, selection: { Size: 'M' } },
    ]);
  });

  it('a scan of an item with sizes asks for the size and says nothing was added yet', async () => {
    mount('type=RETAIL&till=open&sizes');
    await waitFor(() => expect(item('Azonto tee')).toBeTruthy());
    act(() => phone.handlers.get('device_scan')({ kind: 'BARCODE', value: '6291003040099', staffName: 'esi' }));
    expect(await screen.findByTestId('choose-options')).toBeInTheDocument();
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('charges a restaurant’s exact cash to the pesewa, with the server’s tax', async () => {
    mount('till=open&stock=untracked');
    await waitFor(() => expect(item('Kelewele').disabled).toBe(false));
    fireEvent.click(item('Kelewele'));
    fireEvent.click(item('Kelewele'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Cash given' }), { target: { value: '52' } });
    expect(within(dialog).getByTestId('pos-cash-state')).toHaveTextContent('Short by GH₵ 0.28');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Exact GH₵ 52.28' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Confirm payment/ }));
    expect(await screen.findByTestId('receipt-total')).toHaveTextContent('GH₵ 52.28');
    expect(orders()[0].body.cashGiven).toBe(52.28);
  });

  it('speaks of an order and the menu at a restaurant, and of a cart at a shop', async () => {
    mount('stock=untracked');
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    expect(screen.getByRole('complementary', { name: 'Order' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Search items' })).toHaveAttribute('placeholder', 'Search the menu');
    fireEvent.click(item('Kelewele'));
    expect(screen.getByRole('button', { name: 'Clear the order' })).toBeInTheDocument();
    expect(screen.getByLabelText('1 on the order')).toBeInTheDocument();
    cleanup();
    mount('type=RETAIL');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    expect(screen.getByRole('complementary', { name: 'Cart' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Search items' })).toHaveAttribute('placeholder', 'Scan a barcode, or find by name or SKU');
  });

  it('a receipt keeps the time of its sale, however long it stays open', () => {
    const at = new Date('2026-12-21T09:05:00Z').getTime();
    const order = { at, items: [{ name: 'Kelewele', qty: 1, price: 25.5 }], paymentMethod: 'CASH', cashGiven: 0, amounts: { total: 25.5, currency: 'GHS', authoritative: true } };
    render(<LazyMotion features={domAnimation}><ReceiptModal order={order} bizName="Chef Abby Kitchen" onClose={() => {}} /></LazyMotion>);
    const stamp = new Date(at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' });
    expect(screen.getByRole('dialog')).toHaveTextContent(stamp);
  });
});

it('keeps the basket and reuses the checkout key when a stored sale loses its confirmation', async () => {
  mount('type=RETAIL&till=open');
  const serve = window.fetch;
  let dropped = false;
  window.fetch = async (input, init) => {
    const result = await serve(input, init);
    if (!dropped && String(input).endsWith('/pos/order')) {
      dropped = true;
      return new Response(JSON.stringify({success:true}), {status:200, headers:{'Content-Type':'application/json'}});
    }
    return result;
  };
  await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
  fireEvent.click(item('Kente strip scarf'));
  fireEvent.click(screen.getByRole('button', {name:/Charge/}));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: /400\.00/ }));
  fireEvent.click(dialog.getByRole('button', { name: /Confirm payment/ }));
  await waitFor(() => expect(toast.stop).toHaveBeenCalledWith(expect.stringMatching(/may have gone through/), expect.anything()));
  expect(screen.queryByTestId('receipt-total')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: /Confirm payment/ }));
  await screen.findByTestId('receipt-total');
  expect(orders()).toHaveLength(2);
  expect(orders()[1].body.idempotencyKey).toBe(orders()[0].body.idempotencyKey);
});
