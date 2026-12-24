// Table codes and restaurant reports, mounted for real with the API modules
// replaced by stand-ins that answer in the backend's shapes
// (routes/businessOSRoutes.js table QR, services/restaurantReportService.js).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

const rights = { can: true };
vi.mock('@/lib/restaurantModel', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useRight: () => (rights.can
      ? { pending: false, can: true, ask: true, denied: false, status: 'resolved' }
      : { pending: false, can: false, ask: false, denied: true, status: 'resolved' }),
  };
});

const api = vi.hoisted(() => ({
  getTables: vi.fn(),
  getTableQr: vi.fn(),
  rotateTableQr: vi.fn(),
  getRestaurantReport: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@/lib/marketplaceApi', () => ({
  restaurantOpsApi: {
    getTables: api.getTables,
    getTableQr: api.getTableQr,
    rotateTableQr: api.rotateTableQr,
    getRestaurantReport: api.getRestaurantReport,
  },
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, business: { ...actual.business, update: api.update } };
});

import { AuthContext } from '@/lib/AuthContext';
import RestaurantTableCodes from '@/pages/RestaurantTableCodes';
import RestaurantReports, { rangeFor } from '@/pages/RestaurantReports';
import { gateFor } from '@/lib/routeGates';

function mount(Page, { isOwner = true, profile = {} } = {}) {
  const refreshProfile = vi.fn(async () => {});
  const auth = {
    user: { id: 1, username: 'abby' },
    bizProfile: { id: 'bp-1', userId: 1, businessType: 'RESTAURANT', selfServiceDineIn: false, acceptsReservations: false, ...profile },
    isOwner, isAdmin: false, isAdminView: false, refreshProfile,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const out = render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><Page /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { ...out, refreshProfile };
}

beforeEach(() => {
  rights.can = true;
  Object.values(api).forEach((f) => f.mockReset());
  api.getTables.mockResolvedValue({ success: true, tables: [{ id: 't4', label: 'T4', locationId: 'l1' }, { id: 't5', label: 'T5', locationId: 'l1' }] });
  api.getTableQr.mockImplementation(async (id) => ({ success: true, qr: { tableId: id, label: id.toUpperCase(), token: `tok-${id}`, url: `https://azaman.tech/t/tok-${id}` } }));
});
afterEach(() => cleanup());

describe('table codes', () => {
  it('shows a code per table and says when guests cannot scan yet', async () => {
    mount(RestaurantTableCodes);
    await waitFor(() => expect(screen.getByTestId('qr-t4')).toBeTruthy());
    expect(screen.getByTestId('qr-t5')).toBeTruthy();
    expect(api.getTableQr).toHaveBeenCalledWith('t4');
    expect(screen.getByTestId('scan-off-note')).toBeTruthy();
  });

  it('replacing a code asks first, then shows the new code', async () => {
    api.rotateTableQr.mockResolvedValue({ success: true, qr: { tableId: 't4', label: 'T4', token: 'tok-new', url: 'https://azaman.tech/t/tok-new', previousTokenRetired: true } });
    mount(RestaurantTableCodes, { profile: { selfServiceDineIn: true } });
    await waitFor(() => expect(screen.getByTestId('qr-t4')).toBeTruthy());
    expect(screen.queryByTestId('scan-off-note')).toBeNull();
    fireEvent.click(screen.getByTestId('replace-t4'));
    expect(screen.getByTestId('replace-dialog').textContent).toMatch(/stops working at once/);
    expect(api.rotateTableQr).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('replace-confirm'));
    await waitFor(() => expect(api.rotateTableQr).toHaveBeenCalledWith('t4'));
  });

  it('the owner flips the two dine-in switches through the profile', async () => {
    api.update.mockResolvedValue({ success: true });
    const { refreshProfile } = mount(RestaurantTableCodes);
    const scan = within(screen.getByTestId('switch-selfServiceDineIn')).getByRole('switch');
    expect(scan.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(scan);
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ selfServiceDineIn: true }));
    await waitFor(() => expect(refreshProfile).toHaveBeenCalled());
    fireEvent.click(within(screen.getByTestId('switch-acceptsReservations')).getByRole('switch'));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ acceptsReservations: true }));
  });

  it('staff see the switches but cannot change them', async () => {
    mount(RestaurantTableCodes, { isOwner: false, profile: { selfServiceDineIn: true } });
    const scan = within(screen.getByTestId('switch-selfServiceDineIn')).getByRole('switch');
    expect(scan.getAttribute('aria-checked')).toBe('true');
    expect(scan.disabled).toBe(true);
    expect(screen.getByTestId('switches-owner-only')).toBeTruthy();
  });

  it('without the tables right, nothing is asked', () => {
    rights.can = false;
    mount(RestaurantTableCodes);
    expect(screen.getByText(/do not have access to table codes/)).toBeTruthy();
    expect(api.getTables).not.toHaveBeenCalled();
  });

  it('is gated like the floor plan', () => {
    expect(gateFor('/restaurant-table-codes').permission).toBe('restaurant.tables.manage');
    expect(gateFor('/restaurant-reports').permission).toEqual(['restaurant.reports.view', 'analytics.view']);
  });
});

const REPORT = {
  range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z', days: 7 },
  currency: 'GHS',
  bills: 2,
  salesGhs: '145.50',
  billsWithoutCediAmount: 0,
  billsNotInCedi: 1,
  truncated: false,
  covers: 6,
  averageBillGhs: '72.75',
  averagePerCoverGhs: '24.25',
  turns: {
    tables: 2, billsAtTables: 2, perTable: 1, perTablePerDay: 0.14, averageMinutes: 38,
    byTable: [
      { tableId: 't4', label: 'T4', bills: 1, covers: 4, averageMinutes: 45, salesGhs: '110.50' },
      { tableId: 't5', label: 'T5', bills: 1, covers: 2, averageMinutes: 30, salesGhs: '35.00' },
    ],
  },
  sellers: {
    best: [{ productId: 'j', name: 'Jollof', quantity: 3, salesGhs: '105.00', unpricedQuantity: 0 }],
    worst: [{ productId: 'k', name: 'Kelewele', quantity: 0, salesGhs: '0.00', unpricedQuantity: 0 }],
  },
  waiters: [
    { userId: 31, name: 'kojo', bills: 1, covers: 4, salesGhs: '110.50', averageBillGhs: '110.50', billsWithoutCediAmount: 0 },
    { userId: null, name: null, bills: 1, covers: 2, salesGhs: '35.00', averageBillGhs: '35.00', billsWithoutCediAmount: 0 },
  ],
};

describe('restaurant reports', () => {
  it('shows the figures in cedis, sellers, waiters and tables; says what was left out', async () => {
    api.getRestaurantReport.mockResolvedValue({ success: true, report: REPORT });
    mount(RestaurantReports);
    await waitFor(() => expect(screen.getByTestId('stat-sales').textContent).toMatch('GH₵ 145.50'));
    expect(screen.getByTestId('stat-covers').textContent).toMatch('6');
    expect(screen.getByTestId('stat-covers').textContent).toMatch('GH₵ 24.25 a head');
    expect(screen.getByTestId('stat-turns').textContent).toMatch('0.14 a day');
    expect(screen.getByTestId('best-sellers').textContent).toMatch(/Jollof.*3.*GH₵ 105.00/);
    expect(screen.getByTestId('worst-sellers').textContent).toMatch(/Kelewele.*0/);
    expect(screen.getByTestId('waiter-31').textContent).toMatch(/kojo.*GH₵ 110.50/);
    expect(screen.getByTestId('waiter-none').textContent).toMatch(/No waiter/);
    expect(screen.getByTestId('table-turns').textContent).toMatch(/T4.*45 min/);
    expect(screen.getByTestId('report-left-out').textContent).toMatch(/1 older bill was kept before cedi pricing/);
    expect(document.body.textContent).not.toMatch(/USDC|\$/);
  });

  it('asks the server for the chosen period', async () => {
    api.getRestaurantReport.mockResolvedValue({ success: true, report: REPORT });
    mount(RestaurantReports);
    await waitFor(() => expect(api.getRestaurantReport).toHaveBeenCalledTimes(1));
    const first = api.getRestaurantReport.mock.calls[0][0];
    expect(new Date(first.to) - new Date(first.from)).toBeCloseTo(7 * 86400000, -4);
    fireEvent.click(screen.getByText('30 days'));
    await waitFor(() => expect(api.getRestaurantReport).toHaveBeenCalledTimes(2));
    const second = api.getRestaurantReport.mock.calls[1][0];
    expect(new Date(second.to) - new Date(second.from)).toBeCloseTo(30 * 86400000, -4);
  });

  it('"Today" starts at local midnight', () => {
    const now = new Date(2026, 11, 8, 15, 30);
    const r = rangeFor('today', now);
    expect(new Date(r.from).getHours()).toBe(0);
    expect(new Date(r.to).getTime()).toBe(now.getTime());
  });

  it('a failed report says so, never zeros', async () => {
    api.getRestaurantReport.mockRejectedValue(Object.assign(new Error('Server error'), { statusCode: 500 }));
    mount(RestaurantReports);
    await waitFor(() => expect(screen.getByText(/Try again|Retry/i)).toBeTruthy());
    expect(screen.queryByText('GH₵ 0.00')).toBeNull();
  });

  it('without the reports right, nothing is asked', () => {
    rights.can = false;
    mount(RestaurantReports);
    expect(screen.getByText(/do not have access to the reports/)).toBeTruthy();
    expect(api.getRestaurantReport).not.toHaveBeenCalled();
  });
});
