// e2e/counter-harness.jsx
// =============================================================================
// The restaurant counter, for looking at.
//
// Mounts the REAL counter page against a stand-in server that keeps tabs in
// memory and answers AS THE SERVER DOES: the real routes' shapes, prices,
// tax and refusals, each named beside it. When a route changes, change it
// here. Test infrastructure only: nothing here is imported by the app.
//
//   /e2e/counter-harness.html                 the owner
//   /e2e/counter-harness.html?as=staff        a waiter: tabs, menu, kitchen; cannot take payment or see tax
//   /e2e/counter-harness.html?as=staff&rights=restaurant.dinein.manage
//                                             staff with the rights you list
//   /e2e/counter-harness.html?tax=none        the business charges no tax (default: 2.5% levy)
//   /e2e/counter-harness.html?fail=tabs,menu  those feeds answer 500
//   /e2e/counter-harness.html?empty=1         no open tabs
//   /e2e/counter-harness.html?theme=dark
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
import { ToastHost } from '../src/components/instrument';
import Counter from '../src/pages/DineInV2.jsx';

const q = new URLSearchParams(window.location.search);
const as = q.get('as') || 'owner';
const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));
document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');

const OWNER_ID = 20;
const isOwner = as === 'owner';
const user = { id: isOwner ? OWNER_ID : 77, username: isOwner ? 'abby' : 'kofi', role: 'USER' };
const bizProfile = { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };
const rights = isOwner ? ['*']
  : (q.get('rights') ?? 'restaurant.dinein.manage,restaurant.menu.view,restaurant.kitchen.manage').split(',').filter(Boolean);
const holds = (...keys) => rights.includes('*') || keys.some((k) => rights.includes(k));

// ── The business ────────────────────────────────────────────────────────────
const img = (hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><rect width='160' height='160' fill='hsl(${hue} 45% 82%)'/><circle cx='80' cy='80' r='46' fill='hsl(${hue} 55% 62%)'/></svg>`)}`;
const P = (id, name, category, priceUsdc, priceGhs, extra = {}) => ({
  id, name, category, priceUsdc, priceGhs, imageUrls: extra.noPhoto ? [] : [img(extra.hue ?? 30)],
  isActive: true, isAvailable: extra.soldOut ? false : true, sku: null, barcode: null, stockQty: null,
});
// priceGhs is the confirmed cedi price as an exact 2dp string, or null when none is confirmed.
const products = [
  P('p1', 'Jollof rice with grilled chicken', 'FOOD', '6.50000000', '95.00', { hue: 18 }),
  P('p2', 'Waakye special', 'FOOD', '5.00000000', '70.00', { hue: 28 }),
  P('p3', 'Banku and tilapia', 'FOOD', '8.00000000', '120.00', { hue: 200 }),
  P('p4', 'Kelewele', 'FOOD', '2.00000000', '25.50', { hue: 40 }),
  P('p5', 'Red red with plantain', 'FOOD', '4.50000000', null, { hue: 8 }),          // no confirmed cedi price
  P('p6', 'Goat light soup', 'FOOD', '7.00000000', '105.00', { hue: 12, soldOut: true }),
  P('p7', 'Sobolo', 'BEVERAGE', '1.50000000', '18.00', { hue: 330 }),
  P('p8', 'Fresh pineapple juice', 'BEVERAGE', '2.00000000', '22.00', { hue: 52 }),
  P('p9', 'Bottled water', 'BEVERAGE', '0.80000000', '8.00', { noPhoto: true }),
  P('p10', 'Bofrot (3 pieces)', 'DESSERT', '1.20000000', '15.00', { hue: 36 }),
];
const locations = [{ id: 'loc-1', name: 'Osu branch', isActive: true }];
const tables = [
  { id: 't4', locationId: 'loc-1', label: 'Table 4', isActive: true },
  { id: 't6', locationId: 'loc-1', label: 'Table 6', isActive: true },
  { id: 'tv', locationId: 'loc-1', label: 'VIP Room', isActive: true },
];
const people = [
  { id: 301, username: 'ama.serwaa', azamanId: 'AZM-AMA-301' },
  { id: 302, username: 'yawdarko', azamanId: 'AZM-YAW-302' },
  { id: 303, username: 'efua_m', azamanId: 'AZM-EFUA-303' },
  { id: 304, username: 'kwesi', azamanId: 'AZM-KWESI-304' },
];
const taxPreset = q.get('tax') === 'none' ? null : { id: 'tax-1', name: 'Levies', type: 'PERCENTAGE', value: '2.5', isDefault: true };

// ── Tabs, in memory ─────────────────────────────────────────────────────────
const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
const cedi = (pesewas) => `${pesewas / 100n}.${(pesewas % 100n).toString().padStart(2, '0')}`;
const pesewas = (text) => { const [w, f = ''] = String(text).split('.'); return BigInt(w) * 100n + BigInt((f + '00').slice(0, 2)); };
let seq = 1;
const lineFor = (tab, product, quantity) => (tab.currency === 'GHS'
  ? { id: `i${seq++}`, dineInTabId: tab.id, productId: product.id, name: product.name, quantity,
    unitPriceGhs: product.priceGhs, lineTotalGhs: cedi(pesewas(product.priceGhs) * BigInt(quantity)),
    unitPriceUsdc: '0', lineTotalUsdc: '0', addedAt: new Date().toISOString(), addedBy: user.id }
  : { id: `i${seq++}`, dineInTabId: tab.id, productId: product.id, name: product.name, quantity,
    unitPriceGhs: null, lineTotalGhs: null, unitPriceUsdc: product.priceUsdc,
    lineTotalUsdc: (Number(product.priceUsdc) * quantity).toFixed(8), addedAt: new Date().toISOString(), addedBy: user.id });
const newTab = (over) => ({
  id: `tab-${seq++}`, businessProfileId: 'biz-1', locationId: null, tableId: null, customerId: 301, status: 'OPEN',
  openedAt: new Date().toISOString(), closedAt: null, currency: null,
  subtotalGhs: null, taxTotalGhs: null, tipGhs: null, grandTotalGhs: null,
  subtotalUsdc: '0', taxTotalUsdc: '0', tipUsdc: '0', grandTotalUsdc: '0',
  invoiceId: null, paymentMethod: null, cashReceived: null, items: [], billRequestedAt: null, ...over,
});
const tabs = [];
if (!q.has('empty')) {
  const a = newTab({ customerId: 301, locationId: 'loc-1', tableId: 't6', currency: 'GHS', openedAt: minutesAgo(42) });
  a.items.push(lineFor(a, products[0], 2), lineFor(a, products[6], 2), lineFor(a, products[3], 1));
  const b = newTab({ customerId: 302, locationId: 'loc-1', tableId: 't4', currency: null, openedAt: minutesAgo(18), billRequestedAt: minutesAgo(3) });
  b.items.push(lineFor(b, products[2], 1), lineFor(b, products[7], 2));
  const c = newTab({ customerId: 303, locationId: 'loc-1', tableId: 'tv', currency: null, openedAt: minutesAgo(65), status: 'FINALIZED',
    subtotalUsdc: '13.00000000', taxTotalUsdc: '0.32500000', grandTotalUsdc: '13.32500000' });
  c.items.push(lineFor(c, products[0], 2));
  tabs.push(a, b, c);
}
const person = (id) => people.find((p) => p.id === id) || null;
const listed = (tab) => ({ ...tab, customer: person(tab.customerId), invoice: null });
const detailed = (tab) => ({ ...listed(tab), table: tables.find((t) => t.id === tab.tableId) || null, businessProfile: { id: 'biz-1', businessName: bizProfile.businessName } });
let ticketNumber = 11;

const ok = (body, status = 200) => ({ status, body });
const bad = (message, status = 400, code) => ({ status, body: { success: false, ...(code ? { code } : {}), message } });
const refused = () => bad('You do not have permission for this.', 403);
const dineIn = (answer) => (...args) => (holds('restaurant.dinein.manage') ? answer(...args) : refused());

// [method, pattern, feed name for ?fail=, answer(match, body, url)]. First match wins.
const routes = [
  ['GET', /^\/api\/business-os\/employees\/me/, null, () => ok(isOwner ? { success: true, employee: null } : { success: true, employee: { id: 'e1', role: 'WAITER', effectivePermissions: rights } })],
  // routes/dineInRoutes.js — every business route needs restaurant.dinein.manage
  ['GET', /^\/api\/dine-in\/tabs$/, 'tabs', dineIn(() => ok({ success: true, tabs: tabs.filter((t) => ['OPEN', 'FINALIZED'].includes(t.status)).map(listed) }))],
  ['GET', /^\/api\/dine-in\/guests$/, 'guests', dineIn(() => ok({ success: true, guests: [...new Set(tabs.map((t) => t.customerId))].map(person) }))],
  ['GET', /^\/api\/dine-in\/tabs\/([^/]+)$/, 'tab', dineIn((m) => {
    const tab = tabs.find((t) => t.id === m[1]);
    return tab ? ok({ success: true, tab: detailed(tab) }) : bad('Tab not found.');
  })],
  // services/marketplace/dineInService.js openTab
  ['POST', /^\/api\/dine-in\/tabs$/, 'open', dineIn((m, body) => {
    const customer = people.find((p) => p.azamanId === body.customerAzamanId);
    if (!body.customerAzamanId) return bad('azamanId is required.');
    if (!customer) return bad(`No customer found with AZM-ID: ${body.customerAzamanId}`);
    if (body.tableId && !body.locationId) return bad('tableId requires locationId.');
    if (tabs.some((t) => t.customerId === customer.id && t.status === 'OPEN')) return bad('Customer already has an open tab at this business.');
    const tab = newTab({ customerId: customer.id, locationId: body.locationId || null, tableId: body.tableId || null, currency: body.currency === 'GHS' ? 'GHS' : null });
    tabs.unshift(tab);
    return ok(tab, 201);
  })],
  // services/dineInTabMutationService.js addItem
  ['POST', /^\/api\/dine-in\/tabs\/([^/]+)\/items$/, 'items', dineIn((m, body) => {
    const tab = tabs.find((t) => t.id === m[1]);
    if (!tab) return bad('Tab not found.');
    if (tab.status !== 'OPEN') return bad('Cannot mutate a tab that is not OPEN.');
    const product = products.find((p) => p.id === body.productId && p.isActive && p.isAvailable);
    if (!product) return bad('Product not found or unavailable.');
    if (tab.currency === 'GHS' && !product.priceGhs) return bad('This item has no confirmed GHS price. Set one before adding it to a cedi tab.', 422, 'GHS_PRICE_UNAVAILABLE');
    const item = lineFor(tab, product, Number(body.quantity) || 1);
    tab.items.push(item);
    return ok(item);
  })],
  // services/marketplace/dineInService.js finalizeTab: totals set, status FINALIZED
  ['POST', /^\/api\/dine-in\/tabs\/([^/]+)\/finalize$/, 'finalize', dineIn((m) => {
    const tab = tabs.find((t) => t.id === m[1]);
    if (!tab || tab.status !== 'OPEN') return bad('Tab is not open.');
    const subtotal = tab.items.reduce((s, i) => s + Number(i.lineTotalUsdc), 0);
    const tax = taxPreset ? subtotal * Number(taxPreset.value) / 100 : 0;
    Object.assign(tab, { status: 'FINALIZED', subtotalUsdc: subtotal.toFixed(8), taxTotalUsdc: tax.toFixed(8), grandTotalUsdc: (subtotal + tax).toFixed(8) });
    return ok(tab);
  })],
  // controllers/businessProductController.js — a menu or retail view right, else 403
  ['GET', /^\/api\/business\/products/, 'menu', () => (holds('restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage')
    ? ok({ success: true, products, hasMore: false, nextCursor: null })
    : bad('You do not own a business profile.', 403))],
  // controllers/businessLocationController.js
  ['GET', /^\/api\/business\/locations$/, 'locations', () => (holds('locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage')
    ? ok({ success: true, locations }) : refused())],
  ['GET', /^\/api\/business\/locations\/([^/]+)\/tables$/, 'tables', (m) => (holds('restaurant.tables.manage', 'restaurant.dinein.manage', 'locations.manage')
    ? ok({ success: true, tables: tables.filter((t) => t.locationId === m[1]) }) : refused())],
  // routes/businessOSRoutes.js — settings.manage
  ['GET', /^\/api\/business-os\/tax-presets/, 'tax', () => (holds('settings.manage') ? ok({ success: true, presets: taxPreset ? [taxPreset] : [] }) : refused())],
  // routes/businessOSRoutes.js — restaurant.kitchen.manage; every item needs a product of this business
  ['POST', /^\/api\/business-os\/restaurant\/kds$/, 'kitchen', (m, body) => {
    if (!holds('restaurant.kitchen.manage')) return refused();
    for (const item of body.items || []) if (!products.some((p) => p.id === item.productId)) return bad(`Product not found for this business: ${item.productId}`);
    ticketNumber += 1;
    return ok({ success: true, order: { id: `k${ticketNumber}`, ticketNumber, tableNumber: body.tableNumber || null, serverName: body.serverName || null, status: 'NEW', items: body.items } }, 201);
  }],
  // routes/businessOSRoutes.js + services/businessOS/dineInCashCloseService.js — orders.manage
  ['POST', /^\/api\/business-os\/pos\/cash-close-tab$/, 'cash', (m, body) => {
    if (!holds('orders.manage')) return refused();
    const tab = tabs.find((t) => t.id === body.tabId);
    if (!tab) return bad('Open tab not found.', 404, 'TAB_NOT_FOUND');
    if (tab.idempotencyKey && tab.idempotencyKey === body.idempotencyKey) {
      return ok({ success: true, tab, currency: 'GHS', subtotal: Number(tab.subtotalGhs), taxTotal: Number(tab.taxTotalGhs), grandTotal: Number(tab.grandTotalGhs), change: Number(cedi(pesewas(tab.cashReceived) - pesewas(tab.grandTotalGhs))), message: 'Duplicate (idempotent)' });
    }
    if (tab.status !== 'OPEN') return bad(`Tab is ${tab.status}, not OPEN.`, 409, 'TAB_ALREADY_CLOSED');
    if (tab.items.length === 0) return bad('Cannot close an empty tab.');
    if (tab.currency !== 'GHS') return bad(`${tab.items.length} item(s) on this tab have no GHS price. Nothing was recorded.`, 422, 'GHS_PRICE_UNAVAILABLE');
    const subtotal = tab.items.reduce((s, i) => s + pesewas(i.lineTotalGhs), 0n);
    // Tax to 8 places then to the pesewa, both half up (computeTaxLinesExact, then the GHS quantize).
    const rate = taxPreset ? BigInt(Math.round(Number(taxPreset.value) * 1e8)) : 0n;
    const tax = ((subtotal * rate + 5_000n) / 10_000n + 500_000n) / 1_000_000n;
    const grand = subtotal + tax;
    const cash = pesewas(body.cashReceived);
    if (cash < grand) return bad('Insufficient cash received.', 400, 'INSUFFICIENT_CASH');
    Object.assign(tab, { status: 'PAID', closedAt: new Date().toISOString(), paymentMethod: 'CASH', idempotencyKey: body.idempotencyKey,
      subtotalGhs: cedi(subtotal), taxTotalGhs: cedi(tax), grandTotalGhs: cedi(grand), cashReceived: cedi(cash) });
    return ok({ success: true, tab, currency: 'GHS', subtotal: Number(cedi(subtotal)), taxTotal: Number(cedi(tax)), grandTotal: Number(cedi(grand)), change: Number(cedi(cash - grand)) });
  }],
];

window.__harnessRequests = [];
window.__harnessTabs = tabs;
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  const bare = path.split('?')[0];
  let body = {};
  try { body = init.body ? JSON.parse(init.body) : {}; } catch { body = {}; }
  await new Promise((r) => setTimeout(r, 120));
  for (const [verb, pattern, feed, answer] of routes) {
    const m = verb === method ? pattern.exec(bare) : null;
    if (!m) continue;
    const { status, body: out } = feed && failing.has(feed) ? { status: 500, body: { success: false, message: 'Internal error' } } : answer(m, body, url);
    window.__harnessRequests.push(`${status} ${method} ${path}`);
    return new Response(JSON.stringify(out), { status, headers: { 'Content-Type': 'application/json' } });
  }
  window.__harnessRequests.push(`404 ${method} ${path}`);
  return new Response(JSON.stringify({ success: false, message: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
};

const auth = { user, bizProfile, isAdmin: false, isAdminView: false, isOwner, authed: true, loading: false };

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domAnimation} strict>
        <MemoryRouter>
          <Counter />
          <ToastHost />
        </MemoryRouter>
      </LazyMotion>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
