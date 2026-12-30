// An open order keeps itself current: asked for again every 30 s until it is
// final, not while the tab is hidden, and a failed ask never leaves the last
// answer looking fresh. The page is the real page; only the order request,
// the signed-in person and their rights are stood in.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

const h = vi.hoisted(() => ({ get: vi.fn(), deliver: vi.fn() }));

vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, orders: { ...real.orders, get: (...a) => h.get(...a), markDelivered: (...a) => h.deliver(...a) } };
});
vi.mock('@/lib/AuthContext', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useAuth: () => ({ isAdminView: false, user: { id: 1 }, bizProfile: { id: 'b1' } }) };
});
vi.mock('@/lib/ordersModel', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useOrderRights: () => ({ ready: true, can: () => true }) };
});

const { default: OrderDetail } = await import('./OrderDetail');
const { ORDER_REFRESH_MS } = await import('@/lib/ordersModel');

const ORDER = (status, extra = {}) => ({
  id: 'o7', orderRef: 'ORD-7', status, currency: 'USDC', amountUsdc: '12.00', title: 'Kelewele',
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
  customer: { id: 9, username: 'ama' }, escrow: null, paymentMethod: 'CASH', ...extra,
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <LazyMotion features={domAnimation}>
        <MemoryRouter initialEntries={['/orders/o7']}>
          <Link to="/orders/o8">Next order</Link>
          <Routes><Route path="/orders/:id" element={<OrderDetail />} /></Routes>
        </MemoryRouter>
      </LazyMotion>
    </QueryClientProvider>,
  );
  return client;
}

const tick = async (ms) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  // Let the answer travel through the query library and React.
  for (let i = 0; i < 5; i += 1) await act(() => vi.advanceTimersByTimeAsync(1));
};

beforeAll(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-12-07T09:00:00.000Z'));
  focusManager.setFocused(true);
  h.get.mockReset();
  h.deliver.mockReset();
});
afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('keeping an open order current', () => {
  it('asks again every 30 s while the order can still change', async () => {
    h.get.mockResolvedValue({ success: true, order: ORDER('PAID') });
    mount();
    await tick(0);
    expect(screen.getByTestId('order-summary')).toBeTruthy();
    expect(h.get).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('order-freshness').textContent).toMatch(/Refreshed every 30 seconds/);

    await tick(ORDER_REFRESH_MS);
    expect(h.get).toHaveBeenCalledTimes(2);
    await tick(ORDER_REFRESH_MS);
    expect(h.get).toHaveBeenCalledTimes(3);
  });

  it('stops asking once the order is final, and says so', async () => {
    h.get.mockResolvedValueOnce({ success: true, order: ORDER('DELIVERED') })
      .mockResolvedValue({ success: true, order: ORDER('COMPLETED', { completedAt: '2026-12-07T09:00:20.000Z' }) });
    mount();
    await tick(0);
    screen.getByTestId('order-summary');
    await tick(ORDER_REFRESH_MS);
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('order-freshness').textContent).toMatch(/final, so it is no longer refreshed/);

    await tick(ORDER_REFRESH_MS * 4);
    expect(h.get).toHaveBeenCalledTimes(2);
  });

  it('pauses while the tab is hidden and catches up when it comes back', async () => {
    h.get.mockResolvedValue({ success: true, order: ORDER('PAID') });
    mount();
    await tick(0);
    screen.getByTestId('order-summary');
    expect(h.get).toHaveBeenCalledTimes(1);

    act(() => focusManager.setFocused(false));
    await tick(ORDER_REFRESH_MS * 3);
    expect(h.get).toHaveBeenCalledTimes(1);

    act(() => focusManager.setFocused(true));
    await tick(0);
    expect(h.get).toHaveBeenCalledTimes(2);
  });

  it('a failed refresh keeps the order on screen, marked out of date with its time', async () => {
    h.get.mockResolvedValueOnce({ success: true, order: ORDER('PAID') })
      .mockRejectedValue(Object.assign(new Error('Network down'), { statusCode: 0 }));
    mount();
    await tick(0);
    screen.getByTestId('order-summary');
    expect(screen.queryByTestId('order-stale')).toBeNull();

    await tick(ORDER_REFRESH_MS);
    const stale = screen.getByTestId('order-stale');
    expect(stale.textContent).toMatch(/could not be refreshed, so it may be out of date/);
    expect(stale.textContent).toMatch(/answer from/);
    // The order is still there, and nothing claims it was just checked.
    expect(screen.getByTestId('order-summary')).toBeTruthy();
    expect(screen.queryByTestId('order-freshness')).toBeNull();
    expect(screen.queryByTestId('order-failed')).toBeNull();
  });

  it('a refresh the server refuses (403) no longer shows the order', async () => {
    h.get.mockResolvedValueOnce({ success: true, order: ORDER('PAID') })
      .mockRejectedValue(Object.assign(new Error('Not authorized to view this order.'), { statusCode: 403 }));
    mount();
    await tick(0);
    screen.getByTestId('order-summary');
    await tick(ORDER_REFRESH_MS);
    expect(screen.getByTestId('order-refused')).toBeTruthy();
    expect(screen.queryByTestId('order-summary')).toBeNull();
  });
});

describe('confirmed order handover', () => {
  it.each(['PICKUP', 'DELIVERY'])('keeps %s in the customer code flow', async (fulfilment) => {
    h.get.mockResolvedValue({ success: true, order: ORDER('PAID', { fulfilment }) });
    mount();
    await tick(0);
    expect(screen.getByText(/Use the customer code/)).toBeTruthy();
    expect(screen.queryByText('Mark as delivered')).toBeNull();
    expect(screen.queryByText('Edit')).toBeNull();
  });

  it('does not submit after a failed refresh and recovers on a fresh read', async () => {
    h.get.mockResolvedValue({ success: true, order: ORDER('PAID') })
      .mockResolvedValueOnce({ success: true, order: ORDER('PAID') })
      .mockRejectedValueOnce(new Error('offline'));
    mount();
    await tick(0);
    fireEvent.click(screen.getByText('Edit'));
    await tick(ORDER_REFRESH_MS);
    for (const action of ['Mark as delivered', 'Save and mark delivered']) {
      const button = screen.getByText(action).closest('button');
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(h.deliver).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Try again'));
    await tick(0);
    expect(screen.getByText('Mark as delivered').closest('button').disabled).toBe(false);
  });

  it('never carries a note across customers, even if both orders had blank notes', async () => {
    h.get.mockImplementation(async (id) => ({ success: true, order: ORDER('PAID', { id }) }));
    mount();
    await tick(0);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('Hand-over notes'), { target: { value: 'First customer only' } });
    fireEvent.click(screen.getByText('Next order'));
    await tick(0);
    expect(h.get).toHaveBeenLastCalledWith('o8');
    expect(screen.getByLabelText('Hand-over notes').value).toBe('');
    expect(screen.getByLabelText('Hand-over notes').disabled).toBe(true);
  });

  it.each([401, 410])('withdraws the order on a %s response', async (statusCode) => {
    h.get.mockResolvedValueOnce({ success: true, order: ORDER('PAID') })
      .mockRejectedValueOnce(Object.assign(new Error('No longer available'), { statusCode }));
    mount();
    await tick(0);
    screen.getByTestId('order-summary');
    await tick(ORDER_REFRESH_MS);
    expect(screen.queryByTestId('order-summary')).toBeNull();
  });

  it('does not display another order or enable its actions', async () => {
    h.get.mockResolvedValue({ success: true, order: ORDER('PAID', { id: 'other' }) });
    mount();
    await tick(0);
    expect(screen.queryByTestId('order-summary')).toBeNull();
    expect(screen.getByTestId('order-failed')).toBeTruthy();
  });

  it('checks the current order after an ambiguous response instead of repeating delivery', async () => {
    h.get.mockResolvedValueOnce({ success: true, order: ORDER('PAID') })
      .mockResolvedValue({ success: true, order: ORDER('DELIVERED') });
    h.deliver.mockResolvedValue({ success: true, order: ORDER('DELIVERED', { id: 'other' }) });
    mount();
    await tick(0);
    fireEvent.click(screen.getByText('Mark as delivered'));
    await tick(0);
    expect(h.deliver).toHaveBeenCalledTimes(1);
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Mark as delivered')).toBeNull();
    expect(screen.getByTestId('order-summary').textContent).toContain('Delivered');
  });
});
