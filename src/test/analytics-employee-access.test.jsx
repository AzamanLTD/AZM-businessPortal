// src/test/analytics-employee-access.test.jsx
// =============================================================================
// Analytics: who is asked for what.
//
// The server serves two surfaces:
//   • the order history (GET /api/business/orders): orders.view or
//     orders.manage, found through services/businessActor, so staff WITH the
//     right are served (staff now get their employer's profile from
//     /api/business/me, so "no profile" no longer means "staff"); an admin
//     looking in is refused;
//   • the insights (/api/business-os/analytics/predictive and /customer):
//     analytics.view.
// Contracts locked here:
//   • someone without an orders right is never asked for the order history;
//     their figures come from the server's 30-day totals, and the
//     order-history panels say why they are not shown;
//   • a 403 on the insights is shown as a refusal, never as empty data;
//   • the owner reads the walked order history and is never asked the totals.
// =============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { requestMock, state } = vi.hoisted(() => ({ requestMock: vi.fn(), state: { perms: ['*'], adminView: false } }));

if (typeof global.ResizeObserver === 'undefined') {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}

vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({
    status: 'resolved',
    hasPermission: (key) => [].concat(key).some((k) => state.perms.includes('*') || state.perms.includes(k)),
  }),
}));
vi.mock('@/lib/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, bizProfile: { id: 'b1', userId: 'owner' }, isAdminView: state.adminView }),
}));
vi.mock('@/lib/api', () => ({
  request: (...a) => requestMock(...a),
  orders: {
    listAll: async () => {
      const result = await requestMock('/api/business/orders?limit=50');
      return { orders: result.orders, total: result.total ?? null, truncated: false };
    },
  },
  analytics: {
    predictive: () => requestMock('/api/business-os/analytics/predictive'),
    customer30d: () => requestMock('/api/business-os/analytics/customer?startDate=x&endDate=y'),
  },
}));

import Analytics from '@/pages/Analytics';
import { CediRateProvider } from '@/lib/CediRate';

const PREDICTIVE = {
  success: true, forecast: [{ date: 'Mon, Oct 12', forecast: 4, dow: 'Mon' }],
  churnRisk: [{ customerId: 301, score: 3.4, severity: 'high', lastOrder: new Date(Date.now() - 9 * 86_400_000).toISOString() }],
  inventoryAlerts: [],
};
const TOTALS = { data: { totalOrders: 37, uniqueCustomers: 12, repeatRate: 30, avgOrderValue: 25, avgRating: 4.5, reviewCount: 10 } };

function renderAnalytics() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CediRateProvider rate={12.5}><MemoryRouter><Analytics /></MemoryRouter></CediRateProvider>
    </QueryClientProvider>,
  );
}
const calls = (fragment) => requestMock.mock.calls.filter((c) => String(c[0]).includes(fragment));
const tile = (label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);

beforeEach(() => { requestMock.mockReset(); state.perms = ['*']; state.adminView = false; });

describe('Analytics: someone with analytics.view and no orders right', () => {
  it('is never asked for the order history; the figures come from the server totals; the panels say why', async () => {
    state.perms = ['analytics.view'];
    requestMock.mockImplementation(async (url) => {
      if (String(url).includes('/analytics/predictive')) return PREDICTIVE;
      if (String(url).includes('/analytics/customer')) return TOTALS;
      throw new Error(`Unexpected request: ${url}`);
    });
    renderAnalytics();
    await waitFor(() => expect(within(tile('Orders, 30 days')).getByText('37')).toBeTruthy());
    expect(calls('/api/business/orders')).toHaveLength(0);
    expect(calls('/analytics/customer')).toHaveLength(1);
    // The server's totals count every order, cancelled and refunded too: no revenue is made from them
    // (25 x 37 = $925.00 would be that sum, not the completed orders' revenue).
    expect(within(tile('Revenue, 30 days')).getByText('Not available')).toBeTruthy();
    expect(within(tile('Revenue, 30 days')).queryByText('$925.00')).toBeNull();
    expect(screen.getByTestId('analytics-limited-notice').textContent).toMatch(/orders\.view/);
    for (const id of ['analytics-unavailable-revenue', 'analytics-unavailable-dow', 'analytics-unavailable-comparisons', 'analytics-unavailable-products']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
    expect(screen.getByText('Mon, Oct 12')).toBeTruthy();
    expect(screen.getByText('Customer 301')).toBeTruthy();
  });

  it('in admin view the order history is not asked either', async () => {
    state.adminView = true;
    requestMock.mockImplementation(async (url) => (String(url).includes('/predictive') ? PREDICTIVE : TOTALS));
    renderAnalytics();
    await waitFor(() => expect(screen.getByTestId('analytics-limited-notice').textContent).toMatch(/admin/));
    expect(calls('/api/business/orders')).toHaveLength(0);
  });

  it('shows a 403 on the insights as a refusal, never as empty data or zeros', async () => {
    state.perms = ['analytics.view'];
    requestMock.mockImplementation(async (url) => {
      if (String(url).includes('/api/business-os/analytics/')) {
        const err = new Error('Forbidden');
        err.statusCode = 403;
        throw err;
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    renderAnalytics();
    await waitFor(() => expect(screen.getByTestId('analytics-refusal-notice')).toBeTruthy());
    expect(screen.getByTestId('forecast-refused').textContent).toMatch(/refused/i);
    expect(screen.getByTestId('churn-refused').textContent).toMatch(/refused/i);
    expect(screen.queryByText(/No customers have gone quiet/i)).toBeNull();
    expect(within(tile('Orders, 30 days')).getByText('Could not be loaded just now.')).toBeTruthy();
    expect(within(tile('Customers who have gone quiet')).getByText('Could not be loaded just now.')).toBeTruthy();
    expect(calls('/api/business/orders')).toHaveLength(0);
  });
});

describe('Analytics: the owner', () => {
  it('reads the order history, is never asked the totals, and names quiet customers from it', async () => {
    const order = (i) => ({
      id: `o-${i}`, customerId: 301, customer: { id: 301, username: 'ama.owusu' }, product: { id: 'p', name: 'Waakye special' },
      title: 'Waakye special', createdAt: new Date(Date.now() - i * 3_600_000).toISOString(), status: 'COMPLETED', amountUsdc: 10, amountGhs: null,
    });
    requestMock.mockImplementation(async (url) => {
      if (String(url).includes('/analytics/predictive')) return PREDICTIVE;
      if (String(url).includes('/api/business/orders')) return { orders: [order(0), order(1), order(2)], total: 3, hasMore: false, nextCursor: null };
      throw new Error(`Unexpected request: ${url}`);
    });
    renderAnalytics();
    await waitFor(() => expect(screen.getByText('ama.owusu')).toBeTruthy());
    expect(calls('/analytics/customer')).toHaveLength(0);
    expect(screen.queryByTestId('analytics-limited-notice')).toBeNull();
    expect(screen.getByText('Waakye special')).toBeTruthy();
    // 3 orders of 10 kept in USDC, at 12.5: ≈ GH₵ 375.00, never the dollar figure.
    expect(within(tile('Revenue, 30 days')).getByText('≈ GH₵ 375.00')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/USDC|\$\s?\d/);
  });

  it('adds the cedi orders as they are to the converted rest, and marks the total ≈', async () => {
    requestMock.mockImplementation(async (url) => {
      if (String(url).includes('/analytics/predictive')) return PREDICTIVE;
      return {
        orders: [
          { id: 'g1', status: 'COMPLETED', currency: 'GHS', amountUsdc: null, amountGhs: 120.5, createdAt: new Date().toISOString(), title: 'Banku' },
          { id: 'u1', status: 'COMPLETED', currency: 'USDC', amountUsdc: 8, amountGhs: null, createdAt: new Date().toISOString(), title: 'Kelewele' },
        ],
        hasMore: false,
      };
    });
    renderAnalytics();
    // GH₵ 120.50 + 8 at 12.5 = ≈ GH₵ 220.50; there is no separate dollar or cedi tile.
    await waitFor(() => expect(within(tile('Revenue, 30 days')).getByText('≈ GH₵ 220.50')).toBeTruthy());
    expect(screen.queryByText('Revenue in cedis, 30 days')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Currency' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/USDC|\$\s?\d/);
  });
});
