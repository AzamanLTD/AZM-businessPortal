// The shop till (Shop stage 5) against the stand-in server (e2e/standin/counter.js), which answers as
// the stage 5 routes do: GET /pos/settlement with `methods` and `why`, GET/PATCH /pos/settings,
// POST /pos/qr-sale, GET /pos/qr-sale/:id, POST /pos/qr-sale/:id/cancel, and the barcode lookup.
//
// What it proves: a code the loaded items do not hold is asked of the server; the camera rings up what
// it reads; only the ways to pay that are open are offered, and why the others are not is said in
// words; the Azaman QR sale goes waiting → paid → receipt, or runs out of time, or is cancelled, with
// the cart kept; and only staff with a store or settings right can flip the till's switches.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const { default: POS } = await import('@/pages/POS');
const { tillMethods, whyOff } = await import('@/lib/tillPay');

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
  const auth = { user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner };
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
const scan = async (code) => {
  const find = await screen.findByRole('textbox', { name: 'Search items' });
  fireEvent.change(find, { target: { value: code } });
  fireEvent.keyDown(find, { key: 'Enter' });
  return find;
};
const ringUpScarf = async (search) => {
  mount(search);
  await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
  fireEvent.click(item('Kente strip scarf'));
  fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
};
const LONG = { timeout: 6000 };

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe('scanning at the shop till', () => {
  it('asks the server for a code the loaded items do not hold, and rings the item up at its cedi price', async () => {
    mount('type=RETAIL&till=open&far=1');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    const find = await scan('8806094937013');
    await waitFor(() => expect(screen.getByRole('button', { name: 'One more Phone case, clear (iPhone 15)' })).toBeInTheDocument());
    expect(find).toHaveValue('');
    expect(sent.some((r) => r.path === '/api/business-os/retail/products/lookup?barcode=8806094937013')).toBe(true);
    expect(screen.getByRole('button', { name: /Charge/ })).toHaveTextContent('GH₵ 87.13');
  });

  it('finds by SKU when no barcode matches, and says so plainly when nothing does', async () => {
    mount('type=RETAIL&till=open&far=1');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    await scan('PC-IP15');
    await waitFor(() => expect(screen.getByRole('button', { name: 'One more Phone case, clear (iPhone 15)' })).toBeInTheDocument());
    await scan('0000000000000');
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('No item has the code 0000000000000', expect.anything()));
  });

  it('a code the loaded items hold is rung up without asking the server', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    await scan('6291003040031');
    expect(screen.getByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
    expect(sent.some((r) => r.path.includes('/retail/products/lookup'))).toBe(false);
  });

  it('rings up what the camera reads, and stops the camera', async () => {
    const stop = vi.fn();
    const detect = vi.fn().mockResolvedValue([{ rawValue: '6291003040031' }]);
    window.BarcodeDetector = class { constructor() { this.detect = detect; } static getSupportedFormats() { return Promise.resolve(['ean_13', 'qr_code']); } };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } });
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    try {
      mount('type=RETAIL&till=open');
      await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: 'Scan with the camera' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument());
      expect(screen.queryByTestId('till-camera')).toBeNull();
      expect(stop).toHaveBeenCalled();
    } finally {
      delete window.BarcodeDetector;
      delete navigator.mediaDevices;
      play.mockRestore();
    }
  });

  it('says so where the browser cannot read barcodes with the camera', async () => {
    mount('type=RETAIL&till=open');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Scan with the camera' }));
    expect(await screen.findByText(/cannot read barcodes with the camera/)).toBeInTheDocument();
  });

  it('treats a business whose category is RETAIL as a shop (the server sends `category` only)', async () => {
    mount('type=RETAIL&till=open');
    await screen.findByPlaceholderText('Scan a barcode, or find by name or SKU');
    expect(screen.getByRole('button', { name: 'Scan with the camera' })).toBeInTheDocument();
  });
});

describe('how the customer pays', () => {
  it('reads the server’s methods and why each that is off is off', () => {
    expect(tillMethods({ available: true, methods: ['CASH', 'AZAMAN_QR'], why: { cash: null, qr: null } })).toMatchObject({ cash: true, qr: true });
    expect(tillMethods({ available: true, methods: ['AZAMAN_QR'], why: { cash: 'OFF_ADMIN', qr: null } })).toMatchObject({ cash: false, qr: true, why: { cash: 'OFF_ADMIN' } });
    // An older server that sends no methods: an open till takes cash, as it always did.
    expect(tillMethods({ available: true })).toMatchObject({ cash: true, qr: false });
    expect(tillMethods(undefined)).toMatchObject({ known: false, cash: true, qr: false });
    expect(whyOff('cash', 'OFF_BUSINESS')).toMatch(/turned off in this business's till settings/);
    expect(whyOff('qr', 'OFF_PLATFORM')).toMatch(/not switched on by Azaman yet/);
  });

  it('offers cash and Azaman pay when both are open', async () => {
    await ringUpScarf('type=RETAIL&till=open&qr=on');
    const ways = await screen.findByRole('radiogroup', { name: 'How the customer pays' });
    expect(within(ways).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Cash', 'Azaman pay (QR)']);
    expect(screen.queryByTestId('pos-method-off')).toBeNull();
  });

  it('offers only cash while Azaman pay is not switched on, and says why', async () => {
    await ringUpScarf('type=RETAIL&till=open');
    const ways = await screen.findByRole('radiogroup', { name: 'How the customer pays' });
    expect(within(ways).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Cash']);
    expect(screen.getByTestId('pos-method-off')).toHaveTextContent('Azaman pay at the till is not switched on by Azaman yet.');
  });

  it('offers only Azaman pay when Azaman has turned cash off for this business, and says so on the till', async () => {
    mount('type=RETAIL&till=open&cash=off-admin&qr=on');
    expect(await screen.findByTestId('pos-cash-off')).toHaveTextContent('Azaman has turned off cash at the till for this business.');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(item('Kente strip scarf'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    const ways = await screen.findByRole('radiogroup', { name: 'How the customer pays' });
    expect(within(ways).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Azaman pay (QR)']);
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show the QR' })).toBeInTheDocument();
  });

  it('says why when no way to pay is open, and charges nothing', async () => {
    mount('type=RETAIL&till=open&cash=off-business');
    expect(await screen.findByTestId('pos-till-closed')).toHaveTextContent(/Cash at the till is turned off in this business's till settings\./);
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    fireEvent.click(item('Kente strip scarf'));
    expect(screen.getByRole('button', { name: /Charge/ })).toBeDisabled();
  });
});

describe('paying by Azaman QR', () => {
  it('shows the QR large with the amount, asks every 2 seconds, then shows who paid and the receipt', async () => {
    await ringUpScarf('type=RETAIL&till=open&qr=on&qrpolls=1');
    fireEvent.click(await screen.findByRole('radio', { name: /Azaman pay/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show the QR' }));
    const waiting = await screen.findByTestId('qr-sale-waiting');
    // 360.00 with the 2.5% levy, 9.00: the server's own total.
    expect(within(waiting).getByTestId('qr-sale-amount')).toHaveTextContent('GH₵ 369.00');
    expect(within(waiting).getByRole('img', { name: 'QR code to pay GH₵ 369.00' })).toBeInTheDocument();
    expect(waiting.textContent).toMatch(/Waiting for the customer to pay/);
    const start = sent.find((r) => r.method === 'POST' && r.path === '/api/business-os/pos/qr-sale');
    expect(start.body.items).toEqual([{ productId: 'r3', quantity: 1 }]);
    expect(start.body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    const paid = await screen.findByTestId('qr-sale-paid', {}, LONG);
    expect(paid).toHaveTextContent('Paid by Ama Serwaa');
    expect(sent.filter((r) => r.path.startsWith('/api/business-os/pos/qr-sale/')).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(within(paid).getByRole('button', { name: 'Show the receipt' }));
    expect(await screen.findByTestId('receipt-total')).toHaveTextContent('GH₵ 369.00');
    expect(screen.getByTestId('receipt-lines')).toHaveTextContent(/1×\s*Kente strip scarf/);
    expect(screen.getByRole('dialog', { name: 'Receipt' })).toHaveTextContent(/Azaman pay/);
    expect(screen.getByRole('dialog', { name: 'Receipt' })).toHaveTextContent(/Ama Serwaa/);
    expect(document.body.textContent).not.toMatch(/USDC|\$/);
    // No cash sale was sent: the money moved in the customer's app.
    expect(sent.some((r) => r.path === '/api/business-os/pos/order')).toBe(false);
  }, 15000);

  it('says the QR ran out of time, and keeps the cart', async () => {
    await ringUpScarf('type=RETAIL&till=open&qr=on&qrend=expired');
    fireEvent.click(await screen.findByRole('radio', { name: /Azaman pay/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show the QR' }));
    const expired = await screen.findByTestId('qr-sale-expired', {}, LONG);
    expect(expired).toHaveTextContent(/did not pay in time/);
    fireEvent.click(within(expired).getByRole('button', { name: 'Back to the cart' }));
    await waitFor(() => expect(screen.queryByTestId('qr-sale-expired')).toBeNull());
    expect(screen.getByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
  }, 15000);

  it('cancels a sale the customer has not paid, and keeps the cart', async () => {
    await ringUpScarf('type=RETAIL&till=open&qr=on&qrend=wait');
    fireEvent.click(await screen.findByRole('radio', { name: /Azaman pay/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show the QR' }));
    const waiting = await screen.findByTestId('qr-sale-waiting');
    fireEvent.click(within(waiting).getByRole('button', { name: 'Cancel the sale' }));
    const cancelled = await screen.findByTestId('qr-sale-cancelled');
    expect(sent.some((r) => r.method === 'POST' && /\/pos\/qr-sale\/[^/]+\/cancel$/.test(r.path))).toBe(true);
    fireEvent.click(within(cancelled).getByRole('button', { name: 'Back to the cart' }));
    await waitFor(() => expect(screen.queryByTestId('qr-sale-cancelled')).toBeNull());
    expect(screen.getByRole('button', { name: 'One more Kente strip scarf' })).toBeInTheDocument();
  });
});

describe('the till settings', () => {
  it('lets the owner turn cash off, and the till then offers only Azaman pay', async () => {
    mount('type=RETAIL&till=open&qr=on');
    fireEvent.click(await screen.findByRole('button', { name: 'Till settings' }));
    const cash = await screen.findByRole('switch', { name: 'Cash at the till' });
    expect(cash).toBeEnabled();
    expect(cash).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(cash);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Cash at the till' })).toHaveAttribute('aria-checked', 'false'));
    expect(sent.find((r) => r.method === 'PATCH' && r.path === '/api/business-os/pos/settings').body).toEqual({ cash: false });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByTestId('pos-cash-off')).toHaveTextContent(/turned off in this business's till settings/);
  });

  it('shows a cashier the switches but does not let them change them', async () => {
    mount('type=RETAIL&till=open&qr=on&as=staff&rights=orders.view,orders.manage,retail.view');
    fireEvent.click(await screen.findByRole('button', { name: 'Till settings' }));
    expect(await screen.findByRole('switch', { name: 'Cash at the till' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Azaman pay QR at the till' })).toBeDisabled();
    expect(screen.getByTestId('till-settings-readonly')).toBeInTheDocument();
  });

  it('lets staff with the store right change them', async () => {
    mount('type=RETAIL&till=open&qr=on&as=staff&rights=orders.manage,retail.view,retail.manage');
    fireEvent.click(await screen.findByRole('button', { name: 'Till settings' }));
    const qr = await screen.findByRole('switch', { name: 'Azaman pay QR at the till' });
    await waitFor(() => expect(qr).toBeEnabled());
    fireEvent.click(qr);
    await waitFor(() => expect(sent.some((r) => r.method === 'PATCH' && r.body?.qr === false)).toBe(true));
  });

  it('shows a switch Azaman has not opened as off, with why, and it cannot be turned on', async () => {
    mount('type=RETAIL&till=open&cash=off-admin&qr=on');
    fireEvent.click(await screen.findByRole('button', { name: 'Till settings' }));
    const cash = await screen.findByRole('switch', { name: 'Cash at the till' });
    expect(cash).toHaveAttribute('aria-checked', 'false');
    expect(cash).toBeDisabled();
    expect(screen.getByTestId('till-setting-cash')).toHaveTextContent('Azaman has not opened cash at the till for this business.');
  });

  it('is not offered to someone the server would not answer it for', async () => {
    mount('type=RETAIL&till=open&as=staff&rights=retail.view');
    await waitFor(() => expect(item('Kente strip scarf')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Till settings' })).toBeNull();
  });
});
