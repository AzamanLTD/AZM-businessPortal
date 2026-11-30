// e2e/standin/counter.js
// =============================================================================
// A stand-in server for the restaurant counter: it keeps tabs in memory and
// answers AS THE SERVER DOES (the real routes' shapes, prices, tax and
// refusals, each named beside it). When a route changes, change it here.
// Test infrastructure only.
// =============================================================================

export function counterStandIn(q) {
  const as = q.get('as') || 'owner';
  const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));

  const OWNER_ID = 20;
  const isOwner = as === 'owner';
  const user = { id: isOwner ? OWNER_ID : 77, username: isOwner ? 'abby' : 'kofi', role: 'USER' };
  const bizProfile = { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };
  const rights = isOwner ? ['*']
    : (q.get('rights') ?? 'restaurant.dinein.manage,restaurant.menu.view,restaurant.kitchen.manage').split(',').filter(Boolean);
  const holds = (...keys) => rights.includes('*') || keys.some((k) => rights.includes(k));

  // ── The business ────────────────────────────────────────────────────────────
  const img = (hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><rect width='160' height='160' fill='hsl(${hue} 45% 82%)'/><circle cx='80' cy='80' r='46' fill='hsl(${hue} 55% 62%)'/></svg>`)}`;
  // Decimal columns reach the client as JSON numbers (src/config/baseServices.js sets Decimal.toJSON to
  // Number); only priceGhs, which the server builds itself as an exact string, stays one. `category` is
  // the BusinessCategory enum, so food, drink and dessert are all FOOD_BEVERAGE.
  const P = (id, name, kind, priceUsdc, priceGhs, extra = {}) => ({
    id, name, category: extra.noCategory ? null : 'FOOD_BEVERAGE', priceUsdc: Number(priceUsdc), priceGhs, imageUrls: extra.noPhoto ? [] : [img(extra.hue ?? 30)],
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
  const tables = [
    { id: 't4', locationId: 'loc-1', label: 'Table 4', isActive: true, metadata: null, createdAt: '2026-08-01T09:00:00.000Z' },
    { id: 't6', locationId: 'loc-1', label: 'Table 6', isActive: true, metadata: null, createdAt: '2026-08-01T09:00:00.000Z' },
    { id: 'tv', locationId: 'loc-1', label: 'VIP Room', isActive: true, metadata: null, createdAt: '2026-08-01T09:00:00.000Z' },
  ];
  // services/businessLocationService.js listMyLocations: every BusinessLocation column plus its active tables
  const locations = [{
    id: 'loc-1', businessProfileId: 'biz-1', label: 'Osu branch', address: '14 Oxford Street, Osu', city: 'Accra', region: 'Greater Accra', country: 'GH',
    latitude: 5.556, longitude: -0.1822, phoneNumber: null, operatingHours: null, galleryUrls: null, isPrimary: true, isActive: true,
    createdAt: '2026-08-01T09:00:00.000Z', updatedAt: '2026-08-01T09:00:00.000Z', tables,
  }];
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
      unitPriceGhs: Number(product.priceGhs), lineTotalGhs: Number(cedi(pesewas(product.priceGhs) * BigInt(quantity))),
      unitPriceUsdc: 0, lineTotalUsdc: 0, addedAt: new Date().toISOString(), addedBy: user.id }
    : { id: `i${seq++}`, dineInTabId: tab.id, productId: product.id, name: product.name, quantity,
      unitPriceGhs: null, lineTotalGhs: null, unitPriceUsdc: product.priceUsdc,
      lineTotalUsdc: Number((Number(product.priceUsdc) * quantity).toFixed(8)), addedAt: new Date().toISOString(), addedBy: user.id });
  const newTab = (over) => ({
    id: `tab-${seq++}`, businessProfileId: 'biz-1', locationId: null, tableId: null, customerId: 301, status: 'OPEN',
    openedAt: new Date().toISOString(), closedAt: null, currency: null,
    subtotalGhs: null, taxTotalGhs: null, tipGhs: null, grandTotalGhs: null,
    subtotalUsdc: 0, taxTotalUsdc: 0, tipUsdc: 0, grandTotalUsdc: 0,
    invoiceId: null, paymentMethod: null, cashReceived: null, items: [], billRequestedAt: null, ...over,
  });
  const tabs = [];
  if (!q.has('empty')) {
    const a = newTab({ customerId: 301, locationId: 'loc-1', tableId: 't6', currency: 'GHS', openedAt: minutesAgo(42) });
    a.items.push(lineFor(a, products[0], 2), lineFor(a, products[6], 2), lineFor(a, products[3], 1));
    const b = newTab({ customerId: 302, locationId: 'loc-1', tableId: 't4', currency: null, openedAt: minutesAgo(18), billRequestedAt: minutesAgo(3) });
    b.items.push(lineFor(b, products[2], 1), lineFor(b, products[7], 2));
    const c = newTab({ customerId: 303, locationId: 'loc-1', tableId: 'tv', currency: null, openedAt: minutesAgo(65), status: 'FINALIZED',
      subtotalUsdc: 13, taxTotalUsdc: 0.325, grandTotalUsdc: 13.325 });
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
      Object.assign(tab, { status: 'FINALIZED', subtotalUsdc: Number(subtotal.toFixed(8)), taxTotalUsdc: Number(tax.toFixed(8)), grandTotalUsdc: Number((subtotal + tax).toFixed(8)) });
      return ok(tab);
    })],
    // controllers/businessProductController.js — a menu or retail view right, else 403
    ['GET', /^\/api\/business\/products$/, 'menu', () => (holds('restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage')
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
        subtotalGhs: Number(cedi(subtotal)), taxTotalGhs: Number(cedi(tax)), grandTotalGhs: Number(cedi(grand)), cashReceived: Number(cedi(cash)) });
      return ok({ success: true, tab, currency: 'GHS', subtotal: Number(cedi(subtotal)), taxTotal: Number(cedi(tax)), grandTotal: Number(cedi(grand)), change: Number(cedi(cash - grand)) });
    }],
  ];
  return {
    user, bizProfile, isOwner, rights, failing, tabs,
    routes: routes.map(([verb, pattern, feed, answer]) => ({ verb, pattern, feed, answer })),
  };
}
