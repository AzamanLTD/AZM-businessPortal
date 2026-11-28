// e2e/home-harness.jsx
// =============================================================================
// The home page, for looking at.
//
// Mounts the REAL Dashboard with a signed-in business and a stand-in server,
// so the page can be opened in a browser without a backend. Test
// infrastructure only: nothing here is imported by the app.
//
// The stand-in answers AS THE SERVER DOES, not as the page would like. Every
// answer below is the real route's shape, and every refusal the real route's
// rule, each named beside it. (An earlier version answered in the shapes the
// page read, and so hid that the page was reading fields the server never
// sends.) When a route changes, change it here.
//
//   /e2e/home-harness.html                  a restaurant owner
//   /e2e/home-harness.html?type=HOTEL       another kind of business
//   /e2e/home-harness.html?as=staff         kitchen staff: orders, kitchen, reservations
//   /e2e/home-harness.html?as=staff&rights=finance.view,analytics.view
//                                           staff with the rights you list
//   /e2e/home-harness.html?as=admin         an Azaman admin looking in
//   /e2e/home-harness.html?fail=money,alerts,orders,invoices
//                                           those feeds answer 500
//   /e2e/home-harness.html?empty=1          a business with nothing yet
//   /e2e/home-harness.html?theme=dark
// =============================================================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import Dashboard from '../src/pages/Dashboard.jsx';

const q = new URLSearchParams(window.location.search);
const as = q.get('as') || 'owner';
const type = q.get('type') || 'RESTAURANT';
const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));
const empty = q.has('empty');
// The app's theme is a class on <html> (see src/lib/theme.jsx).
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');

const OWNER_ID = 20;
const isOwner = as === 'owner';
const isAdmin = as === 'admin';
const user = { id: isOwner ? OWNER_ID : 77, role: isAdmin ? 'ADMIN' : 'USER' };
// GET /api/business/me gives staff their employer's profile; `userId` is the
// owner's, which is how the portal knows this person is not the owner.
const bizProfile = {
  id: 'biz-1', bizId: 'BIZ-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen',
  business_type: type, businessType: type, kybStatus: 'VERIFIED',
};
const rights = isOwner || isAdmin
  ? ['*']
  : (q.get('rights') ?? 'orders.view,restaurant.kitchen.view,reservations.manage').split(',').filter(Boolean);
const holds = (...keys) => rights.includes('*') || keys.some((k) => rights.includes(k));

const today = new Date();
const day = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d.toISOString(); };
const orders = empty ? [] : Array.from({ length: 24 }, (_, i) => ({
  id: `o${i}`, status: ['COMPLETED', 'COMPLETED', 'PAID', 'DELIVERED', 'AWAITING_PAYMENT'][i % 5],
  amountUsdc: 18 + (i * 7) % 60, createdAt: day(i % 14), items: Array.from({ length: 1 + (i % 3) }),
}));

const ok = (body) => ({ status: 200, body });
const refused = (message = 'You do not have permission for this.') => ({ status: 403, body: { success: false, message } });
const broken = () => ({ status: 500, body: { success: false, message: 'Internal error' } });

// [pattern, feed name for ?fail=, answer]. First match wins.
const routes = [
  // routes/businessOSFinanceRoutes.js — requirePermission('finance.view')
  [/\/api\/business-os\/finance\/dashboard/, 'money', () => (holds('finance.view')
    ? ok({ data: empty
      ? { revenue: 0, revenuePrevious: 0, expenses: 0 }
      : { revenue: 12450.5, revenuePrevious: 9960, revenueDelta: 25, expenses: 4100, expensesPrevious: 3900, netProfit: 8350.5 } })
    : refused())],
  // routes/businessOSFinanceRoutes.js — finance.view; totalHeld is a Decimal, so a string
  [/\/api\/business-os\/finance\/escrow-held/, 'money', () => (holds('finance.view')
    ? ok({ data: empty ? { totalHeld: '0', escrowCount: 0, escrows: [] } : { totalHeld: '318.75', escrowCount: 4, escrows: [] } })
    : refused())],
  // routes/businessOSRoutes.js — requirePermission('analytics.view'). The links
  // are the server's own, several of which are not pages of this portal.
  [/\/api\/business-os\/dashboard\/at-risk/, 'alerts', () => (holds('analytics.view')
    ? ok({ success: true, items: empty ? [] : [
      { type: 'KITCHEN_AGING', severity: 'urgent', title: 'Kitchen ticket waiting 24min', subtitle: 'Table 6 — 3 items', link: '/restaurant/kitchen' },
      { type: 'RESERVATION_PENDING', severity: 'warning', title: 'Reservation awaiting confirmation', subtitle: 'Tonight 7:30pm, party of 4', link: '/reservations' },
      { type: 'LOW_STOCK', severity: 'warning', title: 'Low stock: Plantain', subtitle: '4 kg left (min: 10)', link: '/restaurant/inventory' },
    ] })
    : refused())],
  // routes/businessOSRoutes.js — analytics.view; monthlyPayroll is toFixed(2), a string
  [/\/api\/business-os\/dashboard\/employee-stats/, 'team', () => (holds('analytics.view')
    ? ok({ success: true, stats: empty
      ? { totalEmployees: 0, activeShifts: 0, pendingTimeOff: 0, monthlyPayroll: '0.00' }
      : { totalEmployees: 9, activeShifts: 4, pendingTimeOff: 1, monthlyPayroll: '2150.00' } })
    : refused())],
  // routes/businessOSRoutes.js — the caller's own employment and effective rights
  [/\/api\/business-os\/employees\/me/, null, () => ok(isOwner || isAdmin
    ? { success: true, employee: null }
    : { success: true, employee: { id: 'emp-1', role: 'STAFF', effectivePermissions: rights } })],
  // routes/businessOSRoutes.js — requirePermission('invoices.view')
  [/\/api\/business-os\/invoices\/stats/, 'invoices', () => (holds('invoices.view')
    ? ok({ success: true, stats: empty
      ? { draft: 0, sent: 0, paid: 0, voided: 0, totalRevenueUsdc: '0' }
      : { draft: 1, sent: 2, paid: 11, voided: 0, totalRevenueUsdc: '1840' } })
    : refused())],
  // controllers/businessOrderController.js — orders.view or orders.manage, else 403
  [/\/api\/business\/orders\/stats/, 'orders', () => (holds('orders.view', 'orders.manage')
    ? ok({ success: true, stats: empty
      ? { totalOrders: 0, completedOrders: 0, pendingOrders: 0, disputedOrders: 0, cancelledOrders: 0, totalRevenue: 0, headline: null }
      : { totalOrders: 412, completedOrders: 371, pendingOrders: 6, disputedOrders: 1, cancelledOrders: 34, totalRevenue: 38210, headline: { currency: 'USDC', amount: 38210 } } })
    : refused("You do not have permission for this business's orders."))],
  // controllers/businessOrderController.js — same rule; honours ?limit=
  [/\/api\/business\/orders(\?|$)/, 'orders', (url) => (holds('orders.view', 'orders.manage')
    ? ok({ success: true, orders: orders.slice(0, Number(new URL(url, location.href).searchParams.get('limit')) || orders.length) })
    : refused("You do not have permission for this business's orders."))],
  // routes/businessRoutes.js — these three find the business by who OWNS it,
  // so anyone else is answered with zeros (not refused). Bare, no `stats`.
  [/\/api\/business\/reservations\/stats/, 'reservations', () => ok(isOwner && !empty
    ? { total: 58, pending: 2, confirmed: 31, cancelled: 6, checkedIn: 3, completed: 15, noShow: 1 }
    : { total: 0, pending: 0, confirmed: 0, cancelled: 0, checkedIn: 0, completed: 0, noShow: 0 })],
  [/\/api\/business\/checkin\/stats/, 'checkins', () => ok(isOwner && !empty
    ? { today: 14, week: 61, month: 212 }
    : { today: 0, week: 0, month: 0 })],
  [/\/api\/business\/reviews\/stats/, 'reviews', () => ok(isOwner && !empty
    ? { total: 58, average: 4.6, distribution: { 5: 40, 4: 12, 3: 4, 2: 1, 1: 1 } }
    : { total: 0, average: 0, distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 } })],
  // routes/marketplace — the caller's business's trips
  [/\/api\/marketplace\/business\/trips/, 'trips', () => ok({ success: true, trips: empty ? [] : [
    { id: 't1', status: 'SCHEDULED', fareUsdc: 12, _count: { seats: 31 } },
    { id: 't2', status: 'BOARDING', fareUsdc: 9, _count: { seats: 18 } },
    { id: 't3', status: 'COMPLETED', fareUsdc: 12, _count: { seats: 44 } },
  ] })],
];

window.__harnessRequests = [];
window.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input.url;
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  for (const [pattern, feed, answer] of routes) {
    if (!pattern.test(path)) continue;
    const { status, body } = feed && failing.has(feed) ? broken() : answer(url);
    window.__harnessRequests.push(`${status} ${path}`);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }
  // Anything the page asks that the real server would not recognise is a
  // 404 here too, and is listed so it gets noticed.
  window.__harnessRequests.push(`404 ${path}`);
  return new Response(JSON.stringify({ success: false, message: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
};

const auth = {
  user, bizProfile, isAdmin, isAdminView: isAdmin, isOwner,
  isAuthenticated: true, authed: true, loading: false, token: 'harness',
};

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domAnimation} strict>
        <MemoryRouter>
          <div style={{ maxWidth: 1180, margin: '0 auto', padding: '20px 20px 60px' }}>
            <Dashboard />
          </div>
        </MemoryRouter>
      </LazyMotion>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
