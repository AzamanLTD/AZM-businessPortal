// A figure the server did not send is shown as a dash and is never counted as 0.
// Pages: the check-in counts, the stock page. Pure pieces: the transit totals and
// the profit and loss in cedis. (The trips, fleet and home pages are in
// transit-pages.test.jsx, home-page-truth.test.jsx and today-home.test.jsx.)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ stats: {}, items: [] }));

vi.mock('@/lib/marketplaceApi', () => ({
  checkIn: {
    todayStats: vi.fn(async () => ({ stats: api.stats })),
    recentCheckIns: vi.fn(async () => []),
    verifyToken: vi.fn(),
    searchByAzamanId: vi.fn(),
    directCheckIn: vi.fn(),
    byIdCheck: vi.fn(),
  },
  inventoryApi: {
    list: vi.fn(async () => ({ items: api.items })),
    recipes: vi.fn(async () => ({ products: [] })),
    create: vi.fn(), update: vi.fn(), restock: vi.fn(),
  },
  restaurantOpsApi: {},
}));
vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ status: 'resolved', isOwner: true, hasPermission: () => true }),
}));
vi.mock('@/hooks/useRestockIntents', () => ({
  useRestockIntents: () => ({ unresolved: [], current: null, intentFor: () => null, acknowledge: vi.fn(), abandon: vi.fn(), retry: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

const { default: CheckIn } = await import('@/pages/CheckIn');
const { default: RestaurantInventory } = await import('@/pages/RestaurantInventory');
const { sumKnown, totalText } = await import('@/lib/transitView');
const { pnlInCedis } = await import('@/pages/Finance');
const { nextDepartures } = await import('@/lib/todayFeeds');

const mount = (Page) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(createElement(QueryClientProvider, { client: qc }, createElement(MemoryRouter, null, createElement(Page))));
};
const tile = (label) => screen.getAllByText(label).map((el) => el.closest('.i-stat')).find(Boolean);

afterEach(() => cleanup());

describe('the transit totals', () => {
  it('sums when every row has the figure, and is null when any row left it out', () => {
    expect(sumKnown([{ n: 2 }, { n: '3' }], (x) => x.n)).toBe(5);
    expect(sumKnown([{ n: 2 }, {}], (x) => x.n)).toBeNull();
    expect(sumKnown([{ n: 2 }, { n: null }], (x) => x.n)).toBeNull();
    expect(sumKnown([{ n: 2 }, { n: '' }], (x) => x.n)).toBeNull();
    // Nothing to count is a true 0, not an unknown.
    expect(sumKnown([], (x) => x.n)).toBe(0);
    // A real 0 on a row is a 0.
    expect(sumKnown([{ n: 0 }], (x) => x.n)).toBe(0);
  });

  it('writes an unknown total as a dash and a capped one as "At least"', () => {
    expect(totalText(null)).toBe('—');
    expect(totalText(undefined, true)).toBe('—');
    expect(totalText(0)).toBe('0');
    expect(totalText(1234)).toBe('1,234');
    expect(totalText(80, true)).toBe('At least 80');
  });

  it('a next departure with no seat count has taken null, no fill and no bar', () => {
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const [a, b] = nextDepartures({ trips: [
      { id: 'a', status: 'SCHEDULED', departureAt: at, origin: 'Accra', destination: 'Kumasi', vehicle: { capacity: 40 } },
      { id: 'b', status: 'SCHEDULED', departureAt: new Date(Date.now() + 7_200_000).toISOString(), origin: 'Accra', destination: 'Ho', vehicle: { capacity: 40 }, _count: { seats: 0 } },
    ] });
    expect(a.taken).toBeNull();
    expect(a.fill).toBeNull();
    // A counted 0 is still a 0.
    expect(b.taken).toBe(0);
    expect(b.fill).toBe(0);
  });
});

describe('profit and loss in cedis', () => {
  it('a total the server did not send has no amount, not GH₵ 0', () => {
    const { now } = pnlInCedis({ incomeByCategory: [], expenseByCategory: [] }, null, 12.5);
    expect(now.totalIncome.amount).toBeNull();
    expect(now.totalExpenses.amount).toBeNull();
    expect(now.netProfit.amount).toBeNull();
  });

  it('a total the server sent as 0 is a 0', () => {
    const { now } = pnlInCedis({ totalIncome: 0, totalExpenses: 0, netProfit: 0 }, null, 12.5);
    expect(now.totalIncome.amount).toBe(0);
    expect(now.netProfit.amount).toBe(0);
  });
});

describe('Check-in counts', () => {
  it('shows a dash for a count the server did not send, and a real 0 as 0', async () => {
    api.stats = { weekCount: 0 };
    mount(CheckIn);
    const counts = await screen.findByTestId('checkin-counts');
    await waitFor(() => expect(within(counts).getByText('Last 7 days').closest('.i-stat').textContent).toContain('0'));
    expect(within(counts).getByText('Checked in today').closest('.i-stat').textContent).toContain('—');
    expect(within(counts).getByText('Last 30 days').closest('.i-stat').textContent).toContain('—');
    expect(within(counts).getByText('Last 7 days').closest('.i-stat').textContent).not.toContain('—');
  });
});

describe('Stock', () => {
  it('an ingredient with no stock level is not "Out", and one with no cost has no value', async () => {
    api.items = [
      { id: 'a', name: 'Tomatoes', unit: 'kg', category: 'PRODUCE', currentStock: '10', minimumStock: '2', costPerUnit: '5.00', isActive: true },
      { id: 'b', name: 'Onions', unit: 'kg', category: 'PRODUCE', isActive: true },
      { id: 'c', name: 'Salt', unit: 'kg', category: 'DRY', currentStock: '4', minimumStock: '1', isActive: true },
    ];
    mount(RestaurantInventory);
    const onions = await screen.findByTestId('stock-b');
    expect(onions.textContent).not.toMatch(/\bOut\b/);
    expect(onions.textContent).not.toMatch(/GH₵ 0\.00/);
    // Salt has a level and no cost: its value is a dash, not GH₵ 0.00.
    expect(screen.getByTestId('stock-c').textContent).not.toMatch(/GH₵ 0\.00/);
    expect(screen.getByTestId('stock-a').textContent).toMatch(/GH₵ 50\.00/);
    await waitFor(() => expect(tile('Out of stock').textContent).toMatch(/0/));
    // Only Tomatoes can be valued: the total is a floor, and says so.
    expect(tile('Stock value').textContent).toMatch(/At least GH₵ 50\.00/);
  });

  it('with nothing that can be valued the stock value is a dash', async () => {
    api.items = [{ id: 'b', name: 'Onions', unit: 'kg', category: 'PRODUCE', isActive: true }];
    mount(RestaurantInventory);
    await screen.findByTestId('stock-b');
    expect(tile('Stock value').textContent).toContain('—');
    expect(tile('Stock value').textContent).not.toMatch(/GH₵/);
  });
});
