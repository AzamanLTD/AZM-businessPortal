// e2e/standin/counter.js
// =============================================================================
// A stand-in server for the restaurant counter: it keeps tabs in memory and
// answers AS THE SERVER DOES (the real routes' shapes, prices, tax and
// refusals, each named beside it). When a route changes, change it here.
// Test infrastructure only.
//
// `who` is home.js's (the caller and the business, and the rows it builds
// once). Given it, this stand-in answers as that person, lists home.js's
// products and tax presets (catalogRows.js), and leaves GET /employees/me to
// home.js, so `?as=staff&rights=…` is the one set of rights the portal sees.
// Used alone (e2e/counter-harness.jsx) it is its own person and business.
// =============================================================================

import { CEDI_PRICES, buildProductRows, buildTaxPresets, listProducts } from './catalogRows.js';

export function counterStandIn(q, who = null) {
  const as = q.get('as') || 'owner';
  const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));

  const OWNER_ID = who?.OWNER_ID ?? 20;
  const isOwner = who ? who.isOwner : as === 'owner';
  const isAdmin = who ? who.isAdmin : false;
  const user = who ? who.user : { id: isOwner ? OWNER_ID : 77, username: isOwner ? 'abby' : 'kofi', role: 'USER' };
  const bizProfile = who?.bizProfile || { id: 'biz-1', userId: OWNER_ID, businessName: 'Chef Abby Kitchen', business_type: 'RESTAURANT', kybStatus: 'VERIFIED' };
  const rights = isOwner ? ['*']
    : (q.get('rights') ?? 'restaurant.dinein.manage,restaurant.menu.view,restaurant.kitchen.manage').split(',').filter(Boolean);
  const holds = who ? who.holds : (...keys) => rights.includes('*') || keys.some((k) => rights.includes(k));
  // resolveBusinessActor / actorProfile (services/businessActor.js): the owner, or ACTIVE staff holding one
  // of the rights. An admin is not an actor there (the admin scope is read by requirePermission only).
  const actsFor = (...anyOf) => isOwner || (!isAdmin && holds(...anyOf));

  // ── The business ────────────────────────────────────────────────────────────
  // Its products and tax presets, in the server's row shape (catalogRows.js): home.js's when given, else
  // this stand-in's own. Decimal columns are JSON numbers; only priceGhs, which the server builds itself
  // as an exact 2dp string, is a string, and it is attached by the list (null when no cedi price is
  // confirmed). `category` is the BusinessCategory enum (FOOD_BEVERAGE, RETAIL, ...).
  const products = who?.products || buildProductRows({ empty: q.has('empty'), bizId: bizProfile.id, bizName: bizProfile.businessName });
  // ?branches=2: a second branch, East Legon, and two menu items sold only there.
  const twoBranches = q.get('branches') === '2';
  // The shared catalogue and a standalone counter use the same branch assignments.
  if (twoBranches) {
    for (const p of products) if (p.id === 'p5' || p.id === 'p6') p.locationId = 'loc-2';
  }
  // ?stock=untracked: the menu's stock is not counted (stockQty null, as an owner can set it); ?stock=N:
  // N of each menu item left. Without it no menu item is counted (stockQty null, see catalogRows.js).
  const stock = q.get('stock');
  if (stock != null) {
    for (const p of products) if (p.category !== 'RETAIL') p.stockQty = stock === 'untracked' ? null : Number(stock);
  }
  // ?till=closed | open: GET /pos/settlement answers, and with `open` POST /pos/order records the sale.
  // Without it the route is not there (a server older than it), and every till sale is refused.
  const till = q.get('till');
  let orderSeq = 0;
  const posOrders = new Map();
  // ?sizes: a shirt counted by size (services/sizeStock.js): `sizeStock` { group, left }, and stockQty is always the sum.
  if (q.has('sizes')) {
    products.push({
      ...products.find((p) => p.id === 'r3'), id: 'r9', name: 'Azonto tee', sku: 'AT-9', barcode: '6291003040099', priceGhs: '80.00',
      stockQty: 3, sizeStock: { group: 'Size', left: { S: 1, M: 2, L: 0 } },
      variants: [
        { name: 'Size', options: [{ name: 'S' }, { name: 'M' }, { name: 'L' }] },
        { name: 'Print', required: false, options: [{ name: 'Gold print', priceDeltaGhs: '12.50' }, { name: 'Foil print', priceDelta: 2 }] },
      ],
      modifierGroups: [],
    });
  }
  const productById = (id) => products.find((p) => p.id === id);
  const cediPrice = (product) => product.priceGhs ?? CEDI_PRICES[product.id] ?? null;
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
  if (q.get('branches') === '2') {
    locations.push({
      id: 'loc-2', businessProfileId: 'biz-1', label: 'East Legon branch', address: '3 Lagos Avenue, East Legon', city: 'Accra', region: 'Greater Accra', country: 'GH',
      latitude: 5.635, longitude: -0.155, phoneNumber: null, operatingHours: null, galleryUrls: null, isPrimary: false, isActive: true,
      createdAt: '2026-09-01T09:00:00.000Z', updatedAt: '2026-09-01T09:00:00.000Z', tables: [],
    });
  }
  const people = [
    { id: 301, username: 'ama.serwaa', azamanId: 'AZM-AMA-301' },
    { id: 302, username: 'yawdarko', azamanId: 'AZM-YAW-302' },
    { id: 303, username: 'efua_m', azamanId: 'AZM-EFUA-303' },
    { id: 304, username: 'kwesi', azamanId: 'AZM-KWESI-304' },
  ];
  // BusinessTaxPreset rows (`value` is a Decimal: a JSON number). The counter's bill uses the default one.
  const taxPresets = who?.taxPresets || buildTaxPresets({ none: q.get('tax') === 'none', bizId: bizProfile.id });
  const defaultTax = () => taxPresets.find((t) => t.isDefault) || null;

  // ── Tabs, in memory ─────────────────────────────────────────────────────────
  const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
  const cedi = (pesewas) => `${pesewas / 100n}.${(pesewas % 100n).toString().padStart(2, '0')}`;
  const pesewas = (text) => { const [w, f = ''] = String(text).split('.'); return BigInt(w) * 100n + BigInt((f + '00').slice(0, 2)); };
  let seq = 1;
  const lineFor = (tab, product, quantity) => (tab.currency === 'GHS'
    ? { id: `i${seq++}`, dineInTabId: tab.id, productId: product.id, name: product.name, quantity,
      unitPriceGhs: Number(cediPrice(product)), lineTotalGhs: Number(cedi(pesewas(cediPrice(product)) * BigInt(quantity))),
      unitPriceUsdc: 0, lineTotalUsdc: 0, addedAt: new Date().toISOString(), addedBy: user.id }
    : { id: `i${seq++}`, dineInTabId: tab.id, productId: product.id, name: product.name, quantity,
      unitPriceGhs: null, lineTotalGhs: null, unitPriceUsdc: product.priceUsdc,
      lineTotalUsdc: Number((Number(product.priceUsdc) * quantity).toFixed(8)), addedAt: new Date().toISOString(), addedBy: user.id });
  const newTab = (over) => ({
    id: `tab-${seq++}`, businessProfileId: 'biz-1', locationId: null, tableId: null, customerId: 301, status: 'OPEN',
    openedAt: new Date().toISOString(), closedAt: null, currency: null,
    subtotalGhs: null, taxTotalGhs: null, tipGhs: null, grandTotalGhs: null,
    subtotalUsdc: 0, taxTotalUsdc: 0, tipUsdc: 0, grandTotalUsdc: 0,
    invoiceId: null, paymentMethod: null, cashReceived: null, items: [], billRequestedAt: null, guestLabel: null, ...over,
  });
  const tabs = [];
  if (!q.has('empty')) {
    const a = newTab({ customerId: 301, locationId: 'loc-1', tableId: 't6', currency: 'GHS', openedAt: minutesAgo(42) });
    a.items.push(lineFor(a, productById('p1'), 2), lineFor(a, productById('p7'), 2), lineFor(a, productById('p4'), 1));
    const b = newTab({ customerId: 302, locationId: 'loc-1', tableId: 't4', currency: null, openedAt: minutesAgo(18), billRequestedAt: minutesAgo(3) });
    b.items.push(lineFor(b, productById('p3'), 1), lineFor(b, productById('p8'), 2));
    const c = newTab({ customerId: 303, locationId: 'loc-1', tableId: 'tv', currency: null, openedAt: minutesAgo(65), status: 'FINALIZED',
      subtotalUsdc: 13, taxTotalUsdc: 0.325, grandTotalUsdc: 13.325 });
    c.items.push(lineFor(c, productById('p1'), 2));
    tabs.push(a, b, c);
  }
  const person = (id) => people.find((p) => p.id === id) || null;
  const listed = (tab) => ({ ...tab, customer: person(tab.customerId), invoice: null });
  const detailed = (tab) => ({ ...listed(tab), table: tables.find((t) => t.id === tab.tableId) || null, businessProfile: { id: 'biz-1', businessName: bizProfile.businessName } });
  let ticketNumber = 11;

  // services/till/liveBasket.js: the baskets customers are watching.
  const baskets = new Map();
  const SHOPPING_CODE = '482913';

  const ok = (body, status = 200) => ({ status, body });
  const bad = (message, status = 400, code) => ({ status, body: { success: false, ...(code ? { code } : {}), message } });
  const refused = () => bad('You do not have permission for this.', 403);
  const dineIn = (answer) => (...args) => (holds('restaurant.dinein.manage') ? answer(...args) : refused());

  // [method, pattern, feed name for ?fail=, answer(match, body, url)]. First match wins.
  // services/businessOS/posOrderService.js createOrder with the till open: a till that names no branch sells
  // shared products and items of the selected outlet; each line at its confirmed cedi price, else
  // GHS_PRICE_UNAVAILABLE naming them all; the default tax to 8 places then to the pesewa; cash short is
  // POS_INSUFFICIENT_CASH; tracked stock is taken down, or POS_INSUFFICIENT_STOCK. A replayed key answers
  // the first sale with `duplicate: true`. Nothing is written when any of it is refused.
  function recordSale(body) {
    if (!body.idempotencyKey) return bad('idempotencyKey is required.', 400, 'POS_VALIDATION_ERROR');
    if (posOrders.has(body.idempotencyKey)) return ok({ ...posOrders.get(body.idempotencyKey), duplicate: true });
    const watched = baskets.get(body.liveBasketId);
    if (watched?.connectedBy === 'PRESENCE' && watched.locationId !== body.locationId) {
      return bad('Return to the branch where this basket was opened.', 409, 'WRONG_BRANCH');
    }
    const found = [];
    for (const item of body.items) {
      const product = products.find((p) => p.id === item.productId && p.isActive && p.isAvailable && (!p.locationId || p.locationId === body.locationId));
      if (!product) return bad(`Invalid or unavailable global product: ${item.productId}`, 400, 'POS_VALIDATION_ERROR');
      // A size that must be chosen and was not (INVALID_PRODUCT_OPTIONS); a choice with no cedi price of its own.
      const groups = (product.variants || []).filter((g) => Array.isArray(g.options));
      const chosen = item.selection || {};
      let extra = 0n;
      for (const group of groups) {
        const option = group.options.find((o) => o.name === chosen[group.name]);
        if (!option && (chosen[group.name] || group.required !== false)) return bad(`Variant option ${group.name} must be selected.`, 400, 'INVALID_PRODUCT_OPTIONS');
        if (option?.priceDelta && option.priceDeltaGhs == null) return bad(`The option ${option.name} on ${product.name} has no price in cedis yet.`, 422, 'GHS_OPTION_PRICE_UNAVAILABLE');
        if (option?.priceDeltaGhs) extra += pesewas(option.priceDeltaGhs);
      }
      const size = product.sizeStock ? chosen[product.sizeStock.group] : null;
      const words = Object.entries(chosen).map(([group, value]) => `${group}: ${[value].flat().join(', ')}`).join(' · ');
      found.push({ item, product, extra, size, words });
    }
    const unpriced = found.filter(({ product }) => !cediPrice(product)).map(({ product }) => ({ id: product.id, name: product.name }));
    if (unpriced.length) {
      return { status: 422, body: { currency: 'GHS', products: unpriced, success: false, code: 'GHS_PRICE_UNAVAILABLE',
        message: `No confirmed GHS price for: ${unpriced.map((p) => p.name).join(', ')}. Set and confirm a cedi price before selling ${unpriced.length === 1 ? 'this item' : 'these items'} at the till. Nothing was recorded.` } };
    }
    const lines = found.map(({ item, product, extra, size, words }) => ({ productId: product.id, name: words ? `${product.name} — ${words}` : product.name, quantity: item.quantity,
      unit: pesewas(cediPrice(product)) + extra, total: (pesewas(cediPrice(product)) + extra) * BigInt(item.quantity), product, size }));
    const subtotal = lines.reduce((s, l) => s + l.total, 0n);
    const taxPreset = defaultTax();
    const rate = taxPreset && taxPreset.type === 'PERCENTAGE' ? BigInt(Math.round(Number(taxPreset.value) * 1e8)) : 0n;
    const tax = ((subtotal * rate + 5_000n) / 10_000n + 500_000n) / 1_000_000n;
    const grand = subtotal + tax;
    const cash = pesewas(body.cashGiven ?? 0);
    if (cash < grand) {
      return { status: 400, body: { currency: 'GHS', required: cedi(grand), received: cedi(cash), shortBy: cedi(grand - cash), success: false, code: 'POS_INSUFFICIENT_CASH', message: 'Insufficient cash received.' } };
    }
    for (const l of lines) {
      if (l.size && l.product.sizeStock.left[l.size] < l.quantity) {
        return { status: 409, body: { productId: l.productId, size: l.size, name: l.name, success: false, code: 'POS_INSUFFICIENT_STOCK', message: `Insufficient stock for product: ${l.name}` } };
      }
      if (l.product.stockQty != null && l.product.stockQty < l.quantity) {
        return { status: 409, body: { productId: l.productId, name: l.name, success: false, code: 'POS_INSUFFICIENT_STOCK', message: `Insufficient stock for product: ${l.name}` } };
      }
    }
    for (const l of lines) {
      if (l.product.stockQty != null) l.product.stockQty -= l.quantity;
      if (l.size) l.product.sizeStock.left[l.size] -= l.quantity;
    }
    orderSeq += 1;
    const orderRef = `POS-${String(orderSeq).padStart(5, '0')}`;
    const answer = {
      success: true, duplicate: false, currency: 'GHS',
      order: { id: `pos-${orderSeq}`, businessProfileId: bizProfile.id, customerId: null, status: 'COMPLETED', orderRef, title: 'POS Sale (CASH)',
        currency: 'GHS', amountGhs: Number(cedi(grand)), amountUsdc: null, paymentMethod: 'CASH', idempotencyKey: body.idempotencyKey, locationId: body.locationId ?? null,
        cashReceived: Number(cedi(cash)), cashChange: Number(cedi(cash - grand)), completedAt: new Date().toISOString() },
      computedSubtotal: cedi(subtotal), computedTax: cedi(tax), computedGrand: cedi(grand), change: cedi(cash - grand),
      taxLines: taxPreset ? [{ name: taxPreset.name, type: taxPreset.type, rate: String(taxPreset.value), amount: cedi(tax), currency: 'GHS', applied: true }] : [],
      lines: lines.map((l) => ({ productId: l.productId, name: l.name, quantity: l.quantity, unitPrice: cedi(l.unit), lineTotal: cedi(l.total) })),
    };
    // Whoever is on the basket at this moment keeps the receipt; anybody else may scan it.
    const kept = watched?.status === 'LIVE';
    if (watched) Object.assign(watched, kept ? { status: 'DONE', orderId: answer.order.id } : { status: 'CLOSED', closedBy: 'SHOP' });
    answer.receipt = { url: `https://azaman.tech/r/till-receipt-${orderSeq}`, kept };
    posOrders.set(body.idempotencyKey, answer);
    return ok(answer, 201);
  }

  const routes = [
    // routes/businessOSRoutes.js:136-168 — the caller's own employment. Only when used alone: with `who`,
    // home.js answers it (one place, one set of rights).
    ...(who ? [] : [['GET', /^\/api\/business-os\/employees\/me/, null, () => ok(isOwner ? { success: true, employee: null } : { success: true, employee: { id: 'e1', role: 'WAITER', effectivePermissions: rights } })]]),
    // routes/dineInRoutes.js — every business route needs restaurant.dinein.manage
    ['GET', /^\/api\/dine-in\/floor\/handovers$/, 'floor-handovers', dineIn(() => ok({ success: true, offers: [], eligible: [], review: [] }))],
    ['GET', /^\/api\/dine-in\/tabs$/, 'tabs', dineIn(() => ok({ success: true, tabs: tabs.filter((t) => ['OPEN', 'FINALIZED'].includes(t.status)).map(listed) }))],
    ['GET', /^\/api\/dine-in\/guests$/, 'guests', dineIn(() => ok({ success: true, guests: [...new Set(tabs.map((t) => t.customerId))].map(person) }))],
    ['GET', /^\/api\/dine-in\/tabs\/([^/]+)$/, 'tab', dineIn((m) => {
      const tab = tabs.find((t) => t.id === m[1]);
      return tab ? ok({ success: true, tab: detailed(tab) }) : bad('Tab not found.');
    })],
    // services/marketplace/dineInService.js openTab. walkIn: true opens a tab with no customer, in cedis,
    // labelled with guestLabel or its table's label (WALK_IN_* refusals as the service words them).
    ['POST', /^\/api\/dine-in\/tabs$/, 'open', dineIn((m, body) => {
      if (body.walkIn === true) {
        if (body.customerAzamanId) return bad('A walk-in tab has no customer. Send walkIn or customerAzamanId, not both.', 400, 'WALK_IN_WITH_CUSTOMER');
        if (body.currency && String(body.currency).toUpperCase() === 'USDC') return bad('A walk-in tab is paid in cash, in cedis. Open it in GHS.', 400, 'WALK_IN_GHS_ONLY');
        if (body.tableId && !body.locationId) return bad('tableId requires locationId.');
        const table = tables.find((t) => t.id === body.tableId) || null;
        const label = String(body.guestLabel || '').trim().slice(0, 100) || (table?.label ?? '');
        if (!label) return bad('A walk-in tab needs a guest name, or a table that has a label.', 400, 'WALK_IN_LABEL_REQUIRED');
        const tab = newTab({ customerId: null, guestLabel: label, locationId: body.locationId || null, tableId: body.tableId || null, currency: 'GHS' });
        tabs.unshift(tab);
        return ok(tab, 201);
      }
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
      if (tab.currency === 'GHS' && !cediPrice(product)) return bad('This item has no confirmed GHS price. Set one before adding it to a cedi tab.', 422, 'GHS_PRICE_UNAVAILABLE');
      const item = lineFor(tab, product, Number(body.quantity) || 1);
      tab.items.push(item);
      return ok(item);
    })],
    // services/marketplace/dineInService.js finalizeTab: totals set, status FINALIZED
    ['POST', /^\/api\/dine-in\/tabs\/([^/]+)\/finalize$/, 'finalize', dineIn((m) => {
      const tab = tabs.find((t) => t.id === m[1]);
      if (!tab || tab.status !== 'OPEN') return bad('Tab is not open.');
      const subtotal = tab.items.reduce((s, i) => s + Number(i.lineTotalUsdc), 0);
      const taxPreset = defaultTax();
      const tax = taxPreset ? subtotal * Number(taxPreset.value) / 100 : 0;
      Object.assign(tab, { status: 'FINALIZED', subtotalUsdc: Number(subtotal.toFixed(8)), taxTotalUsdc: Number(tax.toFixed(8)), grandTotalUsdc: Number((subtotal + tax).toFixed(8)) });
      return ok(tab);
    })],
    // controllers/businessProductController.js:84-108 listMyProducts — actorProfile with PRODUCT_READ (a menu or
    // retail view or manage right), else 403 'You do not own a business profile.' (an admin is not an actor);
    // services/businessProductService.js:303-321 listProducts — newest first, ?limit (20, at most 50), ?cursor,
    // ?isActive, ?locationId; { success, products, hasMore, nextCursor } (catalogRows.js listProducts)
    ['GET', /^\/api\/business\/products$/, 'menu', (m, body, url) => (actsFor('restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage')
      ? ok({ success: true, ...listProducts(products, new URL(url, 'http://stand-in.invalid').searchParams) })
      : bad('You do not own a business profile.', 403))],
    // controllers/businessLocationController.js:48-60, 123-133 — actorProfile with the rights named (an admin is not an actor)
    ['GET', /^\/api\/business\/locations$/, 'locations', () => (actsFor('locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage')
      ? ok({ success: true, locations }) : refused())],
    ['GET', /^\/api\/business\/locations\/([^/]+)\/tables$/, 'tables', (m) => (actsFor('restaurant.tables.manage', 'restaurant.dinein.manage', 'locations.manage')
      ? ok({ success: true, tables: tables.filter((t) => t.locationId === m[1]) }) : refused())],
    // routes/businessTaxPresetCanonicalRoutes.js:51-55 (mounted ahead of businessOSRoutes) — requirePermission(
    // ['invoices.view', 'invoices.manage', 'settings.manage']): the owner, staff holding one of them and an admin
    // looking in get { success, presets } (oldest first); anyone else 403 naming the rights (checked 30 Nov).
    ['GET', /^\/api\/business-os\/tax-presets$/, 'tax', () => (holds('invoices.view', 'invoices.manage', 'settings.manage')
      ? ok({ success: true, presets: taxPresets.slice().sort((a, c) => (a.createdAt < c.createdAt ? -1 : 1)) })
      : bad('You do not have permission to perform this action. Required: invoices.view or invoices.manage or settings.manage', 403))],
    // routes/businessOSRoutes.js — restaurant.kitchen.manage; every item needs a product of this business
    ['POST', /^\/api\/business-os\/restaurant\/kds$/, 'kitchen', (m, body) => {
      if (!holds('restaurant.kitchen.manage')) return refused();
      for (const item of body.items || []) if (!products.some((p) => p.id === item.productId)) return bad(`Product not found for this business: ${item.productId}`);
      ticketNumber += 1;
      return ok({ success: true, order: { id: `k${ticketNumber}`, ticketNumber, tableNumber: body.tableNumber || null, serverName: body.serverName || null, status: 'NEW', items: body.items } }, 201);
    }],
    // routes/businessOSPosRoutes.js POST /pos/order — orders.manage; services/businessOS/posOrderService.js checks
    // each item ({ productId, quantity: an integer 1..50 }) and the payment method (CASH only), then refuses EVERY new
    // till sale: 422 POS_SETTLEMENT_NOT_ENABLED (no truthful order currency yet; nothing created, nothing taken).
    ['POST', /^\/api\/business-os\/pos\/order$/, 'pos', (m, body) => {
      if (!holds('orders.manage')) return refused();
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) return bad('Items are required.', 400, 'POS_VALIDATION_ERROR');
      if (items.some((i) => !i.productId || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 50)) {
        return bad('Each item requires a valid productId and integer quantity from 1 to 50.', 400, 'POS_VALIDATION_ERROR');
      }
      if (body.paymentMethod !== 'CASH') return bad(`Payment method ${body.paymentMethod} is not supported for POS settlement.`, 422, 'POS_PAYMENT_METHOD_UNSUPPORTED');
      if (till === 'open') return recordSale(body);
      return {
        status: 422,
        body: {
          success: false, code: 'POS_SETTLEMENT_NOT_ENABLED',
          message: 'POS settlement is not available: this deployment cannot yet record a POS sale in a truthful order currency. No order was created, no payment was taken and no stock was moved.',
          settlement: { available: false, currency: null },
        },
      };
    }],
    // The till uses the storefront's active branches and each employee's own rights.
    ['GET', /^\/api\/storefront\/biz-1\/fulfilment-options$/, 'fulfilment-options', () => ok({
      success: true, options: { pickup: true, delivery: false }, askBranch: locations.length > 1,
      branches: locations.map(({ id, label, address }) => ({ id, label, address, phone: null })),
    })],
    ['GET', /^\/api\/access\/me$/, 'access', () => ok({
      success: true, user: { id: user.id }, businesses: [{ businessId: bizProfile.id, outletIds: null, business: holds('orders.manage') ? ['orders.manage'] : [], outlets: {} }],
    })],
    // routes/tillLiveRoutes.js — orders.manage, and only a basket this person opened (docs/till-on-the-phone.md)
    ['POST', /^\/api\/business-os\/pos\/live$/, 'live', (m, body) => {
      if (!holds('orders.manage')) return refused();
      const code = String(body.code || '').trim();
      const nearby = /^\d{4}$/.test(code);
      if (nearby && !body.locationId) return bad('Choose your branch.', 400, 'BRANCH_REQUIRED');
      if (nearby && (code !== '0007' || !locations.some((b) => b.id === body.locationId))) {
        return bad('Ask for the shopping code.', 409, 'NEARBY_UNAVAILABLE');
      }
      const asked = nearby || /^(azaman:\/\/id\/)?AZM-\d{9}$/i.test(code);
      if (!asked && !/^\d{6}$/.test(code) && !code.startsWith('azaman://shop/')) return bad('Scan the customer\'s code, or type its six digits.', 400, 'CODE_NOT_READ');
      if (!asked && /^\d/.test(code) && code !== SHOPPING_CODE) return bad('This code does not work. Ask the customer to show a new one.', 404, 'CODE_NOT_FOUND');
      const basket = { id: `basket-${baskets.size + 1}`, status: asked ? 'ASKING' : 'LIVE', closedBy: null, revision: 0, connectedBy: asked ? 'ASKED' : 'CODE', locationId: body.locationId ?? null,
        customer: asked ? null : { name: 'Ama', pictureUrl: null }, lines: [], takenOff: [], subtotalGhs: null, taxLines: [], taxGhs: null, totalGhs: null,
        orderId: null, expiresAt: new Date(Date.now() + (asked ? 3 : 30) * 60_000).toISOString() };
      if (nearby) Object.assign(basket, { connectedBy: 'PRESENCE', locationId: body.locationId });
      baskets.set(basket.id, basket);
      return ok({ success: true, basket: { ...basket } });
    }],
    ['GET', /^\/api\/business-os\/pos\/live\/([^/]+)$/, 'live', (m) => (baskets.has(m[1])
      ? ok({ success: true, basket: { ...baskets.get(m[1]) } }) : bad('This basket is not open any more.', 404, 'BASKET_NOT_FOUND'))],
    ['PUT', /^\/api\/business-os\/pos\/live\/([^/]+)$/, 'liveChange', (m, body) => {
      const basket = baskets.get(m[1]);
      if (!basket) return bad('This basket is not open any more.', 404, 'BASKET_NOT_FOUND');
      if (!['ASKING', 'LIVE'].includes(basket.status)) return bad('The customer is not on this basket any more.', 409, 'BASKET_CLOSED');
      const stale = body.change <= basket.revision;
      if (!stale) Object.assign(basket, { revision: body.change, lines: body.items });
      return ok({ success: true, stale, basket: { ...basket } });
    }],
    ['POST', /^\/api\/business-os\/pos\/live\/([^/]+)\/let-go$/, 'live', (m) => {
      const basket = baskets.get(m[1]);
      if (!basket) return bad('This basket is not open any more.', 404, 'BASKET_NOT_FOUND');
      if (['ASKING', 'LIVE'].includes(basket.status)) Object.assign(basket, { status: 'CLOSED', closedBy: 'SHOP' });
      return ok({ success: true, basket: { ...basket, customer: null } });
    }],
    // routes/businessOSPosRoutes.js POST /pos/orders/:orderId/undo { reason } — orders.refund; once: { already, order, giveBackGhs, putBack, countByHand }
    ['POST', /^\/api\/business-os\/pos\/orders\/([^/]+)\/undo$/, 'pos', (m, body) => {
      if (!holds('orders.refund')) return refused();
      if (!String(body.reason || '').trim()) return bad('Say why this sale is undone.', 400, 'REASON_REQUIRED');
      const sale = [...posOrders.values()].find((s) => s.order.id === m[1]);
      if (!sale) return bad('Sale not found.', 404, 'SALE_NOT_FOUND');
      const already = sale.order.status === 'CANCELLED';
      const putBack = [];
      if (!already) {
        sale.order.status = 'CANCELLED';
        for (const line of sale.lines) {
          const product = products.find((p) => p.id === line.productId);
          if (product?.stockQty != null) { product.stockQty += line.quantity; putBack.push({ productId: product.id, name: product.name, size: null, units: line.quantity }); }
        }
      }
      return ok({ success: true, already, order: { id: sale.order.id, orderRef: sale.order.orderRef, status: 'CANCELLED', undone: { at: new Date().toISOString(), reason: body.reason } }, giveBackGhs: sale.computedGrand, putBack, countByHand: [] });
    }],
    // routes/businessOSPosRoutes.js GET /pos/settlement — orders.manage; { success, available, currency, methods }
    ...(till === 'open' || till === 'closed' ? [['GET', /^\/api\/business-os\/pos\/settlement$/, 'pos', (m, body, url) => (holds('orders.manage')
      ? ok(till === 'open' ? { success: true, available: true, currency: 'GHS', methods: ['CASH'],
        ...(url.includes('includeTax=1') ? { taxRules: taxPresets.filter(t => t.isDefault).map(t => ({ type: t.type, value: String(t.value) })) } : {}) } : { success: true, available: false, currency: null, methods: [] })
      : refused())]] : []),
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
      const taxPreset = defaultTax();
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
    user, bizProfile, isOwner, rights, failing, tabs, baskets,
    routes: routes.map(([verb, pattern, feed, answer]) => ({ verb, pattern, feed, answer })),
  };
}
