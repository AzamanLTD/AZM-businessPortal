// Run explicitly with VITE_API_URL=http://127.0.0.1:53119, SHOP_LAB=1 and
// SHOP_STEP=stock, count or deliver. See test-support/shop-loopback.md in the backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { products } from '../lib/api';
import { request } from '../lib/apiCore';
import { retailApi } from '../lib/marketplaceApi';
import { receiptAmounts } from '../lib/posCheckout';
import { isOutOfStock } from '../lib/productsModel';
import { countLine, reservedUnits } from '../components/commerce/retailModel';
import { wholeCatalogue } from '../components/commerce/retailQueries';
import { tillTax } from '../pages/POS';

const ORIGIN = 'http://127.0.0.1:53119';
const KEEPER = 2;
const CASHIER = 3;
const NAME = 'Shea butter 250g';
const BARCODE = '6034000000017';
const step = process.env.SHOP_LAB === '1' ? process.env.SHOP_STEP : null;

describe('stock shared between the portal and the app', () => {
  let user;
  beforeEach(() => {
    user = KEEPER;
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options) => {
      if (new URL(url).origin !== ORIGIN) throw new Error('Local shop server only');
      const headers = new Headers(options.headers);
      headers.set('x-lab-user', String(user));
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
    await retailApi.reconcileStockCount(count.id);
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
});
