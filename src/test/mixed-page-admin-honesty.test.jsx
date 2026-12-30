import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '@/lib/AuthContext';

// ── Mixed-page honesty contract (table-driven regression suite) ─────────────
// Routes marked MIXED in the admin route classification call both
// admin-capable Business OS endpoints and owner-only legacy endpoints.
// Contract for EVERY owner-only surface below, in admin view (a scoped
// admin operating someone's business):
//   (1) the explicit owner-only REFUSAL is rendered (not merely "the fake
//       empty message is absent"),
//   (2) the refused owner-only request/mutation is NEVER issued, and
//   (3) no misleading empty-success state is shown.
// The server remains the enforcement authority; this is presentation
// honesty only.

const ADMIN_AUTH = { isAdminView: true, isAdmin: true, bizProfile: { id: 'biz-1', businessName: 'Scoped Biz', category: 'RESTAURANT' }, user: { id: 'admin-1', role: 'ADMIN' } };
const OWNER_AUTH = { isAdminView: false, isAdmin: false, bizProfile: { id: 'biz-1', businessName: 'Test Biz', category: 'RESTAURANT' }, user: { id: 'owner-1' } };

/**
 * Waits until every query the page started has settled: a request wrongly
 * wired to run would have been made (and answered) by then. This waits on
 * the page's own work, not on the clock.
 */
async function settled() {
  await waitFor(() => {
    expect(lastClient.isFetching()).toBe(0);
    expect(lastClient.isMutating()).toBe(0);
  }, { timeout: 10_000 });
}

let lastClient = null;
function renderWith(auth, ui, { route = '/' } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  lastClient = qc;
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

// ── Observable API mocks: owner-only fns reject (server would 403), and
// every call is recorded so "never issued" is a hard assertion. ─────────────
const { mockRequest, mockCoreRequest, OWNER_ONLY_ERR, listProducts } = vi.hoisted(() => ({
  listProducts: vi.fn().mockRejectedValue(new Error('403 owner-only')),
  mockRequest: vi.fn(async () => ({})),
  mockCoreRequest: vi.fn(async () => ({})),
  OWNER_ONLY_ERR: new Error('403 owner-only'),
}));

vi.mock('@/lib/api', () => ({
  orders: {
    get: vi.fn().mockRejectedValue(OWNER_ONLY_ERR),
    listAll: vi.fn().mockRejectedValue(OWNER_ONLY_ERR),
    list: vi.fn().mockRejectedValue(OWNER_ONLY_ERR),
    stats: vi.fn().mockRejectedValue(OWNER_ONLY_ERR),
  },
  escrow: {},
  products: { list: listProducts },
  productsFor: () => ({ list: listProducts }),
  invoices: { list: vi.fn().mockRejectedValue(OWNER_ONLY_ERR) },
  locations: { list: vi.fn().mockRejectedValue(OWNER_ONLY_ERR) },
  reservations: { stats: vi.fn().mockRejectedValue(OWNER_ONLY_ERR) },
  business: { me: vi.fn().mockResolvedValue({ business: { id: 'biz-1', businessName: 'Scoped Biz' } }) },
  request: mockRequest,
}));
vi.mock('@/lib/apiCore', () => ({ request: mockCoreRequest, setAccessToken: vi.fn() }));
const refusedRoomBill = vi.hoisted(() => vi.fn().mockRejectedValue(new Error('Owner or hotel staff only')));
const mockHotelOps = vi.hoisted(() => ({
    getRooms: vi.fn().mockResolvedValue({ rooms: [] }),
    // Front desk reads are admin-viewable; the legacy mutations are not.
    // GET .../hotel/front-desk answers { overview }, .../room-rack { rack }.
    getFrontDesk: vi.fn().mockResolvedValue({ success: true, overview: { arrivals: 1, departures: 0, inHouse: 1, availableRooms: 0,
      arrivalList: [{ id: 'res-1', status: 'CONFIRMED', customer: { username: 'test.guest' }, room: null, startDatetime: '2026-12-01T00:00:00.000Z', endDatetime: '2026-12-03T00:00:00.000Z', amountUsdc: 120, depositUsdc: 0 }],
      inHouseList: [{ id: 'res-2', status: 'CHECKED_IN', customer: { username: 'in.house' }, room: null, startDatetime: '2026-11-29T00:00:00.000Z', endDatetime: '2026-12-02T00:00:00.000Z', amountUsdc: 90, depositUsdc: 0 }],
      departureList: [] } }),
    getRoomRack: vi.fn().mockResolvedValue({ success: true, rack: [] }),
  }));
vi.mock('@/lib/marketplaceApi', () => ({
  transitApi: { list: vi.fn().mockRejectedValue(OWNER_ONLY_ERR) },
  transit: { list: vi.fn().mockRejectedValue(OWNER_ONLY_ERR) },
  cargoApi: {
    // GET /api/business-os/transit/cargo answers { success, parcels } (routes/businessOSRoutes.js)
    list: vi.fn().mockResolvedValue({ success: true, parcels: [] }),
    create: vi.fn(), updateStatus: vi.fn(),
  },
  hotelOpsApi: mockHotelOps,
  hotelOpsApiFor: () => mockHotelOps,
  roomBillApiFor: () => ({
    get: refusedRoomBill, open: refusedRoomBill, charge: refusedRoomBill,
    chargeTable: refusedRoomBill, finalize: refusedRoomBill, settleCash: refusedRoomBill,
  }),
  bookingOpsApi: {
    bookingDashboard: vi.fn().mockResolvedValue({ data: {} }),
    invoiceStats: vi.fn().mockResolvedValue({ data: {} }),
    bulkOrderStatus: vi.fn(),
  },
  restaurantOpsApi: { get86edItems: vi.fn().mockResolvedValue({ data: { items: [] } }) },
  inventoryApi: {
    listItems: vi.fn().mockResolvedValue({ data: { items: [] } }),
  },
  retailApiFor: () => ({
    lowStock: vi.fn().mockResolvedValue({ data: { items: [] } }),
    listSuppliers: vi.fn().mockResolvedValue({ data: { suppliers: [] } }),
    listPurchaseOrders: vi.fn().mockResolvedValue({ data: { orders: [] } }),
    listStockCounts: vi.fn().mockResolvedValue({ data: { counts: [] } }),
  }),
  checkIn: {},
  reservations: {
    checkIn: vi.fn().mockRejectedValue(OWNER_ONLY_ERR),
    checkOut: vi.fn().mockRejectedValue(OWNER_ONLY_ERR),
  },
  request: mockRequest,
  default: {},
}));

const BLUEPRINT = {
  preset: 'MENU_FIRST', navigation: { mode: 'LINEAR', showProgress: true },
  customerContext: { enabled: true, tableNumber: true, serviceMode: true, passenger: false },
  detail: { presentation: 'SHEET', showGallery: true, showSpecifications: true, showOptions: true, showQuantity: true },
  motion: { tempo: 'BALANCED' }, commit: { style: 'PAPER_RIP', persistentTray: true },
};
vi.mock('@/services/storefrontApi', () => ({
  storefrontApi: {
    getExperience: vi.fn().mockResolvedValue({ blueprint: BLUEPRINT, category: 'RESTAURANT', motionTempos: ['CALM', 'BALANCED', 'LIVELY'] }),
    saveExperience: vi.fn(),
    getPublishedLayout: vi.fn().mockResolvedValue({}),
    listThemes: vi.fn().mockResolvedValue([]),
    getPublicTheme: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn() }, ToastHost: () => null }));
vi.mock('@/lib/uploads', () => ({
  uploadPicture: vi.fn(),
  validateImageFile: () => null,
}));
vi.mock('@/lib/invoicePdf', () => ({ generateInvoicePDF: vi.fn() }));
vi.mock('@/lib/mutationOutcome', () => ({
  describeBulkStatusOutcome: () => 'updated',
  describeNoShowOutcome: () => 'applied',
  describeBulkPriceOutcome: () => 'updated',
}));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => ({ hasPermission: () => true }) }));
vi.mock('@/hooks/useBizNotifications', () => ({ useBizNotifications: () => ({ data: null }) }));
vi.mock('@/lib/keys', () => ({ useSequence: vi.fn() }));
vi.mock('@/lib/command', () => ({ useCommandPalette: () => ({ open: vi.fn() }) }));
vi.mock('@/components/instrument/ProductTour', () => ({ ProductTour: () => null, shouldShowTour: () => false }));
vi.mock('@/components/ErrorBoundary', () => ({
  default: ({ children }) => children,
  SectionBoundary: ({ children }) => children,
}));

// ── Page table ──────────────────────────────────────────────────────────────
// Each case asserts: refusal testid rendered, owner-only fn never issued,
// and (where a fake-empty message exists) that it is absent.
const PAGES = [
  {
    name: 'Orders — feed and KPIs',
    importPage: () => import('@/pages/Orders'),
    route: '/orders',
    refusals: ['orders-owner-only-kpis'],
    notCalled: [['@/lib/api', (m) => m.orders.listAll], ['@/lib/api', (m) => m.orders.stats]],
    noFakeEmpty: /No orders/i,
  },
  {
    name: 'Reservations — the reservations feed',
    importPage: () => import('@/pages/Reservations'),
    route: '/reservations',
    refusals: ['reservations-owner-only'],
    notCalled: [['@/lib/api', (m) => m.reservations.stats]],
  },
  {
    name: 'Invoices — the legacy invoice feed',
    importPage: () => import('@/pages/Invoices'),
    route: '/invoices',
    refusals: ['invoices-owner-only'],
    notCalled: [['@/lib/api', (m) => m.invoices.list]],
  },
  {
    name: 'Products — the product catalog',
    importPage: () => import('@/pages/Products'),
    route: '/products',
    refusals: ['products-owner-only'],
    notCalled: [['@/lib/api', (m) => m.products.list], ['@/lib/api', (m) => m.locations.list]],
  },
  // Campaigns is not here: its ads are /api/ad-posts/active/:id (public) and its promotions,
  // followers and broadcasts are Business OS routes the server answers for an admin looking in
  // (src/test/growth-pages.test.jsx checks the page against them).
  {
    name: 'POS — product catalog for checkout',
    importPage: () => import('@/pages/POS'),
    route: '/pos',
    refusals: ['pos-owner-only-products'],
    notCalled: [['@/lib/api', (m) => m.products.list]],
  },
  {
    name: 'RetailInventory — product catalog',
    importPage: () => import('@/pages/RetailInventory'),
    route: '/retail-inventory',
    refusals: ['retail-owner-only-products'],
    notCalled: [['@/lib/api', (m) => m.products.list]],
  },
  {
    name: 'RestaurantTables — locations and tables',
    importPage: () => import('@/pages/RestaurantTables'),
    route: '/restaurant-tables',
    refusals: ['tables-owner-only'],
    notCalled: [['@/lib/api', (m) => m.locations.list]],
  },
  {
    name: 'TransitTrips — KPIs and the legacy trip feed',
    importPage: () => import('@/pages/TransitTrips'),
    route: '/transit',
    refusals: ['transit-kpis-owner-only', 'transit-trips-owner-only'],
    notCalled: [['@/lib/marketplaceApi', (m) => m.transit.list]],
  },
  {
    name: 'TransitCargo — legacy trip feed for filters',
    importPage: () => import('@/pages/TransitCargo'),
    route: '/transit-cargo',
    refusals: ['transit-cargo-owner-only'],
    notCalled: [['@/lib/marketplaceApi', (m) => m.transit.list]],
  },
  // RestaurantInventory is not here: its recipes come from /restaurant/recipes, a Business OS route the
  // server answers for an admin looking in, and the page asks nothing of the owner-only product catalog
  // (src/test/restaurant-pages.test.jsx checks that).
  {
    name: 'WebOrdering — the owner business profile',
    importPage: () => import('@/pages/marketing/WebOrdering'),
    route: '/marketing/web-ordering',
    refusals: ['webordering-owner-only'],
    notCalled: [],
  },
];

describe('Mixed pages: owner-only surfaces refuse honestly in admin view', () => {
  // A page imported for the first time is transformed with everything under
  // it; with the whole suite running beside this file, that alone passed the
  // cases' time. Import every page every case below uses once, up front, with
  // time to spare, so no case pays for a first import on its own clock.
  beforeAll(async () => {
    for (const page of PAGES) await page.importPage();
    await import('@/pages/OrderDetail');
    await import('@/pages/ExperienceStudio');
    await import('@/pages/Finance');
    await import('@/pages/HotelFrontDesk');
    await import('@/pages/Orders');
    await import('@/services/storefrontApi');
    await import('@/lib/api');
    await import('@/lib/marketplaceApi');
  }, 240_000);
  beforeEach(() => { vi.clearAllMocks(); });

  it.each(PAGES.map(p => [p.name, p]))('%s: refusal rendered, owner-only request never issued', async (_n, page) => {
    const { default: Page } = await page.importPage();
    renderWith(ADMIN_AUTH, <Page />, { route: page.route });
    if (page.clickTab) {
      // A page's own tab buttons, or the kit's tabs (role "tab").
      const tab = await waitFor(() => {
        const found = screen.queryByRole('tab', { name: page.clickTab }) || screen.queryByRole('button', { name: page.clickTab });
        if (!found) throw new Error(`No tab named ${page.clickTab}`);
        return found;
      });
      fireEvent.click(tab);
    }

    // (1) The explicit refusal IS rendered — a hard requirement, never
    // inferred from "the fake empty state is absent".
    for (const testid of page.refusals) {
      await waitFor(() => expect(screen.getByTestId(testid)).toBeTruthy(), { timeout: 3000 });
    }
    // Let every query the page started run: a wrongly wired one would have fired by then.
    await settled();
    for (const testid of page.refusals) {
      expect(screen.getByTestId(testid).textContent).toMatch(/only the owner sees this/i);
      expect(screen.getByTestId(testid).textContent).toMatch(/does not mean it is empty/i);
    }
    // (2) The refused owner-only fn was NEVER issued.
    for (const [mod, pick] of page.notCalled) {
      const m = await import(mod);
      expect(pick(m)).not.toHaveBeenCalled();
    }
    // (3) No misleading empty-success message.
    if (page.noFakeEmpty) {
      expect(screen.queryByText(page.noFakeEmpty)).toBeNull();
    }
  // The pages are imported in beforeAll; this budget is for rendering a whole
  // page and letting its queries settle with the full suite running beside it.
  }, 20_000);

  it('OrderDetail renders an explicit refusal instead of "Order Not Found" in admin view', async () => {
    const { default: OrderDetail } = await import('@/pages/OrderDetail');
    const { orders } = await import('@/lib/api');
    renderWith(ADMIN_AUTH, <OrderDetail orderId="ord-1" />, { route: '/orders/ord-1' });
    await waitFor(() => expect(screen.getByTestId('order-detail-owner-only')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('order-detail-owner-only').textContent).toMatch(/only the owner sees this/i);
    expect(screen.queryByText(/Order Not Found/i)).toBeNull();
    expect(orders.get).not.toHaveBeenCalled();
  });

  it('ExperienceStudio never fires the owner-only preview query in admin view', async () => {
    const { default: ExperienceStudio } = await import('@/pages/ExperienceStudio');
    const { storefrontApi } = await import('@/services/storefrontApi');
    renderWith(ADMIN_AUTH, <ExperienceStudio />, { route: '/storefront/experience' });
    await waitFor(() => expect(screen.getByTestId('experience-owner-only')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('experience-owner-only').textContent).toMatch(/only the owner sees this/i);
    // The category resolves RESTAURANT → the live preview would fire for an
    // owner; for an admin it must NEVER be issued.
    const { products } = await import('@/lib/api');
    await settled();
    expect(products.list).not.toHaveBeenCalled();
    expect(storefrontApi.getExperience).not.toHaveBeenCalled();
  });

  it('Finance payout tab: refusal REQUIRED (no swallowed timeout), destinations request never issued, no fake empty list', async () => {
    const { default: Finance } = await import('@/pages/Finance');
    renderWith(ADMIN_AUTH, <Finance />, { route: '/finance/payouts' });

    // The refusal is REQUIRED — waitFor failure FAILS the test, it is never
    // swallowed.
    await waitFor(() => expect(screen.getByTestId('payouts-owner-only')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('payouts-owner-only').textContent).toMatch(/only the owner sees this/i);
    expect(screen.getByTestId('payouts-owner-only').textContent).toMatch(/does not mean it is empty/i);

    // The owner-only payout-destinations request is NEVER issued (loading
    // settles immediately instead of firing the guarded fetch).
    await settled();
    const payoutCalls = mockCoreRequest.mock.calls.filter(([url]) => String(url).includes('payout-destinations'));
    expect(payoutCalls).toEqual([]);
    const marketplaceCalls = mockRequest.mock.calls.filter(([url]) => String(url).includes('payout-destinations'));
    expect(marketplaceCalls).toEqual([]);

    // No misleading empty-success state.
    expect(screen.queryByText(/No payout destinations yet/i)).toBeNull();
  });

  it('HotelFrontDesk: legacy check-in and check-out are off in admin view and never reach the owner-only API', async () => {
    const { default: HotelFrontDesk } = await import('@/pages/HotelFrontDesk');
    const { reservations: resApi } = await import('@/lib/marketplaceApi');
    renderWith(ADMIN_AUTH, <HotelFrontDesk />, { route: '/hotel-front-desk' });

    // The admin-readable day loads; the owner-only mutations are refused in
    // words on the page, and every check-in and check-out control is off.
    await screen.findByText('test.guest', {}, { timeout: 3000 });
    expect(screen.getByTestId('admin-front-desk-note').textContent).toMatch(/owner and staff/i);
    const controls = screen.queryAllByRole('button').filter((b) => /^check (in|out)$/i.test(b.textContent.trim()));
    expect(controls.length).toBeGreaterThanOrEqual(2);
    controls.forEach((b) => { expect(b.disabled).toBe(true); fireEvent.click(b); });
    expect(resApi.checkIn).not.toHaveBeenCalled();
    expect(resApi.checkOut).not.toHaveBeenCalled();
    expect(refusedRoomBill).not.toHaveBeenCalled();
    // No misleading empty state.
    expect(screen.queryByText('No arrivals')).toBeNull();
  });

  it('contrast: the same surfaces behave normally in owner view (no refusal shown)', async () => {
    const { default: Orders } = await import('@/pages/Orders');
    const { orders } = await import('@/lib/api');
    // The shapes the server sends: listAll's { orders, total, truncated } and the stats route's { success, stats }.
    orders.listAll.mockResolvedValueOnce({ orders: [], total: 0, truncated: false });
    orders.stats.mockResolvedValueOnce({ success: true, stats: { totalOrders: 0, completedOrders: 0, pendingOrders: 0, disputedOrders: 0, cancelledOrders: 0, totalRevenue: 0, revenue: { GHS: '0.00', USDC: '0.00000000', counts: { GHS: 0, USDC: 0 } }, headline: null, revenueBasis: 'PER_CURRENCY' } });
    renderWith(OWNER_AUTH, <Orders />, { route: '/orders' });
    // Owner view: no refusal — the owner IS authorized to call the feed.
    await waitFor(() => expect(orders.listAll).toHaveBeenCalled());
    await settled();
    expect(screen.queryByTestId('orders-owner-only-kpis')).toBeNull();
  });
});
