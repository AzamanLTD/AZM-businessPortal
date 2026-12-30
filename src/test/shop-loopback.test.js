// Run explicitly with VITE_API_URL=http://127.0.0.1:53119, SHOP_LAB=1 and
// SHOP_STEP=stock, count, deliver, switch, serial-receive or serial-dispatch. See test-support/shop-loopback.md in the backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { products, productsFor } from '../lib/api';
import { request } from '../lib/apiCore';
import { retailApi, retailApiFor } from '../lib/marketplaceApi';
import { myShiftApi } from '../lib/myShiftApi';
import { receiptAmounts } from '../lib/posCheckout';
import { isOutOfStock } from '../lib/productsModel';
import { countLine, reservedUnits } from '../components/commerce/retailModel';
import { confirmsDelivery, deliveryOf } from '../components/commerce/WhatCame';
import { wholeCatalogue } from '../components/commerce/retailQueries';
import { dispatchBody, stockTransfers } from '../components/commerce/stockTransfers';
import { tillTax } from '../pages/POS';

const ORIGIN = 'http://127.0.0.1:53119';
const KEEPER = 2;
const CASHIER = 3;
const SWITCHER = 5;
const FIRST = 'switch-first';
const SECOND = 'switch-second';
const JOBS = [FIRST, SECOND];
const NAME = 'Shea butter 250g';
const BARCODE = '6034000000017';
const step = process.env.SHOP_LAB === '1' ? process.env.SHOP_STEP : null;

describe('stock shared between the portal and the app', () => {
  let user;
  // Assert the actual client header. Only the test identity is injected.
  let workplace;
  beforeEach(() => {
    user = KEEPER;
    workplace = null;
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options) => {
      if (new URL(url).origin !== ORIGIN) throw new Error('Local shop server only');
      const headers = new Headers(options.headers);
      headers.set('x-lab-user', String(user));
      const named = headers.get('x-azaman-business');
      if (workplace && named !== workplace) throw new Error('The client named another workplace');
      return send(url, { ...options, headers, redirect: 'error' });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const product = async () => {
    const found = (await wholeCatalogue()).products.filter((p) => p.name === NAME);
    expect(found).toHaveLength(1);
    return found[0];
  };
  const openCount = async () => {
    const { stockCounts } = await retailApi.listStockCounts();
    expect(stockCounts).toHaveLength(1);
    return { count: stockCounts[0], line: stockCounts[0].items[0] };
  };
  const history = async () => (await retailApi.stockMovements()).movements
    .map((m) => [m.kind, m.lines[0].change, m.lines[0].effect]);

  it.runIf(step === 'stock')('puts a product on sale with ten in stock, and starts a count', async () => {
    const { product: made } = await products.create({ name: NAME, priceGhs: '12.50', category: 'RETAIL' });
    expect((await product()).stockQty).toBeNull();
    await retailApi.updateProductBarcode(made.id, {
      sku: 'SHEA-250', barcode: BARCODE, stockQty: 10, lowStockThreshold: 5, expectedStockQty: null,
    });
    const saved = await product();
    expect(saved).toMatchObject({ priceGhs: '12.50', stockQty: 10, barcode: BARCODE });
    expect(reservedUnits(saved, await retailApi.reservedStock())).toBe(0);
    const snapshot = await retailApiFor('shop-lab').stockOverview({ q: BARCODE });
    expect(snapshot.businessProfileId).toBe('shop-lab');
    expect(snapshot.items).toMatchObject([{ id: made.id, stockQty: 10, reservedQty: 0, incomingQty: 0, draftIncomingQty: 0 }]);
    await retailApi.createStockCount({ notes: 'Evening count' });
    const { count, line } = await openCount();
    await retailApi.updateStockCountItem(count.id, line.id, { countedQty: 10, systemQty: 10 });
    expect(countLine((await openCount()).line)).toMatchObject({ counted: 10, moved: false });
  });

  it.runIf(step === 'count')('sees the app sale, refuses the old count, counts again and sells two', async () => {
    expect((await product()).stockQty).toBe(7);
    expect((await history())[0]).toEqual(['SALE_TILL', -3, 'APPLIED']);

    const { count, line } = await openCount();
    expect(countLine(line)).toEqual({ counted: 10, now: 7, moved: true, recount: true, unusable: null });
    const stale = { statusCode: 409, code: 'STOCK_COUNT_CHANGED' };
    await expect(retailApi.reconcileStockCount(count.id)).rejects.toMatchObject(stale);
    await expect(retailApi.updateStockCountItem(count.id, line.id, { countedQty: 6, systemQty: 10 })).rejects.toMatchObject(stale);
    expect((await product()).stockQty).toBe(7);
    await retailApi.updateStockCountItem(count.id, line.id, { countedQty: 6, systemQty: countLine(line).now });
    await expect(retailApi.reconcileStockCount(count.id, [{ id: line.id, systemQty: 10, countedQty: 10 }]))
      .rejects.toMatchObject({ statusCode: 409, code: 'STOCK_COUNT_REVIEW_CHANGED' });
    expect((await product()).stockQty).toBe(7);
    await retailApi.reconcileStockCount(count.id, [{ id: line.id, systemQty: 7, countedQty: 6 }]);
    const counted = await product();
    expect(counted.stockQty).toBe(6);

    user = CASHIER;
    const terms = await request('/api/business-os/pos/settlement?includeTax=1');
    expect(terms).toMatchObject({ available: true, currency: 'GHS', methods: ['CASH'] });
    expect(tillTax(25, terms.taxRules)).toBe(0.63);
    // The body POS.jsx sends; its own sender lives inside the page.
    const body = JSON.stringify({
      items: [{ productId: counted.id, quantity: 2 }],
      paymentMethod: 'CASH', cashGiven: 30, idempotencyKey: crypto.randomUUID(), source: 'POS',
    });
    const ring = () => request('/api/business-os/pos/order', { method: 'POST', body });
    const sale = await ring();
    expect(sale.order).toMatchObject({ status: 'COMPLETED', businessProfileId: 'shop-lab', customerId: null });
    expect(receiptAmounts(sale, null)).toEqual({
      subtotal: 25, tax: 0.63, total: 25.63, change: 4.37, currency: 'GHS', authoritative: true,
    });
    const again = await ring();
    expect(again).toMatchObject({ duplicate: true, order: { id: sale.order.id } });
    user = KEEPER;
    expect((await product()).stockQty).toBe(4);
  });

  it.runIf(step === 'deliver')('sees the app correction and the sell-out, then receives a delivery', async () => {
    const empty = await product();
    expect(empty.stockQty).toBe(0);
    expect(isOutOfStock(empty)).toBe(true);
    expect((await retailApi.lowStock()).items.map((p) => p.id)).toEqual([empty.id]);
    expect(await history()).toEqual([
      ['SALE_TILL', -3, 'APPLIED'],
      ['ADJUST', -1, 'APPLIED'],
      ['SALE_TILL', -2, 'APPLIED'],
      ['COUNT', -1, 'APPLIED'],
      ['SALE_TILL', -3, 'APPLIED'],
      ['ADJUST', null, 'APPLIED'],
    ]);

    const { supplier } = await retailApi.createSupplier({ name: 'Local supplier' });
    const { purchaseOrder } = await retailApi.createPurchaseOrder({
      supplierId: supplier.id,
      items: [{ productId: empty.id, productName: NAME, quantity: 2, unitsPerPack: 6, unitCostGhs: '48.00' }],
    });
    expect((await product()).stockQty).toBe(0);
    await retailApi.updatePurchaseOrder(purchaseOrder.id, { status: 'RECEIVED' });
    await expect(retailApi.updatePurchaseOrder(purchaseOrder.id, { status: 'SUBMITTED' })).rejects.toMatchObject({ statusCode: 400 });
    expect((await product()).stockQty).toBe(12);
  });

  // Fresh fixture with SHOP_SERIALS=1. Follow with the app's serial-lookup.
  it.runIf(step === 'serial-receive')('records two physical units for the app in one of two shops', async () => {
    user = SWITCHER;
    workplace = FIRST;
    const shop = retailApiFor(FIRST);
    const productId = FIRST + '-soap';
    const { supplier } = await shop.createSupplier({ name: 'Local serial supplier' });
    const { purchaseOrder } = await shop.createPurchaseOrder({
      supplierId: supplier.id,
      items: [{ productId, productName: 'Black soap 100g', quantity: 2, unitCostGhs: '4.00' }],
    });
    const order = (await shop.listPurchaseOrders()).purchaseOrders.find(o => o.id === purchaseOrder.id);
    const [line] = order.items;
    expect(line.receiptTrace).toMatchObject({ locationId: FIRST + '-branch', serialsAllowed: true });
    const serialNumbers = ['Lab 001', 'Lab 002'];
    const entry = { receiptTrace: { locationId: line.receiptTrace.locationId, serialText: serialNumbers.join('\n') } };
    const { ready, body } = deliveryOf(order.items, { [line.id]: entry });
    expect(ready).toBe(true);
    expect(body.receiptTrace[line.id].serialNumbers).toEqual(serialNumbers);
    const saved = await shop.updatePurchaseOrder(order.id, body);
    expect(confirmsDelivery(saved, order.id, body)).toBe(true);
    // A response from an older server cannot acknowledge these serials.
    expect(confirmsDelivery({ ...saved, receiptTrace: undefined }, order.id, body)).toBe(false);
    expect((await shop.lookupReceivedSerial('lab 001')).receipt).toMatchObject({
      serialNumber: 'Lab 001', productId, locationId: FIRST + '-branch', poNumber: order.poNumber,
    });
    workplace = SECOND;
    await expect(retailApiFor(SECOND).lookupReceivedSerial('Lab 001')).rejects.toMatchObject({
      statusCode: 404, code: 'SERIAL_NOT_FOUND',
    });
  }, 20000);

  it.runIf(step === 'serial-dispatch')('sends two scanned units to another branch for mobile review', async () => {
    user = SWITCHER;
    workplace = FIRST;
    const api = stockTransfers(FIRST);
    const board = await api.read({});
    expect(board.serialsAllowed).toBe(true);
    const source = board.products.find(p => p.sku === 'SOAP-A');
    const target = board.products.find(p => p.sku === 'SOAP-B');
    expect([source.stockQty, target.stockQty]).toEqual([10, 0]);
    const body = dispatchBody(source, target, null, 2, ['Lab 002', 'LAB 001']);
    const sent = await api.commit({ body });
    expect(sent).toMatchObject({ remainingQty: 2, serialsRequired: true });
    expect(await api.commit({ body })).toEqual(sent);
  }, 20000);

  it.runIf(step === 'switch')('keeps the stock of one person’s two jobs apart', async () => {
    user = SWITCHER;
    const at = async (place, work) => {
      workplace = place;
      try { return await work(); } finally { workplace = null; }
    };
    const soap = (place) => `${place}-soap`;
    const shelf = async () => (await wholeCatalogue(workplace)).products.map((p) => [p.id, p.stockQty]);
    // Everything a stock update could touch, at both shops.
    const books = async () => {
      const all = {};
      for (const place of JOBS) {
        all[place] = await at(place, async () => ({
          products: (await wholeCatalogue(workplace)).products,
          counts: (await retailApiFor(workplace).listStockCounts()).stockCounts,
          orders: (await retailApiFor(workplace).listPurchaseOrders()).purchaseOrders,
          movements: (await retailApiFor(workplace).stockMovements()).movements,
        }));
      }
      return all;
    };

    // Two jobs; the shift client names each one itself.
    const { workplaces } = await request('/api/business-os/employees/my-workplaces');
    expect(workplaces.map((w) => [w.id, w.vertical])).toEqual([[FIRST, 'Shop'], [SECOND, 'Shop']]);
    for (const businessId of JOBS) expect(await myShiftApi.worksHere({ businessId, userId: SWITCHER })).toBe(true);
    expect(await myShiftApi.worksHere({ businessId: 'shop-lab', userId: SWITCHER })).toBe(false);

    // Each job shows its own shelf, there and back. Unnamed means the first job.
    for (const [place, stock] of [[FIRST, 8], [SECOND, 20], [FIRST, 8]]) {
      expect(await at(place, shelf)).toEqual([[soap(place), stock]]);
      const snapshot = await at(place, () => retailApiFor(workplace).stockOverview({ q: '6034000000024' }));
      expect(snapshot.businessProfileId).toBe(place);
      expect(snapshot.items.map(i => [i.id, i.stockQty])).toEqual([[soap(place), stock]]);
      expect((await at(place, () => retailApiFor(workplace).reservedStock())).items.map((i) => [i.id, i.stockQty])).toEqual([[soap(place), stock]]);
    }
    expect(await shelf()).toEqual([[soap(FIRST), 8]]);

    // An open count and an open order at each shop.
    const open = {};
    for (const place of JOBS) {
      open[place] = await at(place, async () => {
        const { stockCount } = await retailApiFor(workplace).createStockCount({ notes: place });
        expect(stockCount.items.map((i) => i.productId)).toEqual([soap(place)]);
        const { supplier } = await retailApiFor(workplace).createSupplier({ name: `Supplier of ${place}` });
        const { purchaseOrder } = await retailApiFor(workplace).createPurchaseOrder({
          supplierId: supplier.id,
          items: [{ productId: soap(place), productName: 'Black soap 100g', quantity: 5, unitCostGhs: '4.00' }],
        });
        return { count: stockCount.id, line: stockCount.items[0].id, supplier: supplier.id, order: purchaseOrder.id };
      });
    }

    const before = await books();
    for (const [here, there] of [[FIRST, SECOND], [SECOND, FIRST]]) {
      const theirs = open[there];
      const stock = before[there].products[0].stockQty;
      const attempts = [
        ['correct the figure', { statusCode: 404, code: 'PRODUCT_NOT_FOUND', message: 'Product not found.' }, () => retailApiFor(workplace).updateProductBarcode(soap(there), { stockQty: 99, expectedStockQty: stock })],
        ['correct it as untracked', { statusCode: 404, code: 'PRODUCT_NOT_FOUND', message: 'Product not found.' }, () => retailApiFor(workplace).updateProductBarcode(soap(there), { stockQty: 99, expectedStockQty: null })],
        ['correct it as an older client', { statusCode: 404, code: 'PRODUCT_NOT_FOUND', message: 'Product not found.' }, () => retailApiFor(workplace).updateProductBarcode(soap(there), { stockQty: 99 })],
        ['edit the product', { statusCode: 400, message: 'You do not own this product.' }, () => productsFor(workplace).update(soap(there), { name: 'Taken over', stockQty: 99 })],
        ['count a line', { statusCode: 404 }, () => retailApiFor(workplace).updateStockCountItem(theirs.count, theirs.line, { countedQty: 1, systemQty: stock })],
        ['count it through an own count', { statusCode: 404 }, () => retailApiFor(workplace).updateStockCountItem(open[here].count, theirs.line, { countedQty: 1, systemQty: stock })],
        ['reconcile the count', { statusCode: 404 }, () => retailApiFor(workplace).reconcileStockCount(theirs.count)],
        ['receive the delivery', { statusCode: 404 }, () => retailApiFor(workplace).updatePurchaseOrder(theirs.order, { status: 'RECEIVED' })],
        ['order the product', { statusCode: 400, message: 'One or more products do not belong to this business.' }, () => retailApiFor(workplace).createPurchaseOrder({
          supplierId: open[here].supplier,
          items: [{ productId: soap(there), productName: 'Black soap 100g', quantity: 5, unitCostGhs: '4.00' }],
        })],
      ];
      for (const [what, refusal, attempt] of attempts) {
        await expect(at(here, attempt), `${what} of ${there} from ${here}`).rejects.toMatchObject(refusal);
      }
    }
    // A shop where the person has no job gives nothing, not the first job.
    const notAllowed = { statusCode: 403, code: 'BUSINESS_NOT_ALLOWED' };
    await expect(at('shop-lab', () => retailApiFor(workplace).listStockCounts())).rejects.toMatchObject(notAllowed);
    await expect(at('shop-lab', () => retailApiFor(workplace).updateProductBarcode(soap(FIRST), { stockQty: 99 }))).rejects.toMatchObject(notAllowed);
    expect(await books()).toEqual(before);

    // The same work, at the shop that owns it, moves that shop only.
    await at(SECOND, async () => {
      const { count, line, order } = open[SECOND];
      await retailApiFor(workplace).updateStockCountItem(count, line, { countedQty: 18, systemQty: 20 });
      await retailApiFor(workplace).reconcileStockCount(count);
      await retailApiFor(workplace).updatePurchaseOrder(order, { status: 'RECEIVED' });
    });
    const middle = await books();
    expect(middle[FIRST]).toEqual(before[FIRST]);
    expect(middle[SECOND].products[0].stockQty).toBe(23);
    expect(middle[SECOND].movements.map((m) => [m.kind, m.lines[0].change])).toEqual([['RECEIPT', 5], ['COUNT', -2]]);
    await at(FIRST, () => retailApiFor(workplace).updateProductBarcode(soap(FIRST), { stockQty: 7, expectedStockQty: 8 }));
    const after = await books();
    expect(after[SECOND]).toEqual(middle[SECOND]);
    expect(after[FIRST].products[0].stockQty).toBe(7);
    expect(after[FIRST].movements.map((m) => [m.kind, m.lines[0].change])).toEqual([['ADJUST', -1]]);
  }, 60_000);
});
