// The daily order report, mounted for real with the server call replaced by a
// stand-in in the backend's shape (services/businessOrderReportService.js).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';

const rights = { can: true };
vi.mock('@/lib/restaurantModel', async (importOriginal) => ({
  ...(await importOriginal()),
  useRight: () => ({ pending: false, can: rights.can, ask: rights.can, denied: !rights.can, status: 'resolved' }),
}));
const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal()), orderReport: { get } }));

import OrderReport, { change, ghanaToday } from '@/pages/OrderReport';
import { gateFor } from '@/lib/routeGates';
import { resolveNav } from '@/lib/nav';

const figures = {
  orders: 12, completed: 9, revenueGhs: '845.50', completedWithoutCedi: 0,
  previousOrders: 10, previousCompleted: 6, previousRevenueGhs: '422.75', previousCompletedWithoutCedi: 0,
};
const REPORT = {
  date: '2026-03-31', previousDate: '2026-02-28', inProgress: false, asOf: '2026-12-21T10:15:00.000Z', currency: 'GHS',
  ...figures,
  monthToDate: { from: '2026-03-01', to: '2026-03-31', previousFrom: '2026-02-01', previousTo: '2026-02-28', ...figures, revenueGhs: '9000.00' },
};
const answer = (more = {}) => ({ success: true, report: { ...REPORT, ...more } });
const text = (id) => screen.getByTestId(id).textContent;

let client;
function mount() {
  // The portal's own default keeps the last answer while the next one loads.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><OrderReport /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => { rights.can = true; get.mockReset(); });
afterEach(() => { cleanup(); client?.clear(); vi.useRealTimers(); });

describe('the daily order report', () => {
  it('shows the day and the month to date beside last month, in cedis', async () => {
    get.mockResolvedValue(answer());
    mount();
    await waitFor(() => expect(text('day-sales')).toMatch('GH₵ 845.50'));
    expect(text('day-sales')).toMatch('GH₵ 422.75 on 28 Feb 2026');
    expect(text('day-sales')).toMatch('100%');
    expect(text('day-orders')).toMatch(/12.*10 on 28 Feb 2026.*20%/);
    expect(text('month-sales')).toMatch('GH₵ 9,000.00');
    expect(text('month-sales')).toMatch('from 1 Feb 2026 to 28 Feb 2026');
    expect(screen.queryByTestId('day-left-out')).toBeNull();
    expect(document.body.textContent).not.toMatch(/USDC|\$/);
  });

  it('unknown figures are dashes, never 0, and have no change', async () => {
    get.mockResolvedValue(answer({ revenueGhs: null, completedWithoutCedi: 9, previousOrders: null, previousCompleted: null, previousRevenueGhs: null, previousCompletedWithoutCedi: null }));
    mount();
    await waitFor(() => expect(text('day-sales')).toMatch('— on 28 Feb 2026'));
    expect(text('day-sales')).not.toMatch(/GH₵|%/);
    expect(text('day-orders')).toMatch('— on 28 Feb 2026');
    expect(text('day-orders')).not.toMatch('%');
  });

  it('says how many orders the sales leave out, and draws no change from them', async () => {
    get.mockResolvedValue(answer({ completedWithoutCedi: 2 }));
    mount();
    await waitFor(() => expect(text('day-left-out')).toMatch(/2 in this period, 0 in the one before/));
    expect(text('day-sales')).toMatch('GH₵ 845.50');
    expect(text('day-sales')).not.toMatch('%');
  });

  it('today is asked for without a date, said to be open, and not given a change', async () => {
    get.mockResolvedValue(answer({ inProgress: true }));
    mount();
    await waitFor(() => expect(text('report-open')).toMatch(/as of 10:15 Ghana time/));
    expect(get).toHaveBeenCalledWith('');
    expect(text('order-report')).not.toMatch('%');
  });

  it('today is read again every minute; an earlier day is not', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    get.mockResolvedValue(answer({ inProgress: true }));
    mount();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(61_000);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-03-31' } });
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('2026-03-31'));
    const asked = get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(get).toHaveBeenCalledTimes(asked);
  });

  it("another day never shows the last day's figures while it loads", async () => {
    get.mockResolvedValueOnce(answer());
    mount();
    await waitFor(() => expect(text('day-sales')).toMatch('GH₵ 845.50'));
    get.mockReturnValue(new Promise(() => {}));
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-03-30' } });
    await waitFor(() => expect(screen.getByTestId('day-sales').dataset.state).toBe('loading'));
    expect(document.body.textContent).not.toMatch('845.50');
  });

  it('a failed report says so, with no figures', async () => {
    get.mockRejectedValue(Object.assign(new Error('Server error'), { statusCode: 500 }));
    mount();
    await waitFor(() => expect(screen.getByText('Try again')).toBeTruthy());
    expect(screen.queryByTestId('day-sales')).toBeNull();
  });

  it('without an order right nothing is asked', () => {
    rights.can = false;
    mount();
    expect(screen.getByText('You do not have access to this report')).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });

  it('sits beside Orders for every kind of business, behind the order rights', () => {
    expect(gateFor('/order-report').permission).toEqual(['orders.view', 'orders.manage']);
    for (const businessType of ['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL']) {
      const section = (rightsHeld) => resolveNav({ businessType, isOwner: false, hasPermission: (p) => [].concat(p).some((k) => rightsHeld.includes(k)) })
        .find((c) => c.id === 'operations')?.groups.find((g) => g.id === 'orders')?.items.map((i) => i.to);
      expect(section(['orders.view'])).toEqual(['/orders', '/order-report']);
      expect(section(['finance.view']) || []).not.toContain('/order-report');
    }
  });

  it('reads the Ghana day, and no change from nothing', () => {
    expect(ghanaToday(new Date('2026-12-21T23:59:00Z'))).toBe('2026-12-21');
    expect(change('5.00', '0.00')).toBeNull();
    expect(change('5.00', null)).toBeNull();
    expect(change(5, 10)).toBe(-50);
  });
});
